// Weekly opening hours from a TourAPI (KorService2) detailIntro2 item. The fields are free Korean
// text, so the parser is conservative: it accepts one daily range (optionally with one break) and
// a list of weekly closing weekdays. Anything seasonal, weekday-specific or partial is "unknown"
// rather than guessed. Weekdays are 0 = Monday ... 6 = Sunday; minutes may pass 1440 after midnight.

const FIELDS = {
  12: ["usetime", "restdate"],
  14: ["usetimeculture", "restdateculture"],
  28: ["usetimeleports", "restdateleports"],
  38: ["opentime", "restdateshopping"],
  39: ["opentimefood", "restdatefood"],
};

const WEEKDAY_CHARS = "월화수목금토일";
const NO_CLOSING = /연중\s*무휴|무휴|없음|휴무\s*없/;
const PARTIAL_CLOSING = /격주|첫째|둘째|셋째|넷째|다섯째|마지막|매월|[0-9]\s*번?째|공휴일|부정기|비정기|변동|문의/;
// Once-a-year closings (a date, 설, 추석, 명절) do not close a weekday and are dropped.
const YEARLY_CLOSING = /\d{1,2}\s*월\s*\d{1,2}\s*일|(?<![가-힣])(?:설날?|추석|명절)(?:\s*[·,/및]\s*(?:설날?|추석|명절))*(?:\s*(?:당일|연휴|전날|다음날))*/g;
// "(단, 월요일이 공휴일인 경우 정상 개장)" only adds opening days; dropping it keeps the weekly rule.
const OPENING_EXCEPTION = /\([^)]*(?:정상|개방|개관)[^)]*\)|※[^※]*(?:정상|경우에?는?\s*(?:개방|개관|운영))[^※]*/g;
// Opening exceptions that also set a closing condition ("... 다음 평일 휴관") change which days are closed.
const CLOSING_CONDITION = /휴무|휴관|휴장|익일|다음\s*날|다음\s*평일/;
// Closing words that name no weekday: with or without a weekday list beside them they are not "no closing day".
const UNREADABLE_CLOSING = /주말|평일|국경일|연휴|동절기|하절기|동계|하계|기상|우천|날씨|천재지변/;
const WEEKDAY_RANGE = /(?<![0-9])[월화수목금토일](?:요일)?\s*[~\-–～]\s*[월화수목금토일]/;
const BREAK_WORDS = /브레이크|break|휴게\s*시간|쉬는\s*시간|준비\s*시간/i;
const RANGE = /(\d{1,2}):(\d{2})\s*[~\-–～]\s*(\d{1,2}):(\d{2})/g;

function cleanText(value) {
  return String(value ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function toMinutes(hours, minutes) {
  const h = Number(hours);
  const m = Number(minutes);
  return h >= 0 && h <= 24 && m >= 0 && m < 60 ? h * 60 + m : null;
}

// Returns { open, close, isBreak } ranges in order of appearance.
function findRanges(text) {
  const ranges = [];
  for (const match of text.matchAll(RANGE)) {
    const open = toMinutes(match[1], match[2]);
    let close = toMinutes(match[3], match[4]);
    if (open === null || close === null) return null;
    if (close <= open) close += 1440;
    const before = text.slice(Math.max(0, match.index - 12), match.index);
    ranges.push({ open, close, isBreak: BREAK_WORDS.test(before) });
  }
  return ranges;
}

const SEASONAL = /하절기|동절기|하계|동계|성수기|비수기|[0-9]+\s*월/;
const WEEKDAY_SPECIFIC = /평일|주말|[월화수목금토일]요일|공휴일|[월화수목금토일]\s*[~\-]\s*[월화수목금토일]|금요일|토\s*[·,]\s*일/;
const ALWAYS_OPEN = /상시\s*(?:개방|운영|이용)|24\s*시간/;

// Both 하절기/하계 and 동절기/동계 named, or "N월~M월" / "N월" tokens (a range may wrap the year end)
// that together touch all 12 months.
function coversWholeYear(text) {
  if (/하절기|하계/.test(text) && /동절기|동계/.test(text)) return true;
  const months = new Set();
  for (const match of text.matchAll(/(\d{1,2})\s*월(?:\s*[~\-–～]\s*(\d{1,2})\s*월)?/g)) {
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from < 1 || from > 12 || to < 1 || to > 12) continue;
    for (let month = from; ; month = (month % 12) + 1) {
      months.add(month);
      if (month === to) break;
    }
  }
  return months.size === 12;
}

function dailyIntervals(timeText, restText) {
  if (ALWAYS_OPEN.test(timeText) && !findRanges(timeText)?.length) {
    // "상시 개방" says nothing about closing days by itself; require 연중무휴 in the closing field.
    return /연중\s*무휴/.test(restText) || /24\s*시간/.test(timeText) ? [{ open: 0, close: 1440 }] : null;
  }
  const ranges = findRanges(timeText);
  if (!ranges) return null;
  const opens = ranges.filter((range) => !range.isBreak);
  const breaks = ranges.filter((range) => range.isBreak);
  if (opens.length === 0 || breaks.length > 1) return null;
  const withoutBreakWords = timeText.replace(BREAK_WORDS, "");
  if (WEEKDAY_SPECIFIC.test(withoutBreakWords)) return null;
  const distinct = new Set(opens.map(({ open, close }) => `${open}-${close}`));
  let open;
  let close;
  if (SEASONAL.test(withoutBreakWords)) {
    // One range tied to part of the year may mean closed the rest of it: unknown. Several seasonal
    // ranges that cover the whole year: keep only the hours common to all of them, which hold
    // whatever the visit date.
    if (distinct.size < 2 || !coversWholeYear(withoutBreakWords)) return null;
    open = Math.max(...opens.map((range) => range.open));
    close = Math.min(...opens.map((range) => range.close));
    if (close <= open) return null;
  } else {
    if (distinct.size !== 1) return null;
    ({ open, close } = opens[0]);
  }
  if (breaks.length === 0) return [{ open, close }];
  const [pause] = breaks;
  if (pause.open <= open || pause.close >= close) return null;
  return [{ open, close: pause.open }, { open: pause.close, close }];
}

function closedWeekdays(rawRestText) {
  if (!rawRestText || WEEKDAY_RANGE.test(rawRestText)) return null;
  // An opening exception that also sets a closing condition cannot be dropped.
  if ((rawRestText.match(OPENING_EXCEPTION) ?? []).some((clause) => CLOSING_CONDITION.test(clause))) return null;
  const withoutException = rawRestText.replace(OPENING_EXCEPTION, " ");
  const restText = withoutException.replace(YEARLY_CLOSING, " ");
  // Closing that is not a plain weekday list (partial, seasonal, holiday) comes before "no closing".
  if (PARTIAL_CLOSING.test(restText) || UNREADABLE_CLOSING.test(restText)) return null;
  const hasWeekday = /[월화수목금토일]\s*요일/.test(restText);
  if (NO_CLOSING.test(restText)) return hasWeekday ? null : [];
  const days = new Set();
  // "매주 월요일", "매주월요일", "월요일", "월, 화요일", "월·화 휴무". A weekday character must stand on
  // its own (not after a digit or inside another word, except right after "매주").
  const pattern = /(?<![0-9])(?:(?<=매주)|(?<![가-힣]))([월화수목금토일](?:\s*[,·/및]\s*[월화수목금토일])*)(?=\s*요일|\s*(?:휴무|휴관|정기)|\s*[,)]|\s*$)/g;
  for (const match of restText.matchAll(pattern)) {
    for (const char of match[1]) {
      const index = WEEKDAY_CHARS.indexOf(char);
      if (index >= 0) days.add(index);
    }
  }
  if (days.size > 0) return [...days].sort();
  // Only yearly closings: no weekday is closed, provided nothing else is left unread.
  const leftover = restText.replace(/휴관|휴무|휴일|정기|매주|및|당일/g, "").replace(/[\s\p{P}]/gu, "");
  return restText !== withoutException && leftover === "" ? [] : null;
}

export function hoursFromTourIntro(contentTypeId, item) {
  const fields = FIELDS[Number(contentTypeId)];
  if (!fields || !item) return { status: "unsupported" };
  const timeText = cleanText(item[fields[0]]);
  const restText = cleanText(item[fields[1]]);
  if (!timeText) return { status: "unknown", reason: "no time text" };
  const intervals = dailyIntervals(timeText, restText);
  if (!intervals) return { status: "unknown", reason: "time text" };
  // The time text may stand in for the closing field only when that field is empty.
  const closed = restText ? closedWeekdays(restText) : NO_CLOSING.test(timeText) || /매일/.test(timeText) ? [] : null;
  if (!closed) return { status: "unknown", reason: "closing days" };
  const week = Array.from({ length: 7 }, (_, day) => (closed.includes(day) ? [] : intervals.map((x) => ({ ...x }))));
  return { status: "ok", week };
}
