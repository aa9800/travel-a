# 판정표: 구조 정리 (2026-12-16)

- 대상: ed7d97c..90a0ea1 (예전 최적화기 제거 fdc4ffc, 공용 규칙 3fcda63·decf3b5, trips.repository.js 분리 0310042·b9930b3·90a0ea1, normalizeTime 6f0a300). 수정: d73f9b0.
- 검수: 이중 검수 tripflow-refactor-structure. Codex는 사용량 한도("try again at 1:57 PM")로 결과 없음 → 세지 않음, 몫은 직접 검토. agy 결과 1회. d73f9b0은 agy 단독 재검수(2회째).

| # | 지적(출처) | 판정 | 근거 | 처리 |
|---|---|---|---|---|
| 1 | 시간 고정 장소 중 예약을 적용하지 못한 것(하루 창 밖, 숙소)의 시각을 계산값으로 덮어써 예약이 사라지고 다음 실행에서 그 값이 예약이 됨(agy, 높음) | 맞음 | model.js:45-46에서 창 밖이면 fixedStart=null, 숙소는 nights로 빠짐. updateRouteStop은 무조건 덮어씀. 시험으로 재현. 이 동작은 새 경로에 원래 있던 것(제거 전에도 scheduledTime: true) | d73f9b0: 그런 장소는 저장된 시각 유지(keepStoredTime), 시험 추가 |
| 2 | 지운 optimizer.test.js의 (0,0) 좌표 제외 시험이 옮겨지지 않음(agy) | 맞음 | 새 경로에도 splitDayStopsForRouting으로 같은 동작이 있음 | d73f9b0: realisticPipeline.test.js로 옮김 |
| 3 | shared exports에 types 조건이 없고 test 스크립트가 없음(agy) | 맞음 | 지금은 웹 tsconfig paths로 통과하지만 paths 없는 환경에선 타입을 못 찾음. stopRules.test.js가 어디서도 자동 실행되지 않음 | d73f9b0: types 조건과 test 스크립트 추가 |
| 4 | TimelineStopCard.tsx의 쓰이지 않는 StopTimeLock import(agy) | 맞음 | 타입 교차를 지운 뒤 남음 | d73f9b0: 삭제 |
| 5 | 실험 스크립트가 지운 trips.optimizer.js를 import(agy) | 맞음 | 그대로 실행하면 모듈 해석 오류. 다만 apiDir로 다른 체크아웃을 가리키는 구조 | d73f9b0: 어느 체크아웃(fdc4ffc 이전)에서 돌려야 하는지 주석 |
| 6 | reorderTripRoute가 export로 남고 시험이 직접 부름(agy) | 판단 | 시험은 트랜잭션 안의 "바뀐 목록 409"를 겨냥함. 바깥 409 검사는 reorderTrip 시험이 따로 확인 | 처리 안 함 |
| 7 | 5곳에 Pick<...> & StopTimeLock 형태가 남음(agy) | 판단 | StopTimeLock은 Pick<PlannerStop,"timeLocked"> 별칭이라 정의는 한 곳. 동작·중복 문제 아님 | 처리 안 함 |

- Codex 몫 직접 검토: updateRouteStop이 시각을 덮어쓰는 조건(위 1번)을 스케줄러 코드로 확인. 하루 창 안의 예약은 simulate.js:48-54에서 늦으면 closed가 되어 배치되지 않으므로 배치되면 예약 시각이 지켜짐. 함수 이동 전후 목록과 trips.repository.js export 목록이 같음을 스크립트로 비교. 미정의 이름은 tsc --checkJs로 0건.
- 확인: API 218, web 53, tsc, shared 2 통과. 실제 DB로 optimize·reorder·409·D2 귀가 확인.

## d73f9b0 재검수 (agy 단독, 2회째 · 남은 호출 1회)

| # | 지적 | 판정 | 근거 | 처리 |
|---|---|---|---|---|
| R1 | 하루에 숙소가 둘이면 앞 숙소는 예약이 적용된 방문인데 isLodgingStop 때문에 keepStoredTime이 붙어 leave_time이 낡은 값으로 남음(중간) | 맞음 | model.js는 마지막 숙소만 밤 숙소로 뺌 | 정책 결정 대기 |
| R2 | arrival_time이 비거나 깨진 시간 고정 장소는 노트 없이 덮어씀(낮음) | 맞음 | parseTimeToMinutes(…, null) → fixedStartGiven=false | 정책 결정 대기 |
| R3 | 저장 시각을 남긴 장소가 타임라인에서 순서가 뒤집히거나 가짜 자유 시간을 만듦(높음) | 맞음 | plannerTimeline.ts는 저장된 시각으로 자유 시간을 계산. 이전 시험 주석(realisticPipeline.test.js:342)이 바로 이 이유로 "낡은 시각을 남기지 말 것"을 정했었음 | 정책 결정 대기 |
| R4 | 식사·대기 브리핑은 계산 시각, 카드는 저장 시각이라 서로 다름(중간) | 맞음 | notes.js가 visit.arrive 사용 | 정책 결정 대기 |
| R5 | 새 시험이 updateUnroutedStop과 구분하지 못하고 ? 개수를 안 봄(중간) | 맞음 | 두 UPDATE 모두 stop_order = ?를 가짐 | 정책 결정 뒤 시험과 함께 고침 |
| R6 | 옛 시험 주석이 새 동작과 반대(낮음) | 맞음 | 342행 | 정책 결정 뒤 고침 |
| R7 | 브리핑 노트를 거꾸로 읽어 저장을 제어해 판단이 두 곳에 나뉨(중간) | 맞음 | 규칙 중복이 R1의 원인 | 정책 결정 뒤 스케줄러가 방문마다 적용 여부를 직접 내보내게 바꿈 |

- 쟁점: 스케줄러가 적용하지 못한 예약(하루 창 밖, 숙소의 시간 고정)을 어떻게 다룰지. 덮어쓰면 예약이 사라지고(첫 검수 1번), 남기면 화면이 어긋남(R3·R4). 사용자 결정으로 넘김.
