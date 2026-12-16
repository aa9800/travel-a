import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import type { TravelRegion } from "@travel/shared";
import { useT } from "@/i18n/LanguageProvider";
import type { TripFormState } from "@/lib/setupTripForm";
import { getTransportModeKey, TRANSPORT_MODES } from "@/lib/transportModes";
import { getMapProvider, getTravelRegionLabel, travelRegionOptions } from "@/lib/travelRegion";

type SetupTripBasicsProps = {
  tripForm: TripFormState;
  setTripForm: Dispatch<SetStateAction<TripFormState>>;
  isEditMode: boolean;
  expanded: boolean;
  showSummary: boolean;
  onToggle: () => void;
  onRegionChange: (region: TravelRegion) => void;
  startDateInput: RefObject<HTMLInputElement>;
  startPointCard: ReactNode;
};

/** The trip's basics: region, title, dates, meal times, transport and the start point card. */
export function SetupTripBasics({
  tripForm,
  setTripForm,
  isEditMode,
  expanded,
  showSummary,
  onToggle,
  onRegionChange,
  startDateInput,
  startPointCard,
}: SetupTripBasicsProps) {
  const t = useT();
  const activeProvider = getMapProvider(tripForm.travelRegion);

  return (
    <section className="planner-editor-card setup-basics">
      <div className="planner-section-title setup-basics__heading">
        <h2>{t("setup.basics")}</h2>
        {showSummary ? (
          <span className="planner-muted setup-basics__summary">
            {t("setup.basicsSummary", { title: tripForm.title, date: tripForm.startDate, days: tripForm.days })}
          </span>
        ) : null}
        {isEditMode ? (
          <button
            type="button"
            className="button button--secondary button--compact"
            aria-expanded={expanded}
            aria-controls="setup-basics-fields"
            onClick={onToggle}
          >
            {t(expanded ? "common.collapse" : "common.edit")}
          </button>
        ) : null}
      </div>

      <div id="setup-basics-fields" className="setup-basics__content" hidden={!expanded}>
        <div className="planner-field">
          <span>{t("setup.region")}</span>
          <div className="travel-region-grid">
            {travelRegionOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={
                  tripForm.travelRegion === option.value
                    ? "travel-region-card is-active"
                    : "travel-region-card"
                }
                onClick={() => onRegionChange(option.value)}
              >
                <strong>{option.label}</strong>
                <p>{option.description}</p>
              </button>
            ))}
          </div>
          <p className="planner-field__hint">
            {t("setup.regionHint", { region: getTravelRegionLabel(tripForm.travelRegion) })}
            {activeProvider === "kakao"
              ? ` ${t("setup.providerKakao")}`
              : ` ${t("setup.providerGoogle")}`}
          </p>
        </div>

        <div className="planner-form setup-basics__fields">
          <label className="planner-field">
            <span>{t("setup.tripTitle")}</span>
            <input
              value={tripForm.title}
              onChange={(event) =>
                setTripForm((current) => ({ ...current, title: event.target.value }))
              }
            />
          </label>

          <label className="planner-field">
            <span>{t("setup.startDate")}</span>
            <input
              type="date"
              ref={startDateInput}
              required
              value={tripForm.startDate}
              onChange={(event) =>
                setTripForm((current) => ({ ...current, startDate: event.target.value }))
              }
            />
          </label>

          <label className="planner-field">
            <span>{t("setup.days")}</span>
            <input
              type="number"
              min={1}
              max={14}
              value={tripForm.days}
              onChange={(event) =>
                setTripForm((current) => ({
                  ...current,
                  days: Math.max(1, Math.min(14, Math.floor(Number(event.target.value) || 1))),
                }))
              }
            />
          </label>

          <label className="planner-field">
            <span>{t("setup.lunch")}</span>
            <input
              type="time"
              value={tripForm.lunchTime}
              onChange={(event) =>
                setTripForm((current) => ({ ...current, lunchTime: event.target.value }))
              }
            />
          </label>

          <label className="planner-field">
            <span>{t("setup.dinner")}</span>
            <input
              type="time"
              value={tripForm.dinnerTime}
              onChange={(event) =>
                setTripForm((current) => ({ ...current, dinnerTime: event.target.value }))
              }
            />
          </label>

          <label className="planner-field">
            <span>{t("setup.transport")}</span>
            <select
              value={tripForm.transportType}
              onChange={(event) =>
                setTripForm((current) => ({ ...current, transportType: event.target.value }))
              }
            >
              {TRANSPORT_MODES.map((mode) => (
                <option key={mode} value={mode}>{t(getTransportModeKey(mode, "planner.mode.other"))}</option>
              ))}
            </select>
          </label>
        </div>

        {startPointCard}
      </div>
    </section>
  );
}
