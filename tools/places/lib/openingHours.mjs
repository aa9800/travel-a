// Small parser for the common forms of the OSM opening_hours tag. It returns null for anything it
// does not understand (months, week numbers, sunrise, comments, "+", fallback "||"), so callers
// store hours_known = 0 instead of guessing.
//
// Supported: "24/7" (also the common free-text "24시간", "24 hours"); rules separated by ";" (a later rule replaces the days it names); additional
// rules separated by ", " (added to those days); weekday lists and ranges ("Mo-Fr", "Sa,Su",
// "Fr-Mo"); several time spans per day (break time); spans past midnight ("18:00-02:00" or
// "18:00-26:00" become close > 1440); "off" / "closed"; rules for PH only are ignored.
// Days no rule names are closed, as in OSM. A ", off" rule clears the days it names; any other
// rule that overlaps a time span already set for a day is ambiguous (replace or merge?), so the
// whole tag is not understood (null). PH / SH rules are dropped because dates cannot be stored;
// parseOpeningHoursDetailed and hoursFromOsm report that so callers need not trust such hours.

const DAY_CODES = ["mo", "tu", "we", "th", "fr", "sa", "su"];
const HOLIDAY_CODES = new Set(["ph", "sh"]);
const DAY_TOKEN = "(?:mo|tu|we|th|fr|sa|su|ph|sh)";
const DAY_SELECTOR = new RegExp(`^${DAY_TOKEN}(?:-${DAY_TOKEN})?(?:,${DAY_TOKEN}(?:-${DAY_TOKEN})?)*$`);
const TIME_SPAN = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/;

export const MINUTES_PER_DAY = 1440;

function parseDays(selector) {
  if (!DAY_SELECTOR.test(selector)) return null;
  const days = new Set();
  let holidaysOnly = true;
  let hasHoliday = false;
  for (const part of selector.split(",")) {
    const [from, to] = part.split("-");
    if (HOLIDAY_CODES.has(from) || HOLIDAY_CODES.has(to)) {
      if (to !== undefined) return null;
      hasHoliday = true;
      continue;
    }
    holidaysOnly = false;
    const start = DAY_CODES.indexOf(from);
    const end = to === undefined ? start : DAY_CODES.indexOf(to);
    for (let i = start; ; i = (i + 1) % 7) {
      days.add(i);
      if (i === end) break;
    }
  }
  return { days: [...days], holidaysOnly, hasHoliday };
}

function parseSpans(text) {
  const spans = [];
  for (const part of text.split(",")) {
    const m = TIME_SPAN.exec(part);
    if (!m) return null;
    const [oh, om, ch, cm] = m.slice(1).map(Number);
    if (om > 59 || cm > 59 || oh > 24 || ch > 48) return null;
    const open = oh * 60 + om;
    let close = ch * 60 + cm;
    if (open >= MINUTES_PER_DAY) return null;
    if (close <= open) close += MINUTES_PER_DAY;
    if (close - open > MINUTES_PER_DAY) return null;
    spans.push({ open, close });
  }
  return spans;
}

// One rule: "[days] spans|off". Returns { days, spans, holidaysOnly } or null.
function parseRule(rule) {
  const m = /^(?:(\S+)\s+)?(\S+)$/.exec(rule);
  if (!m) return null;
  const [, selector, body] = m;
  const parsedDays = selector === undefined ? { days: [0, 1, 2, 3, 4, 5, 6], holidaysOnly: false, hasHoliday: false } : parseDays(selector);
  if (!parsedDays) return null;
  const spans = body === "off" || body === "closed" ? [] : parseSpans(body);
  if (!spans) return null;
  return { ...parsedDays, spans };
}

// "Mo-Fr 10:00-20:00, Sa 10:00-15:00" holds two rules; "Sa,Su 10:00" and "11:00-15:00,17:00-22:00"
// hold one. A comma starts a new rule only after the current piece already has a time or "off".
function splitAdditional(rule) {
  const pieces = rule.split(",");
  const rules = [];
  for (const piece of pieces) {
    const last = rules[rules.length - 1];
    const startsWithDay = new RegExp(`^${DAY_TOKEN}\\b`).test(piece);
    const lastComplete = last !== undefined && /(\d:\d{2}|off|closed)$/.test(last);
    if (last !== undefined && !(startsWithDay && lastComplete)) {
      rules[rules.length - 1] = `${last},${piece}`;
    } else {
      rules.push(piece);
    }
  }
  return rules;
}

function normalize(text) {
  return text
    .toLowerCase()
    .replace(/[–—~]/g, "-")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s*,\s*/g, ",")
    .replace(/\s+/g, " ")
    .trim();
}

// Returns [{ weekday 0=Mon..6=Sun, open, close }] sorted, or null when not understood.
export function parseOpeningHours(raw) {
  return parseOpeningHoursDetailed(raw)?.intervals ?? null;
}

// Same parse, but { intervals, holidayRules } where holidayRules is true when the tag has a PH or
// SH rule whose date-specific effect is not in intervals.
export function parseOpeningHoursDetailed(raw) {
  if (typeof raw !== "string") return null;
  const text = normalize(raw);
  if (!text || text.includes("||")) return null;
  if (text === "24/7" || text === "24시간" || text === "24 hours") {
    return {
      intervals: DAY_CODES.map((_, weekday) => ({ weekday, open: 0, close: MINUTES_PER_DAY })),
      holidayRules: false,
    };
  }

  const week = Array.from({ length: 7 }, () => []);
  let anyRule = false;
  let holidayRules = false;
  for (const segment of text.split(";")) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const touched = new Set();
    for (const ruleText of splitAdditional(trimmed)) {
      const rule = parseRule(ruleText.trim());
      if (!rule) return null;
      if (rule.hasHoliday) holidayRules = true;
      if (rule.holidaysOnly) continue;
      anyRule = true;
      for (const day of rule.days) {
        if (rule.spans.length === 0) {
          week[day] = [];
        } else if (!touched.has(day)) {
          week[day] = [...rule.spans];
        } else {
          week[day].push(...rule.spans);
        }
        touched.add(day);
      }
    }
  }
  if (!anyRule) return null;

  const intervals = [];
  for (const [weekday, spans] of week.entries()) {
    const sorted = spans.slice().sort((a, b) => a.open - b.open);
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].open < sorted[i - 1].close) return null;
    }
    intervals.push(...sorted.map((span) => ({ weekday, open: span.open, close: span.close })));
  }
  return { intervals, holidayRules };
}

// What build-profiles stores for an OSM opening_hours tag. Hours with PH / SH rules are not
// stored as known: they would claim a normal day on public holidays (e.g. "PH off").
// status: "none" (no tag), "unparsed", "holiday", "known".
export function hoursFromOsm(raw) {
  if (!raw) return { intervals: null, status: "none" };
  const parsed = parseOpeningHoursDetailed(raw);
  if (!parsed) return { intervals: null, status: "unparsed" };
  if (parsed.holidayRules) return { intervals: null, status: "holiday" };
  return { intervals: parsed.intervals, status: "known" };
}
