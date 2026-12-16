import { formatDotDate, todayLocal, toDateOnly } from "../../lib/dateOnly.js";
import { executeLocalizedQuery } from "../../lib/localizedQuery.js";
import { pickLocalizedText } from "../../lib/requestLang.js";
import { getDbPool } from "../../database/mysql.js";
import { canViewPlace, isPrivatePlace } from "../places/places.access.js";
import { getPlaceAccess } from "../places/places.repository.js";
import { parseJsonValue } from "../../lib/json.js";

function createId() {
  const suffix = Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, "0");

  return Number(`${Date.now()}${suffix}`);
}

function formatDateRange(startDate, endDate) {
  const start = formatDotDate(startDate);
  const end = formatDotDate(endDate);

  if (start && end) {
    return start.slice(0, 4) === end.slice(0, 4)
      ? `${start} - ${end.slice(5)}`
      : `${start} - ${end}`;
  }

  return start || end;
}

function mapCommunityTheme(value) {
  if (value === "urban" || value === "cafe" || value === "walking" || value === "coast") {
    return value;
  }

  return "urban";
}

function mapStopCategoryKey(value) {
  if (value === "transport" || value === "cafe" || value === "activity" || value === "view") {
    return value;
  }

  return "activity";
}

function normalizePublishText(value, fallback, maxLength = 120) {
  const normalized = String(value ?? "").trim();
  return (normalized || fallback).slice(0, maxLength);
}

function formatSqlDate() {
  return todayLocal();
}

function normalizePublishTags(tags) {
  const values = Array.isArray(tags)
    ? tags
    : typeof tags === "string"
      ? tags.split(",")
      : [];

  return values
    .map((tag) => String(tag).replace(/^#/, "").trim())
    .filter(Boolean)
    .slice(0, 6);
}

function normalizeCommentContent(value) {
  return String(value ?? "").trim().slice(0, 500);
}

function mapComment(row, userId = null, lang = "ko") {
  return {
    id: String(row.id),
    author: pickLocalizedText(lang, row.author, row.author_en),
    content: row.content,
    createdAt: row.created_at,
    isMine: userId ? Number(row.user_id) === Number(userId) : false,
  };
}

async function queryLocalizedComments(
  executor,
  { whereClause, orderByClause = "", limitClause = "" },
  params,
  userId = null,
  lang = "ko",
) {
  const [commentRows] = await executeLocalizedQuery(
    executor,
    ({ userNicknameEn }) => `
      SELECT
        crc.id,
        crc.user_id,
        crc.content,
        crc.created_at,
        u.nickname AS author${userNicknameEn ? ",\n        u.nickname_en AS author_en" : ""}
      FROM community_route_comments crc
      INNER JOIN users u ON u.id = crc.user_id
      WHERE ${whereClause}
      ${orderByClause}
      ${limitClause}
    `,
    params,
  );

  return commentRows.map((row) => mapComment(row, userId, lang));
}

async function getLatestTripAnalysis(connection, tripId) {
  const [analysisIdRows] = await connection.execute(
    `
      SELECT id
      FROM trip_analyses
      WHERE trip_id = ?
      ORDER BY analyzed_at DESC
      LIMIT 1
    `,
    [Number(tripId)],
  );

  const latestAnalysisId = analysisIdRows[0]?.id;

  if (!latestAnalysisId) {
    return null;
  }

  const [analysisRows] = await connection.execute(
    `
      SELECT total_distance_km, total_travel_minutes, optimization_score, warning_json
      FROM trip_analyses
      WHERE id = ?
      LIMIT 1
    `,
    [latestAnalysisId],
  );

  return analysisRows[0] ?? null;
}

export async function listCommunityRoutes(userId = null, lang = "ko") {
  const db = getDbPool();
  const [routeRows] = await executeLocalizedQuery(
    db,
    ({ content014, userNicknameEn }) => `
      SELECT
        cr.id,
        cr.trip_id,
        cr.title,
        ${content014 ? "cr.title_en," : ""}
        cr.description,
        ${content014 ? "cr.description_en," : ""}
        cr.theme,
        cr.like_count,
        cr.comment_count,
        cr.fork_count,
        cr.published_at,
        u.nickname AS author,
        ${userNicknameEn ? "u.nickname_en AS author_en," : ""}
        t.destination,
        ${content014 ? "t.destination_en," : ""}
        t.start_date,
        t.end_date,
        t.days,
        t.theme_json
      FROM community_routes cr
      INNER JOIN users u ON u.id = cr.author_user_id
      INNER JOIN trips t ON t.id = cr.trip_id
      WHERE cr.status = 'published'
      ORDER BY cr.published_at DESC, cr.id DESC
    `,
  );

  const [tagRows] = await executeLocalizedQuery(
    db,
    ({ routeTagNameEn }) => `
      SELECT community_route_id, tag_name${routeTagNameEn ? ", tag_name_en" : ""}
      FROM route_tags
      ORDER BY id ASC
    `,
  );

  const tagsByRouteId = new Map();

  tagRows.forEach((row) => {
    const current = tagsByRouteId.get(row.community_route_id) ?? [];
    current.push(pickLocalizedText(lang, row.tag_name, row.tag_name_en));
    tagsByRouteId.set(row.community_route_id, current);
  });

  const likedRouteIds = new Set();
  const bookmarkedRouteIds = new Set();

  if (userId) {
    const routeIds = routeRows.map((row) => Number(row.id));

    if (routeIds.length > 0) {
      const placeholders = routeIds.map(() => "?").join(", ");
      const [likedRows] = await db.execute(
        `
          SELECT community_route_id
          FROM community_route_likes
          WHERE user_id = ? AND community_route_id IN (${placeholders})
        `,
        [userId, ...routeIds],
      );

      likedRows.forEach((row) => likedRouteIds.add(String(row.community_route_id)));

      const [bookmarkedRows] = await db.execute(
        `
          SELECT community_route_id
          FROM community_route_bookmarks
          WHERE user_id = ? AND community_route_id IN (${placeholders})
        `,
        [userId, ...routeIds],
      );

      bookmarkedRows.forEach((row) => bookmarkedRouteIds.add(String(row.community_route_id)));
    }
  }

  return routeRows.map((row) => {
    const theme = parseJsonValue(row.theme_json, {});

    return {
      id: String(row.id),
      tripId: String(row.trip_id),
      title: pickLocalizedText(lang, row.title, row.title_en),
      description: pickLocalizedText(lang, row.description ?? "", row.description_en),
      author: pickLocalizedText(lang, row.author, row.author_en),
      likes: Number(row.like_count ?? 0),
      comments: Number(row.comment_count ?? 0),
      forkCount: Number(row.fork_count ?? 0),
      theme: mapCommunityTheme(row.theme),
      tags: tagsByRouteId.get(row.id) ?? [],
      destination: pickLocalizedText(lang, row.destination, row.destination_en),
      days: Number(row.days ?? 1),
      dateRange: formatDateRange(row.start_date, row.end_date),
      publishedAt: row.published_at,
      likedByMe: likedRouteIds.has(String(row.id)),
      bookmarkedByMe: bookmarkedRouteIds.has(String(row.id)),
      travelRegion: theme.travelRegion ?? "korea",
    };
  });
}

export async function getCommunityRouteDetail(routeId, userId = null, lang = "ko") {
  const db = getDbPool();
  const [routeRows] = await executeLocalizedQuery(
    db,
    ({ content014, userNicknameEn }) => `
      SELECT
        cr.id,
        cr.trip_id,
        cr.title,
        ${content014 ? "cr.title_en," : ""}
        cr.description,
        ${content014 ? "cr.description_en," : ""}
        cr.theme,
        cr.like_count,
        cr.comment_count,
        cr.fork_count,
        cr.published_at,
        u.nickname AS author,
        ${userNicknameEn ? "u.nickname_en AS author_en," : ""}
        t.destination,
        ${content014 ? "t.destination_en," : ""}
        t.start_date,
        t.end_date,
        t.days,
        t.theme_json
      FROM community_routes cr
      INNER JOIN users u ON u.id = cr.author_user_id
      INNER JOIN trips t ON t.id = cr.trip_id
      WHERE cr.id = ? AND cr.status = 'published'
      LIMIT 1
    `,
    [Number(routeId)],
  );

  const route = routeRows[0];

  if (!route) {
    return null;
  }

  const [tagRows] = await executeLocalizedQuery(
    db,
    ({ routeTagNameEn }) => `
      SELECT tag_name${routeTagNameEn ? ", tag_name_en" : ""}
      FROM route_tags
      WHERE community_route_id = ?
      ORDER BY id ASC
    `,
    [Number(routeId)],
  );

  const [dayRows] = await db.execute(
    `
      SELECT id, day_number, date
      FROM trip_days
      WHERE trip_id = ?
      ORDER BY day_number ASC
    `,
    [route.trip_id],
  );

  const [stopRows] = await db.execute(
    `
      SELECT
        ts.id,
        ts.place_id,
        td.day_number,
        ts.stop_order,
        ts.arrival_time,
        ts.transport_type,
        ts.travel_minutes_from_prev,
        ts.distance_km_from_prev,
        ts.memo,
        ts.category_key,
        ts.category_label,
        p.name,
        p.address,
        p.region,
        p.lat,
        p.lng
      FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      INNER JOIN places p ON p.id = ts.place_id
      WHERE td.trip_id = ?
      ORDER BY td.day_number ASC, ts.stop_order ASC
    `,
    [route.trip_id],
  );

  const commentItems = await queryLocalizedComments(
    db,
    {
      whereClause: "crc.community_route_id = ? AND crc.status = 'active'",
      orderByClause: "ORDER BY crc.created_at ASC, crc.id ASC",
    },
    [Number(routeId)],
    userId,
    lang,
  );

  const likedRouteIds = new Set();
  const bookmarkedRouteIds = new Set();
  const savedPlaceIds = new Set();

  if (userId) {
    const [likedRows] = await db.execute(
      `
        SELECT community_route_id
        FROM community_route_likes
        WHERE user_id = ? AND community_route_id = ?
      `,
      [userId, Number(routeId)],
    );

    likedRows.forEach((row) => likedRouteIds.add(String(row.community_route_id)));

    const [bookmarkedRows] = await db.execute(
      `
        SELECT community_route_id
        FROM community_route_bookmarks
        WHERE user_id = ? AND community_route_id = ?
      `,
      [userId, Number(routeId)],
    );

    bookmarkedRows.forEach((row) => bookmarkedRouteIds.add(String(row.community_route_id)));

    const uniquePlaceIds = [...new Set(stopRows.map((stop) => Number(stop.place_id)))];

    if (uniquePlaceIds.length > 0) {
      const placeholders = uniquePlaceIds.map(() => "?").join(", ");
      const [favoriteRows] = await db.execute(
        `
          SELECT place_id
          FROM favorites
          WHERE user_id = ? AND place_id IN (${placeholders})
        `,
        [userId, ...uniquePlaceIds],
      );

      favoriteRows.forEach((row) => savedPlaceIds.add(String(row.place_id)));
    }
  }

  const localizedDestination = pickLocalizedText(lang, route.destination, route.destination_en);

  const days = dayRows.map((day) => ({
    id: String(day.id),
    dayNumber: Number(day.day_number),
    date: toDateOnly(day.date),
    title:
      lang === "en"
        ? `Day ${day.day_number} (${localizedDestination})`
        : `${day.day_number}일차 (${localizedDestination})`,
    stops: stopRows
      .filter((stop) => Number(stop.day_number) === Number(day.day_number))
      .map((stop) => ({
        id: String(stop.id),
        placeId: String(stop.place_id),
        name: stop.name,
        address: stop.address ?? "",
        region: stop.region ?? "",
        category: stop.category_label,
        categoryKey: mapStopCategoryKey(stop.category_key),
        lat: Number(stop.lat ?? 0),
        lng: Number(stop.lng ?? 0),
        arrivalTime: String(stop.arrival_time).slice(0, 5),
        transportType: stop.transport_type,
        travelMinutes: Number(stop.travel_minutes_from_prev ?? 0),
        distanceKm: Number(stop.distance_km_from_prev ?? 0),
        memo: stop.memo ?? "",
        order: Number(stop.stop_order),
        isSaved: savedPlaceIds.has(String(stop.place_id)),
      })),
  }));

  const theme = parseJsonValue(route.theme_json, {});

  return {
    id: String(route.id),
    tripId: String(route.trip_id),
    title: pickLocalizedText(lang, route.title, route.title_en),
    description: pickLocalizedText(lang, route.description ?? "", route.description_en),
    author: pickLocalizedText(lang, route.author, route.author_en),
    theme: mapCommunityTheme(route.theme),
    destination: localizedDestination,
    dateRange: formatDateRange(route.start_date, route.end_date),
    daysCount: Number(route.days ?? 1),
    likes: Number(route.like_count ?? 0),
    comments: Number(route.comment_count ?? 0),
    forkCount: Number(route.fork_count ?? 0),
    tags: tagRows.map((row) => pickLocalizedText(lang, row.tag_name, row.tag_name_en)),
    publishedAt: route.published_at,
    likedByMe: likedRouteIds.has(String(route.id)),
    bookmarkedByMe: bookmarkedRouteIds.has(String(route.id)),
    days,
    travelRegion: theme.travelRegion ?? "korea",
    commentItems,
  };
}

export async function publishCommunityRoute(userId, payload) {
  const db = getDbPool();
  const connection = await db.getConnection();
  const requestedTripId = Number(payload?.tripId);
  const hasTripId = Number.isFinite(requestedTripId) && requestedTripId > 0;
  let tripId = requestedTripId;

  if (false) {
    const error = new Error("공유할 일정을 선택해 주세요.");
    error.status = 400;
    throw error;
  }

  try {
    const [tripRows] = hasTripId ? await connection.execute(
      `
        SELECT id, title, destination
        FROM trips
        WHERE id = ? AND user_id = ?
        LIMIT 1
      `,
      [tripId, userId],
    ) : [[]];
    let trip = tripRows[0];

    if (hasTripId && !trip) {
      return null;
    }

    const [stopCountRows] = hasTripId ? await connection.execute(
      `
        SELECT COUNT(*) AS stop_count
        FROM trip_stops ts
        INNER JOIN trip_days td ON td.id = ts.trip_day_id
        WHERE td.trip_id = ?
      `,
      [tripId],
    ) : [[{ stop_count: 0 }]];

    if (false && Number(stopCountRows[0]?.stop_count ?? 0) === 0) {
      const error = new Error("장소가 없는 일정은 커뮤니티에 공유할 수 없습니다.");
      error.status = 400;
      throw error;
    }

    const destination = normalizePublishText(
      payload?.destination,
      trip?.destination ?? "커뮤니티",
      100,
    );
    const title = normalizePublishText(payload?.title, trip?.title ?? "새 커뮤니티 게시글");
    if (!trip) {
      trip = { destination };
    }
    const description = normalizePublishText(
      payload?.description,
      `${trip.destination} 여행 동선을 공유합니다.`,
      800,
    );
    const theme = mapCommunityTheme(payload?.theme);
    const tags = normalizePublishTags(payload?.tags);

    await connection.beginTransaction();

    if (!hasTripId) {
      const today = formatSqlDate();
      tripId = createId();

      await connection.execute(
        `
          INSERT INTO trips (
            id,
            user_id,
            title,
            destination,
            start_date,
            end_date,
            days,
            theme_json,
            status,
            is_public,
            cover_image_url,
            featured_home,
            featured_planner,
            featured_saved
          )
          VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'published', TRUE, NULL, FALSE, FALSE, FALSE)
        `,
        [
          tripId,
          userId,
          title,
          destination,
          today,
          today,
          JSON.stringify({
            lunchTime: "12:00",
            dinnerTime: "18:30",
            tags,
            placeCount: 0,
            travelRegion: "korea",
          }),
        ],
      );

      await connection.execute(
        `
          INSERT INTO trip_days (id, trip_id, day_number, date, title, notes)
          VALUES (?, ?, 1, ?, 'Day 1', NULL)
        `,
        [createId(), tripId, today],
      );
    }

    const [existingRows] = hasTripId ? await connection.execute(
      `
        SELECT id
        FROM community_routes
        WHERE trip_id = ? AND author_user_id = ?
        LIMIT 1
      `,
      [tripId, userId],
    ) : [[]];

    const existingRoute = existingRows[0];
    const routeId = existingRoute?.id ?? createId();

    if (existingRoute) {
      await executeLocalizedQuery(
        connection,
        ({ content014 }) => `
          UPDATE community_routes
          SET
            title = ?,
            ${content014 ? "title_en = NULL," : ""}
            description = ?,
            ${content014 ? "description_en = NULL," : ""}
            theme = ?,
            status = 'published',
            published_at = NOW()
          WHERE id = ?
        `,
        [title, description, theme, routeId],
      );

      await connection.execute(`DELETE FROM route_tags WHERE community_route_id = ?`, [routeId]);
    } else {
      await connection.execute(
        `
          INSERT INTO community_routes (
            id,
            trip_id,
            author_user_id,
            title,
            description,
            thumbnail_url,
            theme,
            view_count,
            like_count,
            comment_count,
            fork_count,
            status,
            published_at,
            created_at
          )
          VALUES (?, ?, ?, ?, ?, NULL, ?, 0, 0, 0, 0, 'published', NOW(), NOW())
        `,
        [routeId, tripId, userId, title, description, theme],
      );
    }

    for (const tag of tags) {
      await connection.execute(
        `
          INSERT INTO route_tags (id, community_route_id, tag_name)
          VALUES (?, ?, ?)
        `,
        [createId(), routeId, tag],
      );
    }

    await connection.execute(
      `
        UPDATE trips
        SET is_public = TRUE
        WHERE id = ? AND user_id = ?
      `,
      [tripId, userId],
    );

    await connection.commit();

    return {
      routeId: String(routeId),
      tripId: String(tripId),
      title,
      updated: Boolean(existingRoute),
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// trips.title is VARCHAR(120) (002_content_schema.sql); MySQL counts characters, not bytes.
const TRIP_TITLE_MAX_LENGTH = 120;
const IMPORTED_TITLE_SUFFIX = " 가져온 일정";

function buildImportedTripTitle(routeTitle) {
  const maxBaseLength = TRIP_TITLE_MAX_LENGTH - [...IMPORTED_TITLE_SUFFIX].length;
  return `${[...String(routeTitle ?? "")].slice(0, maxBaseLength).join("")}${IMPORTED_TITLE_SUFFIX}`;
}

export async function importCommunityRoute(userId, routeId) {
  const db = getDbPool();
  const connection = await db.getConnection();

  try {
    // Reads happen inside the transaction so the copy matches one state of the route.
    await connection.beginTransaction();

    const [routeRows] = await connection.execute(
      `
        SELECT cr.id, cr.trip_id, cr.title, t.destination, t.start_date, t.end_date, t.days, t.theme_json
        FROM community_routes cr
        INNER JOIN trips t ON t.id = cr.trip_id
        WHERE cr.id = ? AND cr.status = 'published'
        LIMIT 1
      `,
      [Number(routeId)],
    );

    const route = routeRows[0];

    if (!route) {
      await connection.rollback();
      return null;
    }

    const importedTitle = buildImportedTripTitle(route.title);

    const [dayRows] = await connection.execute(
      `
        SELECT id, day_number, date
        FROM trip_days
        WHERE trip_id = ?
        ORDER BY day_number ASC
      `,
      [route.trip_id],
    );

    const [stopRows] = await connection.execute(
      `
        SELECT
          ts.trip_day_id,
          ts.place_id,
          ts.stop_order,
          ts.arrival_time,
          ts.leave_time,
          ts.transport_type,
          ts.travel_minutes_from_prev,
          ts.distance_km_from_prev,
          ts.congestion_score,
          ts.memo,
          ts.category_label,
          ts.category_key,
          ts.stay_minutes,
          ts.map_x,
          ts.map_y,
          ts.is_forked
        FROM trip_stops ts
        INNER JOIN trip_days td ON td.id = ts.trip_day_id
        WHERE td.trip_id = ?
        ORDER BY td.day_number ASC, ts.stop_order ASC
      `,
      [route.trip_id],
    );

    const analysis = await getLatestTripAnalysis(connection, route.trip_id);

    const dayIdMap = new Map();
    const newTripId = createId();

    await connection.execute(
      `
        INSERT INTO trips (
          id,
          user_id,
          title,
          destination,
          start_date,
          end_date,
          days,
          theme_json,
          status,
          is_public,
          cover_image_url,
          featured_home,
          featured_planner,
          featured_saved
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', FALSE, NULL, FALSE, FALSE, TRUE)
      `,
      [
        newTripId,
        userId,
        importedTitle,
        route.destination,
        route.start_date,
        route.end_date,
        route.days,
        route.theme_json,
      ],
    );

    for (const day of dayRows) {
      const newDayId = createId();
      dayIdMap.set(day.id, newDayId);

      await connection.execute(
        `
          INSERT INTO trip_days (id, trip_id, day_number, date, title, notes)
          VALUES (?, ?, ?, ?, ?, NULL)
        `,
        [newDayId, newTripId, day.day_number, day.date, `${day.day_number}일차 일정`],
      );
    }

    // updateTripStop rewrites the places row a stop points at, so the copy must own its rows.
    // Clones are 'user' places, which cleanupUnusedPlace removes once no stop uses them.
    const clonedPlaceIds = new Map();

    for (const stop of stopRows) {
      if (clonedPlaceIds.has(stop.place_id)) {
        continue;
      }

      const clonedPlaceId = createId();
      clonedPlaceIds.set(stop.place_id, clonedPlaceId);

      const [cloneResult] = await connection.execute(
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
          SELECT
            ?,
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
            CASE WHEN website_url REGEXP '^https?://' THEN website_url ELSE NULL END,
            CASE WHEN provider_url REGEXP '^https?://' THEN provider_url ELSE NULL END,
            opening_hours_json,
            raw_payload_json,
            last_synced_at,
            'user',
            thumbnail_url
          FROM places
          WHERE id = ?
        `,
        [clonedPlaceId, stop.place_id],
      );

      // A stop must never point at a missing clone; the catch below rolls everything back.
      if (cloneResult?.affectedRows !== 1) {
        throw new Error(`Could not copy place ${stop.place_id} for community route ${routeId}`);
      }
    }

    for (const stop of stopRows) {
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
            is_forked
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          createId(),
          dayIdMap.get(stop.trip_day_id),
          clonedPlaceIds.get(stop.place_id),
          stop.stop_order,
          stop.arrival_time,
          stop.leave_time,
          stop.transport_type,
          stop.travel_minutes_from_prev,
          stop.distance_km_from_prev,
          stop.congestion_score,
          stop.memo,
          stop.category_label,
          stop.category_key,
          stop.stay_minutes,
          stop.map_x,
          stop.map_y,
          false,
        ],
      );
    }

    if (analysis) {
      await connection.execute(
        `
          INSERT INTO trip_analyses (
            id,
            trip_id,
            total_distance_km,
            total_travel_minutes,
            optimization_score,
            warning_json,
            analyzed_at
          )
          VALUES (?, ?, ?, ?, ?, ?, NOW())
        `,
        [
          createId(),
          newTripId,
          analysis.total_distance_km,
          analysis.total_travel_minutes,
          analysis.optimization_score,
          analysis.warning_json,
        ],
      );
    }

    await connection.execute(
      `
        INSERT INTO route_forks (
          id,
          community_route_id,
          user_id,
          forked_trip_id,
          fork_scope,
          created_at
        )
        VALUES (?, ?, ?, ?, 'full', NOW())
      `,
      [createId(), Number(routeId), userId, newTripId],
    );

    await connection.execute(
      `
        UPDATE community_routes
        SET fork_count = fork_count + 1
        WHERE id = ?
      `,
      [Number(routeId)],
    );

    await connection.commit();

    return {
      routeId: String(routeId),
      tripId: String(newTripId),
      title: importedTitle,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function toggleCommunityRouteLike(userId, routeId) {
  const db = getDbPool();
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    const [existingRows] = await connection.execute(
      `
        SELECT id
        FROM community_route_likes
        WHERE community_route_id = ? AND user_id = ?
        LIMIT 1
      `,
      [Number(routeId), userId],
    );

    const existing = existingRows[0];
    const liked = !existing;

    if (existing) {
      await connection.execute(`DELETE FROM community_route_likes WHERE id = ?`, [existing.id]);
      await connection.execute(
        `
          UPDATE community_routes
          SET like_count = GREATEST(like_count - 1, 0)
          WHERE id = ?
        `,
        [Number(routeId)],
      );
    } else {
      await connection.execute(
        `
          INSERT INTO community_route_likes (id, community_route_id, user_id, created_at)
          VALUES (?, ?, ?, NOW())
        `,
        [createId(), Number(routeId), userId],
      );
      await connection.execute(
        `
          UPDATE community_routes
          SET like_count = like_count + 1
          WHERE id = ?
        `,
        [Number(routeId)],
      );
    }

    const [routeRows] = await connection.execute(
      `SELECT like_count FROM community_routes WHERE id = ? LIMIT 1`,
      [Number(routeId)],
    );

    await connection.commit();

    return {
      liked,
      likeCount: Number(routeRows[0]?.like_count ?? 0),
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function toggleCommunityRouteBookmark(userId, routeId) {
  const db = getDbPool();
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    const [routeRows] = await connection.execute(
      `
        SELECT id
        FROM community_routes
        WHERE id = ? AND status = 'published'
        LIMIT 1
      `,
      [Number(routeId)],
    );

    if (!routeRows[0]) {
      await connection.rollback();
      return null;
    }

    const [existingRows] = await connection.execute(
      `
        SELECT id
        FROM community_route_bookmarks
        WHERE community_route_id = ? AND user_id = ?
        LIMIT 1
      `,
      [Number(routeId), userId],
    );

    const existing = existingRows[0];
    const bookmarked = !existing;

    if (existing) {
      await connection.execute(`DELETE FROM community_route_bookmarks WHERE id = ?`, [
        existing.id,
      ]);
    } else {
      await connection.execute(
        `
          INSERT INTO community_route_bookmarks (
            id,
            community_route_id,
            user_id,
            created_at
          )
          VALUES (?, ?, ?, NOW())
        `,
        [createId(), Number(routeId), userId],
      );
    }

    await connection.commit();

    return {
      bookmarked,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function createCommunityRouteComment(userId, routeId, content, lang = "ko") {
  const db = getDbPool();
  const connection = await db.getConnection();
  const normalizedContent = normalizeCommentContent(content);

  if (!normalizedContent) {
    const error = new Error("댓글 내용을 입력해 주세요.");
    error.status = 400;
    throw error;
  }

  try {
    const [routeRows] = await connection.execute(
      `
        SELECT id
        FROM community_routes
        WHERE id = ? AND status = 'published'
        LIMIT 1
      `,
      [Number(routeId)],
    );

    if (!routeRows[0]) {
      return null;
    }

    await connection.beginTransaction();

    const commentId = createId();
    await connection.execute(
      `
        INSERT INTO community_route_comments (
          id,
          community_route_id,
          user_id,
          content,
          status,
          created_at,
          updated_at
        )
        VALUES (?, ?, ?, ?, 'active', NOW(), NOW())
      `,
      [commentId, Number(routeId), userId, normalizedContent],
    );

    await connection.execute(
      `
        UPDATE community_routes
        SET comment_count = comment_count + 1
        WHERE id = ?
      `,
      [Number(routeId)],
    );

    const [comment] = await queryLocalizedComments(
      connection,
      {
        whereClause: "crc.id = ?",
        limitClause: "LIMIT 1",
      },
      [commentId],
      userId,
      lang,
    );

    const [routeCountRows] = await connection.execute(
      `SELECT comment_count FROM community_routes WHERE id = ? LIMIT 1`,
      [Number(routeId)],
    );

    await connection.commit();

    return {
      comment,
      commentCount: Number(routeCountRows[0]?.comment_count ?? 0),
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function deleteCommunityRouteComment(userId, routeId, commentId) {
  const db = getDbPool();
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    const [commentRows] = await connection.execute(
      `
        SELECT id
        FROM community_route_comments
        WHERE id = ?
          AND community_route_id = ?
          AND user_id = ?
          AND status = 'active'
        LIMIT 1
      `,
      [Number(commentId), Number(routeId), userId],
    );

    if (!commentRows[0]) {
      await connection.rollback();
      return null;
    }

    await connection.execute(
      `
        UPDATE community_route_comments
        SET status = 'deleted', updated_at = NOW()
        WHERE id = ?
      `,
      [Number(commentId)],
    );

    await connection.execute(
      `
        UPDATE community_routes
        SET comment_count = GREATEST(comment_count - 1, 0)
        WHERE id = ?
      `,
      [Number(routeId)],
    );

    const [routeCountRows] = await connection.execute(
      `SELECT comment_count FROM community_routes WHERE id = ? LIMIT 1`,
      [Number(routeId)],
    );

    await connection.commit();

    return {
      commentId: String(commentId),
      commentCount: Number(routeCountRows[0]?.comment_count ?? 0),
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// Returns null, writing nothing, when the place is missing or the user may not view it
// (same rule as GET /places/:placeId).
export async function saveCommunityPlace(userId, placeId) {
  const db = getDbPool();
  const id = Number(placeId);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }

  const [placeRows] = await db.execute(
    `
      SELECT id, source_type
      FROM places
      WHERE id = ?
      LIMIT 1
    `,
    [id],
  );
  const place = placeRows[0];

  if (!place) {
    return null;
  }

  const candidate = { sourceType: place.source_type };
  if (isPrivatePlace(candidate) && !canViewPlace(candidate, await getPlaceAccess(id, userId))) {
    return null;
  }

  const connection = await db.getConnection();

  try {
    const [existingRows] = await connection.execute(
      `
        SELECT id
        FROM favorites
        WHERE user_id = ? AND place_id = ?
        LIMIT 1
      `,
      [userId, Number(placeId)],
    );

    if (!existingRows[0]) {
      await connection.execute(
        `
          INSERT INTO favorites (id, user_id, place_id, created_at)
          VALUES (?, ?, ?, NOW())
        `,
        [createId(), userId, Number(placeId)],
      );
    }

    return true;
  } finally {
    connection.release();
  }
}
