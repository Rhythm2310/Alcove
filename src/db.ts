import { Database } from "bun:sqlite";
import {
  DEFAULT_SETTINGS,
  clipText,
  computeAggregates,
  formatSessionsCsvRows,
  localDateKey,
  localDayStartMs,
  type AmbientKind,
  type AnalyticsInsights,
  type AppSettings,
  type DayTotal,
  type SubjectTotal,
  type ThemeMode,
} from "./timer";

export type { AmbientKind, AnalyticsInsights, AppSettings, DayTotal, SubjectTotal, ThemeMode };
export { DEFAULT_SETTINGS, localDateKey };

export interface SubjectItem {
  id: number;
  name: string;
  color: string;
}

export interface StudySession {
  id: number;
  subject: string;
  color: string;
  note: string;
  seconds: number;
  endedAt: number;
}

export interface StudyTask {
  id: number;
  title: string;
  done: boolean;
  subject: string;
}

export interface TrackerSnapshot {
  todaySeconds: number;
  todayBlockCount: number;
  weekSeconds: number;
  streakDays: number;
  dailyDays: DayTotal[];
  subjectTotalsToday: SubjectTotal[];
  subjectTotalsWeek: SubjectTotal[];
  insights: AnalyticsInsights;
  sessions: StudySession[];
  subjects: SubjectItem[];
  tasks: StudyTask[];
  settings: AppSettings;
}

const STARTER_SUBJECTS: Array<[string, string]> = [
  ["General study", "#7F6DF2"],
  ["Math & Science", "#4EA898"],
  ["Reading & Writing", "#D99B4E"],
];

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === "number" ? Math.round(val) : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function clampUnit(val: unknown, fallback: number): number {
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

function normalizeSettings(raw: Partial<AppSettings>): AppSettings {
  return {
    focusMin: clampInt(raw.focusMin, 1, 180, DEFAULT_SETTINGS.focusMin),
    shortMin: clampInt(raw.shortMin, 1, 60, DEFAULT_SETTINGS.shortMin),
    longMin: clampInt(raw.longMin, 1, 90, DEFAULT_SETTINGS.longMin),
    longBreakEvery: clampInt(raw.longBreakEvery, 2, 8, DEFAULT_SETTINGS.longBreakEvery),
    dailyGoalMin: clampInt(raw.dailyGoalMin, 15, 720, DEFAULT_SETTINGS.dailyGoalMin),
    autoStartBreak: Boolean(raw.autoStartBreak ?? DEFAULT_SETTINGS.autoStartBreak),
    autoStartFocus: Boolean(raw.autoStartFocus ?? DEFAULT_SETTINGS.autoStartFocus),
    chimeEnabled: raw.chimeEnabled ?? DEFAULT_SETTINGS.chimeEnabled,
    chimeVolume: clampUnit(raw.chimeVolume, DEFAULT_SETTINGS.chimeVolume),
    ambientKind:
      raw.ambientKind === "brown" || raw.ambientKind === "rain" ? raw.ambientKind : "off",
    ambientVolume: clampUnit(raw.ambientVolume, DEFAULT_SETTINGS.ambientVolume),
    theme: raw.theme === "dark" ? "dark" : "light",
  };
}

export function openTrackerDb(path = "study-tracker.sqlite"): Database {
  const db = new Database(path);
  db.exec("PRAGMA busy_timeout = 3000;");
  if (path !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#7F6DF2',
      note TEXT NOT NULL DEFAULT '',
      seconds INTEGER NOT NULL,
      ended_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_ended_at ON sessions(ended_at DESC);

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      subject TEXT NOT NULL DEFAULT 'General study',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Safe migration if sessions table existed from an earlier minimal schema
  const cols = db
    .query<{ name: string }, []>("PRAGMA table_info(sessions)")
    .all()
    .map((c) => c.name);
  if (!cols.includes("color")) {
    db.exec("ALTER TABLE sessions ADD COLUMN color TEXT NOT NULL DEFAULT '#7F6DF2';");
  }
  if (!cols.includes("note")) {
    db.exec("ALTER TABLE sessions ADD COLUMN note TEXT NOT NULL DEFAULT '';");
  }

  const subjectCount = db
    .query<{ c: number }, []>("SELECT COUNT(*) AS c FROM subjects")
    .get()?.c ?? 0;
  if (subjectCount === 0) {
    const stmt = db.query(
      "INSERT OR IGNORE INTO subjects (name, color, created_at) VALUES (?, ?, ?)",
    );
    const now = Date.now();
    for (const [name, color] of STARTER_SUBJECTS) {
      stmt.run(name, color, now);
    }
  }

  return db;
}

function readSettings(db: Database): AppSettings {
  const row = db
    .query<{ value: string }, []>("SELECT value FROM settings WHERE key = 'app'")
    .get();
  if (!row) return { ...DEFAULT_SETTINGS };
  try {
    return normalizeSettings(JSON.parse(row.value) as Partial<AppSettings>);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(
  db: Database,
  partial: Partial<AppSettings>,
): TrackerSnapshot {
  const merged = normalizeSettings({ ...readSettings(db), ...partial });
  db.query(
    "INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(JSON.stringify(merged));
  return getTrackerSnapshot(db);
}

export function getTrackerSnapshot(
  db: Database,
  nowMs = Date.now(),
): TrackerSnapshot {
  // shortcut: caps log list at 120 rows; aggregates/insights still cover full 365d recentRows
  const sessions = db
    .query<StudySession, []>(
      "SELECT id, subject, color, note, seconds, ended_at AS endedAt FROM sessions ORDER BY ended_at DESC, id DESC LIMIT 120",
    )
    .all();

  const recentRows = db
    .query<{ subject: string; color: string; seconds: number; endedAt: number }, [number]>(
      "SELECT subject, color, seconds, ended_at AS endedAt FROM sessions WHERE ended_at >= ? ORDER BY ended_at DESC",
    )
    .all(localDayStartMs(nowMs, -365));

  const settings = readSettings(db);
  const agg = computeAggregates(recentRows, settings.dailyGoalMin, nowMs);

  const subjects = db
    .query<SubjectItem, []>("SELECT id, name, color FROM subjects ORDER BY id ASC")
    .all();

  const tasks = db
    .query<{ id: number; title: string; done: number; subject: string }, []>(
      "SELECT id, title, done, subject FROM tasks ORDER BY done ASC, id DESC LIMIT 60",
    )
    .all()
    .map((t) => ({ id: t.id, title: t.title, done: t.done === 1, subject: t.subject }));

  return {
    ...agg,
    sessions,
    subjects,
    tasks,
    settings,
  };
}

export function addSession(
  db: Database,
  input: {
    subject?: string;
    color?: string;
    note?: string;
    seconds: number;
    endedAt?: number;
  },
): TrackerSnapshot {
  const seconds = Math.round(input.seconds);
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 86400) {
    throw new Error("Session duration must be between 1 and 86400 seconds.");
  }

  const cleanedSubject = clipText(input.subject ?? "", 60) || "General study";
  const matched = db
    .query<{ color: string }, [string]>("SELECT color FROM subjects WHERE name = ?")
    .get(cleanedSubject);
  const color =
    input.color && /^#[0-9a-fA-F]{6}$/.test(input.color)
      ? input.color
      : matched?.color ?? "#7F6DF2";
  const note = clipText(input.note ?? "", 140);
  const endedAt =
    input.endedAt !== undefined && Number.isFinite(input.endedAt)
      ? Math.round(input.endedAt)
      : Date.now();

  db.query(
    "INSERT INTO sessions (subject, color, note, seconds, ended_at) VALUES (?, ?, ?, ?, ?)",
  ).run(cleanedSubject, color, note, seconds, endedAt);

  return getTrackerSnapshot(db, Math.max(Date.now(), endedAt));
}

export function deleteSession(db: Database, id: number): TrackerSnapshot {
  if (!Number.isInteger(id) || id < 1) {
    throw new Error("Invalid session id.");
  }
  db.query("DELETE FROM sessions WHERE id = ?").run(id);
  return getTrackerSnapshot(db);
}

export function addSubject(
  db: Database,
  name: string,
  color = "#7F6DF2",
): TrackerSnapshot {
  const cleaned = clipText(name, 40);
  if (!cleaned) {
    throw new Error("Subject name is required.");
  }
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#7F6DF2";
  db.query(
    "INSERT INTO subjects (name, color, created_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET color = excluded.color",
  ).run(cleaned, safeColor, Date.now());
  return getTrackerSnapshot(db);
}

export function deleteSubject(db: Database, id: number): TrackerSnapshot {
  if (!Number.isInteger(id) || id < 1) {
    throw new Error("Invalid subject id.");
  }
  const count =
    db.query<{ c: number }, []>("SELECT COUNT(*) AS c FROM subjects").get()?.c ?? 0;
  if (count > 1) {
    db.query("DELETE FROM subjects WHERE id = ?").run(id);
  }
  return getTrackerSnapshot(db);
}

export function addTask(
  db: Database,
  title: string,
  subject = "General study",
): TrackerSnapshot {
  const cleaned = clipText(title, 120);
  if (!cleaned) {
    throw new Error("Task title is required.");
  }
  const cleanSubj = clipText(subject, 60) || "General study";
  db.query(
    "INSERT INTO tasks (title, done, subject, created_at) VALUES (?, 0, ?, ?)",
  ).run(cleaned, cleanSubj, Date.now());
  return getTrackerSnapshot(db);
}

export function toggleTask(db: Database, id: number): TrackerSnapshot {
  if (!Number.isInteger(id) || id < 1) {
    throw new Error("Invalid task id.");
  }
  db.query("UPDATE tasks SET done = CASE WHEN done = 1 THEN 0 ELSE 1 END WHERE id = ?").run(
    id,
  );
  return getTrackerSnapshot(db);
}

export function deleteTask(db: Database, id: number): TrackerSnapshot {
  if (!Number.isInteger(id) || id < 1) {
    throw new Error("Invalid task id.");
  }
  db.query("DELETE FROM tasks WHERE id = ?").run(id);
  return getTrackerSnapshot(db);
}

export function clearDoneTasks(db: Database): TrackerSnapshot {
  db.query("DELETE FROM tasks WHERE done = 1").run();
  return getTrackerSnapshot(db);
}

export function formatSessionsCsv(db: Database): string {
  const rows = db
    .query<StudySession, []>(
      "SELECT id, subject, color, note, seconds, ended_at AS endedAt FROM sessions ORDER BY ended_at DESC, id DESC",
    )
    .all();
  return formatSessionsCsvRows(rows);
}
