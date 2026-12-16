import type { Language } from "@/i18n/LanguageProvider";

const units: Record<Language, { hour: string; minute: string; gap: string }> = {
  ko: { hour: "시간", minute: "분", gap: "" },
  en: { hour: "h", minute: "min", gap: " " },
};

/** Minutes as readable text: 400 -> "6시간 40분" / "6 h 40 min", 45 -> "45분" / "45 min". */
export function formatDuration(totalMinutes: number, lang: Language): string {
  const { hour, minute, gap } = units[lang];
  const safeMinutes = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0;
  const hours = Math.floor(safeMinutes / 60);
  const minutes = safeMinutes % 60;
  const parts: string[] = [];

  if (hours > 0) parts.push(`${hours}${gap}${hour}`);
  if (minutes > 0 || hours === 0) parts.push(`${minutes}${gap}${minute}`);

  return parts.join(" ");
}
