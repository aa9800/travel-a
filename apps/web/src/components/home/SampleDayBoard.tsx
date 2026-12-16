import { useState } from "react";
import { useT } from "@/i18n/LanguageProvider";
import type { MessageKey } from "@/i18n/ko";

type Lang = "en" | "ko";

type SampleStop = {
  time: string;
  nameKey: MessageKey;
  shortKey: MessageKey;
  x: number;
  y: number;
  lx: number;
  ly: number;
  anchor: "start" | "middle" | "end";
  fromVideo?: boolean;
};

type SampleDay = {
  day: number;
  color: string;
  stops: SampleStop[];
};

// Illustrative sample trip for the landing page. Not user data.
const sampleDays: SampleDay[] = [
  {
    day: 1,
    color: "var(--d1)",
    stops: [
      {
        time: "10:20",
        nameKey: "home.sampleStop.airportName",
        shortKey: "home.sampleStop.airportShort",
        x: 262,
        y: 66,
        lx: 262,
        ly: 46,
        anchor: "middle",
      },
      {
        time: "11:40",
        nameKey: "home.sampleStop.hamdeokName",
        shortKey: "home.sampleStop.hamdeokShort",
        x: 372,
        y: 74,
        lx: 378,
        ly: 54,
        anchor: "start",
        fromVideo: true,
      },
      {
        time: "14:10",
        nameKey: "home.sampleStop.seongsanName",
        shortKey: "home.sampleStop.seongsanShort",
        x: 548,
        y: 128,
        lx: 544,
        ly: 108,
        anchor: "end",
        fromVideo: true,
      },
      {
        time: "16:30",
        nameKey: "home.sampleStop.seopjikojiName",
        shortKey: "home.sampleStop.seopjikojiShort",
        x: 532,
        y: 166,
        lx: 516,
        ly: 184,
        anchor: "end",
        fromVideo: true,
      },
    ],
  },
  {
    day: 2,
    color: "var(--d2)",
    stops: [
      {
        time: "09:30",
        nameKey: "home.sampleStop.dongmunName",
        shortKey: "home.sampleStop.dongmunShort",
        x: 286,
        y: 82,
        lx: 302,
        ly: 86,
        anchor: "start",
      },
      {
        time: "11:50",
        nameKey: "home.sampleStop.hyeopjaeName",
        shortKey: "home.sampleStop.hyeopjaeShort",
        x: 92,
        y: 118,
        lx: 92,
        ly: 98,
        anchor: "middle",
        fromVideo: true,
      },
      {
        time: "14:00",
        nameKey: "home.sampleStop.osullocName",
        shortKey: "home.sampleStop.osullocShort",
        x: 168,
        y: 214,
        lx: 152,
        ly: 218,
        anchor: "end",
        fromVideo: true,
      },
      {
        time: "16:40",
        nameKey: "home.sampleStop.sanbangsanName",
        shortKey: "home.sampleStop.sanbangsanShort",
        x: 214,
        y: 236,
        lx: 230,
        ly: 240,
        anchor: "start",
      },
    ],
  },
];

function linePath(stops: SampleStop[]) {
  return stops.map((stop, index) => `${index === 0 ? "M" : "L"}${stop.x} ${stop.y}`).join(" ");
}

export function SampleDayBoard(_props: { lang?: Lang }) {
  const t = useT();
  const [activeDay, setActiveDay] = useState<number | null>(null);

  return (
    <figure className="sample-board" aria-label={t("home.sampleBoardTitle")}>
      <figcaption className="sample-board__caption">
        <span>{t("home.sampleBoardTitle")}</span>
        <span className="sample-board__tag">{t("home.sampleBoardTag")}</span>
      </figcaption>

      <div className="sample-board__body">
        <svg
          className="sample-board__map"
          viewBox="0 0 620 290"
          role="img"
          aria-label={t("home.sampleBoardMapLabel")}
        >
          <path
            className="sample-board__island"
            d="M58 142 C59 130 63 118 72 108 C81 98 95 91 112 84 C129 77 155 69 176 64 C197 59 218 57 238 54 C258 51 277 48 296 47 C315 46 333 48 352 50 C371 52 392 53 410 56 C428 59 445 65 462 70 C479 75 497 81 512 88 C527 95 541 102 552 110 C563 118 573 127 576 136 C579 145 576 157 572 166 C568 175 562 184 552 192 C542 200 529 207 514 214 C499 221 481 228 462 234 C443 240 423 246 402 250 C381 254 360 257 338 259 C316 261 291 264 268 263 C245 262 219 260 198 256 C177 252 157 247 140 240 C123 233 108 224 96 214 C84 204 72 194 66 182 C60 170 57 154 58 142 Z"
          />
          <path className="sample-board__peak" d="M300 150 l14 -22 l14 22 z" />

          {sampleDays.map((day) => {
            const dimmed = activeDay !== null && activeDay !== day.day;
            const highlighted = activeDay === day.day;
            return (
              <g
                key={day.day}
                className={dimmed ? "sample-board__day is-dimmed" : "sample-board__day"}
                style={{ ["--line" as string]: day.color }}
              >
                <path className="sample-board__line" d={linePath(day.stops)} pathLength={1} />
                {day.stops.map((stop, index) => (
                  <g key={stop.nameKey}>
                    <circle
                      className="sample-board__station"
                      cx={stop.x}
                      cy={stop.y}
                      r={10}
                    />
                    <text
                      className="sample-board__num"
                      x={stop.x}
                      y={stop.y}
                      dy="3.5"
                    >
                      {index + 1}
                    </text>
                    {highlighted ? (
                      <text
                        className="sample-board__label"
                        x={stop.lx}
                        y={stop.ly}
                        textAnchor={stop.anchor}
                      >
                        {t(stop.shortKey)}
                      </text>
                    ) : null}
                  </g>
                ))}
              </g>
            );
          })}

          <g className="sample-board__compass" transform="translate(588 32)" aria-hidden="true">
            <path d="M0 -13 L4.5 3 L0 0.5 L-4.5 3 Z" />
            <text dy="16">N</text>
          </g>
        </svg>

        <ol className="sample-board__days">
          {sampleDays.map((day) => (
            <li
              key={day.day}
              className="sample-board__daycol"
              style={{ ["--day" as string]: day.color }}
              onMouseEnter={() => setActiveDay(day.day)}
              onMouseLeave={() => setActiveDay(null)}
              onClick={() => setActiveDay((current) => (current === day.day ? null : day.day))}
            >
              <button
                type="button"
                className="day-chip sample-board__daybtn"
                style={{ ["--day" as string]: day.color }}
                aria-pressed={activeDay === day.day}
                onFocus={() => setActiveDay(day.day)}
                onBlur={() => setActiveDay(null)}
                onClick={(event) => {
                  event.stopPropagation();
                  setActiveDay((current) => (current === day.day ? null : day.day));
                }}
              >
                {t("home.sampleBoardDay", { day: day.day })}
              </button>
              <ol className="sample-board__stops">
                {day.stops.map((stop) => (
                  <li key={stop.nameKey} className="sample-board__stop">
                    <time className="sample-board__time">{stop.time}</time>
                    <span className="sample-board__name">{t(stop.nameKey)}</span>
                    {stop.fromVideo ? (
                      <span className="sample-board__source">{t("home.sampleBoardFromVideo")}</span>
                    ) : null}
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      </div>
    </figure>
  );
}
