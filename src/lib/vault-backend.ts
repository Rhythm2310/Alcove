import type {
  AppSettings,
  StudySession,
  StudyTask,
  SubjectItem,
  TrackerSnapshot,
} from "../db";
import {
  DEFAULT_SETTINGS,
  clipText,
  computeAggregates,
  formatSessionsCsvRows,
  localDateKey,
} from "../timer";

export interface StudyBackend {
  getTracker(): Promise<TrackerSnapshot>;
  saveSession(subject: string, seconds: number, note: string): Promise<TrackerSnapshot>;
  removeSession(id: number): Promise<TrackerSnapshot>;
  addSubject(name: string, color: string): Promise<TrackerSnapshot>;
  removeSubject(id: number): Promise<TrackerSnapshot>;
  addTask(title: string, subject: string): Promise<TrackerSnapshot>;
  toggleTask(id: number): Promise<TrackerSnapshot>;
  removeTask(id: number): Promise<TrackerSnapshot>;
  clearDoneTasks(): Promise<TrackerSnapshot>;
  saveSettings(partial: Partial<AppSettings>): Promise<TrackerSnapshot>;
  exportCsv(): Promise<{ ok: boolean; message: string }>;
}

export interface HostBridgeRpc {
  getTracker?: () => Promise<TrackerSnapshot>;
  saveSession?: (subject: string, seconds: number, note: string) => Promise<TrackerSnapshot>;
  removeSession?: (id: number) => Promise<TrackerSnapshot>;
  addSubject?: (name: string, color: string) => Promise<TrackerSnapshot>;
  removeSubject?: (id: number) => Promise<TrackerSnapshot>;
  addTask?: (title: string, subject: string) => Promise<TrackerSnapshot>;
  toggleTask?: (id: number) => Promise<TrackerSnapshot>;
  removeTask?: (id: number) => Promise<TrackerSnapshot>;
  clearDoneTasks?: () => Promise<TrackerSnapshot>;
  saveSettings?: (partial: Partial<AppSettings>) => Promise<TrackerSnapshot>;
  exportCsv?: () => Promise<string>;
}

export function createWebviewBackend(host: HostBridgeRpc): StudyBackend {
  return {
    getTracker: () => host.getTracker!(),
    saveSession: (subject, seconds, note) => host.saveSession!(subject, seconds, note),
    removeSession: (id) => host.removeSession!(id),
    addSubject: (name, color) => host.addSubject!(name, color),
    removeSubject: (id) => host.removeSubject!(id),
    addTask: (title, subject) => host.addTask!(title, subject),
    toggleTask: (id) => host.toggleTask!(id),
    removeTask: (id) => host.removeTask!(id),
    clearDoneTasks: () => host.clearDoneTasks!(),
    saveSettings: (partial) => host.saveSettings!(partial),
    exportCsv: async () => {
      const msg = await host.exportCsv!();
      return { ok: true, message: msg };
    },
  };
}

export function createMemoryBackend(nowFn: () => number = () => Date.now()): StudyBackend {
  let nextId = Math.max(100, nowFn());
  const allocId = () => ++nextId;

  let settings: AppSettings = { ...DEFAULT_SETTINGS };
  let subjects: SubjectItem[] = [
    { id: 1, name: "General study", color: "#9C581E" },
    { id: 2, name: "Math & Science", color: "#2E6B56" },
    { id: 3, name: "Reading & Writing", color: "#B37D36" },
  ];
  let sessions: StudySession[] = [];
  let tasks: StudyTask[] = [];

  const snapshot = (): TrackerSnapshot => {
    const now = nowFn();
    return {
      ...computeAggregates(sessions, settings.dailyGoalMin, now),
      sessions: [...sessions],
      subjects: [...subjects],
      tasks: [...tasks],
      settings: { ...settings },
    };
  };

  return {
    async getTracker() {
      return snapshot();
    },
    async saveSession(subject, seconds, note) {
      const cleanSubj = clipText(subject, 60) || "General study";
      const cleanNote = clipText(note, 140);
      const color = subjects.find((s) => s.name === cleanSubj)?.color ?? "#9c581e";
      sessions = [
        {
          id: allocId(),
          subject: cleanSubj,
          color,
          note: cleanNote,
          seconds: Math.round(seconds),
          endedAt: nowFn(),
        },
        ...sessions,
      ];
      return snapshot();
    },
    async removeSession(id) {
      sessions = sessions.filter((s) => s.id !== id);
      return snapshot();
    },
    async addSubject(name, color) {
      const clean = clipText(name, 40);
      if (!clean) throw new Error("Subject name is required.");
      const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#7F6DF2";
      const exists = subjects.some((s) => s.name === clean);
      subjects = exists
        ? subjects.map((s) => (s.name === clean ? { ...s, color: safeColor } : s))
        : [...subjects, { id: allocId(), name: clean, color: safeColor }];
      return snapshot();
    },
    async removeSubject(id) {
      if (subjects.length > 1) {
        subjects = subjects.filter((s) => s.id !== id);
      }
      return snapshot();
    },
    async addTask(title, subject) {
      const clean = clipText(title, 120);
      if (!clean) throw new Error("Task title is required.");
      const cleanSubj = clipText(subject, 60) || "General study";
      tasks = [{ id: allocId(), title: clean, done: false, subject: cleanSubj }, ...tasks];
      return snapshot();
    },
    async toggleTask(id) {
      tasks = tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t));
      return snapshot();
    },
    async removeTask(id) {
      tasks = tasks.filter((t) => t.id !== id);
      return snapshot();
    },
    async clearDoneTasks() {
      tasks = tasks.filter((t) => !t.done);
      return snapshot();
    },
    async saveSettings(partial) {
      settings = { ...settings, ...partial };
      return snapshot();
    },
    async exportCsv() {
      const csv = `\uFEFF${formatSessionsCsvRows(sessions)}`;
      const filename = `study-log-${localDateKey(nowFn())}.csv`;
      if (typeof document !== "undefined" && typeof URL.createObjectURL === "function") {
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
      }
      return { ok: true, message: `Exported ${filename}` };
    },
  };
}

/**
 * Serializes all async backend writes behind one queue so concurrent
 * settings drags, session logs, and checklist edits cannot interleave
 * stale TrackerSnapshots out of order.
 */
export function createMutationQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(op: () => Promise<T>): Promise<T> {
    const next = tail.then(op, op);
    tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
}
