import assert from "node:assert/strict";
import test from "node:test";
import { hoursFromTourIntro } from "../lib/tourHours.mjs";

const all = (open, close) => Array.from({ length: 7 }, () => [{ open, close }]);

test("one range with a closing weekday", () => {
  const r = hoursFromTourIntro("12", { usetime: "09:00~18:00 (입장마감 17:00)", restdate: "매주 월요일" });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.week, [[], ...all(540, 1080).slice(1)]);
});

test("restaurant with a break time and no closing day", () => {
  const r = hoursFromTourIntro("39", { opentimefood: "11:30~22:00<br>브레이크타임 15:00~17:00", restdatefood: "연중무휴" });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.week, Array.from({ length: 7 }, () => [{ open: 690, close: 900 }, { open: 1020, close: 1320 }]));
});

test("past midnight and 24 hours", () => {
  assert.deepEqual(hoursFromTourIntro("39", { opentimefood: "18:00~02:00", restdatefood: "일요일" }).week[0], [{ open: 1080, close: 1560 }]);
  assert.deepEqual(hoursFromTourIntro("38", { opentime: "24시간 영업", restdateshopping: "없음" }).week[3], [{ open: 0, close: 1440 }]);
});

test("several closing weekdays in one list", () => {
  const r = hoursFromTourIntro("14", { usetimeculture: "10:00-19:00", restdateculture: "월, 화요일 휴관" });
  assert.deepEqual(r.week.map((d) => d.length), [0, 0, 1, 1, 1, 1, 1]);
});

test("unknown when the text is seasonal, partial or missing", () => {
  const seasonal = hoursFromTourIntro("12", { usetime: "하절기 09:00~18:00 / 동절기 09:00~17:00", restdate: "월요일" });
  // Contract: seasonal ranges keep only the hours common to all seasons.
  assert.deepEqual(seasonal.week, [[], ...Array.from({ length: 6 }, () => [{ open: 540, close: 1020 }])]);
  const ordinal = hoursFromTourIntro("39", { opentimefood: "11:00~21:00", restdatefood: "매월 둘째, 넷째 월요일" });
  assert.equal(ordinal.status, "unknown");
  assert.equal(hoursFromTourIntro("12", { usetime: "09:00~18:00", restdate: "" }).status, "unknown");
  assert.equal(hoursFromTourIntro("32", { checkintime: "15:00" }).status, "unsupported");
});

test("weekday and weekend ranges that differ are not guessed", () => {
  const r = hoursFromTourIntro("39", { opentimefood: "평일 11:00~21:00, 주말 10:00~22:00", restdatefood: "연중무휴" });
  assert.equal(r.status, "unknown");
});

test("dates and words containing weekday characters are not read as closing weekdays", () => {
  const dated = hoursFromTourIntro("12", { usetime: "09:00~18:00", restdate: "1월 1일 휴무" });
  // Contract: a once-a-year closing date does not close any weekday.
  assert.deepEqual(dated.week.map((d) => d.length), [1, 1, 1, 1, 1, 1, 1]);
  const attached = hoursFromTourIntro("12", { usetime: "09:00~18:00", restdate: "매주월요일 휴관" });
  assert.deepEqual(attached.week.map((d) => d.length), [0, 1, 1, 1, 1, 1, 1]);
  const word = hoursFromTourIntro("39", { opentimefood: "10:00~20:00", restdatefood: "일요일 휴무 (단체 예약시 영업)" });
  assert.deepEqual(word.week.map((d) => d.length), [1, 1, 1, 1, 1, 1, 0]);
});

test("client encodes a decoded key once, keeps an encoded key and stops at the call budget", async () => {
  const { createTourClient, QuotaReached } = await import("../import-tourapi.mjs");
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return { status: 200, text: async () => JSON.stringify({ response: { header: { resultCode: "0000" }, body: { items: { item: [{ a: 1 }] } } } }) }; };
  const unique = `t${Date.now()}`;
  const decoded = createTourClient("a+b/c==", { maxCalls: 1, fetchImpl });
  assert.deepEqual(await decoded.call("op", {}, `tour/test_${unique}_1.json`), [{ a: 1 }]);
  assert.match(urls[0], /serviceKey=a%2Bb%2Fc%3D%3D&/);
  await assert.rejects(decoded.call("op", {}, `tour/test_${unique}_2.json`), QuotaReached);
  const encoded = createTourClient("a%2Bb", { maxCalls: 5, fetchImpl });
  await encoded.call("op", {}, `tour/test_${unique}_3.json`);
  assert.match(urls[1], /serviceKey=a%2Bb&/);
  // cached: no new request
  await encoded.call("op", {}, `tour/test_${unique}_3.json`);
  assert.equal(urls.length, 2);
});

test("an error response is reported without the request URL", async () => {
  const { createTourClient } = await import("../import-tourapi.mjs");
  const client = createTourClient("SECRETKEY", { maxCalls: 5, fetchImpl: async () => ({ status: 403, text: async () => "<OpenAPI_ServiceResponse>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</OpenAPI_ServiceResponse>" }) });
  await assert.rejects(client.call("op", {}, `tour/test_err_${Date.now()}.json`), (error) => !error.message.includes("SECRETKEY") && /HTTP 403/.test(error.message));
});

test("always-open places, 매일 with no closing text, and the common hours of several seasons", () => {
  assert.deepEqual(hoursFromTourIntro("12", { usetime: "상시 개방", restdate: "연중무휴" }).week[0], [{ open: 0, close: 1440 }]);
  assert.equal(hoursFromTourIntro("12", { usetime: "상시 개방", restdate: "" }).status, "unknown");
  const daily = hoursFromTourIntro("39", { opentimefood: "매일 09:00~21:00 (라스트오더 20:30)", restdatefood: "" });
  assert.deepEqual(daily.week.map((d) => d.length), [1, 1, 1, 1, 1, 1, 1]);
  const seasons = hoursFromTourIntro("12", { usetime: "- 하절기 09:00~22:00- 동절기 09:00~21:00", restdate: "연중무휴" });
  assert.deepEqual(seasons.week[0], [{ open: 540, close: 1260 }]);
  const months = hoursFromTourIntro("12", { usetime: "[5월~10월]- 5:00~23:00[11월~4월]- 5:30~22:30※ 기상상황에 따라 변경될 수 있음", restdate: "연중무휴" });
  assert.deepEqual(months.week[6], [{ open: 330, close: 1350 }]);
  assert.equal(hoursFromTourIntro("12", { usetime: "매년 6월~9월 09:00~18:00", restdate: "연중무휴" }).status, "unknown");
});

test("준비시간 is a break, yearly holidays do not close a weekday, and a weekday in the time text is not guessed", () => {
  const prep = hoursFromTourIntro("39", { opentimefood: "- 11:00~22:00 - 준비시간 15:00~17:00 - 점심 마지막 주문 14:00", restdatefood: "연중무휴" });
  assert.deepEqual(prep.week[0], [{ open: 660, close: 900 }, { open: 1020, close: 1320 }]);
  const yearly = hoursFromTourIntro("14", { usetimeculture: "09:00~18:00", restdateculture: "1월 1일 / 설·추석 당일" });
  assert.deepEqual(yearly.week.map((d) => d.length), [1, 1, 1, 1, 1, 1, 1]);
  const mondayExcept = hoursFromTourIntro("12", { usetime: "09:00~19:00", restdate: "매주 월요일 (단, 월요일이 공휴일인 경우 정상 개장)" });
  assert.deepEqual(mondayExcept.week.map((d) => d.length), [0, 1, 1, 1, 1, 1, 1]);
  const opensOnHoliday = hoursFromTourIntro("12", { usetime: "09:00~21:00", restdate: "매주 월요일※ 단, 정기휴일이 공휴일 및 대체공휴일과 겹칠 경우에는 개방" });
  assert.deepEqual(opensOnHoliday.week.map((d) => d.length), [0, 1, 1, 1, 1, 1, 1]);
  const withDates = hoursFromTourIntro("14", { usetimeculture: "10:00~18:00", restdateculture: "월요일, 1월 1일, 설 당일, 추석 당일" });
  assert.deepEqual(withDates.week.map((d) => d.length), [0, 1, 1, 1, 1, 1, 1]);
  assert.equal(hoursFromTourIntro("14", { usetimeculture: "09:00~18:00 (수요일 야간 개장)", restdateculture: "연중무휴" }).status, "unknown");
  assert.equal(hoursFromTourIntro("39", { opentimefood: "10:00~20:30", restdatefood: "매월 마지막 주 월요일" }).status, "unknown");
});
