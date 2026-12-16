import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { PlannerStop } from "@travel/shared";
import { isLodgingCategoryKey } from "@travel/shared/stopRules";
import { useT } from "@/i18n/LanguageProvider";
import type { StopTimeLock } from "@/lib/stopTimeLock";
import { StopDayChips } from "./StopDayChips";
import { StopTimeLockControl } from "./StopTimeLockControl";

type StopSchedulePopoverProps = {
  stop: Pick<PlannerStop, "name" | "time" | "categoryKey" | "dayNumber" | "dayLocked"> & StopTimeLock;
  days: number[];
  /** The row's time and pin badge, shown as the trigger. */
  children: ReactNode;
  onDayChange: (day: number | null) => void;
  onLockChange: (locked: boolean) => void;
  onTimeChange: (time: string) => void;
};

const firstFocus = (root: HTMLElement | null) =>
  root?.querySelector<HTMLElement>("[aria-pressed='true']:not(:disabled), select:not(:disabled)")
  ?? root?.querySelector<HTMLElement>("button:not(:disabled)");

/** Day and reservation-time settings for one stop row, behind its time label. */
export function StopSchedulePopover({ stop, days, children, onDayChange, onLockChange, onTimeChange }: StopSchedulePopoverProps) {
  const t = useT();
  const popoverId = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const label = t("setup.scheduleLabel", { name: stop.name });

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    firstFocus(popoverRef.current)?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="stop-schedule"
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          close(true);
        }
      }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (open && next && !rootRef.current?.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="stop-schedule__trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        title={label}
        onClick={() => (open ? close(true) : setOpen(true))}
      >
        {children}
        <span className="sr-only">{label}</span>
      </button>
      {open ? (
        <div ref={popoverRef} id={popoverId} className="stop-schedule__popover" role="dialog" aria-label={label}>
          <StopDayChips stop={stop} days={days} compact onChange={onDayChange} />
          {/* A night's lodging is where the day ends, not a timed visit, so it has no reservation time. */}
          {isLodgingCategoryKey(stop.categoryKey) ? null : (
            <StopTimeLockControl stop={stop} onLockChange={onLockChange} onTimeChange={onTimeChange} />
          )}
        </div>
      ) : null}
    </div>
  );
}
