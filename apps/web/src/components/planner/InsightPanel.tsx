import { useId, useState } from "react";
import { useLanguage, useT } from "@/i18n/LanguageProvider";
import type { ReactNode } from "react";
import { Flag, Route, Timer, Info } from "lucide-react";
import { formatDuration } from "@/lib/duration";
import { buildServerBriefingLines, dropRepeatedWalkNotes, formatBriefingKm, type BriefingLineContent, type RouteBriefing } from "@/lib/routeBriefing";
import type { PlannerBriefingNote, PlannerUnscheduled } from "@/lib/tripsApi";

type InsightPanelProps = {
  briefing: RouteBriefing;
  dayNumber: number;
  notes?: PlannerBriefingNote[];
  unscheduled?: PlannerUnscheduled | null;
};

type BriefingLine = {
  key: string;
  icon: ReactNode;
  content: BriefingLineContent;
};

/** Fill a message template, wrapping each filled-in value in <strong> so the numbers stand out. */
function emphasize(template: string, params: Record<string, string | number>) {
  return template.split(/\{(\w+)\}/g).map((part, index) =>
    index % 2 === 1 && part in params ? <strong key={index}>{params[part]}</strong> : part,
  );
}

const START_BRIEFING_KEYS = {
  start: "planner.briefing.start",
  lodging: "planner.briefing.fromLodging",
  carryOver: "planner.briefing.carryOver",
} as const;

export function InsightPanel({ briefing, dayNumber, notes = [], unscheduled }: InsightPanelProps) {
  const t = useT();
  const [lang] = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const lines: BriefingLine[] = [];

  if (briefing.start) {
    lines.push({
      key: "start",
      icon: <Flag size={15} />,
      content: {
        key: START_BRIEFING_KEYS[briefing.start.kind],
        params: { name: briefing.start.name },
      },
    });
  }

  if (briefing.travel) {
    lines.push({
      key: "travel",
      icon: <Route size={15} />,
      content: {
        key: "planner.briefing.travel",
        params: {
          km: formatBriefingKm(briefing.travel.distanceKm),
          duration: formatDuration(briefing.travel.minutes, lang),
        },
      },
    });
  }

  // After the travel total, so the folded panel keeps showing the total.
  if (briefing.end) {
    lines.push({
      key: "end",
      icon: <Flag size={15} />,
      content: { key: "planner.briefing.toLodging", params: { name: briefing.end.name } },
    });
  }

  if (briefing.longestLeg) {
    lines.push({
      key: "longest",
      icon: <Timer size={15} />,
      content: {
        key: "planner.briefing.longest",
        params: {
          label: briefing.longestLeg.label,
          km: formatBriefingKm(briefing.longestLeg.distanceKm),
          duration: formatDuration(briefing.longestLeg.minutes, lang),
        },
      },
    });
  }

  for (const [index, content] of buildServerBriefingLines(dropRepeatedWalkNotes(notes, briefing.travel), unscheduled, lang).entries()) {
    lines.push({ key: `note-${index}`, icon: <Info size={15} />, content });
  }

  // Nothing to brief (e.g. one stop, no start point, not optimized yet): no empty panel.
  if (lines.length === 0) return null;

  return (
    <section className={`insight-panel${expanded ? " is-expanded" : ""}`} aria-labelledby="route-briefing-title">
      <div className="insight-panel__heading">
        <h3 id="route-briefing-title">{t("planner.insight.title", { day: dayNumber })}</h3>
        <button
          type="button"
          className="insight-panel__toggle"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((current) => !current)}
        >
          {t(expanded ? "common.collapse" : "common.showMore")}
        </button>
      </div>
      <ul id={listId} className="insight-panel__list">
        {lines.map(({ key, icon, content }) => (
          <li key={key} className="insight-card">
            <span className="insight-card__icon" aria-hidden="true">{icon}</span>
            <p>{"text" in content ? content.text : emphasize(t(content.key), content.params)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
