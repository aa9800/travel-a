import "./helpers/testEnv.js";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { installFakeDb } from "./helpers/fakeDb.js";
import { listen } from "./helpers/httpApp.js";

const { createApp } = await import("../src/app.js");
const { env } = await import("../src/config/env.js");
const { createUserSession } = await import("../src/modules/auth/session.store.js");

let server;
let cookie;
const logged = [];
const originalConsoleError = console.error;

before(async () => {
  console.error = (error) => logged.push(error);
  server = await listen(createApp());
  const session = await createUserSession({ id: 5, email: "o@example.com", nickname: "o", provider: "local", status: "active" });
  cookie = `${env.session.cookieName}=${session.id}`;
});

after(async () => {
  console.error = originalConsoleError;
  await server.close();
});

// A trip whose stop data breaks the scheduler: the request must fail, with nothing saved.
function installBrokenTrip() {
  return installFakeDb((sql) => {
    if (/FROM users/.test(sql)) return [[{ id: 5, email: "o@example.com", nickname: "o", provider: "local", status: "active" }]];
    if (/FROM trips/.test(sql)) return [[{ id: 99, days: 1, theme_json: {} }]];
    if (/FROM trip_days/.test(sql)) return [[{ id: 101, day_number: 1, date: "2026-12-14" }]];
    if (/FROM trip_stops ts/.test(sql)) {
      return [[{ id: 201, trip_day_id: 101, day_number: 1, place_id: 301, name: "A", lat: 37.5, lng: 127 }]];
    }
    if (/LEFT JOIN place_profiles/.test(sql)) throw new Error("forced scheduler input failure");
  });
}

async function post(path, body) {
  const response = await fetch(`${server.baseUrl}/api/trips/99/${path}`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

function transactionLog(calls) {
  return calls.map(({ sql }) => sql).filter((sql) => /^(BEGIN|ROLLBACK|COMMIT)$/.test(sql));
}

for (const [path, body] of [["optimize", {}], ["reorder", { dayNumber: 1, stopIds: ["201"] }]]) {
  test(`POST ${path}: a failing scheduler returns 500 without a fallback save`, async () => {
    const calls = installBrokenTrip();
    logged.length = 0;
    const { status, body: response } = await post(path, body);
    assert.equal(status, 500);
    assert.equal(response.message, "서버 오류가 발생했습니다.");
    assert.deepEqual(logged.map((error) => error?.message), ["forced scheduler input failure"]);
    assert.deepEqual(transactionLog(calls), ["BEGIN", "ROLLBACK"]);
    assert.ok(!calls.some(({ sql }) => /INSERT INTO trip_analyses|UPDATE trip_stops/.test(sql)));
  });
}

test("POST reorder: a duplicated stop list returns 409 before any transaction", async () => {
  const calls = installBrokenTrip();
  const { status, body } = await post("reorder", { dayNumber: 1, stopIds: ["201", "201"] });
  assert.equal(status, 409);
  assert.match(body.message, /장소 목록이 변경되었습니다/);
  assert.deepEqual(transactionLog(calls), []);
});
