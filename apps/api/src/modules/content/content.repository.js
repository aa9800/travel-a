import { dayOfMonth, formatDotDate, monthShort } from "../../lib/dateOnly.js";
import { executeLocalizedQuery } from "../../lib/localizedQuery.js";
import { pickLocalizedText } from "../../lib/requestLang.js";
import { getDbPool } from "../../database/mysql.js";
import { getSavedAiPlaces } from "../ai-lab/aiLab.repository.js";
import { parseJsonValue } from "../../lib/json.js";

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
      SELECT
        total_distance_km,
        total_travel_minutes,
        optimization_score,
        warning_json
      FROM trip_analyses
      WHERE id = ?
      LIMIT 1
    `,
    [latestAnalysisId],
  );

  return analysisRows[0] ?? null;
}

function formatMonth(dateValue) {
  return monthShort(dateValue);
}

function formatDate(dateValue) {
  return formatDotDate(dateValue);
}

function formatDateRange(startDate, endDate) {
  const start = formatDate(startDate);
  const end = formatDate(endDate);

  if (start && end) {
    return start.slice(0, 4) === end.slice(0, 4)
      ? `${start} - ${end.slice(5)}`
      : `${start} - ${end}`;
  }

  return start || end;
}

function formatTime(dateValue) {
  return String(dateValue).slice(0, 5);
}

function mapCommunityTheme(value) {
  if (value === "urban" || value === "cafe" || value === "walking" || value === "coast") {
    return value;
  }

  return "urban";
}

const unsplash = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&q=80&w=900`;

// Several photos per theme so routes that share a theme do not all show the same picture.
const COMMUNITY_THEME_IMAGES = {
  cafe: [unsplash("1509042239860-f550ce710b93"), unsplash("1495474472287-4d71bcdd2085")],
  walking: [unsplash("1500534314209-a25ddb2bd429"), unsplash("1501785888041-af3ef285b470")],
  coast: [
    unsplash("1507525428034-b723cf961d3e"),
    unsplash("1500530855697-b586d89ba3ee"),
    unsplash("1501785888041-af3ef285b470"),
  ],
  urban: [unsplash("1499856871958-5b9627545d1a")],
};

function getCommunityThemeImage(theme, routeId = 0) {
  const pool = COMMUNITY_THEME_IMAGES[mapCommunityTheme(theme)] ?? COMMUNITY_THEME_IMAGES.urban;
  const index = Math.abs(Number(routeId) || 0) % pool.length;
  return pool[index];
}

function mapCategoryKey(value) {
  if (value === "transport" || value === "cafe" || value === "activity" || value === "view") {
    return value;
  }

  return "activity";
}

export async function getHomeContent(lang = "ko") {
  const db = getDbPool();
  const [tripRows] = await executeLocalizedQuery(
    db,
    ({ content014 }) => `
      SELECT
        t.id,
        t.title,
        ${content014 ? "t.title_en," : ""}
        t.destination,
        ${content014 ? "t.destination_en," : ""}
        t.start_date,
        t.days,
        t.theme_json,
        a.optimization_score,
        COUNT(ts.id) AS stop_count
      FROM trips t
      LEFT JOIN trip_days td ON td.trip_id = t.id
      LEFT JOIN trip_stops ts ON ts.trip_day_id = td.id
      LEFT JOIN trip_analyses a ON a.trip_id = t.id
      WHERE t.featured_home = TRUE
      GROUP BY
        t.id,
        t.title,
        ${content014 ? "t.title_en," : ""}
        t.destination,
        ${content014 ? "t.destination_en," : ""}
        t.start_date,
        t.days,
        t.theme_json,
        a.optimization_score
      ORDER BY t.id ASC
      LIMIT 1
    `,
  );

  const trip = tripRows[0];
  const theme = parseJsonValue(trip?.theme_json, {});
  const localizedTripTitle = trip ? pickLocalizedText(lang, trip.title, trip.title_en) : "";
  const hasEnglishDestination =
    typeof trip?.destination_en === "string" && trip.destination_en.trim().length > 0;
  const localizedTripDestination = trip
    ? pickLocalizedText(lang, trip.destination, trip.destination_en)
    : "";

  const [trendRows] = await db.execute(
    `
      SELECT title, rank_no, tag_name
      FROM trend_snapshots
      ORDER BY rank_no ASC
    `,
  );

  const [popularRows] = await executeLocalizedQuery(
    db,
    ({ content014, userNicknameEn }) => `
      SELECT
        cr.id,
        cr.title,
        ${content014 ? "cr.title_en," : ""}
        cr.description,
        ${content014 ? "cr.description_en," : ""}
        cr.like_count,
        cr.theme,
        cr.thumbnail_url,
        u.nickname AS author,
        ${userNicknameEn ? "u.nickname_en AS author_en," : ""}
        t.destination${content014 ? ",\n        t.destination_en" : ""}
      FROM community_routes cr
      INNER JOIN users u ON u.id = cr.author_user_id
      INNER JOIN trips t ON t.id = cr.trip_id
      WHERE cr.status = 'published'
      ORDER BY cr.like_count DESC, cr.comment_count DESC, cr.published_at DESC, cr.id DESC
      LIMIT 6
    `,
  );

  return {
    upcomingTrip: {
      month: trip ? formatMonth(trip.start_date) : "",
      day: trip ? dayOfMonth(trip.start_date) : "",
      title: localizedTripTitle,
      description: trip
        ? lang === "en" && hasEnglishDestination
          ? `${localizedTripDestination} departure · ${trip.stop_count} stops`
          : `${trip.destination}\uC5D0\uC11C \uCD9C\uBC1C \u00B7 \uCD1D ${trip.stop_count}\uAC1C \uC7A5\uC18C`
        : "",
    },
    tripConfig: {
      destination: localizedTripDestination,
      days: trip?.days ?? 1,
      lunchTime: theme.lunchTime ?? "12:00",
      dinnerTime: theme.dinnerTime ?? "18:30",
      tags: Array.isArray(theme.tags) ? theme.tags : [],
    },
    trendSpots: trendRows.map((row) => ({
      title: row.title,
      rank: row.rank_no,
      tag: row.tag_name,
    })),
    popularDestinations: popularRows.map((row) => ({
      id: String(row.id),
      title: pickLocalizedText(lang, row.title, row.title_en),
      description: pickLocalizedText(lang, row.description ?? "", row.description_en),
      destination: pickLocalizedText(lang, row.destination, row.destination_en),
      author: pickLocalizedText(lang, row.author, row.author_en),
      likes: Number(row.like_count ?? 0),
      theme: mapCommunityTheme(row.theme),
      imageUrl: row.thumbnail_url || getCommunityThemeImage(row.theme, row.id),
    })),
  };
}

export async function getPlannerOverview() {
  const db = getDbPool();
  const [tripRows] = await db.execute(
    `
      SELECT id, destination, days, theme_json
      FROM trips
      WHERE featured_planner = TRUE
      ORDER BY id ASC
      LIMIT 1
    `,
  );

  const trip = tripRows[0];
  const theme = parseJsonValue(trip?.theme_json, {});

  const [stopRows] = await db.execute(
    `
      SELECT
        ts.id,
        p.name,
        ts.category_label,
        ts.category_key,
        ts.arrival_time,
        ts.congestion_score,
        ts.stay_minutes,
        ts.travel_minutes_from_prev,
        ts.map_x,
        ts.map_y,
        ts.is_forked
      FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      INNER JOIN places p ON p.id = ts.place_id
      WHERE td.trip_id = ?
      ORDER BY ts.stop_order ASC
    `,
    [trip?.id ?? 0],
  );

  const analysis = await getLatestTripAnalysis(db, trip?.id ?? 0);
  const warnings = parseJsonValue(analysis?.warning_json, []);

  return {
    tripConfig: {
      destination: trip?.destination ?? "",
      days: trip?.days ?? 1,
      lunchTime: theme.lunchTime ?? "12:00",
      dinnerTime: theme.dinnerTime ?? "18:30",
      tags: Array.isArray(theme.tags) ? theme.tags : [],
    },
    stops: stopRows.map((row) => ({
      id: String(row.id),
      name: row.name,
      category: row.category_label,
      categoryKey: mapCategoryKey(row.category_key),
      time: formatTime(row.arrival_time),
      congestion: row.congestion_score,
      stayMinutes: row.stay_minutes,
      travelMinutes: row.travel_minutes_from_prev,
      forked: Boolean(row.is_forked),
      position: {
        x: Number(row.map_x),
        y: Number(row.map_y),
      },
    })),
    summary: {
      totalDistanceKm: Number(analysis?.total_distance_km ?? 0),
      totalTravelMinutes: Number(analysis?.total_travel_minutes ?? 0),
      optimizationScore: Number(analysis?.optimization_score ?? 0),
    },
    insights: Array.isArray(warnings) ? warnings : [],
  };
}

export async function getCommunityRoutes(lang = "ko") {
  const db = getDbPool();
  const [routeRows] = await executeLocalizedQuery(
    db,
    ({ content014, userNicknameEn }) => `
      SELECT
        cr.id,
        cr.title,
        ${content014 ? "cr.title_en," : ""}
        cr.like_count,
        cr.comment_count,
        cr.theme,
        u.nickname AS author${userNicknameEn ? ",\n        u.nickname_en AS author_en" : ""}
      FROM community_routes cr
      INNER JOIN users u ON u.id = cr.author_user_id
      ORDER BY cr.id ASC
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

  return routeRows.map((row) => ({
    id: String(row.id),
    title: pickLocalizedText(lang, row.title, row.title_en),
    author: pickLocalizedText(lang, row.author, row.author_en),
    likes: row.like_count,
    comments: row.comment_count,
    theme: mapCommunityTheme(row.theme),
    tags: tagsByRouteId.get(row.id) ?? [],
  }));
}

export async function getAiLabOverview() {
  const db = getDbPool();
  const [rows] = await db.execute(
    `
      SELECT vep.raw_place_name
      FROM video_extracted_places vep
      INNER JOIN video_extractions ve ON ve.id = vep.video_extraction_id
      ORDER BY ve.requested_at DESC, vep.id ASC
      LIMIT 3
    `,
  );

  return {
    extractedPlaces: rows.map((row) => row.raw_place_name),
  };
}

export async function getMySummary(userId, lang = "ko") {
  const db = getDbPool();
  const [rows] = await db.execute(
    `
      SELECT
        id,
        title,
        start_date,
        days,
        theme_json,
        cover_image_url
      FROM trips
      WHERE user_id = ? AND featured_saved = TRUE
      ORDER BY updated_at DESC, id DESC
    `,
    [userId],
  );
  const savedAiPlaces = await getSavedAiPlaces(userId);
  const [favoriteRows] = await db.execute(
    `
      SELECT
        f.id,
        p.id AS place_id,
        p.name,
        p.category_key,
        p.address,
        p.lat,
        p.lng,
        p.region,
        f.created_at
      FROM favorites f
      INNER JOIN places p ON p.id = f.place_id
      WHERE f.user_id = ?
      ORDER BY f.created_at DESC, f.id DESC
      LIMIT 12
    `,
    [userId],
  );

  const savedPlaces = [
    ...savedAiPlaces,
    ...favoriteRows.map((row) => ({
      id: `favorite-${row.id}`,
      placeId: String(row.place_id),
      title: row.name,
      categoryKey: mapCategoryKey(row.category_key),
      address: row.address ?? "",
      lat: Number(row.lat),
      lng: Number(row.lng),
      region: row.region ?? "",
      sourceTitle: "커뮤니티 저장 장소",
      youtubeUrl: "",
      date: row.created_at,
    })),
  ].sort((left, right) => new Date(right.date).getTime() - new Date(left.date).getTime());

  const [bookmarkedRouteRows] = await executeLocalizedQuery(
    db,
    ({ content014, userNicknameEn }) => `
      SELECT
        crb.id,
        cr.id AS route_id,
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
        crb.created_at AS saved_at,
        u.nickname AS author,
        ${userNicknameEn ? "u.nickname_en AS author_en," : ""}
        t.destination,
        ${content014 ? "t.destination_en," : ""}
        t.start_date,
        t.end_date,
        t.days,
        t.theme_json
      FROM community_route_bookmarks crb
      INNER JOIN community_routes cr ON cr.id = crb.community_route_id
      INNER JOIN users u ON u.id = cr.author_user_id
      INNER JOIN trips t ON t.id = cr.trip_id
      WHERE crb.user_id = ? AND cr.status = 'published'
      ORDER BY crb.created_at DESC, crb.id DESC
      LIMIT 12
    `,
    [userId],
  );

  const routeIds = bookmarkedRouteRows.map((row) => Number(row.route_id));
  const tagsByRouteId = new Map();

  if (routeIds.length > 0) {
    const placeholders = routeIds.map(() => "?").join(", ");
    const [tagRows] = await executeLocalizedQuery(
      db,
      ({ routeTagNameEn }) => `
        SELECT community_route_id, tag_name${routeTagNameEn ? ", tag_name_en" : ""}
        FROM route_tags
        WHERE community_route_id IN (${placeholders})
        ORDER BY id ASC
      `,
      routeIds,
    );

    tagRows.forEach((row) => {
      const current = tagsByRouteId.get(row.community_route_id) ?? [];
      current.push(pickLocalizedText(lang, row.tag_name, row.tag_name_en));
      tagsByRouteId.set(row.community_route_id, current);
    });
  }

  return {
    savedPlans: rows.map((row) => {
      const theme = parseJsonValue(row.theme_json, {});

      return {
        id: String(row.id),
        title: row.title,
        date: formatDate(row.start_date),
        days: Number(row.days ?? 1),
        placeCount: Number(theme.placeCount ?? 0),
        emoji: row.cover_image_url ?? "🧳",
      };
    }),
    savedAiPlaces: savedPlaces,
    savedCommunityRoutes: bookmarkedRouteRows.map((row) => {
      const theme = parseJsonValue(row.theme_json, {});

      return {
        id: String(row.route_id),
        tripId: String(row.trip_id),
        title: pickLocalizedText(lang, row.title, row.title_en),
        description: pickLocalizedText(lang, row.description ?? "", row.description_en),
        author: pickLocalizedText(lang, row.author, row.author_en),
        likes: Number(row.like_count ?? 0),
        comments: Number(row.comment_count ?? 0),
        forkCount: Number(row.fork_count ?? 0),
        theme: mapCommunityTheme(row.theme),
        tags: tagsByRouteId.get(row.route_id) ?? [],
        destination: pickLocalizedText(lang, row.destination, row.destination_en),
        days: Number(row.days ?? 1),
        dateRange: formatDateRange(row.start_date, row.end_date),
        publishedAt: row.published_at,
        bookmarkedByMe: true,
        travelRegion: theme.travelRegion ?? "korea",
        savedAt: row.saved_at,
      };
    }),
  };
}
