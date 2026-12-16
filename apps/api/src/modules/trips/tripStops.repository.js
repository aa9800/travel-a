// Stop-level writes: create, update and delete a trip stop, and the stop-order bookkeeping they share.
import { getDbPool } from "../../database/mysql.js";
import { toSafeHttpUrl, toStorableHttpUrl } from "../../lib/safeUrl.js";
import { mapPositionForIndex, parseJsonValue, resolveStopLocks } from "./tripRouteInputs.js";
import {
  CATEGORY_LABELS, buildThemeJson, createId, normalizeCategoryKey, normalizeDecimal, normalizeInteger,
  normalizePlaceProvider, normalizeTime, normalizeTransportType, normalizeTripStopPlace,
} from "./tripNormalize.js";
import { countTripStops, getOwnedTrip } from "./tripAccess.js";

const MAX_INT32 = 2147483647;

export async function normalizeStopOrders(
  connection,
  tripDayId,
  { prioritizedStopId = null, targetOrder = null } = {},
) {
  const [rows] = await connection.execute(
    `
      SELECT id
      FROM trip_stops
      WHERE trip_day_id = ?
      ORDER BY stop_order ASC, arrival_time ASC, id ASC
    `,
    [tripDayId],
  );

  let orderedRows = [...rows];
  if (
    prioritizedStopId !== null &&
    prioritizedStopId !== undefined &&
    Number.isFinite(targetOrder)
  ) {
    const targetRow = orderedRows.find((row) => Number(row.id) === Number(prioritizedStopId));
    if (targetRow) {
      const others = orderedRows.filter((row) => Number(row.id) !== Number(prioritizedStopId));
      const insertIndex = Math.max(0, Math.min(others.length, Math.trunc(targetOrder) - 1));
      others.splice(insertIndex, 0, targetRow);
      orderedRows = others;
    }
  }

  for (const [index, row] of orderedRows.entries()) {
    await connection.execute(
      `
        UPDATE trip_stops
        SET stop_order = ?
        WHERE id = ?
      `,
      [index + 1, row.id],
    );
  }
}

export async function syncStopPositions(connection, tripDayId) {
  const [rows] = await connection.execute(
    `
      SELECT id
      FROM trip_stops
      WHERE trip_day_id = ?
      ORDER BY stop_order ASC, arrival_time ASC, id ASC
    `,
    [tripDayId],
  );

  for (const [index, row] of rows.entries()) {
    const position = mapPositionForIndex(index);

    await connection.execute(
      `
        UPDATE trip_stops
        SET map_x = ?, map_y = ?
        WHERE id = ?
      `,
      [position.x, position.y, row.id],
    );
  }
}

export async function cleanupUnusedPlace(connection, placeId) {
  const [rows] = await connection.execute(
    `
      SELECT COUNT(*) AS usage_count
      FROM trip_stops
      WHERE place_id = ?
    `,
    [placeId],
  );

  if (Number(rows[0]?.usage_count ?? 0) === 0) {
    await connection.execute(
      `
        DELETE FROM places
        WHERE id = ? AND source_type = 'user'
      `,
      [placeId],
    );
  }
}

export async function removeTripStops(connection, tripId) {
  const [places] = await connection.execute(
    `
      SELECT ts.id AS stopId, p.id, p.name, ts.category_key AS categoryKey,
        p.address, p.lat, p.lng, p.provider, p.provider_place_id AS providerPlaceId,
        p.phone, p.website_url AS websiteUrl, p.provider_url AS providerUrl,
        p.opening_hours_json AS openingHours,
        td.day_number AS dayNumber, ts.day_locked AS dayLocked, ts.time_locked AS timeLocked,
        ts.arrival_time AS arrivalTime
      FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      INNER JOIN places p ON p.id = ts.place_id
      WHERE td.trip_id = ?
    `,
    [tripId],
  );
  await connection.execute(
    `
      DELETE ts FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      WHERE td.trip_id = ?
    `,
    [tripId],
  );
  return places;
}

export async function insertTripStops(connection, dayIds, destination, stops, previousPlaces = []) {
  const previousPlacesByStopId = new Map(previousPlaces.map((place) => [String(place.stopId), place]));
  const counts = Array(dayIds.length).fill(0);
  for (const stop of stops) {
    const previousPlace = previousPlacesByStopId.get(String(stop.id));
    // A stop sent without a day keeps the day it was saved on.
    const dayIndex = normalizeInteger(stop.dayNumber ?? previousPlace?.dayNumber, { min: 1, max: dayIds.length }) - 1;
    const stopOrder = ++counts[dayIndex];
    await insertTripStop(
      connection, dayIds[dayIndex], destination, stopOrder, stop, mapPositionForIndex(stopOrder - 1),
      previousPlace,
    );
  }
}

export async function insertTripStop(
  connection, tripDayId, destination, stopOrder, payload, position = { x: 0, y: 0 }, previousPlace,
) {
  const place = normalizeTripStopPlace(payload);
  const { name, categoryKey, address, lat, lng, provider, providerPlaceId, phone, websiteUrl, providerUrl, openingHours } = place;
  if (!name) {
    const error = new Error("장소 이름을 입력해주세요.");
    error.status = 400;
    throw error;
  }

  const matchesPreviousPlace = previousPlace &&
    JSON.stringify(normalizeTripStopPlace(previousPlace)) === JSON.stringify(place);
  const placeId = matchesPreviousPlace ? previousPlace.id : createId();
  const stopId = createId();
  const categoryLabel = CATEGORY_LABELS[categoryKey];
  const time = normalizeTime(payload.time ?? previousPlace?.arrivalTime?.toString().slice(0, 5), "10:00");
  const locks = resolveStopLocks(payload, previousPlace, categoryKey);
  const stayMinutes = normalizeInteger(payload.stayMinutes, { min: 0, max: 1440 });
  const travelMinutes = normalizeInteger(payload.travelMinutes, { min: 0, max: 720 });
  const congestion = 0;
  const distanceKm = normalizeDecimal(payload.distanceKm, { min: 0, max: 999 });
  const transportType = normalizeTransportType(payload.transportType);

  if (!matchesPreviousPlace) await connection.execute(
    `
      INSERT INTO places (
        id,
        name,
        category,
        category_key,
        address,
        lat,
        lng,
        region,
        provider,
        provider_place_id,
        phone,
        website_url,
        provider_url,
        opening_hours_json,
        raw_payload_json,
        last_synced_at,
        source_type,
        thumbnail_url
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NOW(), 'user', NULL)
    `,
    [
      placeId,
      name,
      categoryLabel,
      categoryKey,
      address,
      lat,
      lng,
      destination,
      provider,
      providerPlaceId,
      phone,
      websiteUrl,
      providerUrl,
      openingHours.length > 0 ? JSON.stringify(openingHours) : null,
    ],
  );

  await connection.execute(
    `
      INSERT INTO trip_stops (
        id,
        trip_day_id,
        place_id,
        stop_order,
        arrival_time,
        leave_time,
        transport_type,
        travel_minutes_from_prev,
        distance_km_from_prev,
        congestion_score,
        memo,
        category_label,
        category_key,
        stay_minutes,
        map_x,
        map_y,
        is_forked,
        day_locked,
        time_locked
      )
      VALUES (?, ?, ?, ?, ?, ADDTIME(?, SEC_TO_TIME(? * 60)), ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      stopId,
      tripDayId,
      placeId,
      stopOrder,
      `${time}:00`,
      `${time}:00`,
      stayMinutes,
      transportType,
      travelMinutes,
      distanceKm,
      congestion,
      categoryLabel,
      categoryKey,
      stayMinutes,
      position.x,
      position.y,
      Boolean(payload.forked),
      locks.dayLocked,
      locks.timeLocked,
    ],
  );
  return stopId;
}

export async function createTripStop(userId, tripId, payload) {
  const db = getDbPool();
  const connection = await db.getConnection();
  const tripIdNumber = Number(tripId);

  try {
    await connection.beginTransaction();
    const trip = await getOwnedTrip(connection, userId, tripIdNumber, { lock: true });
    if (!trip) {
      await connection.rollback();
      return null;
    }

    const dayNumber = normalizeInteger(payload.dayNumber, { min: 1, max: trip.days });
    const [dayRows] = await connection.execute(
      `
        SELECT id
        FROM trip_days
        WHERE trip_id = ? AND day_number = ?
        LIMIT 1
      `,
      [tripIdNumber, dayNumber],
    );

    const tripDay = dayRows[0];
    if (!tripDay) {
      await connection.rollback();
      return null;
    }

    const [orderRows] = await connection.execute(
      `
        SELECT COALESCE(MAX(stop_order), 0) AS max_order
        FROM trip_stops
        WHERE trip_day_id = ?
      `,
      [tripDay.id],
    );

    const maxOrder = normalizeInteger(orderRows[0]?.max_order ?? 0, {
      min: 0,
      max: MAX_INT32 - 1,
    });
    const hasExplicitStopOrder =
      payload.stopOrder !== undefined && payload.stopOrder !== null && payload.stopOrder !== "";
    const stopOrder = hasExplicitStopOrder
      ? normalizeInteger(payload.stopOrder, {
          min: 1,
          max: Math.min(MAX_INT32, maxOrder + 1),
        })
      : maxOrder + 1;

    const stopId = await insertTripStop(connection, tripDay.id, trip.destination, stopOrder, payload);
    await normalizeStopOrders(connection, tripDay.id);
    await syncStopPositions(connection, tripDay.id);
    const placeCount = await countTripStops(connection, tripIdNumber);

    await connection.execute(
      `
        UPDATE trips
        SET theme_json = ?
        WHERE id = ?
      `,
      [
        buildThemeJson({
          ...parseJsonValue(trip.theme_json, {}),
          placeCount,
        }),
        tripIdNumber,
      ],
    );

    await connection.commit();
    return stopId;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function updateTripStop(userId, tripId, stopId, payload) {
  const db = getDbPool();
  const connection = await db.getConnection();
  const tripIdNumber = Number(tripId);
  const stopIdNumber = Number(stopId);

  try {
    await connection.beginTransaction();
    const trip = await getOwnedTrip(connection, userId, tripIdNumber, { lock: true });
    if (!trip) {
      await connection.rollback();
      return false;
    }

    const [rows] = await connection.execute(
      `
        SELECT
          ts.id,
          ts.trip_day_id,
          ts.place_id,
          ts.stop_order,
          ts.arrival_time,
          ts.transport_type,
          ts.travel_minutes_from_prev,
          ts.distance_km_from_prev,
          ts.congestion_score,
          ts.category_key,
          ts.stay_minutes,
          ts.is_forked,
          ts.day_locked,
          ts.time_locked,
          p.name,
          p.address,
          p.lat,
          p.lng,
          p.provider,
          p.provider_place_id,
          p.phone,
          p.website_url,
          p.provider_url,
          p.opening_hours_json
        FROM trip_stops ts
        INNER JOIN trip_days td ON td.id = ts.trip_day_id
        INNER JOIN places p ON p.id = ts.place_id
        WHERE ts.id = ? AND td.trip_id = ?
        LIMIT 1
      `,
      [stopIdNumber, tripIdNumber],
    );

    const stop = rows[0];
    if (!stop) {
      await connection.rollback();
      return false;
    }

    const hasExplicitDayNumber =
      payload.dayNumber !== undefined && payload.dayNumber !== null && payload.dayNumber !== "";
    let nextTripDayId = stop.trip_day_id;

    if (hasExplicitDayNumber) {
      const requestedDayNumber = normalizeInteger(payload.dayNumber, { min: 1, max: trip.days });
      const [dayRows] = await connection.execute(
        `
          SELECT id
          FROM trip_days
          WHERE trip_id = ? AND day_number = ?
          LIMIT 1
        `,
        [tripIdNumber, requestedDayNumber],
      );

      nextTripDayId = dayRows[0]?.id ?? stop.trip_day_id;
    }
    const name = String(payload.name ?? stop.name).trim() || stop.name;
    const categoryKey = normalizeCategoryKey(payload.categoryKey ?? stop.category_key);
    const categoryLabel = CATEGORY_LABELS[categoryKey];
    const address =
      typeof payload.address === "string"
        ? payload.address.trim().slice(0, 255)
        : (stop.address ?? null);
    const provider = normalizePlaceProvider(payload.provider ?? stop.provider);
    const providerPlaceId =
      typeof payload.providerPlaceId === "string"
        ? payload.providerPlaceId.trim().slice(0, 160) || null
        : (stop.provider_place_id ?? null);
    const phone =
      typeof payload.phone === "string"
        ? payload.phone.trim().slice(0, 60) || null
        : (stop.phone ?? null);
    const websiteUrl =
      typeof payload.websiteUrl === "string"
        ? toStorableHttpUrl(payload.websiteUrl)
        : toSafeHttpUrl(stop.website_url);
    const providerUrl =
      typeof payload.providerUrl === "string"
        ? toStorableHttpUrl(payload.providerUrl)
        : toSafeHttpUrl(stop.provider_url);
    const openingHoursJson =
      Array.isArray(payload.openingHours)
        ? JSON.stringify(
            payload.openingHours
              .map((item) => String(item).trim())
              .filter(Boolean)
              .slice(0, 14),
          )
        : (stop.opening_hours_json ?? null);
    const lat =
      payload.lat === null || payload.lat === undefined
        ? Number(stop.lat ?? 0)
        : normalizeDecimal(payload.lat, { min: -90, max: 90, precision: 7 });
    const lng =
      payload.lng === null || payload.lng === undefined
        ? Number(stop.lng ?? 0)
        : normalizeDecimal(payload.lng, { min: -180, max: 180, precision: 7 });
    const time = normalizeTime(payload.time ?? String(stop.arrival_time).slice(0, 5), "10:00");
    const locks = resolveStopLocks(payload, { dayLocked: stop.day_locked, timeLocked: stop.time_locked }, categoryKey);
    const stayMinutes = normalizeInteger(payload.stayMinutes ?? stop.stay_minutes, {
      min: 0,
      max: 1440,
    });
    const travelMinutes = normalizeInteger(payload.travelMinutes ?? stop.travel_minutes_from_prev, {
      min: 0,
      max: 720,
    });
    const distanceKm = normalizeDecimal(payload.distanceKm ?? stop.distance_km_from_prev, {
      min: 0,
      max: 999,
    });
    const congestion = 0;
    const transportType = normalizeTransportType(payload.transportType ?? stop.transport_type);
    const hasExplicitStopOrder =
      payload.stopOrder !== undefined &&
      payload.stopOrder !== null &&
      payload.stopOrder !== "";
    const dayChanged = Number(nextTripDayId) !== Number(stop.trip_day_id);
    const currentStopOrder = normalizeInteger(stop.stop_order || 1, {
      min: 1,
      max: MAX_INT32,
    });
    const parsedExplicitStopOrder = hasExplicitStopOrder
      ? normalizeInteger(payload.stopOrder, {
          min: 1,
          max: MAX_INT32,
        })
      : null;
    const isSameDayUnchangedOrder =
      !dayChanged &&
      hasExplicitStopOrder &&
      parsedExplicitStopOrder === currentStopOrder;
    let requestedStopOrder;

    if (isSameDayUnchangedOrder) {
      requestedStopOrder = currentStopOrder;
    } else if (hasExplicitStopOrder) {
      const [targetDayRows] = await connection.execute(
        `
          SELECT id
          FROM trip_stops
          WHERE trip_day_id = ?
          ORDER BY stop_order ASC, arrival_time ASC, id ASC
        `,
        [nextTripDayId],
      );
      const otherCount = targetDayRows.filter(
        (row) => Number(row.id) !== stopIdNumber,
      ).length;
      const maxInsertableOrder = Math.min(MAX_INT32, otherCount + 1);
      requestedStopOrder = normalizeInteger(parsedExplicitStopOrder, {
        min: 1,
        max: maxInsertableOrder,
      });
    } else if (dayChanged) {
      const [maxOrderRows] = await connection.execute(
        `
          SELECT COALESCE(MAX(stop_order), 0) + 1 AS nextOrder
          FROM trip_stops
          WHERE trip_day_id = ?
        `,
        [nextTripDayId],
      );
      requestedStopOrder = normalizeInteger(maxOrderRows[0]?.nextOrder ?? 1, {
        min: 1,
        max: MAX_INT32,
      });
    } else {
      requestedStopOrder = currentStopOrder;
    }
    const orderChanged =
      hasExplicitStopOrder &&
      !isSameDayUnchangedOrder &&
      requestedStopOrder !== currentStopOrder;

    await connection.execute(
      `
        UPDATE places
        SET
          name = ?,
          category = ?,
          category_key = ?,
          address = ?,
          lat = ?,
          lng = ?,
          region = ?,
          provider = ?,
          provider_place_id = ?,
          phone = ?,
          website_url = ?,
          provider_url = ?,
          opening_hours_json = ?,
          last_synced_at = NOW()
        WHERE id = ?
      `,
      [
        name,
        categoryLabel,
        categoryKey,
        address,
        lat,
        lng,
        trip.destination,
        provider,
        providerPlaceId,
        phone,
        websiteUrl,
        providerUrl,
        openingHoursJson,
        stop.place_id,
      ],
    );

    await connection.execute(
      `
        UPDATE trip_stops
        SET
          trip_day_id = ?,
          stop_order = ?,
          arrival_time = ?,
          leave_time = ADDTIME(?, SEC_TO_TIME(? * 60)),
          transport_type = ?,
          travel_minutes_from_prev = ?,
          distance_km_from_prev = ?,
          congestion_score = ?,
          category_label = ?,
          category_key = ?,
          stay_minutes = ?,
          is_forked = ?,
          day_locked = ?,
          time_locked = ?
        WHERE id = ?
      `,
      [
        nextTripDayId,
        requestedStopOrder,
        `${time}:00`,
        `${time}:00`,
        stayMinutes,
        transportType,
        travelMinutes,
        distanceKm,
        congestion,
        categoryLabel,
        categoryKey,
        stayMinutes,
        Boolean(payload.forked ?? stop.is_forked),
        locks.dayLocked,
        locks.timeLocked,
        stopIdNumber,
      ],
    );

    if (dayChanged) {
      await normalizeStopOrders(connection, stop.trip_day_id);
      await syncStopPositions(connection, stop.trip_day_id);
      await normalizeStopOrders(
        connection,
        nextTripDayId,
        hasExplicitStopOrder
          ? { prioritizedStopId: stopIdNumber, targetOrder: requestedStopOrder }
          : {},
      );
      await syncStopPositions(connection, nextTripDayId);
    } else if (orderChanged) {
      await normalizeStopOrders(connection, stop.trip_day_id, {
        prioritizedStopId: stopIdNumber,
        targetOrder: requestedStopOrder,
      });
      await syncStopPositions(connection, stop.trip_day_id);
    }

    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function deleteTripStop(userId, tripId, stopId) {
  const db = getDbPool();
  const connection = await db.getConnection();
  const tripIdNumber = Number(tripId);
  const stopIdNumber = Number(stopId);

  try {
    await connection.beginTransaction();
    const trip = await getOwnedTrip(connection, userId, tripIdNumber, { lock: true });
    if (!trip) {
      await connection.rollback();
      return false;
    }

    const [rows] = await connection.execute(
      `
        SELECT ts.trip_day_id, ts.place_id
        FROM trip_stops ts
        INNER JOIN trip_days td ON td.id = ts.trip_day_id
        WHERE ts.id = ? AND td.trip_id = ?
        LIMIT 1
      `,
      [stopIdNumber, tripIdNumber],
    );

    const stop = rows[0];
    if (!stop) {
      await connection.rollback();
      return false;
    }

    await connection.execute(
      `
        DELETE FROM trip_stops
        WHERE id = ?
      `,
      [stopIdNumber],
    );

    await normalizeStopOrders(connection, stop.trip_day_id);
    await syncStopPositions(connection, stop.trip_day_id);
    await cleanupUnusedPlace(connection, stop.place_id);
    const placeCount = await countTripStops(connection, tripIdNumber);

    await connection.execute(
      `
        UPDATE trips
        SET theme_json = ?
        WHERE id = ?
      `,
      [
        buildThemeJson({
          ...parseJsonValue(trip.theme_json, {}),
          placeCount,
        }),
        tripIdNumber,
      ],
    );

    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
