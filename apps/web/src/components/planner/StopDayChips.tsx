import { useId } from "react";
import type { PlannerStop } from "@travel/shared";
import { isLodgingCategoryKey } from "@travel/shared/stopRules";
import { useT } from "@/i18n/LanguageProvider";
import { getStopDisplayDay, isStopDayFixed } from "@/lib/stopDaySelection";
import type { StopTimeLock } from "@/lib/stopTimeLock";

type StopDayChipsProps = {
  stop: Pick<PlannerStop, "categoryKey" | "dayNumber" | "dayLocked"> & StopTimeLock;
  days: number[];
  compact?: boolean;
  onChange: (day: number | null) => void;
};

export function StopDayChips({ stop, days, compact = false, onChange }: StopDayChipsProps) {
  const t = useT();
  const hintId = useId();
  const selectedDay = isStopDayFixed(stop) ? getStopDisplayDay(stop, days.length) ?? null : null;
  const isLodging = isLodgingCategoryKey(stop.categoryKey);
  const options = [null, ...days];
  const labelFor = (day: number | null) => day === null ? t("setup.auto") : t("setup.dayChip", { day });
  const hint = isLodging ? t("setup.lodgingDayHint") : undefined;

  return (
    <div className={`setup-day-picker${compact ? " setup-day-picker--compact" : ""}`} title={compact ? hint : undefined}>
      {days.length > 4 ? (
        <select
          value={selectedDay ?? ""}
          aria-label={t("setup.day")}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        >
          {selectedDay !== null && !days.includes(selectedDay) ? (
            <option value={selectedDay} disabled>{labelFor(selectedDay)}</option>
          ) : null}
          {options.map((day) => (
            <option key={day ?? "auto"} value={day ?? ""} disabled={day === null && isLodging}>
              {labelFor(day)}
            </option>
          ))}
        </select>
      ) : (
        <div className="visit-time-mode" role="group" aria-label={t("setup.day")} aria-describedby={hint ? hintId : undefined}>
          {options.map((day) => {
            const selected = day === selectedDay;
            return (
              <button
                key={day ?? "auto"}
                type="button"
                className={`visit-time-mode__button${selected ? " is-active" : ""}`}
                aria-pressed={selected}
                disabled={day === null && isLodging}
                onClick={() => {
                  if (!selected) onChange(day);
                }}
              >
                {labelFor(day)}
              </button>
            );
          })}
        </div>
      )}
      {hint ? <p id={hintId} className="planner-field__hint" hidden={compact}>{hint}</p> : null}
    </div>
  );
}
