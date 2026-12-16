import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { env } from "../../config/env.js";
import { consumeApiDailyQuota } from "../../lib/apiUsageCap.js";
import {
  completeVideoExtraction,
  createVideoExtraction,
  failVideoExtraction,
  getAiLabOverview,
  saveExtractedPlaces,
} from "./aiLab.repository.js";
import { buildYtDlpArgs, extractYouTubeVideoId, toCanonicalYouTubeUrl } from "./youtubeUrl.js";

// Tests replace execFile here so they never spawn yt-dlp.
export const aiLabRuntime = {
  execFile: promisify(execFile),
};
const YT_DLP_TIMEOUT_MS = 30_000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// yt-dlp is not bundled. Set YT_DLP_PATH, put yt-dlp on PATH, or drop a local
// (git-ignored) binary into tools/.
function getYtDlpExecutableCandidates() {
  return [
    env.ytDlp?.path,
    "yt-dlp",
    path.resolve(__dirname, "../../../../../tools/yt-dlp.exe"),
    path.resolve(__dirname, "../../../../../tools/yt-dlp"),
  ].filter(Boolean);
}

const KOREAN_PLACE_SUFFIXES = [
  "자연휴양림",
  "아쿠아리움",
  "스카이워크",
  "연무장길",
  "해수욕장",
  "한옥마을",
  "벽화마을",
  "케이블카",
  "테마파크",
  "포차거리",
  "가로수길",
  "랜드마크",
  "베이커리",
  "터미널",
  "전망대",
  "박물관",
  "미술관",
  "수목원",
  "식물원",
  "동물원",
  "천문대",
  "기념관",
  "도서관",
  "휴양림",
  "비자림",
  "둘레길",
  "올레길",
  "리단길",
  "해안로",
  "일출봉",
  "야시장",
  "브리지",
  "리조트",
  "아울렛",
  "백화점",
  "숲길",
  "공항",
  "타워",
  "공원",
  "해변",
  "시장",
  "거리",
  "마을",
  "카페",
  "호텔",
  "광장",
  "성당",
  "사원",
  "호수",
  "온천",
  "폭포",
  "계곡",
  "동굴",
  "오름",
  "대교",
  "항구",
  "포구",
  "부두",
  "사찰",
  "서원",
  "향교",
  "성곽",
  "맛집",
  "식당",
  "포차",
  "역",
  "궁",
  "숲",
  "성",
  "산",
  "섬",
];

const KOREAN_NON_PLACE_WORDS = new Set([
  "가능성",
  "완성",
  "특성",
  "감성",
  "개성",
  "여성",
  "남성",
  "구성",
  "생성",
  "정성",
  "인성",
  "안정성",
  "편의성",
  "접근성",
  "효율성",
  "다양성",
  "중요성",
  "필요성",
  "위험성",
  "안전성",
  "예산",
  "계산",
  "생산",
  "출산",
  "자산",
  "재산",
  "등산",
  "분산",
  "확산",
  "국산",
  "특산",
  "우산",
  "부동산",
  "파산",
  "결산",
  "합산",
  "정산",
  "지역",
  "구역",
  "번역",
  "면역",
  "전역",
  "무역",
  "내역",
  "주역",
  "배역",
  "권역",
  "해역",
  "유역",
  "영역",
  "먹거리",
  "볼거리",
  "즐길거리",
  "놀거리",
  "살거리",
  "길거리",
  "이동거리",
  "이동 거리",
  "총 거리",
  "도보 거리",
  "직선 거리",
  "주행 거리",
  "왕복 거리",
  "미궁",
  "주식시장",
  "주식 시장",
  "부동산시장",
  "부동산 시장",
  "국내시장",
  "해외시장",
  "출발역",
  "도착역",
  "환승역",
  "다음역",
  "이번역",
  "유명 맛집",
  "근처 맛집",
  "현지 맛집",
  "로컬 맛집",
]);

const KOREAN_PROPER_LANDMARKS = new Set([
  "비자림",
  "연무장길",
  "가로수길",
]);

const KOREAN_SUFFIX_ONLY_SET = new Set(
  KOREAN_PLACE_SUFFIXES.filter((suffix) => !KOREAN_PROPER_LANDMARKS.has(suffix)),
);

const KOREAN_LEADING_MODIFIERS = new Set([
  "오늘",
  "내일",
  "어제",
  "여기",
  "여기가",
  "여기는",
  "저기",
  "저기가",
  "바로",
  "정말",
  "진짜",
  "너무",
  "완전",
  "엄청",
  "가장",
  "제일",
  "그리고",
  "그래서",
  "그런데",
  "하지만",
  "다음은",
  "다음으로",
  "먼저",
  "마지막으로",
  "이번",
  "이번에",
  "이번엔",
  "거기",
  "거기가",
  "거기는",
  "동네",
  "골목",
  "현지",
  "로컬",
  "숨은",
  "숨겨진",
  "작은",
  "큰",
  "새",
  "옛",
  "여러",
  "많은",
  "모든",
  "다른",
  "어떤",
  "이런",
  "저런",
  "그런",
  "우리",
  "제가",
  "저는",
  "나는",
  "우리가",
  "유명한",
  "예쁜",
  "아름다운",
  "멋진",
  "좋은",
  "맛있는",
  "가까운",
  "근처",
  "근처에",
  "주변",
  "주변에",
  "앞에",
  "뒤에",
  "옆에",
  "아침에",
  "점심에",
  "저녁에",
  "오전에",
  "오후에",
  "도착한",
  "들른",
  "다녀온",
  "추천하는",
  "인기",
  "최고의",
  "첫",
  "둘째",
  "셋째",
  "1일차",
  "2일차",
  "3일차",
]);

const KOREAN_SENTENCE_BREAK_SUFFIX =
  /(?:았어요|었어요|했어요|였어요|습니다|ㅂ니다|네요|군요|거든요|잖아요|고요|는데|해서|가고|오고|먹고|마시고|보고|타고|걷고|찍고|들렀다가|갔다가|왔다가|걸어서)$/;

const KOREAN_ADNOMINAL_MODIFIER_SUFFIX =
  /(?:던|있는|없는|하는|되는|가는|오는|보는|먹는|걷는|작은|큰|넓은|좁은|높은|낮은|깊은|오래된|새로운|다양한|특별한|조용한|깔끔한|깨끗한|따뜻한|시원한|유명한|아기자기한|감성적인|대표적인)$/;

const KOREAN_CHAPTER_PARTICLES_PATTERN =
  "에서|으로|까지|부터|이랑|이나|처럼|보다";

const KOREAN_STANDALONE_PARTICLES = new Set([
  "에서",
  "으로",
  "까지",
  "부터",
  "이랑",
  "이나",
  "처럼",
  "보다",
  "로",
  "에",
  "을",
  "를",
  "이",
  "가",
  "은",
  "는",
  "도",
  "만",
  "의",
  "와",
  "과",
  "랑",
  "나",
]);

const KOREAN_PARTICLES_PATTERN =
  "에서|으로|까지|부터|이랑|이나|처럼|보다|로|에|을|를|이|가|은|는|도|만|의|와|과|랑|나";

const ENGLISH_PLACE_SUFFIXES = [
  "Observatory",
  "Cathedral",
  "Restaurant",
  "Boardwalk",
  "Promenade",
  "University",
  "Viewpoint",
  "Monastery",
  "Aquarium",
  "Basilica",
  "Terminal",
  "Mountain",
  "Fountain",
  "Fortress",
  "District",
  "Overlook",
  "Roastery",
  "Airport",
  "Station",
  "Village",
  "Gallery",
  "Library",
  "Theater",
  "Theatre",
  "Quarter",
  "Factory",
  "Terrace",
  "Museum",
  "Palace",
  "Forest",
  "Street",
  "Temple",
  "Castle",
  "Island",
  "Bridge",
  "Shrine",
  "Garden",
  "Harbour",
  "Harbor",
  "Canyon",
  "Valley",
  "Center",
  "Centre",
  "Canals",
  "Winery",
  "Pagoda",
  "Bakery",
  "Market",
  "Square",
  "Canal",
  "Tower",
  "Beach",
  "Hotel",
  "Plaza",
  "Falls",
  "Alley",
  "Park",
  "Cafe",
  "Lake",
  "Pier",
  "Mall",
  "Pond",
  "Sign",
  "Fort",
  "Hall",
  "Bay",
  "Zoo",
  "Oka",
];

const ENGLISH_SUFFIX_ONLY_SET = new Set(
  ENGLISH_PLACE_SUFFIXES.map((suffix) => suffix.toLowerCase()),
);

const ENGLISH_LEADING_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "then",
  "next",
  "first",
  "second",
  "third",
  "today",
  "here",
  "there",
  "visit",
  "visiting",
  "welcome",
  "after",
  "before",
  "from",
  "to",
  "at",
  "in",
  "on",
  "near",
  "around",
  "inside",
  "outside",
  "going",
  "heading",
  "arriving",
  "leaving",
  "exploring",
  "walking",
  "this",
  "that",
  "our",
  "my",
  "we",
  "i",
  "and",
  "or",
  "but",
  "so",
]);

const GENERIC_NON_PLACE_TERMS = new Set([
  "이번 여행",
  "오늘 여행",
  "우리 숙소",
  "이곳",
  "여기",
  "추천 장소",
  "인트로",
  "아웃트로",
  "오프닝",
  "엔딩",
  "마무리",
  "총정리",
  "준비물",
  "여행 팁",
  "예산 정리",
  "숙소 추천",
  "해외렌트카꿀팁",
  "intro",
  "outro",
  "opening",
  "ending",
  "tips",
  "summary",
  "recap",
]);

function decodeHtmlEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#10;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function normalizeWhitespace(text) {
  return text.replace(/\s+/g, " ").trim();
}

function extractJsonBlock(source, token) {
  const tokenIndex = source.indexOf(token);

  if (tokenIndex === -1) {
    return null;
  }

  const startIndex = source.indexOf("{", tokenIndex);

  if (startIndex === -1) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let isEscaped = false;

  for (let index = startIndex; index < source.length; index += 1) {
    const char = source[index];

    if (inString) {
      if (isEscaped) {
        isEscaped = false;
      } else if (char === "\\") {
        isEscaped = true;
      } else if (char === '"') {
        inString = false;
      }

      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;

      if (depth === 0) {
        return source.slice(startIndex, index + 1);
      }
    }
  }

  return null;
}

function pickSubtitleTrackEntry(trackMap) {
  if (!trackMap || typeof trackMap !== "object") {
    return null;
  }

  const preferredKeys = Object.keys(trackMap).sort((left, right) => {
    const leftScore = left === "ko" ? 0 : left.startsWith("ko") ? 1 : 2;
    const rightScore = right === "ko" ? 0 : right.startsWith("ko") ? 1 : 2;
    return leftScore - rightScore;
  });

  for (const key of preferredKeys) {
    const entries = Array.isArray(trackMap[key]) ? trackMap[key] : [];
    const preferredEntry =
      entries.find((entry) => entry.ext === "json3") ??
      entries.find((entry) => entry.ext === "srv3") ??
      entries.find((entry) => entry.ext === "srv2") ??
      entries.find((entry) => entry.ext === "vtt") ??
      entries[0];

    if (preferredEntry?.url) {
      return preferredEntry;
    }
  }

  return null;
}

function parseJson3Transcript(data) {
  return normalizeWhitespace(
    (data.events ?? [])
      .flatMap((event) => event.segs ?? [])
      .map((segment) => decodeHtmlEntities(segment.utf8 ?? ""))
      .join(" "),
  );
}

function parseTranscriptXml(xml) {
  const matches = [...xml.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)];

  return normalizeWhitespace(
    matches
      .map((match) => decodeHtmlEntities(match[1].replace(/<[^>]+>/g, " ")))
      .join(" "),
  );
}

export function parseVttTranscript(vtt) {
  if (typeof vtt !== "string" || !vtt.trim()) {
    return "";
  }

  const lines = vtt.replace(/\r\n?/g, "\n").split("\n");
  const collected = [];
  let inHeader = false;
  let skipBlock = false;
  let inCue = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      inHeader = false;
      skipBlock = false;
      inCue = false;
      continue;
    }

    if (!inCue && /^WEBVTT(?:\s|$)/i.test(trimmed)) {
      inHeader = true;
      continue;
    }

    if (inHeader && !trimmed.includes("-->") && /^[A-Za-z-]+:\s*/.test(trimmed)) {
      continue;
    }
    inHeader = false;

    if (!inCue && /^(?:NOTE|STYLE|REGION)(?:\s|$)/i.test(trimmed)) {
      skipBlock = true;
      continue;
    }

    if (skipBlock) {
      continue;
    }

    if (!inCue && /^\d+$/.test(trimmed)) {
      continue;
    }

    if (trimmed.includes("-->")) {
      inCue = true;
      continue;
    }

    const cleaned = normalizeWhitespace(
      decodeHtmlEntities(trimmed.replace(/<[^>]+>/g, " ")),
    );

    if (!cleaned) {
      continue;
    }

    if (collected.length > 0 && collected[collected.length - 1] === cleaned) {
      continue;
    }

    collected.push(cleaned);
  }

  return normalizeWhitespace(collected.join(" "));
}

async function fetchTranscriptFromSubtitleEntry(entry) {
  const response = await fetch(entry.url);

  if (!response.ok) {
    return "";
  }

  if (entry.ext === "json3") {
    const data = await response.json();
    return parseJson3Transcript(data);
  }

  const text = await response.text();
  if (entry.ext === "vtt" || text.trimStart().startsWith("WEBVTT")) {
    return parseVttTranscript(text);
  }

  return parseTranscriptXml(text);
}

async function fetchYouTubeBundleWithYtDlp(videoId) {
  for (const executablePath of getYtDlpExecutableCandidates()) {
    try {
      const { stdout } = await aiLabRuntime.execFile(
        executablePath,
        buildYtDlpArgs(videoId),
        {
          windowsHide: true,
          maxBuffer: 20 * 1024 * 1024,
          timeout: YT_DLP_TIMEOUT_MS,
        },
      );

      if (!stdout) {
        continue;
      }

      const data = JSON.parse(stdout);
      const subtitleEntry =
        pickSubtitleTrackEntry(data.subtitles) ?? pickSubtitleTrackEntry(data.automatic_captions);
      const transcript = subtitleEntry
        ? await fetchTranscriptFromSubtitleEntry(subtitleEntry)
        : "";

      return {
        title: data.title || `YouTube 영상 ${data.id ?? ""}`.trim(),
        transcript,
        chapters: Array.isArray(data.chapters)
          ? data.chapters
              .map((chapter) => normalizeWhitespace(chapter.title ?? ""))
              .filter(Boolean)
          : [],
      };
    } catch (error) {
      // ENOENT only means this candidate is not installed; anything else (timeout, crash,
      // bad JSON) is worth seeing in the log before trying the next one.
      if (error?.code !== "ENOENT") {
        console.error(`yt-dlp failed (${executablePath}):`, error);
      }
      continue;
    }
  }

  return null;
}

function parseTimedTextTrackList(xml) {
  return [...xml.matchAll(/<track\b([^>]*)\/>/g)].map((match) => {
    const attributes = match[1];
    const readAttribute = (name) => {
      const attributeMatch = attributes.match(new RegExp(`${name}="([^"]*)"`, "i"));
      return attributeMatch ? decodeHtmlEntities(attributeMatch[1]) : "";
    };

    return {
      languageCode: readAttribute("lang_code"),
      languageName: readAttribute("lang_translated"),
      name: readAttribute("name"),
      kind: readAttribute("kind"),
    };
  });
}

function selectCaptionTrack(captionTracks) {
  if (!Array.isArray(captionTracks) || captionTracks.length === 0) {
    return null;
  }

  return (
    captionTracks.find((track) => track.languageCode === "ko") ??
    captionTracks.find((track) => track.languageCode?.startsWith("ko")) ??
    captionTracks.find((track) => track.kind !== "asr") ??
    captionTracks[0]
  );
}

function buildTimedTextTrackUrl(videoId, track) {
  const params = new URLSearchParams({
    v: videoId,
    lang: track.languageCode,
    fmt: "srv3",
  });

  if (track.name) {
    params.set("name", track.name);
  }

  if (track.kind) {
    params.set("kind", track.kind);
  }

  return `https://www.youtube.com/api/timedtext?${params.toString()}`;
}

async function fetchYouTubeTranscriptFromTimedText(videoId) {
  const trackListResponse = await fetch(
    `https://www.youtube.com/api/timedtext?type=list&v=${encodeURIComponent(videoId)}`,
  );

  if (!trackListResponse.ok) {
    return "";
  }

  const trackListXml = await trackListResponse.text();
  const timedTextTracks = parseTimedTextTrackList(trackListXml);
  const selectedTrack = selectCaptionTrack(timedTextTracks);

  if (!selectedTrack?.languageCode) {
    return "";
  }

  const transcriptResponse = await fetch(buildTimedTextTrackUrl(videoId, selectedTrack));

  if (!transcriptResponse.ok) {
    return "";
  }

  const transcriptXml = await transcriptResponse.text();
  return parseTranscriptXml(transcriptXml);
}

async function fetchYouTubeMetadata(videoId) {
  const response = await fetch(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`,
    )}&format=json`,
  );

  if (!response.ok) {
    return {
      title: `YouTube 영상 ${videoId}`,
    };
  }

  const data = await response.json();

  return {
    title: data.title || `YouTube 영상 ${videoId}`,
  };
}

async function fetchYouTubeTranscript(videoId) {
  const response = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=ko`);

  if (!response.ok) {
    throw new Error("유튜브 페이지를 불러오지 못했습니다.");
  }

  const html = await response.text();
  const playerResponseJson =
    extractJsonBlock(html, "ytInitialPlayerResponse =") ??
    extractJsonBlock(html, "var ytInitialPlayerResponse =");

  if (!playerResponseJson) {
    throw new Error("유튜브 플레이어 정보를 찾지 못했습니다.");
  }

  const playerResponse = JSON.parse(playerResponseJson);
  const captionTracks =
    playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const selectedTrack = selectCaptionTrack(captionTracks);

  if (!selectedTrack?.baseUrl) {
    return fetchYouTubeTranscriptFromTimedText(videoId);
  }

  const transcriptResponse = await fetch(selectedTrack.baseUrl);

  if (!transcriptResponse.ok) {
    return fetchYouTubeTranscriptFromTimedText(videoId);
  }

  const transcriptXml = await transcriptResponse.text();
  const transcript = parseTranscriptXml(transcriptXml);

  if (transcript) {
    return transcript;
  }

  return fetchYouTubeTranscriptFromTimedText(videoId);
}

const COMMON_PLACE_SPLIT_PATTERN = "[,/|·•・ㆍ;~→]+|->";

function buildKoreanPlaceTokenRegex() {
  const suffixes = KOREAN_PLACE_SUFFIXES.join("|");
  return new RegExp(
    `^([가-힣A-Za-z0-9&'’.-]*(?:${suffixes}))(?:${KOREAN_PARTICLES_PATTERN})?$`,
  );
}

function isKoreanBoundaryToken(token) {
  if (!token) {
    return true;
  }

  if (
    KOREAN_STANDALONE_PARTICLES.has(token) ||
    KOREAN_LEADING_MODIFIERS.has(token) ||
    KOREAN_SENTENCE_BREAK_SUFFIX.test(token) ||
    KOREAN_ADNOMINAL_MODIFIER_SUFFIX.test(token)
  ) {
    return true;
  }

  if (/[.,!?()[\]"]$/.test(token)) {
    return true;
  }

  return false;
}

function extractKoreanCandidates(sourceText, collect) {
  const tokenRegex = buildKoreanPlaceTokenRegex();
  const segments = sourceText.split(
    new RegExp(`(?:${COMMON_PLACE_SPLIT_PATTERN}|[!?()[\\]"]+|\\.\\s+|\\.$)`),
  );

  for (const segment of segments) {
    const rawTokens = segment.trim().split(/\s+/).filter(Boolean);

    for (let index = 0; index < rawTokens.length; index += 1) {
      const rawToken = rawTokens[index];
      const cleanToken = rawToken.replace(/[.,!?()[\]"]/g, "");
      const match = tokenRegex.exec(cleanToken);

      if (!match) {
        continue;
      }

      const basePlace = match[1];
      const prefixTokens = [];

      // Look back up to 2 contiguous modifier/compound tokens, stopping at boundaries or earlier places.
      for (let back = 1; back <= 2 && index - back >= 0; back += 1) {
        const prevRaw = rawTokens[index - back];
        const prevClean = prevRaw.replace(/[.,!?()[\]"]/g, "");

        if (!prevClean || isKoreanBoundaryToken(prevRaw) || isKoreanBoundaryToken(prevClean)) {
          break;
        }

        if (tokenRegex.test(prevClean)) {
          break;
        }

        if (!/^[가-힣A-Za-z0-9&'’.-]+$/.test(prevClean)) {
          break;
        }

        prefixTokens.unshift(prevClean);
      }

      if (KOREAN_SUFFIX_ONLY_SET.has(basePlace) && prefixTokens.length > 0) {
        collect(`${prefixTokens.join(" ")} ${basePlace}`, 0.82, "ko");
      } else {
        collect(basePlace, 0.82, "ko");
      }
    }
  }
}

function buildEnglishPlaceRegex() {
  const suffixes = ENGLISH_PLACE_SUFFIXES.join("|");
  return new RegExp(
    `\\b([A-Z][A-Za-z0-9'&.-]*(?:\\s+(?:(?:of|the|de|du|la|le|no|at|in|by)\\s+)?[A-Z][A-Za-z0-9'&.-]*){0,3}(?:\\s+(?:of|the|de|du|la|le|no|at|in|by))?\\s+(?:${suffixes}))\\b`,
    "g",
  );
}

function buildEnglishPrefixOfRegex() {
  return /\b((?:Palace|Castle|Temple|Shrine|Tower|Bridge|Museum|Cathedral|Basilica|University|Port|Bay|Lake|Fort|Fortress)\s+(?:of|the|at|in|de|du|la|le)\s+[A-Z][A-Za-z0-9'&.-]+(?:\s+(?:of|the|de|du|la|le|[A-Z][A-Za-z0-9'&.-]+)){0,3})\b/g;
}

function stripLeadingKoreanModifiers(value) {
  const tokens = normalizeWhitespace(value).split(" ").filter(Boolean);

  while (tokens.length > 1) {
    const first = tokens[0];
    if (
      KOREAN_STANDALONE_PARTICLES.has(first) ||
      KOREAN_LEADING_MODIFIERS.has(first) ||
      KOREAN_SENTENCE_BREAK_SUFFIX.test(first) ||
      KOREAN_ADNOMINAL_MODIFIER_SUFFIX.test(first)
    ) {
      tokens.shift();
      continue;
    }
    break;
  }

  return tokens.join(" ");
}

function stripLeadingEnglishStopwords(value) {
  const tokens = normalizeWhitespace(value).split(" ").filter(Boolean);

  while (tokens.length > 1) {
    const lower = tokens[0].toLowerCase();
    if (ENGLISH_LEADING_STOPWORDS.has(lower)) {
      tokens.shift();
      continue;
    }
    break;
  }

  return tokens.join(" ");
}

function stripUnrecognizedChapterParticle(token) {
  const withoutMultiChar = token.replace(
    new RegExp(`([가-힣])(?:${KOREAN_CHAPTER_PARTICLES_PATTERN})$`),
    "$1",
  );
  if (withoutMultiChar !== token) {
    return withoutMultiChar;
  }

  if (token.length < 3) {
    return token;
  }

  const lastChar = token[token.length - 1];
  const prevCode = token.charCodeAt(token.length - 2);
  const isHangulSyllable = prevCode >= 0xac00 && prevCode <= 0xd7a3;
  if (!isHangulSyllable) {
    return token;
  }

  const hasBatchim = (prevCode - 0xac00) % 28 !== 0;
  if (
    lastChar === "에" ||
    (!hasBatchim && (lastChar === "는" || lastChar === "를")) ||
    (hasBatchim && (lastChar === "은" || lastChar === "을"))
  ) {
    return token.slice(0, -1);
  }

  return token;
}

function cleanChapterCandidate(item) {
  let cleaned = normalizeWhitespace(item);
  cleaned = cleaned.replace(
    /^(?:\[[^\]]*\]\s*|(?:day\s*\d+|\d+\s*일차)\s*[:\-–—.]?\s*|#?\d{1,2}\s*[.):\-–—]\s*)+/i,
    "",
  );
  if (GENERIC_NON_PLACE_TERMS.has(cleaned.toLowerCase())) {
    return "";
  }
  const tokens = cleaned.split(" ").filter(Boolean);
  if (tokens.length > 0) {
    const lastToken = tokens[tokens.length - 1];
    const matched = buildKoreanPlaceTokenRegex().exec(lastToken);
    if (
      matched &&
      matched[1] !== lastToken &&
      (!KOREAN_SUFFIX_ONLY_SET.has(matched[1]) || tokens.length > 1)
    ) {
      tokens[tokens.length - 1] = matched[1];
      cleaned = tokens.join(" ");
    } else if (!matched) {
      tokens[tokens.length - 1] = stripUnrecognizedChapterParticle(lastToken);
      cleaned = tokens.join(" ");
    }
  }
  return normalizeWhitespace(cleaned);
}

function isValidPlaceCandidate(normalized, sourceKind) {
  if (!normalized || normalized.length < 2 || normalized.length > 40) {
    return false;
  }

  const lower = normalized.toLowerCase();

  if (GENERIC_NON_PLACE_TERMS.has(lower) || KOREAN_NON_PLACE_WORDS.has(normalized)) {
    return false;
  }

  if (/^(?:day\s*\d+|\d+\s*일차)$/i.test(normalized)) {
    return false;
  }

  if (sourceKind === "ko" && KOREAN_SUFFIX_ONLY_SET.has(normalized)) {
    return false;
  }

  if (sourceKind === "en" && ENGLISH_SUFFIX_ONLY_SET.has(lower)) {
    return false;
  }

  return true;
}

export function extractPlaceCandidates(transcript, title, chapters = []) {
  const sourceText = normalizeWhitespace(`${title ?? ""} ${transcript ?? ""}`.slice(0, 20000));
  const candidates = [];
  const seen = new Set();

  const collect = (value, confidenceScore, sourceKind = "chapter") => {
    let normalized = normalizeWhitespace(String(value ?? "").replace(/[.,!?()[\]"]/g, " "));

    if (sourceKind === "ko") {
      normalized = stripLeadingKoreanModifiers(normalized);
    } else if (sourceKind === "en") {
      normalized = stripLeadingEnglishStopwords(normalized);
    } else {
      normalized = stripLeadingKoreanModifiers(stripLeadingEnglishStopwords(normalized));
    }

    if (!isValidPlaceCandidate(normalized, sourceKind)) {
      return;
    }

    const key = normalized.toLowerCase();

    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    candidates.push({
      rawPlaceName: normalized,
      confidenceScore,
    });
  };

  (Array.isArray(chapters) ? chapters : []).forEach((chapterTitle) => {
    String(chapterTitle ?? "")
      .split(new RegExp(`(?:${COMMON_PLACE_SPLIT_PATTERN}|&| 그리고 |와 )`))
      .map((item) => cleanChapterCandidate(item))
      .filter(Boolean)
      .forEach((item) => collect(item, 0.9, "chapter"));
  });

  extractKoreanCandidates(sourceText, collect);

  for (const match of sourceText.matchAll(buildEnglishPrefixOfRegex())) {
    collect(match[1], 0.8, "en");
  }

  for (const match of sourceText.matchAll(buildEnglishPlaceRegex())) {
    collect(match[1], 0.78, "en");
  }

  return candidates.slice(0, 20);
}

async function resolveKakaoPlace(query) {
  if (!env.kakao.restApiKey) {
    return null;
  }

  const response = await fetch(
    `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(
      query,
    )}&size=3`,
    {
      headers: {
        Authorization: `KakaoAK ${env.kakao.restApiKey}`,
      },
    },
  );

  if (!response.ok) {
    return null;
  }

  const data = await response.json();
  const doc = data.documents?.[0];

  if (!doc) {
    return null;
  }

  return {
    name: doc.place_name,
    address: doc.road_address_name || doc.address_name || "",
    lat: Number(doc.y),
    lng: Number(doc.x),
    region: doc.address_name?.split(" ").slice(0, 2).join(" ") || "대한민국",
    category: doc.category_group_name || "추천 장소",
    categoryKey: "activity",
  };
}

function getGoogleRegionCode(travelRegion) {
  switch (travelRegion) {
    case "japan":
      return "JP";
    case "southeast_asia":
      return "TH";
    case "europe":
      return "FR";
    case "america":
      return "US";
    case "greater_china":
      return "TW";
    case "oceania":
      return "AU";
    case "korea":
    default:
      return "KR";
  }
}

function getTravelRegionKeyword(travelRegion) {
  switch (travelRegion) {
    case "japan":
      return "일본";
    case "southeast_asia":
      return "동남아";
    case "europe":
      return "유럽";
    case "america":
      return "미국";
    case "greater_china":
      return "중화권";
    case "oceania":
      return "오세아니아";
    case "korea":
    default:
      return "대한민국";
  }
}

function parseJsonObjectFromText(content) {
  const trimmedContent = (content || "").trim();

  if (!trimmedContent) {
    return null;
  }

  const fencedMatch = trimmedContent.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidateText = fencedMatch ? fencedMatch[1].trim() : trimmedContent;
  const objectStartIndex = candidateText.indexOf("{");
  const objectEndIndex = candidateText.lastIndexOf("}");

  if (objectStartIndex === -1 || objectEndIndex === -1 || objectEndIndex <= objectStartIndex) {
    return null;
  }

  try {
    return JSON.parse(candidateText.slice(objectStartIndex, objectEndIndex + 1));
  } catch {
    return null;
  }
}

function buildCandidateObjects(values, confidenceScore) {
  return (Array.isArray(values) ? values : [])
    .map((value) => normalizeWhitespace(String(value ?? "")))
    .filter(Boolean)
    .map((rawPlaceName) => ({
      rawPlaceName,
      confidenceScore,
    }));
}

export function dedupeCandidates(candidates) {
  const uniqueCandidates = [];
  const seen = new Set();

  candidates.forEach((candidate) => {
    const normalizedName = normalizeWhitespace(candidate.rawPlaceName || "");
    const key = normalizedName.toLowerCase();

    if (!normalizedName || seen.has(key)) {
      return;
    }

    seen.add(key);
    uniqueCandidates.push({
      rawPlaceName: normalizedName,
      confidenceScore: candidate.confidenceScore ?? 0.7,
    });
  });

  return uniqueCandidates;
}

async function extractPlaceCandidatesWithLlm({ transcript, title, chapters, travelRegion }) {
  if (!env.gemini.apiKey) {
    return [];
  }

  if (!(await consumeApiDailyQuota("gemini")).allowed) {
    return [];
  }

  const promptText = normalizeWhitespace(
    [
      `travel region: ${travelRegion}`,
      `video title: ${title}`,
      `chapters: ${(chapters || []).join(" | ")}`,
      `transcript: ${transcript.slice(0, 12000)}`,
    ].join("\n"),
  );

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      env.gemini.model,
    )}:generateContent?key=${encodeURIComponent(env.gemini.apiKey)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text:
                "You extract travel places from YouTube travel transcripts. Return only JSON. Prefer specific visitable places over broad regions. If a city or area and a specific landmark both appear, prefer the landmark. Keep the result concise and deduplicated.",
            },
          ],
        },
        contents: [
          {
            role: "user",
            parts: [
              {
                text:
                  `${promptText}\n\nReturn JSON in this shape: {\"places\":[\"specific place 1\"],\"regions\":[\"broad area 1\"]}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              places: {
                type: "ARRAY",
                items: {
                  type: "STRING",
                },
              },
              regions: {
                type: "ARRAY",
                items: {
                  type: "STRING",
                },
              },
            },
          },
        },
      }),
    },
  );

  if (!response.ok) {
    return [];
  }

  const data = await response.json();
  const content =
    data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
  const parsed = parseJsonObjectFromText(content);

  if (!parsed) {
    return [];
  }

  return dedupeCandidates([
    ...buildCandidateObjects(parsed.places, 0.94),
    ...buildCandidateObjects(parsed.regions, 0.68),
  ]);
}

export function inferTravelRegionsFromText(text) {
  const source = (text || "").toLowerCase();
  const inferredRegions = [];

  const regionHints = [
    {
      region: "japan",
      patterns: [
        "일본",
        "도쿄",
        "오사카",
        "교토",
        "삿포로",
        "후쿠오카",
        "오키나와",
        "나라현",
        "나라공원",
        "나라 공원",
        "나라 사슴",
        "나라시",
        "나라 여행",
        "홋카이도",
        "후라노",
        "비에이",
        "시부야",
        "신주쿠",
      ],
    },
    {
      region: "europe",
      patterns: ["유럽", "파리", "런던", "로마", "바르셀로나", "프라하", "암스테르담", "베를린"],
    },
    {
      region: "america",
      patterns: [
        "미국",
        "뉴욕",
        /\bla\b/i,
        "los angeles",
        "샌프란시스코",
        "라스베이거스",
        "시애틀",
        "하와이",
        "santa monica",
        "malibu",
      ],
    },
    {
      region: "greater_china",
      patterns: ["중국", "대만", "홍콩", "마카오", "상하이", "베이징", "타이베이"],
    },
    {
      region: "southeast_asia",
      patterns: ["동남아", "방콕", "다낭", "호치민", "하노이", "싱가포르", "발리", "세부"],
    },
    {
      region: "oceania",
      patterns: ["오세아니아", "시드니", "멜버른", "브리즈번", "오클랜드"],
    },
  ];

  regionHints.forEach(({ region, patterns }) => {
    if (
      patterns.some((pattern) =>
        pattern instanceof RegExp ? pattern.test(source) : source.includes(pattern),
      )
    ) {
      inferredRegions.push(region);
    }
  });

  return inferredRegions;
}

function getValidationRegions(primaryRegion, text) {
  const normalizedPrimary = primaryRegion || "korea";
  if (normalizedPrimary === "korea") {
    return ["korea"];
  }

  const inferredOverseas = inferTravelRegionsFromText(text).filter(
    (region) => region !== "korea",
  );
  return [...new Set([normalizedPrimary, ...inferredOverseas])];
}

async function resolveGooglePlace(query, travelRegion) {
  if (!env.googleMaps.serverApiKey) {
    return null;
  }

  if ((await consumeApiDailyQuota("places")).allowed) {
    const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": env.googleMaps.serverApiKey,
        "X-Goog-FieldMask":
          "places.displayName,places.formattedAddress,places.location,places.primaryTypeDisplayName",
      },
      body: JSON.stringify({
        textQuery: `${query} ${getTravelRegionKeyword(travelRegion)}`.trim(),
        languageCode: "ko",
        regionCode: getGoogleRegionCode(travelRegion),
        rankPreference: "RELEVANCE",
      }),
    });

    if (response.ok) {
      const data = await response.json();
      const result = data.places?.[0];

      if (result?.location) {
        return {
          name: result.displayName?.text || query,
          address: result.formattedAddress || query,
          lat: Number(result.location.latitude),
          lng: Number(result.location.longitude),
          region: result.formattedAddress?.split(", ").slice(-1)[0] || "해외",
          category: result.primaryTypeDisplayName?.text || "추천 장소",
          categoryKey: "activity",
        };
      }
    }
  }

  if (!(await consumeApiDailyQuota("geocoding")).allowed) {
    return null;
  }

  const geocodeResponse = await fetch(
    `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
      `${query} ${getTravelRegionKeyword(travelRegion)}`.trim(),
    )}&key=${encodeURIComponent(env.googleMaps.serverApiKey)}`,
  );

  if (!geocodeResponse.ok) {
    return null;
  }

  const geocodeData = await geocodeResponse.json();
  const geocodeResult = geocodeData.results?.[0];

  if (!geocodeResult?.geometry?.location) {
    return null;
  }

  return {
    name: geocodeResult.formatted_address.split(",")[0] || query,
    address: geocodeResult.formatted_address,
    lat: Number(geocodeResult.geometry.location.lat),
    lng: Number(geocodeResult.geometry.location.lng),
    region:
      geocodeResult.address_components?.find((component) =>
        component.types?.includes("country"),
      )?.long_name || "해외",
    category: "추천 장소",
    categoryKey: "activity",
  };
}

function hasValidCoordinates(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined || lat === "" || lng === "") {
    return false;
  }
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
    return false;
  }
  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
    return false;
  }
  return !(latNum === 0 && lngNum === 0);
}

async function resolvePlaceCandidate(candidate, travelRegions) {
  for (const travelRegion of travelRegions) {
    let resolved = null;

    if (travelRegion === "korea") {
      try {
        resolved = await resolveKakaoPlace(candidate.rawPlaceName);
      } catch {
        resolved = null;
      }

      if (resolved && !hasValidCoordinates(resolved.lat, resolved.lng)) {
        resolved = null;
      }
    }

    if (!resolved) {
      try {
        resolved = await resolveGooglePlace(candidate.rawPlaceName, travelRegion);
      } catch {
        continue;
      }
    }

    if (!resolved || !hasValidCoordinates(resolved.lat, resolved.lng)) {
      continue;
    }

    return {
      ...resolved,
      lat: Number(resolved.lat),
      lng: Number(resolved.lng),
      rawPlaceName: candidate.rawPlaceName,
      confidenceScore: candidate.confidenceScore,
    };
  }

  return null;
}

export async function analyzeYoutubeVideo({ userId, youtubeUrl, travelRegion = "korea" }) {
  const videoId = extractYouTubeVideoId(youtubeUrl);

  if (!videoId) {
    const error = new Error("유효한 유튜브 링크를 입력해 주세요.");
    error.status = 400;
    throw error;
  }

  // Store and return the rebuilt URL, never the raw input (tracking params, odd hosts).
  const canonicalUrl = toCanonicalYouTubeUrl(videoId);
  const ytDlpBundle = await fetchYouTubeBundleWithYtDlp(videoId);
  const metadata = ytDlpBundle
    ? { title: ytDlpBundle.title }
    : await fetchYouTubeMetadata(videoId);
  const extractionId = await createVideoExtraction({
    userId,
    youtubeUrl: canonicalUrl,
    videoTitle: metadata.title,
    status: "processing",
  });

  try {
    const chapters = ytDlpBundle?.chapters ?? [];
    let transcript = ytDlpBundle?.transcript || "";
    if (!transcript) {
      try {
        transcript = await fetchYouTubeTranscript(videoId);
      } catch (transcriptError) {
        if (chapters.length === 0) {
          throw transcriptError;
        }
      }
    }

    if (!transcript && chapters.length === 0) {
      await completeVideoExtraction(extractionId, "no_transcript");
      const overview = await getAiLabOverview(userId);
      return {
        message: "자막을 찾지 못해 분석 결과가 비어 있습니다.",
        extraction: overview.extractions.find((item) => item.id === String(extractionId)) ?? null,
      };
    }

    const heuristicCandidates = extractPlaceCandidates(
      transcript,
      metadata.title,
      chapters,
    );
    const llmCandidates = await extractPlaceCandidatesWithLlm({
      transcript,
      title: metadata.title,
      chapters,
      travelRegion,
    });
    const candidates = dedupeCandidates([...llmCandidates, ...heuristicCandidates]).slice(0, 24);
    const validationRegions = getValidationRegions(
      travelRegion,
      `${metadata.title} ${transcript} ${chapters.join(" ")}`,
    );
    const verifiedPlaces = [];
    const unverifiedCandidates = [];
    const verifiedRawKeys = new Set();

    for (const candidate of candidates) {
      const resolvedPlace = await resolvePlaceCandidate(candidate, validationRegions);

      if (!resolvedPlace) {
        unverifiedCandidates.push(candidate);
        continue;
      }

      verifiedRawKeys.add(candidate.rawPlaceName.toLowerCase());
      const duplicate = verifiedPlaces.find(
        (place) =>
          place.name.toLowerCase() === resolvedPlace.name.toLowerCase() &&
          place.address.toLowerCase() === resolvedPlace.address.toLowerCase(),
      );

      if (!duplicate) {
        verifiedPlaces.push(resolvedPlace);
      }
    }

    const savedPlaces = await saveExtractedPlaces(extractionId, verifiedPlaces.slice(0, 8));
    const unverifiedPlaces = unverifiedCandidates
      .filter((candidate) => !verifiedRawKeys.has(candidate.rawPlaceName.toLowerCase()))
      .slice(0, 8)
      .map((candidate, index) => ({
        id: `unverified-${extractionId}-${index + 1}`,
        placeId: null,
        name: candidate.rawPlaceName,
        rawPlaceName: candidate.rawPlaceName,
        address: "",
        lat: null,
        lng: null,
        confidenceScore: Number(candidate.confidenceScore ?? 0.7),
        isSaved: false,
        locationStatus: "unverified",
        locationVerified: false,
      }));
    const allPlaces = [...savedPlaces, ...unverifiedPlaces];
    await completeVideoExtraction(extractionId, "completed");

    return {
      message:
        savedPlaces.length > 0
          ? "영상에서 장소를 추출해 마이페이지에 저장했습니다."
          : unverifiedPlaces.length > 0
            ? "영상에서 장소 후보를 찾았지만 위치 확인에 실패했습니다."
            : "자막은 찾았지만 영상에서 위치를 확인할 수 있는 장소를 찾지 못했습니다.",
      extraction: {
        id: String(extractionId),
        youtubeUrl: canonicalUrl,
        videoTitle: metadata.title,
        status: "completed",
        requestedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        places: allPlaces,
      },
    };
  } catch (error) {
    await failVideoExtraction(extractionId);
    throw error;
  }
}
