import { useLanguage, useT } from "@/i18n/LanguageProvider";
import type { CSSProperties, ReactNode } from "react";
import { Clock3, Info, Lock, Navigation, PencilLine, Pin, Trash2 } from "lucide-react";
import type { PlannerStop } from "@travel/shared";
import type { DayAccent } from "@/lib/dayAccent";
import { formatDuration } from "@/lib/duration";
import type { TimelineFreeTime } from "@/lib/plannerTimeline";
import { getStopPin } from "@/lib/stopPin";
import type { StopTimeLock } from "@/lib/stopTimeLock";

type TimelineStopCardProps = {
  stop: PlannerStop & StopTimeLock;
  index: number | string;
  last: boolean;
  moveModeLabel?: string | null;
  moveMinutes: number | null;
  freeTime?: TimelineFreeTime | null;
  parkingHint?: string | null;
  unscheduled?: boolean;
  /** Wraps the row's time label, e.g. in a control that edits the schedule. */
  renderTime?: (label: ReactNode) => ReactNode;
  accent?: DayAccent | null;
  onEdit?: (stop: PlannerStop) => void;
  onDelete?: (stop: PlannerStop) => void;
  onOpenDetail?: (stop: PlannerStop) => void;
  editing?: boolean;
  draggable?: boolean;
  dragging?: boolean;
  dropTarget?: boolean;
  onDragStart?: (stop: PlannerStop) => void;
  onDragOver?: (stop: PlannerStop) => void;
  onDrop?: (stop: PlannerStop) => void;
  onDragEnd?: () => void;
};

export function TimelineStopCard({
  stop,
  index,
  last,
  moveModeLabel = null,
  moveMinutes,
  freeTime = null,
  parkingHint = null,
  unscheduled = false,
  renderTime,
  accent = null,
  onEdit,
  onDelete,
  onOpenDetail,
  editing = false,
  draggable = false,
  dragging = false,
  dropTarget = false,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: TimelineStopCardProps) {
  const t = useT();
  const [lang] = useLanguage();
  const stay = t("planner.stop.stay", { duration: formatDuration(stop.stayMinutes, lang) });
  const pin = getStopPin(stop);
  const hasMetadata = Boolean(stop.address || stop.distanceKm || stop.forked || parkingHint);
  const editLabel = t("setup.editStopLabel", { name: stop.name });
  const deleteLabel = t("setup.deleteStopLabel", { name: stop.name });
  const detailLabel = t("planner.stop.detailLabel", { name: stop.name });
  const timeLabel = (
    <span className="timeline-stop__time">
      {pin?.kind === "time" ? (
        <span className="status-chip status-chip--pin">
          <Lock size={12} aria-hidden="true" />
          <time dateTime={pin.time}>{t("planner.stop.timeLocked", { time: pin.time })}</time>
        </span>
      ) : unscheduled ? (
        <span>{t("planner.stop.unscheduled")}</span>
      ) : (
        <time>{stop.time}</time>
      )}
      {pin?.kind === "day" ? (
        <span className="status-chip status-chip--pin" title={t("planner.stop.dayLockedTitle", { day: pin.day })}>
          <Pin size={12} aria-hidden="true" />
          {t("planner.stop.dayLocked", { day: pin.day })}
        </span>
      ) : null}
    </span>
  );
  const style = {
    "--timeline-accent": accent?.solid ?? "#0f172a",
    "--timeline-accent-deep": accent?.deep ?? "#1d4ed8",
    "--timeline-soft": accent?.soft ?? "rgba(219, 234, 254, 0.22)",
    "--timeline-border": accent?.border ?? "rgba(27, 31, 35, 0.06)",
    "--timeline-glow": accent?.glow ?? "rgba(15, 23, 42, 0.08)",
  } as CSSProperties;

  return (
    <div className="timeline-stop timeline-stop--compact" style={style}>
      <div className="timeline-stop__index">{index}</div>
      {!last ? <div className="timeline-stop__line" /> : null}
      <article
        className={[
          "timeline-stop__card",
          editing ? "is-editing" : "",
          draggable ? "is-draggable" : "",
          dragging ? "is-dragging" : "",
          dropTarget ? "is-drop-target" : "",
          pin ? "is-pinned" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        draggable={draggable}
        onDragStart={() => onDragStart?.(stop)}
        onDragOver={(event) => {
          if (!draggable) {
            return;
          }
          event.preventDefault();
          onDragOver?.(stop);
        }}
        onDrop={(event) => {
          if (!draggable) {
            return;
          }
          event.preventDefault();
          onDrop?.(stop);
        }}
        onDragEnd={onDragEnd}
      >
        <div className="timeline-stop__heading">
          <h3 title={stop.name}>{stop.name}</h3>
          {renderTime ? renderTime(timeLabel) : timeLabel}
          <span>{stay}</span>
        </div>

        {hasMetadata ? (
          <div className="timeline-stop__metadata">
            {stop.address ? <span className="timeline-stop__address" title={stop.address}>{stop.address}</span> : null}
            {stop.distanceKm ? <span>{t("planner.stop.distance", { km: stop.distanceKm.toFixed(1) })}</span> : null}
            {stop.forked ? <span className="status-chip">{t("planner.stop.forked")}</span> : null}
            {parkingHint ? <span className="status-chip">{parkingHint}</span> : null}
          </div>
        ) : null}

        {onOpenDetail || onEdit || onDelete ? (
          <div className="timeline-stop__controls">
            {onOpenDetail ? (
              <button type="button" className="timeline-stop__icon-button" aria-label={detailLabel} title={detailLabel} onClick={() => onOpenDetail(stop)}>
                <Info size={15} aria-hidden="true" />
              </button>
            ) : null}
            {onEdit ? (
              <button type="button" className="timeline-stop__icon-button" aria-label={editLabel} title={editLabel} onClick={() => onEdit(stop)}>
                <PencilLine size={15} aria-hidden="true" />
              </button>
            ) : null}
            {onDelete ? (
              <button type="button" className="timeline-stop__icon-button is-danger" aria-label={deleteLabel} title={deleteLabel} onClick={() => onDelete(stop)}>
                <Trash2 size={15} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : null}
      </article>

      {!last && (moveMinutes !== null || freeTime) ? (
        <div className="timeline-stop__leg">
          {moveMinutes !== null ? (
            <div className="timeline-stop__move">
              <Navigation size={12} aria-hidden="true" />
              {moveModeLabel ? `${moveModeLabel} · ` : ""}
              {t("planner.move", { duration: formatDuration(moveMinutes, lang) })}
            </div>
          ) : null}
          {freeTime ? (
            <div className="timeline-stop__free-time">
              <Clock3 size={12} aria-hidden="true" />
              <span>{t(freeTime.meal ? `planner.freeTime.${freeTime.meal}` : "planner.freeTime", {
                duration: formatDuration(freeTime.minutes, lang),
              })}</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
