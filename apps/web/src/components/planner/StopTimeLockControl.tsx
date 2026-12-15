import { Lock, LockOpen } from "lucide-react";
import type { PlannerStop } from "@travel/shared";
import { useT } from "@/i18n/LanguageProvider";
import { getReservationTime, type StopTimeLock } from "@/lib/stopTimeLock";

type StopTimeLockControlProps = {
  stop: Pick<PlannerStop, "name" | "time"> & StopTimeLock;
  onLockChange: (locked: boolean) => void;
  onTimeChange: (time: string) => void;
};

/** Pins a stop to its reserved time; the time can be changed while it is locked. */
export function StopTimeLockControl({ stop, onLockChange, onTimeChange }: StopTimeLockControlProps) {
  const t = useT();
  const reservation = getReservationTime(stop);
  const locked = stop.timeLocked === 1;
  const label = t("setup.timeLockLabel", { name: stop.name });

  return (
    <div className="setup-day-picker setup-day-picker--compact">
      <button
        type="button"
        className={`visit-time-mode__button${locked ? " is-active" : ""}`}
        aria-pressed={locked}
        aria-label={label}
        title={label}
        onClick={() => onLockChange(!locked)}
      >
        {locked ? <Lock size={13} aria-hidden="true" /> : <LockOpen size={13} aria-hidden="true" />}
        {t("setup.timeLock")}
      </button>
      {locked ? (
        <input
          type="time"
          value={reservation ?? ""}
          aria-label={t("setup.timeLockInputLabel", { name: stop.name })}
          onChange={(event) => {
            if (event.target.value) onTimeChange(event.target.value);
          }}
        />
      ) : null}
    </div>
  );
}
