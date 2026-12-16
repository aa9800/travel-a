import { localizeServerMessage } from "@/i18n/serverMessages";
import { translate, useLanguage, useT } from "@/i18n/LanguageProvider";
import { useEffect, useState } from "react";
import {
  Bookmark,
  GitFork,
  Heart,
  LockKeyhole,
  LogOut,
  PencilLine,
  Plus,
  ShieldAlert,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import type { SavedPlan } from "@travel/shared";
import { Link, useNavigate } from "react-router-dom";
import { PlaceDetailSheet } from "@/components/places/PlaceDetailSheet";
import { changePassword, deleteAccount, fetchMe, logout, updateProfile } from "@/lib/authApi";
import {
  fetchMySummary,
  importCommunityRoute,
  type CommunityRouteSummary,
  type SavedAiPlace,
} from "@/lib/contentApi";
import { deleteTrip } from "@/lib/tripsApi";

type ProfileState = {
  userId: number;
  email: string;
  nickname: string;
  provider: string;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
};

type AccountDialog = "profile" | "password" | null;

export function MyPage() {
  const t = useT();
  const [lang] = useLanguage();
  const navigate = useNavigate();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deletingTripId, setDeletingTripId] = useState<string | null>(null);
  const [importingRouteId, setImportingRouteId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [savedPlans, setSavedPlans] = useState<SavedPlan[]>([]);
  const [savedPlaces, setSavedPlaces] = useState<SavedAiPlace[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<CommunityRouteSummary[]>([]);
  const [profile, setProfile] = useState<ProfileState | null>(null);
  const [nickname, setNickname] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [nextPasswordConfirm, setNextPasswordConfirm] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [accountDialog, setAccountDialog] = useState<AccountDialog>(null);
  const [plannerPickerPlace, setPlannerPickerPlace] = useState<SavedAiPlace | null>(null);
  const [plannerPickerPlanId, setPlannerPickerPlanId] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function loadMe() {
      try {
        const me = await fetchMe();
        if (!isMounted) {
          return;
        }
        setProfile(me.user);
        setNickname(me.user.nickname);
      } catch {
        // Leave profile null if auth lookup fails.
      }
    }

    void loadMe();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    let isMounted = true;

    async function loadSummary() {
      try {
        const summary = await fetchMySummary();

        if (!isMounted) {
          return;
        }

        setSavedPlans(summary.savedPlans);
        setSavedPlaces(summary.savedAiPlaces);
        setSavedRoutes(summary.savedCommunityRoutes);
      } catch {
        if (!isMounted) {
          return;
        }

        setSavedPlans([]);
        setSavedPlaces([]);
        setSavedRoutes([]);
      }
    }

    void loadSummary();

    return () => {
      isMounted = false;
    };
  }, [lang]);

  async function handleLogout() {
    setErrorMessage("");
    setSuccessMessage("");
    setIsSubmitting(true);

    try {
      await logout();
      window.dispatchEvent(new Event("auth-changed"));
      navigate("/home");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("my.logoutError"),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSaveProfile() {
    if (!nickname.trim()) {
      setErrorMessage(t("my.nicknameRequired"));
      return;
    }

    setErrorMessage("");
    setSuccessMessage("");
    setIsSavingProfile(true);

    try {
      const result = await updateProfile({
        nickname: nickname.trim(),
      });

      setProfile(result.user);
      setNickname(result.user.nickname);
      setSuccessMessage(localizeServerMessage(result.message, "common.done"));
      setAccountDialog(null);
      window.dispatchEvent(new Event("auth-changed"));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("my.profileError"),
      );
    } finally {
      setIsSavingProfile(false);
    }
  }

  async function handleChangePassword() {
    if (!currentPassword || !nextPassword || !nextPasswordConfirm) {
      setErrorMessage(t("my.passwordFieldsRequired"));
      return;
    }

    if (nextPassword !== nextPasswordConfirm) {
      setErrorMessage(t("my.passwordMismatch"));
      return;
    }

    setErrorMessage("");
    setSuccessMessage("");
    setIsChangingPassword(true);

    try {
      const result = await changePassword({
        currentPassword,
        nextPassword,
      });

      setCurrentPassword("");
      setNextPassword("");
      setNextPasswordConfirm("");
      setSuccessMessage(localizeServerMessage(result.message, "common.done"));
      setAccountDialog(null);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("my.passwordError"),
      );
    } finally {
      setIsChangingPassword(false);
    }
  }

  async function handleDeleteAccount() {
    if (!deletePassword) {
      setErrorMessage(t("my.deletePasswordRequired"));
      return;
    }

    const shouldDelete = window.confirm(
      t("my.deleteConfirm"),
    );

    if (!shouldDelete) {
      return;
    }

    setErrorMessage("");
    setSuccessMessage("");
    setIsDeletingAccount(true);

    try {
      await deleteAccount({
        password: deletePassword,
      });
      window.dispatchEvent(new Event("auth-changed"));
      navigate("/home");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("my.deleteError"),
      );
    } finally {
      setIsDeletingAccount(false);
    }
  }

  async function handleDeleteTrip(tripId: string) {
    const shouldDelete = window.confirm(t("my.tripDeleteConfirm"));

    if (!shouldDelete) {
      return;
    }

    setDeletingTripId(tripId);
    setErrorMessage("");
    setSuccessMessage("");

    try {
      const result = await deleteTrip(tripId);
      setSavedPlans((current) => current.filter((plan) => plan.id !== tripId));
      setSuccessMessage(localizeServerMessage(result.message, "common.done"));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("my.tripDeleteError"),
      );
    } finally {
      setDeletingTripId(null);
    }
  }

  function buildSavedPlaceParams(place: SavedAiPlace, tripId?: string, dayNumber?: number) {
    const params = new URLSearchParams({
      communityPlaceId: place.placeId,
      communityPlaceName: place.title,
      communityPlaceAddress: place.address ?? "",
      communityPlaceCategoryKey: place.categoryKey ?? "activity",
      communityPlaceLat: String(place.lat),
      communityPlaceLng: String(place.lng),
    });

    if (tripId) {
      params.set("tripId", tripId);
    }

    if (dayNumber) {
      params.set("communityPlaceDayNumber", String(dayNumber));
    }

    return params;
  }

  function moveSavedPlaceToPlanner(place: SavedAiPlace, tripId?: string, dayNumber?: number) {
    navigate(`/setup?${buildSavedPlaceParams(place, tripId, dayNumber).toString()}`);
    setPlannerPickerPlace(null);
    setPlannerPickerPlanId(null);
  }

  function handleAddSavedPlace(place: SavedAiPlace) {
    if (savedPlans.length === 0) {
      moveSavedPlaceToPlanner(place);
      return;
    }

    setPlannerPickerPlace(place);
  }

  function closePlannerPicker() {
    setPlannerPickerPlace(null);
    setPlannerPickerPlanId(null);
  }

  function formatSavedPlanMeta(plan: SavedPlan) {
    return t("my.planMeta", { date: plan.date, days: plan.days, count: plan.placeCount });
  }

  function togglePlannerPickerPlan(planId: string) {
    setPlannerPickerPlanId((current) => (current === planId ? null : planId));
  }

  async function handleImportSavedRoute(routeId: string) {
    setImportingRouteId(routeId);
    setErrorMessage("");
    setSuccessMessage("");

    try {
      const result = await importCommunityRoute(routeId);
      setSuccessMessage(localizeServerMessage(result.message, "common.done"));
      navigate(`/setup?tripId=${result.imported.tripId}`);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : t("route.importError"),
      );
    } finally {
      setImportingRouteId(null);
    }
  }

  function openAccountDialog(dialog: Exclude<AccountDialog, null>) {
    setErrorMessage("");
    setSuccessMessage("");
    setAccountDialog(dialog);
  }

  return (
    <div className="single-column-page my-page">
      <section className="my-hero panel">
        <div className="my-hero__identity">
          <div className="my-avatar">
            <UserRound size={26} />
          </div>
          <div>
            <h1>{profile?.nickname ?? t("my.defaultName")}</h1>
            <p>{profile?.email ?? t("my.profileLoading")}</p>
          </div>
        </div>

        <div className="my-hero__actions">
          <button
            type="button"
            className="button button--secondary"
            onClick={() => openAccountDialog("profile")}
          >
            <PencilLine size={16} />
            {t("my.editProfile")}
          </button>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => openAccountDialog("password")}
          >
            <LockKeyhole size={16} />
            {t("my.changePassword")}
          </button>
          <button
            type="button"
            className="button button--secondary"
            onClick={handleLogout}
            disabled={isSubmitting}
          >
            <LogOut size={16} />
            {isSubmitting ? t("my.loggingOut") : t("my.logout")}
          </button>
        </div>
      </section>

      {errorMessage ? <p className="form-feedback form-feedback--error">{errorMessage}</p> : null}
      {successMessage ? (
        <p className="form-feedback form-feedback--success">{successMessage}</p>
      ) : null}

      <section className="my-overview-grid">
        <article className="my-stat-card">
          <span>{t("my.vault")}</span>
          <strong>{savedPlans.length + savedRoutes.length}</strong>
        </article>
        <article className="my-stat-card">
          <span>{t("my.savedPlaces")}</span>
          <strong>{savedPlaces.length}</strong>
        </article>
        <article className="my-stat-card">
          <span>{t("my.trips")}</span>
          <strong>{savedPlans.length}</strong>
        </article>
      </section>

      <section className="my-library">
        <article className="panel my-section-card">
          <div className="my-section-card__header">
            <div>
              <h2>{t("my.libraryTitle")}</h2>
            </div>
            <Link to="/setup" className="button button--secondary">
              {t("planner.newTrip")}
            </Link>
          </div>

          {savedPlans.length + savedRoutes.length > 0 ? (
            <div className="my-item-list">
              {savedPlans.map((plan) => (
                <article key={plan.id} className="my-list-item">
                  <div className="my-list-item__icon">{plan.emoji}</div>
                  <div className="my-list-item__body">
                    <span className="my-list-item__badge">{t("my.trips")}</span>
                    <h3>{plan.title}</h3>
                    <p>
                      {t("my.planLine", { date: plan.date, count: plan.placeCount })}
                    </p>
                  </div>
                  <div className="my-list-item__actions">
                    <Link to={`/setup?tripId=${plan.id}`} className="button button--secondary">
                      {t("my.reEdit")}
                    </Link>
                    <button
                      type="button"
                      className="button button--ghost"
                      onClick={() => void handleDeleteTrip(plan.id)}
                      disabled={deletingTripId === plan.id}
                    >
                      <Trash2 size={16} />
                      {deletingTripId === plan.id ? t("my.deleting") : t("common.delete")}
                    </button>
                  </div>
                </article>
              ))}
              {savedRoutes.map((route) => (
                <article key={route.id} className="my-list-item">
                  <div className="my-list-item__icon">
                    <Bookmark size={18} />
                  </div>
                  <div className="my-list-item__body">
                    <span className="my-list-item__badge">{t("my.communityRoute")}</span>
                    <h3>{route.title}</h3>
                    <p>
                      {t("my.routeLine", { destination: route.destination, nights: Math.max(route.days - 1, 0), days: route.days })}
                    </p>
                    <small>
                      {t("my.routeStats", { author: route.author, likes: route.likes, comments: route.comments })}
                    </small>
                  </div>
                  <div className="my-list-item__actions">
                    <Link to={`/community/${route.id}`} className="button button--secondary">
                      {t("planner.stop.details")}
                    </Link>
                    <button
                      type="button"
                      className="button button--primary"
                      onClick={() => void handleImportSavedRoute(route.id)}
                      disabled={importingRouteId === route.id}
                    >
                      <GitFork size={16} />
                      {importingRouteId === route.id ? t("route.importing") : t("my.import")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <p>{t("my.emptyVault")}</p>
            </div>
          )}
        </article>

        <article className="panel my-section-card">
          <div className="my-section-card__header">
            <div>
              <h2>{t("my.savedPlaces")}</h2>
            </div>
            <Link to="/place-extraction" className="button button--secondary">
              {t("my.findPlaces")}
            </Link>
          </div>

          {savedPlaces.length > 0 ? (
            <div className="my-item-list">
              {savedPlaces.map((place) => (
                <article key={place.id} className="my-list-item">
                  <div className="my-list-item__icon">
                    <Heart size={18} />
                  </div>
                  <div className="my-list-item__body">
                    <h3>{place.title}</h3>
                    <p>{place.address || place.region}</p>
                    <small>{place.sourceTitle}</small>
                  </div>
                  <div className="my-list-item__actions">
                    <button
                      type="button"
                      className="button button--secondary"
                      onClick={() => {
                        if (place.placeId) {
                          setSelectedPlaceId(place.placeId);
                        }
                      }}
                    >
                      {t("planner.stop.details")}
                    </button>
                    <button
                      type="button"
                      className="button button--primary"
                      onClick={() => handleAddSavedPlace(place)}
                    >
                      <Plus size={16} />
                      {t("my.addToPlanner")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <p>{t("my.emptyPlaces")}</p>
            </div>
          )}
        </article>

      </section>

      {plannerPickerPlace ? (
        <div
          className="account-modal"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closePlannerPicker();
            }
          }}
        >
          <section
            className="account-modal__panel planner-picker-modal"
            role="dialog"
            aria-modal="true"
          >
            <button
              type="button"
              className="account-modal__close"
              onClick={closePlannerPicker}
              aria-label={t("common.close")}
            >
              <X size={18} />
            </button>

            <div className="account-modal__header planner-picker-modal__header">
              <h2>{t("my.pickerTitle")}</h2>
              <p>
                {t("my.pickerBody", { name: plannerPickerPlace.title })}
              </p>
            </div>

            <div className="planner-picker-modal__actions">
              <button
                type="button"
                className="button button--primary"
                onClick={() => moveSavedPlaceToPlanner(plannerPickerPlace)}
              >
                <Plus size={16} />
                {t("my.newPlanner")}
              </button>
            </div>

            <div className="planner-picker-modal__section">
              <div className="planner-picker-modal__section-header">
                <strong>{t("my.addExisting")}</strong>
                <span>{t("my.tripCount", { count: savedPlans.length })}</span>
              </div>

              {savedPlans.length > 0 ? (
                <div className="planner-picker-modal__saved-plans">
                  {savedPlans.map((plan) => (
                    <div
                      key={plan.id}
                      className={
                        plannerPickerPlanId === plan.id
                          ? "planner-picker-plan-wrap is-active"
                          : "planner-picker-plan-wrap"
                      }
                    >
                      <button
                        type="button"
                        className="planner-picker-plan"
                        onClick={() => togglePlannerPickerPlan(plan.id)}
                      >
                        <div className="planner-picker-plan__emoji">{plan.emoji}</div>
                        <div className="planner-picker-plan__body">
                          <strong>{plan.title}</strong>
                          <p>{formatSavedPlanMeta(plan)}</p>
                        </div>
                        <span className="planner-picker-plan__action">
                          {plannerPickerPlanId === plan.id ? t("my.pickingDay") : t("my.pickDay")}
                        </span>
                      </button>

                      {plannerPickerPlanId === plan.id ? (
                        <div className="planner-picker-plan__days">
                          {Array.from({ length: plan.days }, (_, index) => index + 1).map((day) => (
                            <button
                              key={`${plan.id}-day-${day}`}
                              type="button"
                              className="planner-picker-day"
                              onClick={() => moveSavedPlaceToPlanner(plannerPickerPlace, plan.id, day)}
                            >
                              {t("my.addToDay", { day })}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="planner-picker-modal__empty">
                  <p>{t("my.noPlansForPicker")}</p>
                </div>
              )}
            </div>
          </section>
        </div>
      ) : null}

      {accountDialog ? (
        <div
          className="account-modal"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setAccountDialog(null);
            }
          }}
        >
          <section className="account-modal__panel" role="dialog" aria-modal="true">
            <button
              type="button"
              className="account-modal__close"
              onClick={() => setAccountDialog(null)}
              aria-label={t("common.close")}
            >
              <X size={18} />
            </button>

            {accountDialog === "profile" ? (
              <>
                <div className="account-modal__header">
                  <h2>{t("my.editProfile")}</h2>
                  <p>{t("my.profileHint")}</p>
                </div>
                <label className="profile-field">
                  <span>{t("auth.signup.nickname")}</span>
                  <input
                    type="text"
                    value={nickname}
                    onChange={(event) => setNickname(event.target.value)}
                    placeholder={t("my.nicknamePlaceholder")}
                  />
                </label>
                <div className="profile-field profile-field--readonly">
                  <span>{t("auth.email")}</span>
                  <strong>{profile?.email ?? "-"}</strong>
                </div>
                <button
                  type="button"
                  className="button button--primary"
                  onClick={handleSaveProfile}
                  disabled={isSavingProfile}
                >
                  <PencilLine size={16} />
                  {isSavingProfile ? t("planner.vault.saving") : t("my.saveProfile")}
                </button>

                <div className="account-modal__danger-box">
                  <div className="account-modal__header account-modal__header--danger">
                    <h2>{t("my.deleteAccount")}</h2>
                    <p>{t("my.deleteHint")}</p>
                  </div>
                  <label className="profile-field">
                    <span>{t("my.currentPassword")}</span>
                    <input
                      type="password"
                      value={deletePassword}
                      onChange={(event) => setDeletePassword(event.target.value)}
                      placeholder={t("my.deletePasswordPlaceholder")}
                      autoComplete="current-password"
                    />
                  </label>
                  <button
                    type="button"
                    className="button button--ghost"
                    onClick={handleDeleteAccount}
                    disabled={isDeletingAccount}
                  >
                    <Trash2 size={16} />
                    {isDeletingAccount ? t("my.deletingAccount") : t("my.deleteAccount")}
                  </button>
                </div>
              </>
            ) : null}

            {accountDialog === "password" ? (
              <>
                <div className="account-modal__header">
                  <h2>{t("my.changePassword")}</h2>
                  <p>{t("my.passwordHint")}</p>
                </div>
                <label className="profile-field">
                  <span>{t("my.currentPassword")}</span>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    placeholder={t("my.currentPassword")}
                    autoComplete="current-password"
                  />
                </label>
                <label className="profile-field">
                  <span>{t("my.newPassword")}</span>
                  <input
                    type="password"
                    value={nextPassword}
                    onChange={(event) => setNextPassword(event.target.value)}
                    placeholder={t("my.newPasswordPlaceholder")}
                    autoComplete="new-password"
                  />
                </label>
                <label className="profile-field">
                  <span>{t("my.confirmNewPassword")}</span>
                  <input
                    type="password"
                    value={nextPasswordConfirm}
                    onChange={(event) => setNextPasswordConfirm(event.target.value)}
                    placeholder={t("my.confirmNewPlaceholder")}
                    autoComplete="new-password"
                  />
                </label>
                <button
                  type="button"
                  className="button button--primary"
                  onClick={handleChangePassword}
                  disabled={isChangingPassword}
                >
                  <LockKeyhole size={16} />
                  {isChangingPassword ? t("my.changing") : t("my.changePassword")}
                </button>
              </>
            ) : null}

          </section>
        </div>
      ) : null}

      <PlaceDetailSheet
        placeId={selectedPlaceId}
        open={Boolean(selectedPlaceId)}
        onClose={() => setSelectedPlaceId(null)}
      />
    </div>
  );
}
