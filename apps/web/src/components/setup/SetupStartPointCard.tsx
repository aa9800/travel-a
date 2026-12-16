import { MapPin, Search } from "lucide-react";
import { useT } from "@/i18n/LanguageProvider";
import type { TripFormState } from "@/lib/setupTripForm";
import { getTravelRegionLabel } from "@/lib/travelRegion";
import type { useJourneyPointSearch } from "@/lib/useJourneyPointSearch";

type SetupStartPointCardProps = {
  tripForm: Pick<TripFormState, "travelRegion" | "startPoint">;
  journey: ReturnType<typeof useJourneyPointSearch>;
};

export function SetupStartPointCard({ tripForm, journey }: SetupStartPointCardProps) {
  const t = useT();

  return (
    <div className="journey-point-card">
      <div className="journey-point-card__header">
        <div>
          <strong>{t("setup.startTitle")}</strong>
          <p>{t("setup.startHint")}</p>
        </div>
      </div>

      <label className="planner-field">
        <span>{t("setup.start")}</span>
        <div className="place-search-card__input">
          <Search size={18} />
          <input
            value={journey.query}
            placeholder={t("setup.startPlaceholder", { region: getTravelRegionLabel(tripForm.travelRegion) })}
            onFocus={() => journey.setField("start")}
            onChange={(event) => journey.handleInput("start", event.target.value)}
          />
        </div>
      </label>

      {journey.field === "start" ? (
        <div className="journey-point-card__suggestions">
          {journey.searching ? (
            <div className="place-suggestion-row__empty">{t("setup.startSearching")}</div>
          ) : journey.suggestions.length > 0 ? (
            <div className="place-suggestion-row">
              {journey.suggestions.map((suggestion) => (
                <button
                  key={suggestion.placeId}
                  type="button"
                  className="place-suggestion-card place-suggestion-card--compact"
                  onClick={() => journey.handleSelect("start", suggestion)}
                >
                  <span className="place-suggestion-card__label">{t("setup.startSuggested")}</span>
                  <strong>{suggestion.title}</strong>
                  <p>{suggestion.subtitle || suggestion.description}</p>
                </button>
              ))}
            </div>
          ) : (
            <div className="place-suggestion-row__empty">
              {t("setup.startMinChars")}
            </div>
          )}
        </div>
      ) : null}

      {tripForm.startPoint ? (
        <div className="place-selected-card place-selected-card--compact">
          <MapPin size={16} />
          <div>
            <strong>{tripForm.startPoint.name}</strong>
            <p>{tripForm.startPoint.address}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
