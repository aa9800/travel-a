import type { Dispatch, SetStateAction } from "react";
import { MapPin, Search } from "lucide-react";
import type { TravelRegion } from "@travel/shared";
import { translate, useT } from "@/i18n/LanguageProvider";
import type { PlaceSuggestion } from "@/lib/mapTypes";
import {
  editablePlaceCategories,
  normalizePlaceCategoryKey,
  placeCategoryLabels,
} from "@/lib/placeCategories";
import type { StopFormState } from "@/lib/setupStopForm";
import type { usePlaceSuggestions } from "@/lib/usePlaceSuggestions";

function getPlaceSearchPlaceholder(region: TravelRegion) {
  if (region === "korea") return translate("setup.search.placeholder");
  if (region === "japan") return translate("setup.search.placeholderJapan");
  if (region === "europe") return translate("setup.search.placeholderEurope");
  if (region === "america") return translate("setup.search.placeholderAmerica");
  return translate("setup.search.placeholder");
}

type PlaceSearchPanelProps = {
  stopForm: StopFormState;
  setStopForm: Dispatch<SetStateAction<StopFormState>>;
  region: TravelRegion;
  search: ReturnType<typeof usePlaceSuggestions>;
  onQueryChange: (value: string) => void;
  onSelectSuggestion: (suggestion: PlaceSuggestion) => void;
  onOpenDetail: () => void;
};

/** The place search box, its suggestions and the selected place with its category. */
export function PlaceSearchPanel({
  stopForm,
  setStopForm,
  region,
  search,
  onQueryChange,
  onSelectSuggestion,
  onOpenDetail,
}: PlaceSearchPanelProps) {
  const t = useT();

  return (
    <div className="place-search-card">
      <label className="planner-field place-search-card__field">
        <span>{t("setup.placeSearch")}</span>
        <div className="place-search-card__input">
          <Search size={18} />
          <input
            value={stopForm.name}
            placeholder={getPlaceSearchPlaceholder(region)}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </div>
      </label>

      <div className="place-suggestion-row">
        {search.searching ? (
          <div className="place-suggestion-row__empty">{t("setup.placeSearching")}</div>
        ) : search.suggestions.length > 0 ? (
          search.suggestions.map((suggestion) => (
            <button
              key={suggestion.placeId}
              type="button"
              className="place-suggestion-card"
              onClick={() => onSelectSuggestion(suggestion)}
            >
              <span className="place-suggestion-card__label">{t("setup.suggested")}</span>
              <strong>{suggestion.title}</strong>
              <p>{suggestion.subtitle || suggestion.description}</p>
            </button>
          ))
        ) : search.showBroadHint ? (
          <div className="place-suggestion-row__empty">
            {t("setup.broadHint")}
          </div>
        ) : null}
      </div>

      {stopForm.address ? (
        <div className="place-selected-card">
          <MapPin size={16} />
          <div>
            <strong>{stopForm.name}</strong>
            <p>{stopForm.address}</p>
          </div>
          <div className="place-selected-card__actions">
            <select
              className="place-category-chip"
              value={stopForm.categoryKey}
              aria-label={t("setup.category")}
              onChange={(event) =>
                setStopForm((current) => ({
                  ...current,
                  categoryKey: normalizePlaceCategoryKey(event.target.value),
                }))
              }
            >
              {editablePlaceCategories.map((categoryKey) => (
                <option key={categoryKey} value={categoryKey}>
                  {placeCategoryLabels[categoryKey]}
                </option>
              ))}
            </select>
            {stopForm.placeId ? (
              <button
                type="button"
                className="button button--ghost button--compact"
                onClick={onOpenDetail}
              >
                {t("planner.stop.details")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
