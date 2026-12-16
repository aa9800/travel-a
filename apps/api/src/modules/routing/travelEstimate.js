// Straight-line estimates shared by the legacy optimizer and travel matrix.
export const CAR_PARKING_PENALTY_MINUTES = 10;
export const CAR_WALK_MAX_KM = 0.45;
export const TRANSIT_WALK_MAX_KM = 0.8;

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function roundTo(value, precision = 2) {
  return Number(value.toFixed(precision));
}

function toRadians(value) {
  return (value * Math.PI) / 180;
}

export function haversineDistanceKm(from, to) {
  const lat1Deg = Number(from?.lat);
  const lng1Deg = Number(from?.lng);
  const lat2Deg = Number(to?.lat);
  const lng2Deg = Number(to?.lng);

  if (
    !Number.isFinite(lat1Deg) ||
    !Number.isFinite(lng1Deg) ||
    !Number.isFinite(lat2Deg) ||
    !Number.isFinite(lng2Deg)
  ) {
    return 0;
  }

  if (lat1Deg === lat2Deg && lng1Deg === lng2Deg) {
    return 0;
  }

  const earthRadiusKm = 6371;
  const dLat = toRadians(lat2Deg - lat1Deg);
  const dLng = toRadians(lng2Deg - lng1Deg);
  const lat1 = toRadians(lat1Deg);
  const lat2 = toRadians(lat2Deg);

  const rawA =
    Math.sin(dLat / 2) ** 2 +
    Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  const a = clamp(rawA, 0, 1);

  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function buildWalkLeg(from, to) {
  const distanceKm = haversineDistanceKm(from, to);

  if (distanceKm < 0.02) {
    return {
      distanceKm: distanceKm > 0 ? Math.max(0.001, roundTo(distanceKm, 3)) : 0,
      minutes: 0,
      rawMinutes: 0,
      kind: "walk",
    };
  }

  const rawMinutes = distanceKm * 14 + (distanceKm > 1 ? (distanceKm - 1) * 1.5 : 0);
  const minutes = Math.max(3, Math.round(rawMinutes));

  return {
    distanceKm: roundTo(distanceKm, 2),
    minutes,
    rawMinutes,
    kind: "walk",
  };
}

function buildTransitLeg(from, to, transportType) {
  const distanceKm = haversineDistanceKm(from, to);

  if (distanceKm < 0.02) {
    return {
      distanceKm: distanceKm > 0 ? Math.max(0.001, roundTo(distanceKm, 3)) : 0,
      minutes: 0,
      rawMinutes: 0,
      kind: transportType,
    };
  }

  const walkLeg = buildWalkLeg(from, to);

  if (transportType === "walk") {
    return walkLeg;
  }

  if (transportType === "taxi") {
    const rawMinutes =
      3 + (distanceKm <= 10 ? distanceKm * 2.4 : 24 + (distanceKm - 10) * 1.4);

    return {
      distanceKm: roundTo(distanceKm, 2),
      minutes: Math.max(4, Math.round(rawMinutes)),
      rawMinutes,
      kind: "taxi",
    };
  }

  const fixedPenalty = transportType === "subway" ? 7 : 8;
  const speedFactor = transportType === "subway" ? 2.3 : 3.8;
  const rawTransitMinutes = fixedPenalty + distanceKm * speedFactor;
  const transitMinutes = Math.max(5, Math.round(rawTransitMinutes));

  if (distanceKm <= TRANSIT_WALK_MAX_KM && walkLeg.minutes <= transitMinutes + 2) {
    return walkLeg;
  }

  return {
    distanceKm: roundTo(distanceKm, 2),
    minutes: transitMinutes,
    rawMinutes: rawTransitMinutes,
    kind: transportType,
  };
}

function buildCarLeg(from, to, options = {}) {
  const { internalWalk = false } = options;
  const distanceKm = haversineDistanceKm(from, to);

  if (distanceKm < 0.02) {
    return {
      distanceKm: distanceKm > 0 ? Math.max(0.001, roundTo(distanceKm, 3)) : 0,
      minutes: 0,
      rawMinutes: 0,
      kind: internalWalk ? "walk" : "car",
    };
  }

  if (internalWalk || distanceKm <= CAR_WALK_MAX_KM) {
    return buildWalkLeg(from, to);
  }

  const driveRawMinutes =
    4 + (distanceKm <= 10 ? distanceKm * 2.4 : 24 + (distanceKm - 10) * 1.3);
  const parkingPenalty = CAR_PARKING_PENALTY_MINUTES;

  return {
    distanceKm: roundTo(distanceKm, 2),
    minutes: Math.max(4, Math.round(driveRawMinutes)) + parkingPenalty,
    rawMinutes: driveRawMinutes + parkingPenalty,
    kind: "car",
  };
}

export function getTravelLeg(from, to, transportType, options = {}) {
  if (!from || !to) {
    return { distanceKm: 0, minutes: 0, rawMinutes: 0, kind: transportType };
  }

  if (transportType === "car") {
    return buildCarLeg(from, to, options);
  }

  return buildTransitLeg(from, to, transportType);
}
