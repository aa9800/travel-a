import { localizeServerMessage } from "@/i18n/serverMessages";
import { getLocale, translate, useLanguage, useT } from "@/i18n/LanguageProvider";
import type { CSSProperties } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  CalendarDays,
  Check,
  ChevronLeft,
  CopyPlus,
  Heart,
  LoaderCircle,
  MapPin,
  MessageSquare,
  Send,
  Share2,
  Trash2,
} from "lucide-react";
import type { PlannerStop, TravelRegion } from "@travel/shared";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PlannerCanvas } from "@/components/planner/PlannerCanvas";
import { PlaceDetailSheet } from "@/components/places/PlaceDetailSheet";
import { getDayAccent } from "@/lib/dayAccent";
import { formatDuration } from "@/lib/duration";
import { placeCategoryLabels } from "@/lib/placeCategories";
import {
  createCommunityComment,
  deleteCommunityComment,
  fetchCommunityRouteDetail,
  importCommunityRoute,
  saveCommunityPlace,
  toggleCommunityRouteBookmark,
  toggleCommunityRouteLike,
  type CommunityRouteDetail,
} from "@/lib/contentApi";
import type { PlannerRouteSegment } from "@/lib/tripsApi";

function getTransportLabel(value: string) {
  switch (value) {
    case "walk":
      return translate("planner.mode.walk");
    case "car":
      return translate("planner.mode.car");
    case "taxi":
      return translate("planner.mode.taxi");
    case "subway":
      return translate("planner.mode.subway");
    case "bus":
      return translate("planner.mode.bus");
    default:
      return translate("planner.mode.other");
  }
}

function formatCommentDate(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString(getLocale(), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// day.date is a calendar date ("YYYY-MM-DD"); build it from parts so no timezone moves it.
function formatDayDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");

  if (!match) {
    return value;
  }

  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(getLocale(), { month: "short", day: "numeric", weekday: "short" });
}

function mapRouteStopsToPlannerStops(route: CommunityRouteDetail): PlannerStop[] {
  return route.days.flatMap((day) =>
    day.stops.map((stop) => ({
      id: stop.id,
      name: stop.name,
      category: stop.category,
      categoryKey: stop.categoryKey,
      address: stop.address,
      lat: stop.lat,
      lng: stop.lng,
      time: stop.arrivalTime,
      congestion: 0,
      stayMinutes: 60,
      travelMinutes: stop.travelMinutes,
      transportType: stop.transportType,
      stopOrder: stop.order,
      dayNumber: day.dayNumber,
      distanceKm: stop.distanceKm,
      forked: false,
      position: {
        x: 24 + ((stop.order + day.dayNumber) % 4) * 14,
        y: 24 + ((stop.order + day.dayNumber * 2) % 5) * 12,
      },
    })),
  );
}

function buildSetupQuery(stop: CommunityRouteDetail["days"][number]["stops"][number]) {
  const params = new URLSearchParams({
    communityPlaceId: stop.placeId,
    communityPlaceName: stop.name,
    communityPlaceAddress: stop.address,
    communityPlaceCategoryKey: stop.categoryKey,
    communityPlaceLat: String(stop.lat),
    communityPlaceLng: String(stop.lng),
  });

  return `/setup?${params.toString()}`;
}

function getStopMediaVariant(categoryKey: PlannerStop["categoryKey"]) {
  switch (categoryKey) {
    case "cafe":
      return "cafe";
    case "transport":
    case "lodging":
      return "transport";
    case "view":
      return "view";
    default:
      return "activity";
  }
}

function buildCommunityRouteSegments(route: CommunityRouteDetail): PlannerRouteSegment[] {
  return route.days.flatMap((day) =>
    day.stops.flatMap((stop, index, stops) => {
      const nextStop = stops[index + 1];

      if (!nextStop) {
        return [];
      }

      return [
        {
          id: `${stop.id}-${nextStop.id}`,
          label: `${stop.name} -> ${nextStop.name}`,
          mode: nextStop.transportType || stop.transportType || "walk",
          distanceKm: Number(nextStop.distanceKm ?? 0),
          travelMinutes: Number(nextStop.travelMinutes ?? 0),
          dayNumber: day.dayNumber,
          path: [
            { lat: Number(stop.lat), lng: Number(stop.lng) },
            { lat: Number(nextStop.lat), lng: Number(nextStop.lng) },
          ],
        },
      ];
    }),
  );
}

export function CommunityRoutePage() {
  const t = useT();
  const [lang] = useLanguage();
  const navigate = useNavigate();
  const { routeId = "" } = useParams();
  const loadedRouteIdRef = useRef("");
  const [route, setRoute] = useState<CommunityRouteDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [importing, setImporting] = useState(false);
  const [liking, setLiking] = useState(false);
  const [bookmarking, setBookmarking] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [commenting, setCommenting] = useState(false);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);
  const [savingPlaceId, setSavingPlaceId] = useState<string | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function loadRoute() {
      if (!routeId) {
        return;
      }

      const isSameRouteRefresh = loadedRouteIdRef.current === routeId;
      if (!isSameRouteRefresh) {
        setLoading(true);
        setFeedback("");
      }
      setError("");

      try {
        const data = await fetchCommunityRouteDetail(routeId);

        if (!isMounted) {
          return;
        }

        loadedRouteIdRef.current = routeId;
        setRoute(data.route);
      } catch (loadError) {
        if (!isMounted) {
          return;
        }

        setError(
          loadError instanceof Error
            ? loadError.message
            : translate("route.loadError"),
        );
        if (!isSameRouteRefresh) {
          setRoute(null);
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    void loadRoute();

    return () => {
      isMounted = false;
    };
  }, [routeId, lang]);

  const plannerStops = useMemo(() => (route ? mapRouteStopsToPlannerStops(route) : []), [route]);
  const plannerRouteSegments = useMemo(
    () => (route ? buildCommunityRouteSegments(route) : []),
    [route],
  );
  const travelRegion = useMemo<TravelRegion>(
    () => (route?.travelRegion as TravelRegion | undefined) ?? "korea",
    [route],
  );
  const summary = useMemo(() => {
    const allStops = route ? route.days.flatMap((day) => day.stops) : [];

    return {
      totalDistanceKm: allStops.reduce((sum, stop) => sum + stop.distanceKm, 0),
      totalTravelMinutes: allStops.reduce((sum, stop) => sum + stop.travelMinutes, 0),
      optimizationScore: 92,
    };
  }, [route]);

  async function handleImportRoute() {
    if (!route) {
      return;
    }

    setImporting(true);
    setFeedback("");
    setError("");

    try {
      const result = await importCommunityRoute(route.id);
      setFeedback(localizeServerMessage(result.message, "common.done"));
      navigate(`/setup?tripId=${result.imported.tripId}`);
    } catch (importError) {
      setError(
        importError instanceof Error
          ? importError.message
          : translate("route.importError"),
      );
    } finally {
      setImporting(false);
    }
  }

  async function handleToggleLike() {
    if (!route) {
      return;
    }

    setLiking(true);
    setFeedback("");
    setError("");

    try {
      const result = await toggleCommunityRouteLike(route.id);
      setRoute((current) =>
        current
          ? {
              ...current,
              likes: result.likeCount,
              likedByMe: result.liked,
            }
          : current,
      );
      setFeedback(localizeServerMessage(result.message, "common.done"));
    } catch (likeError) {
      setError(
        likeError instanceof Error
          ? likeError.message
          : translate("route.likeError"),
      );
    } finally {
      setLiking(false);
    }
  }

  async function handleToggleBookmark() {
    if (!route) {
      return;
    }

    setBookmarking(true);
    setFeedback("");
    setError("");

    try {
      const result = await toggleCommunityRouteBookmark(route.id);
      setRoute((current) =>
        current
          ? {
              ...current,
              bookmarkedByMe: result.bookmarked,
            }
          : current,
      );
      setFeedback(localizeServerMessage(result.message, "common.done"));
    } catch (bookmarkError) {
      setError(
        bookmarkError instanceof Error
          ? bookmarkError.message
          : translate("route.bookmarkError"),
      );
    } finally {
      setBookmarking(false);
    }
  }

  async function handleShareRoute() {
    if (!route) {
      return;
    }

    setSharing(true);
    setFeedback("");
    setError("");

    try {
      await navigator.clipboard.writeText(`${window.location.origin}/community/${route.id}`);
      setFeedback(translate("route.shareCopied"));
    } catch {
      setError(translate("route.shareFailed"));
    } finally {
      setSharing(false);
    }
  }

  async function handleSavePlace(stop: CommunityRouteDetail["days"][number]["stops"][number]) {
    setSavingPlaceId(stop.placeId);
    setFeedback("");
    setError("");

    try {
      const result = await saveCommunityPlace(stop.placeId);
      setFeedback(localizeServerMessage(result.message, "common.done"));
      setRoute((current) =>
        current
          ? {
              ...current,
              days: current.days.map((day) => ({
                ...day,
                stops: day.stops.map((dayStop) =>
                  dayStop.placeId === stop.placeId ? { ...dayStop, isSaved: true } : dayStop,
                ),
              })),
            }
          : current,
      );
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : translate("route.savePlaceError"),
      );
    } finally {
      setSavingPlaceId(null);
    }
  }

  async function handleCreateComment() {
    if (!route || !commentText.trim()) {
      setError(translate("route.commentRequired"));
      return;
    }

    setCommenting(true);
    setFeedback("");
    setError("");

    try {
      const result = await createCommunityComment(route.id, commentText.trim());
      setRoute((current) =>
        current
          ? {
              ...current,
              comments: result.commentCount,
              commentItems: [...current.commentItems, result.comment],
            }
          : current,
      );
      setCommentText("");
    } catch (commentError) {
      setError(
        commentError instanceof Error
          ? commentError.message
          : translate("route.commentError"),
      );
    } finally {
      setCommenting(false);
    }
  }

  async function handleDeleteComment(commentId: string) {
    if (!route) {
      return;
    }

    setDeletingCommentId(commentId);
    setFeedback("");
    setError("");

    try {
      const result = await deleteCommunityComment(route.id, commentId);
      setRoute((current) =>
        current
          ? {
              ...current,
              comments: result.commentCount,
              commentItems: current.commentItems.filter((comment) => comment.id !== result.commentId),
            }
          : current,
      );
      setFeedback(localizeServerMessage(result.message, "common.done"));
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : translate("route.commentDeleteError"),
      );
    } finally {
      setDeletingCommentId(null);
    }
  }

  if (loading) {
    return (
      <div className="single-column-page">
        <section className="community-feed-empty">
          <LoaderCircle size={18} className="spin" />
          <p>{t("route.loading")}</p>
        </section>
      </div>
    );
  }

  if (!route) {
    return (
      <div className="single-column-page">
        {error ? <p className="form-feedback form-feedback--error">{error}</p> : null}
        <section className="community-feed-empty">
          <p>{t("route.notFound")}</p>
          <Link to="/community" className="button button--secondary">
            {t("route.backToCommunity")}
          </Link>
        </section>
      </div>
    );
  }

  return (
    <div className="single-column-page">
      {error ? <p className="form-feedback form-feedback--error">{error}</p> : null}
      {feedback ? <p className="form-feedback form-feedback--success">{feedback}</p> : null}

      <div className="community-route-shell">
        <div className="community-route-topbar">
          <Link to="/community" className="community-route-back">
            <ChevronLeft size={16} />
            {t("route.backToCommunity")}
          </Link>
        </div>

        <section className="community-route-layout">
          <div className="community-route-main">
            <article className="community-route-hero">
              <div className="community-route-hero__meta">
                <span>{route.tags.map((tag) => `#${tag}`).join(" ")}</span>
              </div>

              <h1>{route.title}</h1>

              <div className="community-route-hero__author-row">
                <div className="community-route-hero__avatar">{route.author.slice(0, 1)}</div>
                <div className="community-route-hero__author-copy">
                  <strong>{route.author}</strong>
                  <p>{t("route.destNights", { destination: route.destination, nights: Math.max(route.daysCount - 1, 0), days: route.daysCount })}</p>
                </div>
                <div className="community-route-hero__stats">
                  <span>
                    <Heart size={14} />
                    {route.likes}
                  </span>
                  <span>
                    <CopyPlus size={14} />
                    {t("route.forkedBy", { count: route.forkCount })}
                  </span>
                </div>
              </div>

              <p>{route.description}</p>

              <div className="community-route-hero__period">
                <CalendarDays size={16} />
                {t("route.period", { range: route.dateRange })}
              </div>
            </article>

            <article className="community-route-map-card">
              <PlannerCanvas
                stops={plannerStops}
                routeSegments={plannerRouteSegments}
                summary={summary}
                travelRegion={travelRegion}
                showSummary={false}
              />
            </article>

            <div className="community-route-days">
              {route.days.map((day) => {
                const dayAccent = getDayAccent(day.dayNumber);

                return (
                <article
                  key={day.id}
                  className="community-route-day-card"
                  style={
                    {
                      "--day-accent": dayAccent.solid,
                      "--day-deep": dayAccent.deep,
                      "--day-soft": dayAccent.soft,
                      "--day-border": dayAccent.border,
                      "--day-text": dayAccent.text,
                      "--day-glow": dayAccent.glow,
                    } as CSSProperties
                  }
                >
                  <div className="community-route-day-card__header">
                    <span className="community-route-day-card__badge">Day {day.dayNumber}</span>
                    <div>
                      <h2>{t("route.dayTitle", { day: day.dayNumber, destination: route.destination })}</h2>
                      <p>{formatDayDate(day.date)}</p>
                    </div>
                  </div>

                  <div className="community-route-stop-list">
                    {day.stops.map((stop) => (
                      <div key={stop.id} className="community-route-stop-card">
                        <div className="community-route-stop-card__rail">
                          <span>{stop.order}</span>
                        </div>

                        <div
                          className={`community-route-stop-card__media community-route-stop-card__media--${getStopMediaVariant(
                            stop.categoryKey,
                          )}`}
                        >
                          <span>{placeCategoryLabels[stop.categoryKey] ?? stop.category}</span>
                        </div>

                        <div className="community-route-stop-card__body">
                          <div className="community-route-stop-card__top">
                            <span className="community-route-stop-card__time">{stop.arrivalTime}</span>
                            <div className="community-route-stop-card__top-actions">
                              <button
                                type="button"
                                className="button button--ghost button--compact"
                                onClick={() => {
                                  if (stop.placeId) {
                                    setSelectedPlaceId(stop.placeId);
                                  }
                                }}
                              >
                                {t("planner.stop.details")}
                              </button>
                              {stop.isSaved ? (
                                <span className="button button--secondary button--compact is-static">
                                  <Check size={14} />
                                  {t("route.saved")}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="button button--secondary button--compact"
                                  onClick={() => void handleSavePlace(stop)}
                                  disabled={savingPlaceId === stop.placeId}
                                >
                                  {savingPlaceId === stop.placeId ? (
                                    <LoaderCircle size={14} className="spin" />
                                  ) : (
                                    <Check size={14} />
                                  )}
                                  {t("route.savePlace")}
                                </button>
                              )}

                              <button
                                type="button"
                                className="button button--secondary button--compact"
                                onClick={() => navigate(buildSetupQuery(stop))}
                              >
                                <CopyPlus size={14} />
                                {t("route.addToTrip")}
                              </button>
                            </div>
                          </div>

                          <h3>{stop.name}</h3>
                          <p className="community-route-stop-card__address">
                            <MapPin size={14} />
                            {stop.address || stop.region}
                          </p>

                          <div className="community-route-stop-card__travel">
                            <span>{getTransportLabel(stop.transportType)}</span>
                            <span>{t("planner.move", { duration: formatDuration(stop.travelMinutes, lang) })}</span>
                            <span>{stop.distanceKm.toFixed(1)}km</span>
                          </div>

                          <div className="community-route-stop-card__memo">
                            <strong>{t("route.authorTip")}</strong>
                            <p>
                              {stop.memo || t("route.defaultMemo")}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </article>
              )})}
            </div>

            <article className="community-route-comments">
              <div className="community-route-comments__header">
                <div>
                  <span>
                    <MessageSquare size={15} />
                    {t("route.comments")}
                  </span>
                  <h2>{t("route.commentCount", { count: route.comments })}</h2>
                </div>
              </div>

              <div className="community-route-comment-form">
                <textarea
                  value={commentText}
                  onChange={(event) => setCommentText(event.target.value)}
                  placeholder={t("route.commentPlaceholder")}
                  maxLength={500}
                />
                <div>
                  <span>{commentText.length}/500</span>
                  <button
                    type="button"
                    className="button button--primary"
                    onClick={() => void handleCreateComment()}
                    disabled={commenting}
                  >
                    {commenting ? <LoaderCircle size={16} className="spin" /> : <Send size={16} />}
                    {commenting ? t("route.posting") : t("route.postComment")}
                  </button>
                </div>
              </div>

              {route.commentItems.length > 0 ? (
                <div className="community-route-comment-list">
                  {route.commentItems.map((comment) => (
                    <article key={comment.id} className="community-route-comment">
                      <div className="community-route-comment__avatar">
                        {comment.author.slice(0, 1)}
                      </div>
                      <div className="community-route-comment__body">
                        <div className="community-route-comment__meta">
                          <strong>{comment.author}</strong>
                          <span>{formatCommentDate(comment.createdAt)}</span>
                        </div>
                        <p>{comment.content}</p>
                      </div>
                      {comment.isMine ? (
                        <button
                          type="button"
                          className="community-route-comment__delete"
                          onClick={() => void handleDeleteComment(comment.id)}
                          disabled={deletingCommentId === comment.id}
                        >
                          {deletingCommentId === comment.id ? (
                            <LoaderCircle size={14} className="spin" />
                          ) : (
                            <Trash2 size={14} />
                          )}
                        </button>
                      ) : null}
                    </article>
                  ))}
                </div>
              ) : (
                <div className="community-route-comments__empty">
                  {t("route.noComments")}
                </div>
              )}
            </article>
          </div>

          <aside className="community-route-side">
            <div className="community-route-action-card">
              <h2>{t("route.ctaTitle")}</h2>
              <p>
                {t("route.ctaBody")}
              </p>

              <button
                type="button"
                className="button button--primary community-route-action-card__button"
                onClick={() => void handleImportRoute()}
                disabled={importing}
              >
                {importing ? <LoaderCircle size={16} className="spin" /> : <CopyPlus size={16} />}
                {importing ? t("route.importing") : t("route.import")}
              </button>

              <div className="community-route-action-card__buttons">
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => void handleToggleLike()}
                  disabled={liking}
                >
                  {liking ? <LoaderCircle size={16} className="spin" /> : <Heart size={16} />}
                  {route.likedByMe ? t("route.unlike") : t("route.like")}
                </button>

                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => void handleToggleBookmark()}
                  disabled={bookmarking}
                >
                  {bookmarking ? <LoaderCircle size={16} className="spin" /> : <Bookmark size={16} />}
                  {route.bookmarkedByMe ? t("route.unbookmark") : t("route.bookmark")}
                </button>
              </div>

              <div className="community-route-action-card__buttons">
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => void handleShareRoute()}
                  disabled={sharing}
                >
                  {sharing ? <LoaderCircle size={16} className="spin" /> : <Share2 size={16} />}
                  {t("route.share")}
                </button>
              </div>

              <div className="community-route-action-card__stats">
                <span>
                  <Heart size={14} />
                  {t("route.likesCount", { count: route.likes })}
                </span>
                <span>
                  <CalendarDays size={14} />
                  {route.dateRange}
                </span>
              </div>
            </div>
          </aside>
        </section>
      </div>

      <PlaceDetailSheet
        placeId={selectedPlaceId}
        open={Boolean(selectedPlaceId)}
        onClose={() => setSelectedPlaceId(null)}
      />
    </div>
  );
}
