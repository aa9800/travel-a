# 후속 정리 검수 판정 (PR #15, 범위 a7664ae..23b9b2d)
- 검수 도구: dual-review tripflow-next-cleanup. Codex는 사용량 한도(13:57까지)로 결과 없음 → 검수 도구 실패, Codex 몫은 직접 검토(계약 1~3을 시험으로 고정했는지, 장소 0개+노트에서 패널이 보이는지 InsightPanel 줄 구성으로 확인). agy만 결과 → 1회째.

| # | 지적(agy) | 판정 | 근거 | 처리 |
|---|---|---|---|---|
| 1 | 수동 시각 판별이 미리보기와 저장 두 곳에 중복 | 맞음 | setupStopPreview.ts:48, setupSubmit.ts:47 | stopTimeLock.ts resolveManualStopTime 하나로 합침, 시험 추가 |
| 2 | 숙소로 바꾼 미리보기에 timeLocked·manual이 남아 일반 장소로 되돌리면 고정이 되살아남 | 판단 | 의도한 동작: 사용자가 설정한 고정을 분류만 바꿨다고 지우지 않음(stopTimeLock.test.ts "Switching back to a visit keeps the lock"). 숙소인 동안은 어디서도 적용되지 않음 | 유지 |
- 확인: web 65, tsc, build.

## 재검수(agy 단독, 2회째) — PR #16
| # | 지적 | 판정 | 근거 | 처리 |
|---|---|---|---|---|
| H1 | mapStopPreview 시험 없음 | 판단 | 미리보기는 resolveManualStopTime 한 줄 호출이고 그 함수는 네 경우를 시험으로 고정함. setupStopPreview.ts는 i18n을 불러와 node 시험이 안 됨 | 유지 |
- 동작 결함 없음. 이 묶음 끝.
