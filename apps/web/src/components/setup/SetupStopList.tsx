import { ChevronDown } from "lucide-react";
import { useT } from "@/i18n/LanguageProvider";
import { JourneyAnchorCard } from "@/components/planner/JourneyAnchorCard";
import { StopSchedulePopover } from "@/components/planner/StopSchedulePopover";
import { TimelineStopCard } from "@/components/planner/TimelineStopCard";
import { buildTimelineLegs } from "@/lib/plannerTimeline";
import { isSetupDayOpen, type getSetupDayGroups } from "@/lib/setupStopGroups";
import { stopDayChange, stopTimeLockChange } from "@/lib/setupStopSchedule";
import type { SetupPlannerStop } from "@/lib/setupStopForm";
import type { PlannerRouteSegment, TripLocationPoint } from "@/lib/tripsApi";

type SetupStopListProps = {
  loadingTrip: boolean;
  startPoint: TripLocationPoint | null;
  dayGroups: ReturnType<typeof getSetupDayGroups<SetupPlannerStop>>;
  stopCount: number;
  expandedDays: Map<number | undefined, boolean>;
  savedSegments: PlannerRouteSegment[];
  unscheduledIds: string[];
  editingStopId: string | null;
  dayNumbers: number[];
  onDayExpandedChange: (day: number | undefined, expanded: boolean) => void;
  onEdit: (stop: SetupPlannerStop) => void;
  onDelete: (stop: SetupPlannerStop) => void;
  onScheduleChange: (stop: SetupPlannerStop, change: ReturnType<typeof stopDayChange>) => void;
  onTimeChange: (stop: SetupPlannerStop, time: string) => void;
};

/** The trip's places grouped by day, each with its schedule popover. */
export function SetupStopList({
  loadingTrip,
  startPoint,
  dayGroups,
  stopCount,
  expandedDays,
  savedSegments,
  unscheduledIds,
  editingStopId,
  dayNumbers,
  onDayExpandedChange,
  onEdit,
  onDelete,
  onScheduleChange,
  onTimeChange,
}: SetupStopListProps) {
  const t = useT();

  return (
    <section className="planner-editor-card setup-stop-list">
      <div className="planner-section-title">
        <h2>{t("setup.tripPlaces")}</h2>
        <span className="planner-muted">{loadingTrip ? t("common.loading") : t("setup.registered", { count: stopCount })}</span>
      </div>

      {startPoint ? (
        <JourneyAnchorCard title={startPoint.name} address={startPoint.address} />
      ) : null}
      {loadingTrip ? null : stopCount === 0 ? (
        <div className="planner-empty">
          <strong>{t("setup.noPlaces")}</strong>
          <p>{t("setup.noPlacesHint")}</p>
        </div>
      ) : (
        <div className="setup-day-groups">
          {dayGroups.map(({ day, stops, fixedCount }) => {
            const expanded = isSetupDayOpen(stops.length, expandedDays.get(day));
            const groupId = `setup-day-${day ?? "auto"}`;
            const legs = expanded ? buildTimelineLegs(stops, savedSegments, [], unscheduledIds) : [];
            return (
              <section key={day ?? "auto"} className="setup-day-group">
                <h3>
                  <button
                    type="button"
                    className="setup-day-group__toggle"
                    aria-expanded={expanded}
                    aria-controls={groupId}
                    onClick={() => onDayExpandedChange(day, !expanded)}
                  >
                    <ChevronDown size={16} aria-hidden="true" />
                    <span>{day === undefined ? t("setup.automaticDayGroup") : t("setup.dayN", { day })}</span>
                    <span className="planner-muted">
                      {t("planner.placeCount", { count: stops.length })} · {t("setup.fixedCount", { count: fixedCount })}
                    </span>
                  </button>
                </h3>
                <div id={groupId} className="setup-day-group__stops" hidden={!expanded}>
                  {expanded && stops.map((stop, index) => (
                    <TimelineStopCard
                      key={stop.id}
                      stop={stop}
                      index={index + 1}
                      last={index === stops.length - 1}
                      moveMinutes={legs[index].travelMinutes}
                      unscheduled={unscheduledIds.includes(stop.id)}
                      editing={editingStopId === stop.id}
                      onEdit={onEdit}
                      onDelete={onDelete}
                      renderTime={(label) => (
                        <StopSchedulePopover
                          stop={stop}
                          days={dayNumbers}
                          onDayChange={(day) => onScheduleChange(stop, stopDayChange(day))}
                          onLockChange={(locked) => onScheduleChange(stop, stopTimeLockChange(stop, locked))}
                          onTimeChange={(time) => onTimeChange(stop, time)}
                        >
                          {label}
                        </StopSchedulePopover>
                      )}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
