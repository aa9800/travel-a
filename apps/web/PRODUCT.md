# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** independent travellers who find places through YouTube travel videos and want to turn "places I saw in a video" into a day-by-day plan they can actually follow.
- **Evaluators (portfolio context):** reviewers of a builder programme and hiring readers who open the live demo or the README and must understand the whole flow (landing → extract places from a video → build the itinerary → share) within about three minutes.

## Product Purpose

TripFlow is a travel planner: paste a YouTube travel video, get candidate places extracted from its subtitles, drop them onto days, and see the route, travel time and load per day on a map. Plans can be shared to a community where other travellers can import ("fork") a route into their own trip. Success means a traveller goes from a video to a usable, map-checked itinerary without retyping place names.

## Positioning

The hero is the **video → places → itinerary** pipeline. Route checking (distance, travel time, fatigue hints) and Route Fork (import someone else's route) support it; they are not the headline.

## Operating Context

- Desktop planning sessions with a map open beside the day list; quick checks on mobile.
- Places come from YouTube subtitles via yt-dlp and Gemini, then are normalised against Google Maps (overseas) or Kakao Maps (Korea).
- Demo data: a showcase seed with ten community routes, Korean and overseas, likes, bookmarks and comments.

## Capabilities and Constraints

- Monorepo: React 18 + Vite + TypeScript web (`apps/web`), Node + Express API (`apps/api`), MySQL, Redis sessions.
- Routes: home, setup (trip basics and day planning), planner, place extraction (AI lab), community list and route detail, my page, login, signup, admin.
- What does **not** exist and must not be claimed: automatic itinerary generation from a video (the pipeline stops at place candidates the user arranges), and a separate "publish a finished trip" feature beyond the community route flow.
- UI copy: English by default with a Korean toggle. Korean place names in data stay as they are.
- Map keys (Google, Kakao) and Gemini key are optional at runtime; the UI must stay usable and explain itself when they are missing.

## Brand Commitments

- Name: **TripFlow** (final report name). The old working name "Travel Master" is retired.
- Origin: the repository owner's personal graduation project (a friend helped a little).

## Evidence on Hand

- Showcase seed SQL `apps/api/src/database/sql/013_showcase_snapshot.sql` (demo routes and community activity).
- No user testimonials, usage numbers, awards or benchmarks exist. Do not invent them.

## Product Principles

1. The video-to-plan flow is legible at a glance: every screen says which step you are on and what comes next.
2. The map is evidence, not decoration: route, order and day load are always checkable.
3. Honest capability: show what the system extracted and let the traveller decide; never imply automation that is not there.
4. Graceful without keys or data: empty, loading and error states teach the next action.

## Accessibility & Inclusion

WCAG 2.2 AA as the working bar: keyboard reachable planner actions, visible focus, text contrast on paper-tone backgrounds, no colour-only day distinction (day colour always paired with a label), usable at 360 px width.
