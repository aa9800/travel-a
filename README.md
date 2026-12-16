# TripFlow

**Turn the places in a YouTube travel video into a day-by-day, map-checked trip plan.**

![React 18](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=000)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=fff)
![Vite](https://img.shields.io/badge/Vite-5-646CFF?style=flat-square&logo=vite&logoColor=fff)
![Node.js / Express](https://img.shields.io/badge/Node.js-Express-339933?style=flat-square&logo=node.js&logoColor=fff)
![MySQL 8](https://img.shields.io/badge/MySQL-8-4479A1?style=flat-square&logo=mysql&logoColor=fff)
![Redis 7](https://img.shields.io/badge/Redis-7-DC382D?style=flat-square&logo=redis&logoColor=fff)
![Google Maps](https://img.shields.io/badge/Google_Maps-API-4285F4?style=flat-square&logo=googlemaps&logoColor=fff)
![Kakao Maps](https://img.shields.io/badge/Kakao_Maps-API-FFCD00?style=flat-square&logo=kakao&logoColor=000)

![TripFlow home screen (1440 px)](docs/screenshots/home.png)

TripFlow reads a travel video's subtitles, pulls out the places it mentions, and lets you drop them onto the days of your trip. The map shows the selected day's route in that day's colour, with travel time and distance between stops, so you can see whether a day actually works before you go. Finished routes can be shared, and other travellers can import ("fork") them into their own trip.

> Graduation project. [한국어 요약은 아래에 있습니다.](#한국어-요약)

## Screenshots

Captured from the local dev environment in English. Home, planner and community shots use no external map keys (maps fall back to the schematic route view). The two place-extractor shots were taken with free-tier map keys and the region set per video: South Korea resolves places through Kakao first, Japan through Google. No Gemini key was used.

The home screen is shown at the top of this README.

| Place extractor — Japan (1440 px) | Place extractor — Korea (1440 px) |
| --- | --- |
| ![TripFlow place extractor screen for Japan](docs/screenshots/extractor.png) | ![TripFlow place extractor screen for South Korea](docs/screenshots/extractor-korea.png) |

| Planner with schematic route map (1440 px) | Community (1440 px) |
| --- | --- |
| ![TripFlow planner screen with schematic route map](docs/screenshots/planner.png) | ![TripFlow community route feed](docs/screenshots/community.png) |

| Community mobile (390 px) |
| --- |
| ![TripFlow community screen at 390 px width](docs/screenshots/community-mobile.png) |

## The flow

1. **Extract.** Paste a YouTube link. The API fetches subtitles (`yt-dlp`), runs rule-based extraction alongside optional Gemini extraction and merges the candidates, then matches each candidate against Kakao Maps first for Korea (falling back to Google KR if Kakao fails) or Google Maps overseas. Review the list and save verified places (candidates whose location could not be verified cannot be saved).
2. **Arrange by day.** Set the trip region, number of days (1–14; the start date defaults to today), lunch and dinner times, transport mode, and starting point, then assign saved places to each day.
3. **Check the route.** The optimizer orders stops and can move places to other days when auto-distributing; it times legs from the OSRM travel matrix (straight-line estimates when OSRM is unavailable) and draws the map with Kakao Mobility (Korea) or Google Routes (overseas) only for car and taxi legs when server keys are set (walk, subway, and bus map segments always use straight lines). The map shows the selected day's route in that day's colour.
4. **Share or fork.** Publish a finished route to the community. Others can like, bookmark, comment, or import it into their own trip as an editable copy.

What TripFlow does **not** do: it does not generate a whole itinerary from a video on its own. The video step stops at place candidates; you decide which ones go on which day.

## Features

| Area | What exists |
| --- | --- |
| **Place extraction** | YouTube URL → subtitles (`yt-dlp`) → rule-based extraction merged with optional Gemini → Kakao (with Google KR fallback) / Google map lookup → save verified places |
| **Planner** | Multi-day trips, visit times, stay durations, stop reordering, route optimisation, weather panel |
| **Route checking** | Per-day legs with distance and time; Google Routes / Kakao Mobility for car and taxi legs when server keys are set, Haversine estimates for walk, subway, bus, or when keys are unset |
| **Community** | Route feed, route detail with map, likes, bookmarks, comments, import a route into your own trip |
| **Accounts** | Email sign-up and login, Redis sessions with `httpOnly` cookies, profile, admin page |
| **Interface** | English and Korean; responsive layout targeting 360 px (verified at 390 px and 1440 px); standard controls are keyboard navigable, while stop reordering uses drag-and-drop |

## Architecture

```mermaid
flowchart LR
  Web["Web (React 18 + Vite + TypeScript)"] -->|"REST, httpOnly cookie"| API["API (Node.js + Express)"]
  Web -->|"direct, uncapped"| OpenMeteo["Open-Meteo (weather)"]
  Web -->|"direct, uncapped"| BrowserMaps["Google / Kakao Maps JS SDK (incl. browser Google Places)"]

  API --> MySQL["MySQL 8"]
  API --> Redis["Redis 7 (sessions, cap counts)"]

  API --> Extract["ai-lab extraction"]
  API --> Optimizer["trips optimizer"]

  Extract --> YtDlp["YouTube subtitles (yt-dlp)"]
  Extract -->|"uncapped"| Kakao["Kakao Local & Mobility"]
  Optimizer -->|"car/taxi, uncapped"| Kakao

  Extract -.->|"check cap"| Cap["apiUsageCap (daily cap)"]
  Optimizer -.->|"check cap"| Cap
  Cap -.-> Redis

  Extract -->|"if allowed"| GooglePlaces["Google Places / Geocoding"]
  Extract -->|"if allowed"| Gemini["Gemini (optional)"]
  Optimizer -->|"car/taxi, if allowed"| GoogleRoutes["Google Routes"]
```

- `apps/web`: React 18, Vite 5, and TypeScript client.
- `apps/api`: Node.js and Express API split into modules (`ai-lab`, `trips`, `community`, `auth`, plus `places`, `planner`, `home`, `my`, `admin`).
- `packages/shared`: TypeScript types imported by `apps/web`.
- `compose.yaml`: local MySQL 8 and Redis 7 services.

## Run it locally

Requirements: Node.js 20+, Docker Desktop, and (for place extraction) [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation) on your `PATH` or at `YT_DLP_PATH`.

```bash
npm install
docker compose up -d --wait      # MySQL (schema + demo data on first start) and Redis
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
npm run dev:api                  # http://localhost:4000 (run in its own terminal)
npm run dev:web                  # http://localhost:5173 (run in a second terminal)
```

Run the API and web dev servers in separate terminals.

If port 3306 is already taken by a local MySQL, start with `MYSQL_PORT=3307 docker compose up -d --wait`, set `MYSQL_PORT=3307` in `apps/api/.env`, and pass `MYSQL_PORT=3307` to `tools/create-admin.mjs` and to `docker compose up -d --wait` when restarting after a reset.

The demo database lives in the `mysql-data` Docker volume, and Redis state lives in `redis-data`. **Warning:** `docker compose down -v` deletes both `mysql-data` and `redis-data` (all accounts, trips, sessions, and daily cap counts). To wipe and reset everything: `docker compose down -v && docker compose up -d --wait` (prepend `MYSQL_PORT=3307` to `docker compose up` if using port 3307).

Schema migrations in `apps/api/src/database/sql/` run automatically only on an empty `mysql-data` volume. After pulling a version that adds a migration (for example `019_trip_stop_time_lock.sql`), apply the new files to an existing volume before starting the API; each file checks for its own changes and can be run more than once:

```bash
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$MYSQL_DATABASE"' < apps/api/src/database/sql/019_trip_stop_time_lock.sql
```

Create an admin account (the seed contains no loginable accounts; prepend `MYSQL_PORT=3307` if you changed the MySQL port):

```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='at-least-12-characters' node tools/create-admin.mjs
```

API keys are optional, and server keys (`apps/api/.env`, used for place resolution, Gemini, and car/taxi routing) are separate from browser map keys (`apps/web/.env`, used for map rendering and browser place search). Without a Gemini key, place extraction runs only the rule-based matcher on the subtitles (with a Gemini key, both Gemini and the rule-based matcher run and their candidates are merged). Without server route keys, car and taxi map segments use straight-line geometry. Without browser map keys, the web app falls back to the schematic route map. See `apps/api/.env.example` and `apps/web/.env.example`.

Automatic itinerary optimization uses a local OSRM travel matrix with straight-line estimates when OSRM is unavailable (point `OSRM_CAR_URL` and `OSRM_FOOT_URL` in `apps/api/.env` at your OSRM servers; the defaults are listed in `apps/api/.env.example`). Set `TRIPFLOW_MATRIX=estimate` to bypass OSRM and the matrix cache. Manual reordering keeps your order. If optimization or reordering fails, the request returns an error and the saved itinerary is left unchanged.

Place profiles and opening hours come from `tools/places/`: run `build-profiles.mjs` first, then `import-tourapi.mjs` (needs `TOUR_API_KEY`, a data.go.kr service key for 한국관광공사 TourAPI 4.0).

The scheduling integration, shared database access, and route segments live in `apps/api/src/modules/trips/` in `realisticPipeline.js`, `tripOptimizationStore.js`, `tripRouteInputs.js`, and `tripRouteSegments.js`. The travel matrix and route segments use the fallback formulas in `apps/api/src/modules/routing/travelEstimate.js`.

Kakao's JavaScript SDK does not accept `localhost` or `127.0.0.1` as a registered domain. To see the real Kakao map locally, register `http://tripflow.localhost:5173` as a JavaScript SDK domain for your Kakao app, set `VITE_KAKAO_MAP_JS_KEY` in `apps/web/.env`, add `http://tripflow.localhost:5173` to `CLIENT_ORIGIN` in `apps/api/.env`, and open the app at `http://tripflow.localhost:5173` (browsers resolve `*.localhost` to your machine, and Vite allows it by default). Restart the API after editing `apps/api/.env` (the watcher does not reload `.env`), leave `VITE_API_BASE_URL` unset or point it at `http://tripflow.localhost:4000/api` so the session cookie stays same-site, and keep port 5173 free (`npm run dev:web -- --port 5173 --strictPort` fails fast instead of moving to another port).

To stay within Google's monthly free tiers, the API enforces daily call caps that reset at US Pacific midnight (`America/Los_Angeles`). These caps apply only to server-side Google and Gemini calls; Kakao API calls and browser-side Google Maps/Places calls are outside the cap. Defaults (and hard ceilings of `floor(monthly free limit / 31)`) are Places `150` (ceiling `161`), Geocoding `300` (ceiling `322`), Routes `150` (ceiling `161`), and Gemini `200` (ceiling `200`). You can set each cap from `0` up to its ceiling with `API_DAILY_CAP_PLACES`, `API_DAILY_CAP_GEOCODING`, `API_DAILY_CAP_ROUTES`, and `API_DAILY_CAP_GEMINI`; values above the ceiling are clamped down. Once a cap is reached, that service's external request is skipped: Routes and Gemini use the same fallback as a missing key, while a reached Places cap still tries Geocoding (which has its own cap) before leaving the candidate unverified. To turn off all server-side Google place lookups, set `API_DAILY_CAP_PLACES=0` and `API_DAILY_CAP_GEOCODING=0`. Counts are stored in Redis when `REDIS_URL` is configured, and fall back to process memory otherwise (memory counts reset to `0` when the server restarts). If Redis fails or times out mid-day, each API process falls back to its in-memory counter starting from the highest Redis count it has observed that day (so a single server does not restart from `0`, but counts are not shared across multiple server instances or process restarts); the caps are a safeguard, not a billing guarantee.

Gemini's free-tier daily limit is not published as a fixed number (Google AI Studio shows it per project), so the Gemini cap is only an app-side guard. Create the Gemini key in a project with no billing account linked: free-tier requests are never billed, and requests past Google's own free limit are rejected (HTTP 429) instead of charged.

## Data sources

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the Open Database License (ODbL). It is used for walking and driving times (OSRM) and for some opening hours and cuisine tags.
- Opening hours for some places: 한국관광공사 TourAPI 4.0, via the [공공데이터포털](https://www.data.go.kr/).

## About this project

TripFlow is my university graduation project. I planned and built it myself, with a little help from a friend, using AI coding tools (Claude Code and agy) along the way.

## 한국어 요약

TripFlow는 유튜브 여행 영상의 자막에서 장소를 뽑아, 날짜별 일정과 지도 위 동선으로 정리해 주는 여행 플래너입니다. 제가 졸업작품으로 기획하고 만든 개인 프로젝트이며, 친구가 조금 도와주었고 개발에는 AI 코딩 도구(Claude Code, agy)를 활용했습니다.

1. **추출:** 유튜브 링크를 넣으면 `yt-dlp`로 자막을 받아 규칙 기반 추출과 선택적 Gemini 추출을 함께 돌려 결과를 합치고, 국내는 카카오맵을 먼저 조회(실패 시 Google KR 폴백), 해외는 Google 지도로 맞춰 후보를 보여 줍니다. 위치를 확인하지 못한 후보는 저장할 수 없습니다.
2. **일자 배치:** 여행 지역, 일수(1~14일, 시작일은 오늘로 자동 설정), 점심·저녁 시각, 이동 수단, 출발지를 정하고 저장한 장소를 일차별로 배치합니다.
3. **경로 확인:** 최적화가 방문 순서를 정하고 자동 분배 시 장소를 다른 일차로 옮길 수도 있습니다. 지도에는 선택한 일차의 경로를 해당 일차의 색으로 보여 주며, 이동 시간과 거리를 계산합니다(서버 키가 있을 때 `car`/`taxi` 구간만 Google Routes·Kakao Mobility를 쓰고, 도보·지하철·버스와 키 미설정 구간은 Haversine 추정; 경로용 서버 키와 지도 표시용 브라우저 키는 별개).
4. **공유와 가져오기:** 완성한 경로를 커뮤니티에 올리고, 다른 사람의 경로를 내 일정으로 가져와 고칠 수 있습니다.

- 영상만으로 일정 전체를 자동으로 만들지는 않습니다. 영상 단계는 장소 후보까지이고, 어느 날에 넣을지는 사용자가 정합니다.
- 외부 API 일일 상한(`apiUsageCap`)은 서버의 Google·Gemini 호출에만 적용되며 Kakao와 브라우저 쪽 Google 호출은 상한 밖입니다. 기본값과 천장(`floor(월 무료 한도 / 31)`)은 Places `150`(천장 `161`), Geocoding `300`(천장 `322`), Routes `150`(천장 `161`), Gemini `200`(천장 `200`)이며, 서버의 Google 장소 조회를 모두 끄려면 `API_DAILY_CAP_PLACES=0`, `API_DAILY_CAP_GEOCODING=0`으로 설정합니다. Gemini 무료 등급의 하루 한도는 고정 숫자로 공개되지 않아(AI Studio에서 프로젝트별로 표시) Gemini 상한은 앱 쪽 안전장치일 뿐이며, Gemini 키는 결제 계정을 연결하지 않은 프로젝트에서 만들어야 무료 한도를 넘는 요청이 과금되지 않고 429로 거절됩니다. 자세한 실행 방법은 위 [Run it locally](#run-it-locally)를 따르면 됩니다.
