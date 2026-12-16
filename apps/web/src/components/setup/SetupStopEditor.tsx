import { useId, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import { Plus } from "lucide-react";
import { isLodgingCategoryKey } from "@travel/shared/stopRules";
import { useT } from "@/i18n/LanguageProvider";
import { StopDayChips } from "@/components/planner/StopDayChips";
import { stopDayChange, stopTimeLockChange } from "@/lib/setupStopSchedule";
import type { StopFormState } from "@/lib/setupStopForm";

type SetupStopEditorProps = {
  sectionRef: RefObject<HTMLElement>;
  editing: boolean;
  stopForm: StopFormState;
  setStopForm: Dispatch<SetStateAction<StopFormState>>;
  dayNumbers: number[];
  searchPanel: ReactNode;
  onCancel: () => void;
  onSubmit: () => void;
};

/** The add/edit place card: search, day, visit time, stay and the forked flag. */
export function SetupStopEditor({
  sectionRef,
  editing,
  stopForm,
  setStopForm,
  dayNumbers,
  searchPanel,
  onCancel,
  onSubmit,
}: SetupStopEditorProps) {
  const t = useT();
  const fieldId = useId();

  return (
    <section
      className="planner-editor-card setup-stop-editor"
      ref={sectionRef}
      tabIndex={-1}
      aria-labelledby="setup-stop-editor-title"
    >
      <div className="planner-section-title">
        <h2 id="setup-stop-editor-title">{editing ? t("setup.editPlace") : t("setup.addPlace")}</h2>
        <div className="planner-inline-actions">
          {editing ? (
            <button type="button" className="button button--secondary" onClick={onCancel}>
              {t("common.cancel")}
            </button>
          ) : null}
          <button type="button" className="button button--primary" onClick={onSubmit}>
            <Plus size={16} />
            {editing ? t("setup.applyEdit") : t("setup.addToTrip")}
          </button>
        </div>
      </div>

      {searchPanel}

      <div className="planner-form planner-form--two-column">
        <div className="planner-field">
          <span>{t("setup.day")}</span>
          <StopDayChips
            stop={stopForm}
            days={dayNumbers}
            onChange={(day) => setStopForm((current) => ({ ...current, ...stopDayChange(day) }))}
          />
        </div>

        {/* A night's lodging is where a day ends, not a timed visit, so it has no time lock. */}
        {isLodgingCategoryKey(stopForm.categoryKey) ? null : (
        // A group, not a label: a label would hand its name and clicks to the first button inside.
        <div className="planner-field" role="group" aria-labelledby={`${fieldId}-visit-time`}>
          <span id={`${fieldId}-visit-time`}>{t("setup.visitTime")}</span>
          <div className="visit-time-mode">
            <button
              type="button"
              aria-pressed={stopForm.visitTimeMode === "auto"}
              className={
                stopForm.visitTimeMode === "auto"
                  ? "visit-time-mode__button is-active"
                  : "visit-time-mode__button"
              }
              onClick={() => setStopForm((current) => ({ ...current, ...stopTimeLockChange(current, false) }))}
            >
              {t("setup.auto")}
            </button>
            <button
              type="button"
              aria-pressed={stopForm.visitTimeMode === "manual"}
              className={
                stopForm.visitTimeMode === "manual"
                  ? "visit-time-mode__button is-active"
                  : "visit-time-mode__button"
              }
              onClick={() => setStopForm((current) => ({ ...current, ...stopTimeLockChange(current, true) }))}
            >
              {t("setup.timeLock")}
            </button>
          </div>
          {stopForm.visitTimeMode === "manual" ? (
            <>
              <input
                type="time"
                aria-labelledby={`${fieldId}-visit-time`}
                aria-describedby={`${fieldId}-time-hint`}
                value={stopForm.time}
                onChange={(event) => setStopForm((current) => ({ ...current, time: event.target.value }))}
              />
              <p className="planner-field__hint" id={`${fieldId}-time-hint`}>{t("setup.timeLockHint")}</p>
            </>
          ) : (
            <p className="planner-field__hint">{t("setup.autoHint")}</p>
          )}
        </div>
        )}

        <label className="planner-field">
          <span>{t("setup.stay")}</span>
          <input
            type="number"
            min={0}
            value={stopForm.stayMinutes}
            onChange={(event) =>
              setStopForm((current) => ({
                ...current,
                stayMinutes: Math.max(0, Number(event.target.value) || 0),
              }))
            }
          />
        </label>
      </div>

      <label className="planner-checkbox">
        <input
          type="checkbox"
          checked={stopForm.forked}
          onChange={(event) => setStopForm((current) => ({ ...current, forked: event.target.checked }))}
        />
        <span>{t("setup.markForked")}</span>
      </label>
    </section>
  );
}
