// node --test score.test.mjs : evaluator cases with known answers (design, control 1).
import test from "node:test";
import assert from "node:assert/strict";
import { scoreTrip, isClosedVisit, mealOpportunities } from "./score.mjs";

const S = (id, o = {}) => ({ id, categoryKey: "attraction", stay: 60, hoursKnown: false, hours: [], mealFit: [], ...o });
const legConst = (min, km = 0) => () => ({ minutes: min, walkKm: km });
const T = (stops, o = {}) => ({ days: [{ weekday: 0 }], start: null, mode: "walk", stops, ...o });

test("closed visit and break time", () => {
  const s = S("a", { hoursKnown: true, hours: [{ weekday: 0, open: 660, close: 900 }, { weekday: 0, open: 1020, close: 1320 }] });
  assert.equal(isClosedVisit(s, 0, 700, 760), false);
  assert.equal(isClosedVisit(s, 0, 880, 940), true);   // runs into the break
  assert.equal(isClosedVisit(s, 1, 700, 760), true);   // no interval on Tuesday
});
test("past-midnight interval from the previous weekday", () => {
  const s = S("a", { hoursKnown: true, hours: [{ weekday: 0, open: 1080, close: 1560 }] });
  assert.equal(isClosedVisit(s, 0, 1440, 1500), false); // 24:00-25:00 Monday night
  assert.equal(isClosedVisit(s, 0, 1530, 1590), true);
});
test("unknown hours are always open", () => assert.equal(isClosedVisit(S("a"), 3, 0, 2000), false));
test("wait within 60 min, not beyond", () => {
  const open11 = S("a", { hoursKnown: true, hours: [{ weekday: 0, open: 660, close: 1200 }] });
  assert.equal(scoreTrip(T([open11]), [["a"]], [], legConst(0)).m1Closed, 0);         // 10:00 -> waits to 11:00
  const open1130 = S("a", { hoursKnown: true, hours: [{ weekday: 0, open: 690, close: 1200 }] });
  assert.equal(scoreTrip(T([open1130]), [["a"]], [], legConst(0)).m1Closed, 1);       // 90 min: no wait
});
test("lunch hit at both window ends; closed meal and bar-only do not count", () => {
  const r = (stay0) => scoreTrip(T([S("x", { stay: stay0 }), S("r", { categoryKey: "restaurant", mealFit: ["lunch"] })]), [["x", "r"]], [], legConst(0));
  assert.equal(r(90).m2Hits, 1);   // 11:30
  assert.equal(r(210).m2Hits, 1);  // 13:30
  assert.equal(r(211).m2Hits, 0);
  const closed = S("r", { categoryKey: "restaurant", mealFit: ["lunch"], hoursKnown: true, hours: [{ weekday: 0, open: 1020, close: 1300 }] });
  assert.equal(scoreTrip(T([S("x", { stay: 120 }), closed]), [["x", "r"]], [], legConst(0)).m2Hits, 0);
  const bar = S("b", { categoryKey: "restaurant", mealFit: ["bar"] });
  assert.equal(mealOpportunities(T([bar])), 0);
});
test("opportunities from input matching: one place fit for both meals counts once", () => {
  const both = S("r", { categoryKey: "restaurant", mealFit: ["lunch", "dinner"] });
  assert.equal(mealOpportunities(T([both], { days: [{ weekday: 0 }, { weekday: 1 }] })), 1);
});
test("overtime and bad days", () => {
  const t = T([S("a", { stay: 700 })]);
  const s = scoreTrip(t, [["a"]], [], legConst(0));
  assert.equal(s.m5Overtime, 40); assert.equal(s.m5BadDays, 1);
});
test("walk-over day at exactly the cap does not count", () => {
  const t = T([S("a"), S("b")], { mode: "transit" });
  assert.equal(scoreTrip(t, [["a", "b"]], [], legConst(10, 5.0)).m4WalkOverDays, 0);
  assert.equal(scoreTrip(t, [["a", "b"]], [], legConst(10, 5.01)).m4WalkOverDays, 1);
});
test("empty day keeps the anchor; no start point means no first leg", () => {
  const legs = []; const leg = (f, to) => { legs.push(`${f}>${to}`); return { minutes: 10, walkKm: 0 }; };
  const t = T([S("a"), S("b")], { days: [{ weekday: 0 }, { weekday: 1 }, { weekday: 2 }] });
  const s = scoreTrip(t, [["a"], [], ["b"]], [], leg);
  assert.deepEqual(legs, ["a>b"]); assert.equal(s.m3Travel, 10);
});
test("validity: partition of input ids", () => {
  const t = T([S("a"), S("b")]);
  assert.equal(scoreTrip(t, [["a"]], ["b"], legConst(0)).valid, true);
  assert.equal(scoreTrip(t, [["a"]], [], legConst(0)).valid, false);
  assert.equal(scoreTrip(t, [["a", "a"]], ["b"], legConst(0)).valid, false);
});
test("meal wait: a restaurant reached up to 90 min early waits for the window", () => {
  const r = (stay0) => scoreTrip(T([S("x", { stay: stay0 }), S("r", { categoryKey: "restaurant", mealFit: ["dinner"] })]), [["x", "r"]], [], legConst(0));
  assert.equal(r(360).m2Hits, 1);  // 16:00 -> waits to 17:30
  assert.equal(r(359).m2Hits, 0);  // 15:59: 91 min early, no wait, no hit
});
