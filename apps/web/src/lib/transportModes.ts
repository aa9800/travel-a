import type { MessageKey } from "@/i18n/ko";

/** Transport modes the planner offers, in the order of the setup select. */
export const TRANSPORT_MODES = ["walk", "subway", "bus", "car", "taxi"] as const;

type TransportMode = (typeof TRANSPORT_MODES)[number];

const MODE_LABEL_KEY: Record<TransportMode, MessageKey> = {
  walk: "planner.mode.walk",
  subway: "planner.mode.subway",
  bus: "planner.mode.bus",
  car: "planner.mode.car",
  taxi: "planner.mode.taxi",
};

/** The label key of a known mode, or `fallback` for anything else (callers differ: null or "other"). */
export function getTransportModeKey<Fallback extends MessageKey | null>(
  mode: string | undefined,
  fallback: Fallback,
): MessageKey | Fallback {
  return TRANSPORT_MODES.includes(mode as TransportMode) ? MODE_LABEL_KEY[mode as TransportMode] : fallback;
}
