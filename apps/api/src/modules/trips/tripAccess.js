// Reads that check a trip belongs to the user, shared by the trip and stop writes.

export async function getOwnedTrip(connection, userId, tripId, { lock = false } = {}) {
  const [rows] = await connection.execute(
    `
      SELECT
        id,
        user_id,
        title,
        destination,
        start_date,
        end_date,
        days,
        theme_json,
        status,
        featured_saved
      FROM trips
      WHERE id = ? AND user_id = ?
      LIMIT 1 ${lock ? "FOR UPDATE" : ""}
    `,
    [tripId, userId],
  );

  return rows[0] ?? null;
}

export async function countTripStops(connection, tripId) {
  const [rows] = await connection.execute(
    `
      SELECT COUNT(*) AS stop_count
      FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      WHERE td.trip_id = ?
    `,
    [tripId],
  );
  return Number(rows[0]?.stop_count ?? 0);
}
