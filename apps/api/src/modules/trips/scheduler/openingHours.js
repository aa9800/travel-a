// Opening-hours lookups. Weekday 0=Mon..6=Sun, minutes from midnight; close may exceed 1440.

// Returns intervals [{ open, close }] for a weekday, sorted, including the past-midnight tail
// of the previous weekday. Returns null when hours are unknown (always open).
export function buildWeekdayIntervals(profile) {
  if (!profile || profile.hoursKnown !== true) {
    return null;
  }
  const byWeekday = Array.from({ length: 7 }, () => []);
  for (const row of profile.openingHours ?? []) {
    const weekday = Number(row.weekday);
    const open = Number(row.open);
    const close = Number(row.close);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) continue;
    if (!Number.isFinite(open) || !Number.isFinite(close) || close <= open) continue;
    byWeekday[weekday].push({ open, close });
    if (close > 1440) {
      byWeekday[(weekday + 1) % 7].push({ open: 0, close: close - 1440 });
    }
  }
  for (const list of byWeekday) {
    list.sort((a, b) => a.open - b.open);
  }
  return byWeekday;
}

// Earliest minute >= arrive at which a visit of `stay` minutes fits inside one interval,
// waiting at most `maxWait` minutes for an opening. Returns { start, closed }.
// Unknown hours (null) are always open.
export function earliestVisitStart(intervals, arrive, stay, maxWait) {
  if (intervals === null) {
    return { start: arrive, closed: false };
  }
  for (const { open, close } of intervals) {
    const start = Math.max(arrive, open);
    if (start < close && start - arrive <= maxWait && start + stay <= close) {
      return { start, closed: false };
    }
  }
  return { start: arrive, closed: true };
}

export function isClosedAllDay(intervals) {
  return intervals !== null && intervals.length === 0;
}
