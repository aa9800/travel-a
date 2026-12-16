// Briefing notes: facts taken from the final simulated schedule only.
import { isClosedAllDay } from "./openingHours.js";

const WEEKDAY_NAMES = ["월", "화", "수", "목", "금", "토", "일"];
const MIN_WAIT_NOTE_MINUTES = 10;
const WALK_NOTE_EPSILON_KM = 1e-9;

function formatMinute(minute) {
  const rounded = Math.round(minute);
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function formatKm(km) {
  return `${(Math.round(km * 10) / 10).toFixed(1)}km`;
}

export function buildNotes(model, dayResults, unscheduled) {
  const notes = [];
  const { places } = model;

  dayResults.forEach(({ sim, evaluation }, dayIndex) => {
    const day = dayIndex + 1;
    for (const meal of ["lunch", "dinner"]) {
      const position = evaluation.meals[meal];
      if (position < 0) continue;
      const visit = sim.visits[position];
      const place = places[visit.placeIndex];
      const label = meal === "lunch" ? "점심" : "저녁";
      const time = formatMinute(visit.arrive);
      notes.push({
        kind: "meal",
        stopId: place.id,
        day,
        message: `${day}일차 ${label}: ${place.name} ${time}`,
        details: { placeName: place.name, meal, time },
      });
    }
    if (evaluation.mealMisses > 0) {
      notes.push({
        kind: "meal_missing",
        day,
        message: `${day}일차에 식사 장소가 배치되지 않은 시간대가 ${evaluation.mealMisses}개 있음`,
        details: { count: evaluation.mealMisses },
      });
    }

    for (const visit of sim.visits) {
      const place = places[visit.placeIndex];
      if (visit.wait >= MIN_WAIT_NOTE_MINUTES) {
        const label = { opening: "개점", reservation: "예약 시간" }[visit.waitReason] ?? "식사 시간";
        const time = formatMinute(visit.arrive);
        const minutes = Math.round(visit.wait);
        notes.push({
          kind: "wait",
          stopId: place.id,
          day,
          message: `${place.name} ${label}(${time})까지 ${minutes}분 대기`,
          details: { placeName: place.name, reason: visit.waitReason, time, minutes },
        });
      }
      if (place.intervals !== null && place.fixedDay === null) {
        const closedWeekdays = [
          ...new Set(
            model.days
              .filter((tripDay) => isClosedAllDay(place.intervals[tripDay.weekday]))
              .map((tripDay) => tripDay.weekday),
          ),
        ];
        if (closedWeekdays.length > 0) {
          const names = closedWeekdays.map((weekday) => `${WEEKDAY_NAMES[weekday]}요일`).join("·");
          notes.push({
            kind: "closed_day",
            stopId: place.id,
            day,
            message: `${place.name}은(는) ${names} 휴무이며 여행 ${day}일차에 방문`,
            details: { placeName: place.name, closedWeekdays },
          });
        }
      }
    }

    if (sim.overtimeMinutes > 0) {
      const endTime = formatMinute(model.days[dayIndex].endMinute + sim.overtimeMinutes);
      const minutes = Math.round(sim.overtimeMinutes);
      notes.push({
        kind: "overtime",
        day,
        message: `${day}일차는 ${endTime}까지 이어짐(${minutes}분 초과)`,
        details: { endTime, minutes },
      });
    }
    if (evaluation.walkOverKm > WALK_NOTE_EPSILON_KM) {
      const capKm = model.prefs.maxWalkKmPerDay;
      const suggestTransit = model.mode === "walk";
      notes.push({
        kind: "walk_over",
        day,
        message: `${day}일차 도보 ${formatKm(sim.walkKm)}로 하루 상한 ${formatKm(capKm)} 초과${suggestTransit ? ", 대중교통 권장" : ""}`,
        details: { km: sim.walkKm, capKm, suggestTransit },
      });
    }
    if (sim.visits.length > 0) {
      notes.push({
        kind: "walk",
        day,
        message: `${day}일차 도보 합계 ${formatKm(sim.walkKm)}`,
        details: { km: sim.walkKm },
      });
    }
  });

  for (const place of unscheduled) {
    const allDaysClosed =
      place.intervals !== null &&
      model.days.every(
        (day, dayIndex) =>
          (place.fixedDay !== null && dayIndex + 1 !== place.fixedDay) ||
          isClosedAllDay(place.intervals[day.weekday]),
      );
    notes.push({
      kind: "unscheduled",
      stopId: place.id,
      message: allDaysClosed
        ? `${place.name}은(는) 방문 가능한 여행 날짜에 모두 휴무`
        : `${place.name}은(는) 시간이나 영업시간이 맞지 않아 일정에 넣지 못했습니다.`,
    });
  }

  for (const place of places) {
    if (place.fixedStartInvalid) {
      notes.push({
        kind: "fixed_time_ignored",
        stopId: place.id,
        day: place.fixedDay ?? 1,
        details: {
          placeName: place.name,
          time: place.fixedStartRequested === null ? null : formatMinute(place.fixedStartRequested),
        },
        message: `${place.name}의 예약 시간은 고정 일차가 없거나 올바른 시각이 아니라서 시간 고정을 적용하지 않음`,
      });
    }
    if (place.fixedDayInvalid) {
      notes.push({
        kind: "fixed_day_ignored",
        stopId: place.id,
        message: `${place.name}의 고정 일차가 여행 기간 밖이라 고정을 적용하지 않음`,
      });
    }
  }

  return notes;
}
