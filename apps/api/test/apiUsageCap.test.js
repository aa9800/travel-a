import "./helpers/testEnv.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { env } from "../src/config/env.js";
import { getDbPool } from "../src/database/mysql.js";
import { getRedisClient } from "../src/database/redis.js";
import {
  API_USAGE_CAP_SPECS,
  consumeApiDailyQuota,
  createApiUsageCap,
  getDailyCap,
  getPacificDateKey,
  resetApiUsageCapState,
} from "../src/lib/apiUsageCap.js";
import { aiLabRuntime, analyzeYoutubeVideo } from "../src/modules/ai-lab/aiLab.service.js";
import { optimizeTripRoute } from "../src/modules/trips/realisticPipeline.js";
import { installFakeDb } from "./helpers/fakeDb.js";
import { loadEnv } from "./helpers/loadEnv.js";

function createFakeEvalRedis(store = new Map(), expirations = new Map()) {
  const evalCalls = [];
  return {
    evalCalls,
    async eval(script, options) {
      evalCalls.push({ script, options });
      const key = options?.keys?.[0];
      const limit = Number(options?.arguments?.[0]);
      const ttl = Number(options?.arguments?.[1]);
      assert.equal(typeof script, "string", "Lua script must be a string");
      assert.ok(key, "eval must pass keys: [key]");
      assert.ok(Number.isFinite(limit), "eval must pass numeric limit in arguments[0]");
      assert.ok(Number.isFinite(ttl), "eval must pass numeric ttl in arguments[1]");

      const current = store.get(key) ?? 0;
      if (current >= limit) {
        if (current > 0 && !expirations.has(key)) {
          expirations.set(key, ttl);
        }
        return [0, current];
      }

      const next = current + 1;
      store.set(key, next);
      if (!expirations.has(key)) {
        expirations.set(key, ttl);
      }
      return [1, next];
    },
  };
}

function captureDbPoolMethods() {
  const pool = getDbPool();
  const origExecute = pool.execute;
  const origQuery = pool.query;
  const origGetConnection = pool.getConnection;
  return () => {
    pool.execute = origExecute;
    pool.query = origQuery;
    pool.getConnection = origGetConnection;
  };
}

test("apiUsageCap: defaults stay within monthly free limit / 31 and env overrides cannot raise above ceiling", async () => {
  assert.equal(getDailyCap("places", undefined), 150);
  assert.equal(getDailyCap("geocoding", undefined), 300);
  assert.equal(getDailyCap("routes", undefined), 150);
  assert.equal(getDailyCap("gemini", undefined), 200);

  for (const [service, spec] of Object.entries(API_USAGE_CAP_SPECS)) {
    const ceiling = Math.floor(spec.monthlyFreeLimit / 31);
    assert.equal("envVar" in spec, false, `${service} spec must not carry unused envVar field`);
    assert.ok(
      spec.defaultDailyCap <= ceiling,
      `${service} default (${spec.defaultDailyCap}) must not exceed floor(monthlyFreeLimit/31) (${ceiling})`,
    );
    assert.equal(
      getDailyCap(service, "999999"),
      ceiling,
      `${service} cap raised via env must be clamped to ${ceiling}`,
    );
  }

  assert.equal(getDailyCap("places", "50"), 50);
  assert.equal(getDailyCap("places", "12.9"), 12);
  assert.equal(getDailyCap("places", "0.9"), 0);
  assert.equal(getDailyCap("geocoding", "0"), 0);
  assert.equal(getDailyCap("routes", "-10"), 0);
  assert.equal(getDailyCap("gemini", "not-a-number"), 200);
  assert.equal(getDailyCap("places", "   "), 150);

  const loaded = await loadEnv({
    API_DAILY_CAP_PLACES: "999",
    API_DAILY_CAP_GEOCODING: "120",
    API_DAILY_CAP_ROUTES: "999",
    API_DAILY_CAP_GEMINI: "999",
  });
  assert.equal(getDailyCap("places", loaded.apiDailyCap.places), Math.floor(5000 / 31));
  assert.equal(getDailyCap("geocoding", loaded.apiDailyCap.geocoding), 120);
  assert.equal(getDailyCap("routes", loaded.apiDailyCap.routes), Math.floor(5000 / 31));
  assert.equal(getDailyCap("gemini", loaded.apiDailyCap.gemini), 200);
});

test("apiUsageCap: resets at US Pacific midnight across PST and PDT boundaries", async () => {
  // PST (UTC-8): 2026-01-15T07:59:59Z is 2026-01-14 23:59:59 PST; 08:00:00Z is 2026-01-15 00:00:00 PST.
  assert.equal(getPacificDateKey(new Date("2026-01-15T07:59:59Z")), "2026-01-14");
  assert.equal(getPacificDateKey(new Date("2026-01-15T08:00:00Z")), "2026-01-15");

  // PDT (UTC-7): 2026-07-15T06:59:59Z is 2026-07-14 23:59:59 PDT; 07:00:00Z is 2026-07-15 00:00:00 PDT.
  assert.equal(getPacificDateKey(new Date("2026-07-15T06:59:59Z")), "2026-07-14");
  assert.equal(getPacificDateKey(new Date("2026-07-15T07:00:00Z")), "2026-07-15");

  let currentTime = new Date("2026-01-15T07:59:59Z");
  const cap = createApiUsageCap({
    now: () => currentTime,
    getCap: () => 1,
    isRedisEnabled: () => false,
  });

  const first = await cap.consume("places");
  assert.equal(first.allowed, true);
  assert.equal(first.dateKey, "2026-01-14");

  const blocked = await cap.consume("places");
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.dateKey, "2026-01-14");

  currentTime = new Date("2026-01-15T08:00:00Z");
  const afterMidnight = await cap.consume("places");
  assert.equal(afterMidnight.allowed, true);
  assert.equal(afterMidnight.dateKey, "2026-01-15");
});

test("apiUsageCap: counts in process memory when REDIS_URL is not configured and blocks at cap", async () => {
  const cap = createApiUsageCap({
    now: () => new Date("2026-03-01T18:00:00Z"),
    getCap: () => 2,
    isRedisEnabled: () => false,
  });

  const r1 = await cap.consume("routes");
  const r2 = await cap.consume("routes");
  const r3 = await cap.consume("routes");

  assert.equal(r1.allowed, true);
  assert.equal(r1.backend, "memory");
  assert.equal(r1.count, 1);

  assert.equal(r2.allowed, true);
  assert.equal(r2.count, 2);

  assert.equal(r3.allowed, false);
  assert.equal(r3.backend, "memory");
});

test("apiUsageCap: uses atomic Redis Lua EVAL without over-incrementing and sets exact 48h TTL", async () => {
  const store = new Map();
  const expirations = new Map();
  const fakeRedis = createFakeEvalRedis(store, expirations);

  const cap = createApiUsageCap({
    now: () => new Date("2026-03-01T18:00:00Z"),
    getCap: () => 2,
    isRedisEnabled: () => true,
    getRedisClient: async () => fakeRedis,
  });

  const r1 = await cap.consume("geocoding");
  const r2 = await cap.consume("geocoding");
  const r3 = await cap.consume("geocoding");

  assert.equal(r1.allowed, true);
  assert.equal(r1.backend, "redis");
  assert.equal(r1.count, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.count, 2);
  assert.equal(r3.allowed, false);
  assert.equal(r3.backend, "redis");
  assert.equal(r3.count, 2);

  const key = "api_usage_cap:geocoding:2026-03-01";
  assert.equal(store.get(key), 2);
  assert.equal(expirations.get(key), 172800, "Redis key must have exact 48h (172800s) expiration set");
  assert.equal(fakeRedis.evalCalls.length, 3);
  assert.match(fakeRedis.evalCalls[0].script, /TTL/i);
  assert.match(fakeRedis.evalCalls[0].script, /EXPIRE/i);
});

test("apiUsageCap: Redis Lua EVAL repairs missing TTL on a pre-existing key", async () => {
  const key = "api_usage_cap:places:2026-03-01";
  const store = new Map([[key, 1]]);
  const expirations = new Map(); // Simulates a key left without TTL after an interrupted INCR.
  const fakeRedis = createFakeEvalRedis(store, expirations);

  const cap = createApiUsageCap({
    now: () => new Date("2026-03-01T18:00:00Z"),
    getCap: () => 2,
    isRedisEnabled: () => true,
    getRedisClient: async () => fakeRedis,
  });

  const r = await cap.consume("places");
  assert.equal(r.allowed, true);
  assert.equal(r.backend, "redis");
  assert.equal(r.count, 2);
  assert.equal(expirations.get(key), 172800);
});

test("apiUsageCap: falls back to memory on getRedisClient reject and eval reject and enforces cap", async () => {
  const capConnectFail = createApiUsageCap({
    now: () => new Date("2026-03-01T18:00:00Z"),
    getCap: () => 1,
    isRedisEnabled: () => true,
    getRedisClient: async () => {
      throw new Error("ECONNREFUSED");
    },
  });

  const c1 = await capConnectFail.consume("places");
  const c2 = await capConnectFail.consume("places");
  assert.equal(c1.allowed, true);
  assert.equal(c1.backend, "memory");
  assert.equal(c1.count, 1);
  assert.equal(c2.allowed, false);
  assert.equal(c2.backend, "memory");
  assert.equal(c2.count, 1);

  let evalCalled = false;
  const capEvalFail = createApiUsageCap({
    now: () => new Date("2026-03-01T18:00:00Z"),
    getCap: () => 1,
    isRedisEnabled: () => true,
    getRedisClient: async () => ({
      async eval() {
        evalCalled = true;
        throw new Error("NOSCRIPT / Redis command failed");
      },
    }),
  });

  const e1 = await capEvalFail.consume("routes");
  const e2 = await capEvalFail.consume("routes");
  assert.equal(evalCalled, true);
  assert.equal(e1.allowed, true);
  assert.equal(e1.backend, "memory");
  assert.equal(e1.count, 1);
  assert.equal(e2.allowed, false);
  assert.equal(e2.backend, "memory");
  assert.equal(e2.count, 1);
});

test("apiUsageCap: keeps high-water mark in memory after Redis succeeds so mid-day outage does not reset to 0", async () => {
  const store = new Map();
  const expirations = new Map();
  const fakeRedis = createFakeEvalRedis(store, expirations);
  let redisDown = false;

  const cap = createApiUsageCap({
    now: () => new Date("2026-03-01T18:00:00Z"),
    getCap: () => 2,
    isRedisEnabled: () => true,
    getRedisClient: async () => {
      if (redisDown) {
        throw new Error("Redis connection lost");
      }
      return fakeRedis;
    },
  });

  const r1 = await cap.consume("gemini");
  assert.equal(r1.allowed, true);
  assert.equal(r1.backend, "redis");
  assert.equal(r1.count, 1);

  // Redis goes down mid-day: memory must resume from high-water mark 1, not 0.
  redisDown = true;
  const r2 = await cap.consume("gemini");
  assert.equal(r2.allowed, true);
  assert.equal(r2.backend, "memory");
  assert.equal(r2.count, 2);

  const r3 = await cap.consume("gemini");
  assert.equal(r3.allowed, false);
  assert.equal(r3.backend, "memory");
  assert.equal(r3.count, 2);
});

test("apiUsageCap: recomputes Pacific dateKey on Redis fallback across midnight and preserves newer memory keys", async () => {
  // Part A: Request starts just before midnight, Redis fails after midnight -> fallback uses new dateKey.
  let currentTime = new Date("2026-01-15T07:59:59Z"); // 2026-01-14 23:59:59 PST
  const cap = createApiUsageCap({
    now: () => currentTime,
    getCap: () => 1,
    isRedisEnabled: () => true,
    getRedisClient: async () => ({
      async eval() {
        currentTime = new Date("2026-01-15T08:00:01Z"); // 2026-01-15 00:00:01 PST
        throw new Error("timeout across midnight");
      },
    }),
  });

  const fallback = await cap.consume("places");
  assert.equal(fallback.backend, "memory");
  assert.equal(fallback.allowed, true);
  assert.equal(fallback.dateKey, "2026-01-15");

  // Part B: An older-dated call must not prune a newer date key in memory.
  let clock = new Date("2026-01-15T08:00:05Z"); // 2026-01-15 PST
  const capPrune = createApiUsageCap({
    now: () => clock,
    getCap: () => 1,
    isRedisEnabled: () => false,
  });

  const newDayFirst = await capPrune.consume("places");
  assert.equal(newDayFirst.allowed, true);
  assert.equal(newDayFirst.dateKey, "2026-01-15");

  // Simulate an out-of-order / slightly earlier clock reading (2026-01-14).
  clock = new Date("2026-01-15T07:59:59Z");
  await capPrune.consume("places");

  // Returning to 2026-01-15 must still remember the earlier usage and block.
  clock = new Date("2026-01-15T08:00:10Z");
  const newDaySecond = await capPrune.consume("places");
  assert.equal(newDaySecond.allowed, false);
  assert.equal(newDaySecond.dateKey, "2026-01-15");
});

test("apiUsageCap: times out slow Redis calls and falls back to memory", async () => {
  const cap = createApiUsageCap({
    now: () => new Date("2026-03-01T18:00:00Z"),
    getCap: () => 2,
    isRedisEnabled: () => true,
    redisTimeoutMs: 20,
    getRedisClient: async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
      return {
        async eval() {
          return [1, 1];
        },
      };
    },
  });

  const startedAt = Date.now();
  const result = await cap.consume("places");
  const elapsedMs = Date.now() - startedAt;

  assert.equal(result.backend, "memory");
  assert.equal(result.allowed, true);
  assert.equal(result.count, 1);
  assert.ok(elapsedMs < 100, `expected timeout fallback quickly, took ${elapsedMs}ms`);
});

test("redis client registers an error listener so connection errors do not crash the process", () => {
  const client = getRedisClient();
  assert.ok(client.listenerCount("error") >= 1, "redis client must have an error event listener");
  assert.doesNotThrow(() => {
    client.emit("error", new Error("simulated redis socket error"));
  });
});

test("testEnv clears ambient REDIS_URL and API_DAILY_CAP_* from process.env", () => {
  const output = execFileSync(
    process.execPath,
    [
      "-e",
      `import("./test/helpers/testEnv.js").then(() => {
        console.log(JSON.stringify({
          REDIS_URL: process.env.REDIS_URL ?? null,
          API_DAILY_CAP_PLACES: process.env.API_DAILY_CAP_PLACES ?? null,
          API_DAILY_CAP_GEOCODING: process.env.API_DAILY_CAP_GEOCODING ?? null,
          API_DAILY_CAP_ROUTES: process.env.API_DAILY_CAP_ROUTES ?? null,
          API_DAILY_CAP_GEMINI: process.env.API_DAILY_CAP_GEMINI ?? null,
        }));
      });`,
    ],
    {
      cwd: new URL("..", import.meta.url),
      env: {
        ...process.env,
        REDIS_URL: "redis://should-be-cleared:6379",
        API_DAILY_CAP_PLACES: "0",
        API_DAILY_CAP_GEOCODING: "0",
        API_DAILY_CAP_ROUTES: "0",
        API_DAILY_CAP_GEMINI: "0",
      },
      encoding: "utf8",
    },
  );
  const parsed = JSON.parse(output.trim());
  assert.deepEqual(parsed, {
    REDIS_URL: null,
    API_DAILY_CAP_PLACES: null,
    API_DAILY_CAP_GEOCODING: null,
    API_DAILY_CAP_ROUTES: null,
    API_DAILY_CAP_GEMINI: null,
  });
});

test("apiUsageCap integration: Gemini, Places, and Geocoding go through common cap, count failed HTTP calls, and skip fetch when capped", async (t) => {
  const origFetch = globalThis.fetch;
  const origExecFile = aiLabRuntime.execFile;
  const origGeminiKey = env.gemini.apiKey;
  const origGoogleKey = env.googleMaps.serverApiKey;
  const origKakaoKey = env.kakao.restApiKey;
  const origCaps = { ...env.apiDailyCap };
  const origRedisConfigured = env.redis.configured;
  const restoreDbPool = captureDbPoolMethods();

  t.after(() => {
    globalThis.fetch = origFetch;
    aiLabRuntime.execFile = origExecFile;
    env.gemini.apiKey = origGeminiKey;
    env.googleMaps.serverApiKey = origGoogleKey;
    env.kakao.restApiKey = origKakaoKey;
    env.apiDailyCap = origCaps;
    env.redis.configured = origRedisConfigured;
    restoreDbPool();
    resetApiUsageCapState();
  });

  resetApiUsageCapState();
  env.redis.configured = false;
  env.gemini.apiKey = "fake-gemini-key";
  env.googleMaps.serverApiKey = "fake-google-key";
  env.kakao.restApiKey = "";
  env.apiDailyCap = {
    places: "1",
    geocoding: "1",
    routes: "1",
    gemini: "1",
  };

  aiLabRuntime.execFile = async () => ({
    stdout: JSON.stringify({
      id: "dQw4w9WgXcQ",
      title: "Tokyo Guide",
      chapters: [{ title: "01. Tokyo Tower" }, { title: "02. Shibuya Park" }],
      subtitles: { en: [{ ext: "json3", url: "https://subs.example/en.json3" }] },
    }),
  });

  const calls = { gemini: 0, places: 0, geocoding: 0 };
  globalThis.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr === "https://subs.example/en.json3") {
      return {
        ok: true,
        json: async () => ({
          events: [{ segs: [{ utf8: "We visited Tokyo Tower and Shibuya Park." }] }],
        }),
      };
    }
    if (urlStr.includes("generativelanguage.googleapis.com")) {
      calls.gemini += 1;
      // HTTP 500 error must still count as 1 usage.
      return { ok: false, status: 500, json: async () => ({}) };
    }
    if (urlStr.includes("places.googleapis.com")) {
      calls.places += 1;
      // HTTP 500 error must still count as 1 usage.
      return { ok: false, status: 500, json: async () => ({}) };
    }
    if (urlStr.includes("maps.googleapis.com/maps/api/geocode")) {
      calls.geocoding += 1;
      // HTTP 500 error must still count as 1 usage.
      return { ok: false, status: 500, json: async () => ({}) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  installFakeDb((sql) => {
    if (/SELECT COALESCE\(MAX\(id\), 0\) \+ 1 AS nextId FROM video_extractions/.test(sql)) {
      return [[{ nextId: 501 }]];
    }
    return [[]];
  });

  const firstRun = await analyzeYoutubeVideo({
    userId: 42,
    youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    travelRegion: "japan",
  });

  // 2 candidates exist, but cap=1 for places & geocoding means at most 1 fetch each,
  // and failed HTTP 500 counted toward the cap.
  assert.equal(calls.gemini, 1);
  assert.equal(calls.places, 1);
  assert.equal(calls.geocoding, 1);
  assert.deepEqual(
    firstRun.extraction.places.map((p) => p.name),
    ["Tokyo Tower", "Shibuya Park"],
    "falls back to expected heuristic candidates",
  );
  assert.ok(firstRun.extraction.places.every((p) => p.locationStatus === "unverified"));

  // Second run: all caps (1) already exhausted -> zero external paid API fetches,
  // and extracted candidates remain unverified.
  const secondRun = await analyzeYoutubeVideo({
    userId: 42,
    youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    travelRegion: "japan",
  });

  assert.equal(calls.gemini, 1, "Gemini must not be fetched after daily cap is reached");
  assert.equal(calls.places, 1, "Places must not be fetched after daily cap is reached");
  assert.equal(calls.geocoding, 1, "Geocoding must not be fetched after daily cap is reached");
  assert.deepEqual(
    secondRun.extraction.places.map((p) => p.name),
    ["Tokyo Tower", "Shibuya Park"],
    "capped run still returns expected heuristic candidates",
  );
  assert.ok(
    secondRun.extraction.places.every((p) => p.locationStatus === "unverified"),
    "capped run must leave candidates unverified",
  );
});

test("apiUsageCap integration: rejected fetch calls still count as 1 usage toward cap", async (t) => {
  const origFetch = globalThis.fetch;
  const origExecFile = aiLabRuntime.execFile;
  const origGeminiKey = env.gemini.apiKey;
  const origGoogleKey = env.googleMaps.serverApiKey;
  const origKakaoKey = env.kakao.restApiKey;
  const origCaps = { ...env.apiDailyCap };
  const origRedisConfigured = env.redis.configured;
  const restoreDbPool = captureDbPoolMethods();

  t.after(() => {
    globalThis.fetch = origFetch;
    aiLabRuntime.execFile = origExecFile;
    env.gemini.apiKey = origGeminiKey;
    env.googleMaps.serverApiKey = origGoogleKey;
    env.kakao.restApiKey = origKakaoKey;
    env.apiDailyCap = origCaps;
    env.redis.configured = origRedisConfigured;
    restoreDbPool();
    resetApiUsageCapState();
  });

  resetApiUsageCapState();
  env.redis.configured = false;
  env.gemini.apiKey = "fake-gemini-key";
  env.googleMaps.serverApiKey = "fake-google-key";
  env.kakao.restApiKey = "";
  env.apiDailyCap = {
    places: "1",
    geocoding: "1",
    routes: "1",
    gemini: "1",
  };

  aiLabRuntime.execFile = async () => ({
    stdout: JSON.stringify({
      id: "dQw4w9WgXcQ",
      title: "Tokyo Guide",
      chapters: [{ title: "01. Tokyo Tower" }, { title: "02. Shibuya Park" }],
      subtitles: { en: [{ ext: "json3", url: "https://subs.example/en.json3" }] },
    }),
  });

  const calls = { gemini: 0, places: 0, geocoding: 0, routes: 0 };
  globalThis.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr === "https://subs.example/en.json3") {
      return {
        ok: true,
        json: async () => ({
          events: [{ segs: [{ utf8: "We visited Tokyo Tower and Shibuya Park." }] }],
        }),
      };
    }
    if (urlStr.includes("generativelanguage.googleapis.com")) {
      calls.gemini += 1;
      throw new Error("network reset (gemini)");
    }
    if (urlStr.includes("places.googleapis.com")) {
      calls.places += 1;
      throw new Error("network reset (places)");
    }
    if (urlStr.includes("maps.googleapis.com/maps/api/geocode")) {
      calls.geocoding += 1;
      throw new Error("network reset (geocoding)");
    }
    if (urlStr.includes("routes.googleapis.com")) {
      calls.routes += 1;
      throw new Error("network reset (routes)");
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  installFakeDb((sql) => {
    if (/SELECT COALESCE\(MAX\(id\), 0\) \+ 1 AS nextId FROM video_extractions/.test(sql)) {
      return [[{ nextId: 502 }]];
    }
    if (/SELECT id, days, theme_json/.test(sql)) {
      return [[{
        id: 901,
        days: 1,
        theme_json: JSON.stringify({
          travelRegion: "japan",
          startPoint: { name: "Hotel", lat: 35.68, lng: 139.76 },
        }),
      }]];
    }
    if (/FROM trip_days/.test(sql)) {
      return [[{ id: 92, day_number: 1, date: "2026-12-14" }]];
    }
    if (/FROM trip_stops ts/.test(sql)) {
      return [[
        {
          id: 911,
          trip_day_id: 92,
          day_number: 1,
          arrival_time: "09:00:00",
          leave_time: "10:00:00",
          stay_minutes: 60,
          transport_type: "car",
          category_key: "view",
          category_label: "view",
          is_forked: 0,
          name: "Tokyo Tower",
          address: "Tokyo",
          lat: 35.6586,
          lng: 139.7454,
        },
        {
          id: 912,
          trip_day_id: 92,
          day_number: 1,
          arrival_time: "11:00:00",
          leave_time: "12:00:00",
          stay_minutes: 60,
          transport_type: "car",
          category_key: "view",
          category_label: "view",
          is_forked: 0,
          name: "Sensoji",
          address: "Tokyo",
          lat: 35.7148,
          lng: 139.7967,
        },
      ]];
    }
    return [[]];
  });

  // 1st run: Gemini fetch rejects and throws out of analyzeYoutubeVideo,
  // while still consuming 1 Gemini quota.
  await assert.rejects(
    () =>
      analyzeYoutubeVideo({
        userId: 42,
        youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        travelRegion: "japan",
      }),
    /network reset \(gemini\)/,
  );
  assert.equal(calls.gemini, 1);

  // 2nd run: Gemini cap (1) is exhausted so Gemini is skipped; Places fetch rejects once
  // (caught per-candidate) and consumes 1 Places quota.
  const secondRun = await analyzeYoutubeVideo({
    userId: 42,
    youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    travelRegion: "japan",
  });
  assert.equal(calls.gemini, 1);
  assert.equal(calls.places, 1);
  assert.equal(calls.geocoding, 1);
  assert.deepEqual(
    secondRun.extraction.places.map((p) => p.name),
    ["Tokyo Tower", "Shibuya Park"],
  );
  assert.ok(secondRun.extraction.places.every((p) => p.locationStatus === "unverified"));

  // 3rd run: Gemini, Places, and Geocoding caps (1 each) are all exhausted -> 0 additional fetches.
  await analyzeYoutubeVideo({
    userId: 42,
    youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    travelRegion: "japan",
  });
  assert.equal(calls.gemini, 1);
  assert.equal(calls.places, 1);
  assert.equal(calls.geocoding, 1);

  // Routes: rejected fetch is caught internally, falls back to heuristic, and still consumes 1 quota.
  const ok = await optimizeTripRoute(1, 901);
  assert.equal(ok, true);
  assert.equal(calls.routes, 1);

  const okAgain = await optimizeTripRoute(1, 901);
  assert.equal(okAgain, true);
  assert.equal(calls.routes, 1);
});

test("apiUsageCap integration: Google Routes in the trip optimisation goes through common cap and falls back to heuristic without fetch when capped", async (t) => {
  const origFetch = globalThis.fetch;
  const origGoogleKey = env.googleMaps.serverApiKey;
  const origKakaoKey = env.kakao.restApiKey;
  const origCaps = { ...env.apiDailyCap };
  const origRedisConfigured = env.redis.configured;
  const restoreDbPool = captureDbPoolMethods();

  t.after(() => {
    globalThis.fetch = origFetch;
    env.googleMaps.serverApiKey = origGoogleKey;
    env.kakao.restApiKey = origKakaoKey;
    env.apiDailyCap = origCaps;
    env.redis.configured = origRedisConfigured;
    restoreDbPool();
    resetApiUsageCapState();
  });

  resetApiUsageCapState();
  env.redis.configured = false;
  env.googleMaps.serverApiKey = "fake-google-key";
  env.kakao.restApiKey = "";
  env.apiDailyCap = {
    ...env.apiDailyCap,
    routes: "1",
  };

  let routesFetches = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("routes.googleapis.com")) {
      routesFetches += 1;
      return { ok: false, status: 500, text: async () => "error" };
    }
    return { ok: false, status: 404, text: async () => "" };
  };

  const stops = [
    {
      id: 901,
      trip_day_id: 91,
      day_number: 1,
      arrival_time: "09:00:00",
      leave_time: "10:00:00",
      stay_minutes: 60,
      transport_type: "car",
      category_key: "view",
      category_label: "view",
      is_forked: 0,
      name: "Tokyo Tower",
      address: "Tokyo",
      lat: 35.6586,
      lng: 139.7454,
    },
    {
      id: 902,
      trip_day_id: 91,
      day_number: 1,
      arrival_time: "11:00:00",
      leave_time: "12:00:00",
      stay_minutes: 60,
      transport_type: "car",
      category_key: "view",
      category_label: "view",
      is_forked: 0,
      name: "Sensoji",
      address: "Tokyo",
      lat: 35.7148,
      lng: 139.7967,
    },
    {
      id: 903,
      trip_day_id: 91,
      day_number: 1,
      arrival_time: "13:00:00",
      leave_time: "14:00:00",
      stay_minutes: 60,
      transport_type: "car",
      category_key: "view",
      category_label: "view",
      is_forked: 0,
      name: "Shibuya",
      address: "Tokyo",
      lat: 35.6595,
      lng: 139.7004,
    },
  ];

  const dbCalls = installFakeDb((sql) => {
    if (/SELECT id, days, theme_json/.test(sql)) {
      return [[{
        id: 900,
        days: 1,
        theme_json: JSON.stringify({
          travelRegion: "japan",
          startPoint: { name: "Hotel", lat: 35.68, lng: 139.76 },
        }),
      }]];
    }
    if (/FROM trip_days/.test(sql)) {
      return [[{ id: 91, day_number: 1, date: "2026-12-14" }]];
    }
    if (/FROM trip_stops ts/.test(sql)) {
      return [[...stops]];
    }
    return [[]];
  });

  const ok = await optimizeTripRoute(1, 900);
  assert.equal(ok, true);
  assert.equal(routesFetches, 1, "Google Routes must be fetched at most once when daily cap is 1");

  // Running again with exhausted cap must make 0 additional Google Routes fetches.
  const okAgain = await optimizeTripRoute(1, 900);
  assert.equal(okAgain, true);
  assert.equal(routesFetches, 1, "Google Routes must not be fetched after daily cap is exhausted");

  const analysisInserts = dbCalls.filter((call) => /INSERT INTO trip_analyses/.test(call.sql));
  assert.equal(analysisInserts.length, 2, "both optimizeTripRoute runs must save trip_analyses");
  for (const insertCall of analysisInserts) {
    const payload = JSON.parse(insertCall.params[6]);
    const day1Segments = payload.routeSegmentsByDay?.["1"] ?? [];
    assert.ok(day1Segments.length >= 3, "saved route must contain day 1 leg segments");
    assert.ok(
      day1Segments.every((segment) => segment.source === "heuristic"),
      "saved route segments must record source 'heuristic' when capped/fallback",
    );
  }

  // Directly verify shared cap state reports exhausted.
  const quotaCheck = await consumeApiDailyQuota("routes");
  assert.equal(quotaCheck.allowed, false);
});
