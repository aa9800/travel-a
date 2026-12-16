import type { PlannerStop } from "@travel/shared";
import { useT } from "@/i18n/LanguageProvider";
import { getTimeOptions, joinTime, splitTime } from "@/lib/stopPin";
import { getReservationTime, type StopTimeLock } from "@/lib/stopTimeLock";

type StopTimeLockControlProps = {
  stop: Pick<PlannerStop, "name" | "time"> & StopTimeLock;
  onLockChange: (locked: boolean) => void;
  onTimeChange: (time: string) => void;
};

const HHMM = /^\d{2}:\d{2}$/;

/** Pins a stop to its reserved time; a 24-hour picker sets the time while it is locked. */
export function StopTimeLockControl({ stop, onLockChange, onTimeChange }: StopTimeLockControlProps) {
  const t = useT();
  const locked = stop.timeLocked === 1;
  const shown = getReservationTime(stop) ?? (HHMM.test(stop.time) ? stop.time : null);
  const { hour, minute } = splitTime(shown);
  const { hours, minutes } = getTimeOptions(shown);
  const timeLabel = t("setup.timeLockInputLabel", { name: stop.name });

  return (
    <div className="stop-schedule__time">
      <button
        type="button"
        className="stop-schedule__switch"
        aria-pressed={locked}
        aria-label={t("setup.timeLockLabel", { name: stop.name })}
        onClick={() => onLockChange(!locked)}
      >
        <span>{t("setup.timeLock")}</span>
        <span className="stop-schedule__switch-track" aria-hidden="true" />
      </button>
      <div className="stop-schedule__clock" role="group" aria-label={timeLabel}>
        <select
          value={hour}
          disabled={!locked}
          aria-label={`${timeLabel} ${t("setup.hour")}`}
          onChange={(event) => onTimeChange(joinTime(event.target.value, minute || "00"))}
        >
          {hour ? null : <option value="">--</option>}
          {hours.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
        <span aria-hidden="true">:</span>
        <select
          value={minute}
          disabled={!locked || !hour}
          aria-label={`${timeLabel} ${t("setup.minute")}`}
          onChange={(event) => onTimeChange(joinTime(hour, event.target.value))}
        >
          {minute ? null : <option value="">--</option>}
          {minutes.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
    </div>
  );
}
