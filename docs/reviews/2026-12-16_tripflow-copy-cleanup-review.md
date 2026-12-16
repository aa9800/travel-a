# 문구 정리 검수 판정 (PR #11, 범위 4478079..fff045b)
- 검수 도구: dual-review tripflow-copy-cleanup. Codex는 사용량 한도(13:57까지)로 결과 없음 → 검수 도구 실패, Codex 몫은 직접 검토. agy만 결과 → 1회째.

| # | 지적(agy) | 판정 | 근거 | 처리 |
|---|---|---|---|---|
| 1 | 브리핑 줄이 없으면 빈 목록 패널 | 맞음 | PlannerPage hasBriefing은 장소 수만 보고, InsightPanel은 stops 줄이 빠져 lines가 비어도 렌더링 | InsightPanel이 lines가 비면 null(표시 판단을 한 곳으로) |
| 2 | "시간 고정" 버튼이 timeLocked를 켜지 않음 | 맞음 | SetupStopEditor 수동 버튼이 visitTimeMode만 바꿈(원래 "직접 설정" 때부터). 저장 payload의 timeLocked는 0 | 버튼이 stopTimeLockChange(current, true)로 일차와 시각을 고정. 숙소면 시간 영역을 숨김 |
| 3 | 숙소 도움말이 실제 동작과 다름 | 맞음 | 첫날은 출발지에서 출발, 마지막 날은 돌아가지 않음 | "선택한 일차에 고정, 그날 밤 돌아와 다음 날 출발"로 고침 |
| 4 | 미배정 문구가 원인을 시간 부족으로 단정 | 맞음 | 영업시간·예약 충돌로도 빠짐 | "시간이나 영업시간이 맞지 않아" |
| 5 | 커뮤니티 일차 카드 "Day N" 하드코딩 | 맞음 | CommunityRoutePage.tsx:547 | setup.dayN 사용 |
| 6 | "노선"/"견본" 잔존 | 맞음 | ko.ts 3개 키 | "경로"/"예시" |
| 7 | 서버 응답 "루트" 8건 | 맞음 | community.routes.js, serverMessages.ts | API 문구와 매칭 키를 함께 "경로"로 |
- 확인: web 61, tsc, build, API 221. 브라우저 확인은 로그인이 필요해 못 함.

## 재검수(agy 단독, 2회째) 판정 — 66f0f5d
| # | 지적 | 판정 | 근거 | 처리 |
|---|---|---|---|---|
| R1 | 시간 고정 뒤 숙소로 분류를 바꾸면 고정이 남고 풀 수 없음, 시각이 비면 저장이 막힘 | 맞음 | 폼 상태의 timeLocked가 그대로, 시간 영역은 숨김 | 웹 잠금 함수(getReservationTime, toStopTimePayload, findStopMissingReservationTime, 핀)가 공유 규칙 effectiveTimeLock을 거치게 함(stopTimeLock.ts appliedTimeLock). 시험 추가 |
| R2 | 브리핑 표시 판단이 PlannerPage hasBriefing과 InsightPanel 두 곳 | 판단 | 장소 0개인 날은 패널을 숨기는 것이 맞고, 지금 동작이 틀리지 않음 | 유지. 다음 정리 후보로 기록 |
| R3 | 영어 setup.manual "Set manually" | 맞음 | 동작은 고정 | "Lock time" |
- 확인: web 62, tsc, build. 마지막 호출(3회째)은 이 수정의 짧은 재검수.

## 마지막 재검수(agy 단독, 3회째) — PR #13
| # | 지적 | 판정 | 근거 | 처리 |
|---|---|---|---|---|
| F1 | 숙소로 바꾼 뒤 visitTimeMode "manual"이 남아 저장 time에 폼 시각이 실림, 목록 미리보기도 "자동 배정" 대신 그 시각 | 맞음(낮음) | setupSubmit.ts:46, setupStopPreview.ts:47. 다만 저장 직후 최적화가 숙소 시각을 계산값으로 덮고, 빈 값은 API가 10:00으로 바꾸므로 결과 일정은 같음 | 동작을 깨지 않아 유지. 미리보기 표시만 다름. 다음 정리 때 time 분기를 appliedTimeLock 기준으로 |
- 검수 3회를 모두 씀.
