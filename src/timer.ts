export type Mode = "focus" | "short" | "long";
export type ThemeMode = "light" | "dark";
export type AmbientKind = "off" | "brown" | "rain";

export interface AppSettings {
  focusMin: number;
  shortMin: number;
  longMin: number;
  longBreakEvery: number;
  dailyGoalMin: number;
  autoStartBreak: boolean;
  autoStartFocus: boolean;
  chimeEnabled: boolean;
  chimeVolume: number;
  ambientKind: AmbientKind;
  ambientVolume: number;
  theme: ThemeMode;
}

export const DEFAULT_SETTINGS: AppSettings = {
  focusMin: 25,
  shortMin: 5,
  longMin: 15,
  longBreakEvery: 4,
  dailyGoalMin: 120,
  autoStartBreak: false,
  autoStartFocus: false,
  chimeEnabled: true,
  chimeVolume: 0.65,
  ambientKind: "off",
  ambientVolume: 0.35,
  theme: "dark",
};

export const MODE_LABELS: Record<Mode, string> = {
  focus: "Focus",
  short: "Short break",
  long: "Long break",
};

export const SUBJECT_PALETTE = [
  "#9C581E",
  "#2E6B56",
  "#4A6B82",
  "#B37D36",
  "#7D5A78",
  "#5E7A52",
  "#B45348",
  "#6E655A",
] as const;

export interface SessionLike {
  subject: string;
  color: string;
  seconds: number;
  endedAt: number;
}

export interface DayTotal {
  dateKey: string;
  label: string;
  seconds: number;
}

export interface SubjectTotal {
  subject: string;
  color: string;
  seconds: number;
}

export function localDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function localDayStartMs(ms: number, offsetDays = 0): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d.getTime();
}

export function computeAggregates(
  rows: readonly SessionLike[],
  dailyGoalMin = DEFAULT_SETTINGS.dailyGoalMin,
  nowMs = Date.now(),
) {
  const todayStart = localDayStartMs(nowMs, 0);
  const weekStart = localDayStartMs(nowMs, -6);

  let todaySeconds = 0;
  let todayBlockCount = 0;
  let weekSeconds = 0;
  const byDay = new Map<string, number>();
  const todayMap = new Map<string, SubjectTotal>();
  const weekMap = new Map<string, SubjectTotal>();

  for (const row of rows) {
    const key = localDateKey(row.endedAt);
    byDay.set(key, (byDay.get(key) ?? 0) + row.seconds);

    if (row.endedAt >= todayStart) {
      todaySeconds += row.seconds;
      todayBlockCount += 1;
      const cur = todayMap.get(row.subject);
      if (cur) cur.seconds += row.seconds;
      else todayMap.set(row.subject, { subject: row.subject, color: row.color, seconds: row.seconds });
    }
    if (row.endedAt >= weekStart) {
      weekSeconds += row.seconds;
      const cur = weekMap.get(row.subject);
      if (cur) cur.seconds += row.seconds;
      else weekMap.set(row.subject, { subject: row.subject, color: row.color, seconds: row.seconds });
    }
  }

  const dailyDays: DayTotal[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    const ms = localDayStartMs(nowMs, offset);
    const key = localDateKey(ms);
    const label = new Date(ms).toLocaleDateString("en-US", { weekday: "short" });
    dailyDays.push({ dateKey: key, label, seconds: byDay.get(key) ?? 0 });
  }

  let streakDays = 0;
  const todayKey = localDateKey(nowMs);
  let cursorOffset = (byDay.get(todayKey) ?? 0) > 0 ? 0 : -1;
  while (cursorOffset > -365) {
    const k = localDateKey(localDayStartMs(nowMs, cursorOffset));
    if ((byDay.get(k) ?? 0) > 0) {
      streakDays += 1;
      cursorOffset -= 1;
    } else {
      break;
    }
  }

  const sortTotals = (m: Map<string, SubjectTotal>) =>
    [...m.values()].sort((a, b) => b.seconds - a.seconds);

  const insights = computeAnalyticsInsights(
    rows,
    dailyDays,
    todaySeconds,
    dailyGoalMin,
    nowMs,
  );

  return {
    todaySeconds,
    todayBlockCount,
    weekSeconds,
    streakDays,
    dailyDays,
    subjectTotalsToday: sortTotals(todayMap),
    subjectTotalsWeek: sortTotals(weekMap),
    insights,
  };
}

export interface CsvSessionRow extends SessionLike {
  id: number;
  note: string;
}

function csvCell(value: string | number): string {
  const str = String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  const escaped = safe.replace(/"/g, '""');
  return /[",\r\n]/.test(escaped) ? `"${escaped}"` : escaped;
}

export function formatSessionsCsvRows(rows: readonly CsvSessionRow[]): string {
  const header = "id,date,subject,note,minutes,seconds";
  const body = rows.map((r) =>
    [
      r.id,
      new Date(r.endedAt).toISOString(),
      r.subject,
      r.note,
      (r.seconds / 60).toFixed(1),
      r.seconds,
    ]
      .map(csvCell)
      .join(","),
  );
  return [header, ...body].join("\n");
}

export function clipText(input: string, maxCodePoints: number): string {
  const cleaned = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (maxCodePoints <= 0) return "";
  const chars = Array.from(cleaned);
  return chars.length <= maxCodePoints ? cleaned : chars.slice(0, maxCodePoints).join("").trimEnd();
}

export function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(Math.max(0, totalSeconds) / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}

export function nextModeAfter(
  mode: Mode,
  completedFocusCount: number,
  longBreakEvery = 4,
): Mode {
  if (mode === "focus") {
    return completedFocusCount > 0 && completedFocusCount % longBreakEvery === 0
      ? "long"
      : "short";
  }
  return "focus";
}

export interface AnalyticsInsights {
  goalHitDays: number;
  activeDaysCount: number;
  bestDay: DayTotal | null;
  avgBlockSeconds: number;
  weekBlockCount: number;
  topHourBucket: { label: string; sharePct: number } | null;
  todayGoalRemainingSeconds: number;
  todayGoalExcessSeconds: number;
}

const HOUR_BUCKETS = [
  { id: "morning", label: "Morning", match: (h: number) => h >= 6 && h < 12 },
  { id: "afternoon", label: "Afternoon", match: (h: number) => h >= 12 && h < 18 },
  { id: "evening", label: "Evening", match: (h: number) => h >= 18 && h < 24 },
  { id: "night", label: "Late night", match: (h: number) => h < 6 },
] as const;

export function computeAnalyticsInsights(
  sessions: readonly SessionLike[],
  dailyDays: readonly DayTotal[],
  todaySeconds: number,
  dailyGoalMin: number,
  nowMs = Date.now(),
): AnalyticsInsights {
  const goalSeconds = Math.max(60, dailyGoalMin * 60);
  const weekStart = localDayStartMs(nowMs, -6);

  let goalHitDays = 0;
  let activeDaysCount = 0;
  let bestDay: DayTotal | null = null;
  for (const day of dailyDays) {
    if (day.seconds > 0) activeDaysCount += 1;
    if (day.seconds >= goalSeconds) goalHitDays += 1;
    if (day.seconds > 0 && (!bestDay || day.seconds >= bestDay.seconds)) {
      bestDay = day;
    }
  }

  let weekBlockCount = 0;
  let weekSessionSeconds = 0;
  const bucketTotals = new Map<string, number>();

  for (const s of sessions) {
    if (s.endedAt >= weekStart) {
      weekBlockCount += 1;
      weekSessionSeconds += s.seconds;
      const hour = new Date(s.endedAt).getHours();
      const bucket = HOUR_BUCKETS.find((b) => b.match(hour))?.label ?? "Afternoon";
      bucketTotals.set(bucket, (bucketTotals.get(bucket) ?? 0) + s.seconds);
    }
  }

  let topHourBucket: AnalyticsInsights["topHourBucket"] = null;
  if (weekSessionSeconds > 0) {
    let bestLabel = "";
    let bestSec = 0;
    for (const [label, sec] of bucketTotals) {
      if (sec > bestSec) {
        bestSec = sec;
        bestLabel = label;
      }
    }
    if (bestLabel) {
      topHourBucket = {
        label: bestLabel,
        sharePct: Math.round((bestSec / weekSessionSeconds) * 100),
      };
    }
  }

  return {
    goalHitDays,
    activeDaysCount,
    bestDay,
    avgBlockSeconds: weekBlockCount > 0 ? Math.round(weekSessionSeconds / weekBlockCount) : 0,
    weekBlockCount,
    topHourBucket,
    todayGoalRemainingSeconds: Math.max(0, goalSeconds - todaySeconds),
    todayGoalExcessSeconds: Math.max(0, todaySeconds - goalSeconds),
  };
}
