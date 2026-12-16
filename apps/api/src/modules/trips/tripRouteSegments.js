import { env } from "../../config/env.js";
import { consumeApiDailyQuota } from "../../lib/apiUsageCap.js";
import { getTravelLeg, roundTo } from "../routing/travelEstimate.js";

const KAKAO_DIRECTIONS_API_URL = "https://apis-navi.kakaomobility.com/v1/directions";
const GOOGLE_ROUTES_API_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";

function mergeRoutePaths(paths) {
  const merged = [];

  for (const path of paths) {
    if (!Array.isArray(path) || path.length === 0) {
      continue;
    }

    if (merged.length === 0) {
      merged.push(...path);
      continue;
    }

    const [firstPoint] = path;
    const lastMergedPoint = merged[merged.length - 1];
    const isDuplicate =
      lastMergedPoint &&
      firstPoint &&
      Math.abs(lastMergedPoint.lat - firstPoint.lat) < 0.000001 &&
      Math.abs(lastMergedPoint.lng - firstPoint.lng) < 0.000001;

    if (isDuplicate) {
      merged.push(...path.slice(1));
    } else {
      merged.push(...path);
    }
  }

  return merged;
}

function decodeEncodedPolyline(encoded) {
  if (!encoded) {
    return [];
  }

  const coordinates = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte = null;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    result = 0;
    shift = 0;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    coordinates.push({
      lat: lat / 1e5,
      lng: lng / 1e5,
    });
  }

  return coordinates;
}

function toKakaoCoordinate(value, name = "") {
  const x = Number(value?.lng);
  const y = Number(value?.lat);

  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return "";
  }

  if (name) {
    return `${x},${y},name=${encodeURIComponent(name)}`;
  }

  return `${x},${y}`;
}

function extractKakaoRoutePath(route) {
  const roadPaths =
    route?.sections?.flatMap((section) =>
      Array.isArray(section?.roads)
        ? section.roads.map((road) => {
            if (!Array.isArray(road?.vertexes) || road.vertexes.length < 2) {
              return [];
            }

            const points = [];

            for (let index = 0; index < road.vertexes.length - 1; index += 2) {
              const lng = Number(road.vertexes[index]);
              const lat = Number(road.vertexes[index + 1]);

              if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
                continue;
              }

              points.push({ lat, lng });
            }

            return points;
          })
        : [],
    ) ?? [];

  return mergeRoutePaths(roadPaths);
}

function buildKakaoDirectionsUrl(from, to) {
  const params = new URLSearchParams({
    origin: toKakaoCoordinate(from, from.name),
    destination: toKakaoCoordinate(to, to.name),
    priority: "RECOMMEND",
    alternatives: "false",
    road_details: "false",
    summary: "false",
  });

  return `${KAKAO_DIRECTIONS_API_URL}?${params.toString()}`;
}

function buildGoogleRoutesRequestBody(from, to) {
  return {
    origin: {
      location: {
        latLng: {
          latitude: Number(from.lat),
          longitude: Number(from.lng),
        },
      },
    },
    destination: {
      location: {
        latLng: {
          latitude: Number(to.lat),
          longitude: Number(to.lng),
        },
      },
    },
    travelMode: "DRIVE",
    routingPreference: "TRAFFIC_AWARE",
    computeAlternativeRoutes: false,
    polylineQuality: "HIGH_QUALITY",
    languageCode: "ko-KR",
    units: "METRIC",
  };
}

function parseDurationSeconds(durationValue) {
  if (typeof durationValue !== "string") {
    return 0;
  }

  const seconds = Number(String(durationValue).replace("s", ""));
  return Number.isFinite(seconds) ? seconds : 0;
}

function extractGoogleRoutePath(route) {
  const routePolyline = decodeEncodedPolyline(route?.polyline?.encodedPolyline);

  if (routePolyline.length > 1) {
    return routePolyline;
  }

  const stepPolylines =
    route?.legs?.flatMap((leg) =>
      Array.isArray(leg.steps)
        ? leg.steps.map((step) => decodeEncodedPolyline(step?.polyline?.encodedPolyline))
        : [],
    ) ?? [];

  return mergeRoutePaths(stepPolylines);
}

function getFallbackPath(from, to) {
  return [
    { lat: Number(from.lat), lng: Number(from.lng) },
    { lat: Number(to.lat), lng: Number(to.lng) },
  ];
}

async function fetchRouteSegment(from, to, kind, travelRegion = "korea") {
  const fallbackLeg = getTravelLeg(from, to, kind === "transit" ? "subway" : kind);
  const buildHeuristicRouteSegment = () => ({
    ...fallbackLeg,
    path: getFallbackPath(from, to),
    mode: kind,
    source: "heuristic",
  });

  if (kind !== "car" && kind !== "taxi") {
    return buildHeuristicRouteSegment();
  }

  const routeProvider = travelRegion === "korea" ? "kakao" : "google";

  if (routeProvider === "kakao" && !env.kakao.restApiKey) {
    return buildHeuristicRouteSegment();
  }

  if (routeProvider === "google" && !env.googleMaps.serverApiKey) {
    return buildHeuristicRouteSegment();
  }

  try {
    if (routeProvider === "google") {
      if (!(await consumeApiDailyQuota("routes")).allowed) {
        return buildHeuristicRouteSegment();
      }

      const response = await fetch(GOOGLE_ROUTES_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": env.googleMaps.serverApiKey,
          "X-Goog-FieldMask":
            "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.legs.steps.polyline.encodedPolyline",
        },
        body: JSON.stringify(buildGoogleRoutesRequestBody(from, to)),
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => "");
        console.error("[routes] request failed", {
          provider: "google-routes",
          kind,
          status: response.status,
          from: { lat: from.lat, lng: from.lng },
          to: { lat: to.lat, lng: to.lng },
          body: errorBody.slice(0, 400),
        });
        throw new Error(`Google routes request failed with status ${response.status}`);
      }

      const data = await response.json();
      const route = data.routes?.[0];

      if (!route) {
        console.error("[routes] no route returned", {
          provider: "google-routes",
          kind,
          from: { lat: from.lat, lng: from.lng },
          to: { lat: to.lat, lng: to.lng },
          data,
        });
        throw new Error("Google routes returned no route");
      }

      const path = extractGoogleRoutePath(route);
      const distanceMeters = Number(route.distanceMeters ?? 0);
      const durationSeconds = parseDurationSeconds(route.duration);

      return {
        distanceKm: roundTo(distanceMeters / 1000, 2),
        minutes: Math.max(1, Math.round(durationSeconds / 60)),
        path: path.length > 1 ? path : getFallbackPath(from, to),
        mode: kind,
        source: "google-routes",
      };
    }

    const response = await fetch(buildKakaoDirectionsUrl(from, to), {
      method: "GET",
      headers: {
        Authorization: `KakaoAK ${env.kakao.restApiKey}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => "");
      console.error("[routes] request failed", {
        provider: "kakao-navi",
        kind,
        status: response.status,
        from: { lat: from.lat, lng: from.lng },
        to: { lat: to.lat, lng: to.lng },
        body: errorBody.slice(0, 400),
      });
      throw new Error(`Kakao directions request failed with status ${response.status}`);
    }

    const data = await response.json();
    const route = data.routes?.[0];

    if (!route || Number(route.result_code) !== 0) {
      console.error("[routes] no route returned", {
        provider: "kakao-navi",
        kind,
        from: { lat: from.lat, lng: from.lng },
        to: { lat: to.lat, lng: to.lng },
        data,
      });
      throw new Error(route?.result_msg || "Kakao directions returned no route");
    }

    const path = extractKakaoRoutePath(route);
    const distanceMeters = Number(route.summary?.distance ?? 0);
    const durationSeconds = Number(route.summary?.duration ?? 0);

    if (path.length <= 1) {
      console.warn("[routes] polyline missing, fallback to straight path", {
        provider: "kakao-navi",
        kind,
        from: { lat: from.lat, lng: from.lng },
        to: { lat: to.lat, lng: to.lng },
        distanceMeters,
        durationSeconds,
      });
    } else {
      console.info("[routes] route ok", {
        provider: "kakao-navi",
        kind,
        points: path.length,
        distanceMeters,
        durationSeconds,
      });
    }

    return {
      distanceKm: roundTo(distanceMeters / 1000, 2),
      minutes: Math.max(1, Math.round(durationSeconds / 60)),
      path: path.length > 1 ? path : getFallbackPath(from, to),
      mode: kind,
      source: "kakao-navi",
    };
  } catch (error) {
    console.warn("[routes] fallback leg used", {
      provider: routeProvider === "kakao" ? "kakao-navi" : "google-routes",
      kind,
      from: { lat: from.lat, lng: from.lng },
      to: { lat: to.lat, lng: to.lng },
      message: error instanceof Error ? error.message : "unknown error",
    });
    return buildHeuristicRouteSegment();
  }
}

async function fetchCachedRouteSegment(from, to, kind, travelRegion, segmentCache) {
  if (!segmentCache) {
    return fetchRouteSegment(from, to, kind, travelRegion);
  }

  const cacheKey = `${travelRegion}|${kind}|${Number(from.lat)},${Number(from.lng)}->${Number(to.lat)},${Number(to.lng)}`;
  if (!segmentCache.has(cacheKey)) {
    segmentCache.set(cacheKey, await fetchRouteSegment(from, to, kind, travelRegion));
  }
  return segmentCache.get(cacheKey);
}

export async function buildRouteSegments({
  orderedNodes,
  startAnchor,
  endAnchor,
  transportType,
  clusterByStopId,
  travelRegion,
  segmentCache = null,
  incomingLegs = null,
}) {
  const segments = [];

  async function addSegment(id, from, to, kind, incomingLeg) {
    const segment = await fetchCachedRouteSegment(
      from,
      to,
      incomingLeg?.mode ?? kind,
      travelRegion,
      segmentCache,
    );
    segments.push({
      id,
      label: `${from.name} → ${to.name}`,
      mode: segment.mode,
      source: segment.source,
      // Scheduler timings and distances come from the same legs as the saved visits.
      distanceKm: incomingLeg?.kmFromPrev ?? segment.distanceKm,
      travelMinutes: incomingLeg?.travelMinutesFromPrev ?? segment.minutes,
      path: segment.path,
    });
  }

  if (orderedNodes.length === 0) return segments;

  if (startAnchor) {
    const firstStop = orderedNodes[0];
    await addSegment(`start-${firstStop.id}`, startAnchor, firstStop, transportType, incomingLegs?.[0]);
  }

  for (let index = 0; index < orderedNodes.length - 1; index += 1) {
    const current = orderedNodes[index];
    const next = orderedNodes[index + 1];
    const sameCluster =
      transportType === "car" &&
      clusterByStopId &&
      clusterByStopId.get(current.id) === clusterByStopId.get(next.id);
    await addSegment(
      `${current.id}-${next.id}`,
      current,
      next,
      sameCluster ? "walk" : transportType,
      incomingLegs?.[index + 1],
    );
  }

  if (endAnchor) {
    const lastStop = orderedNodes[orderedNodes.length - 1];
    await addSegment(`${lastStop.id}-end`, lastStop, endAnchor, transportType);
  }

  return segments;
}

export function getRouteMetrics(segments) {
  let totalDistanceKm = 0;
  let totalTravelMinutes = 0;
  let totalWalkMinutes = 0;

  for (const segment of segments) {
    totalDistanceKm += segment.distanceKm;
    totalTravelMinutes += segment.travelMinutes;
    if (segment.mode === "walk") totalWalkMinutes += segment.travelMinutes;
  }

  return {
    totalDistanceKm: roundTo(totalDistanceKm, 2),
    totalTravelMinutes,
    totalWalkMinutes,
  };
}
