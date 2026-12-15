import { describe, expect, test } from "bun:test";
import {
  addSession,
  addSubject,
  addTask,
  clearDoneTasks,
  deleteSession,
  deleteSubject,
  formatSessionsCsv,
  getTrackerSnapshot,
  localDateKey,
  openTrackerDb,
  saveSettings,
  toggleTask,
} from "../src/db";
import { clipText, computeAnalyticsInsights, formatClock, formatDuration, nextModeAfter } from "../src/timer";
import { clampRectToWorkArea, computeWindowState, packCursorLParam, rectsEqual, restoreRectAroundCursor } from "../src/window";

describe("timer helpers", () => {
  test("formats clock and duration cleanly", () => {
    expect(formatClock(1500)).toBe("25:00");
    expect(formatClock(65)).toBe("01:05");
    expect(formatClock(-5)).toBe("00:00");

    expect(formatDuration(0)).toBe("0m");
    expect(formatDuration(1500)).toBe("25m");
    expect(formatDuration(5400)).toBe("1h 30m");
    expect(formatDuration(7200)).toBe("2h");
  });

  test("clips unicode codepoints without splitting emoji or stripping ZWNJ", () => {
    expect(clipText("  \u0007Hello\u0000 World  ", 20)).toBe("Hello World");
    // Preserve U+200C Zero-Width Non-Joiner for Persian/Kurdish words
    expect(clipText("می\u200cروم", 20)).toBe("می\u200cروم");
    // Multi-byte surrogate pair emoji sliced by codepoint count without broken halves
    const fiveEmoji = "📚📐🧪🔬📝";
    const clipped = clipText(fiveEmoji, 3);
    expect(clipped).toBe("📚📐🧪");
    expect(Array.from(clipped).length).toBe(3);
  });

  test("cycles short breaks and long break on nth focus", () => {
    expect(nextModeAfter("focus", 1, 4)).toBe("short");
    expect(nextModeAfter("focus", 3, 4)).toBe("short");
    expect(nextModeAfter("focus", 4, 4)).toBe("long");
    expect(nextModeAfter("focus", 2, 2)).toBe("long");
    expect(nextModeAfter("short", 1, 4)).toBe("focus");
    expect(nextModeAfter("long", 4, 4)).toBe("focus");
  });

  test("computes weekly analytics insights deterministically", () => {
    const now = new Date(2026, 11, 15, 15, 0, 0).getTime();
    const sessions = [
      { subject: "Math & Science", color: "#2E6B56", seconds: 3600, endedAt: new Date(2026, 11, 15, 14, 0, 0).getTime() },
      { subject: "General study", color: "#9C581E", seconds: 1800, endedAt: new Date(2026, 11, 14, 16, 0, 0).getTime() },
    ];
    const dailyDays = [
      { dateKey: "2026-12-09", label: "Wed", seconds: 0 },
      { dateKey: "2026-12-10", label: "Thu", seconds: 0 },
      { dateKey: "2026-12-11", label: "Fri", seconds: 0 },
      { dateKey: "2026-12-12", label: "Sat", seconds: 0 },
      { dateKey: "2026-12-13", label: "Sun", seconds: 0 },
      { dateKey: "2026-12-14", label: "Mon", seconds: 1800 },
      { dateKey: "2026-12-15", label: "Tue", seconds: 3600 },
    ];

    const out = computeAnalyticsInsights(sessions, dailyDays, 3600, 60, now);
    expect(out.goalHitDays).toBe(1);
    expect(out.activeDaysCount).toBe(2);
    expect(out.bestDay?.label).toBe("Tue");
    expect(out.avgBlockSeconds).toBe(2700);
    expect(out.weekBlockCount).toBe(2);
    expect(out.topHourBucket?.label).toBe("Afternoon");
    expect(out.topHourBucket?.sharePct).toBe(100);
    expect(out.todayGoalRemainingSeconds).toBe(0);
    expect(out.todayGoalExcessSeconds).toBe(0);

    const empty = computeAnalyticsInsights([], dailyDays.map((d) => ({ ...d, seconds: 0 })), 0, 120, now);
    expect(empty.bestDay).toBeNull();
    expect(empty.topHourBucket).toBeNull();
    expect(empty.todayGoalRemainingSeconds).toBe(7200);
  });

  test("clamps window geometry and restores proportional drag anchors", () => {
    const work = { left: 0, top: 0, right: 1920, bottom: 1040 };
    const offscreen = { left: -2400, top: 2000, right: -1400, bottom: 2700 };
    const clamped = clampRectToWorkArea(offscreen, work);
    expect(clamped.left).toBeGreaterThanOrEqual(work.left);
    expect(clamped.top).toBeGreaterThanOrEqual(work.top);
    expect(clamped.right - clamped.left).toBe(1000);
    expect(clamped.bottom - clamped.top).toBe(700);
    expect(clamped.bottom).toBeLessThanOrEqual(work.bottom);

    const saved = { left: 400, top: 150, right: 1480, bottom: 870 }; // 1080x720
    const rightDrag = restoreRectAroundCursor(saved, 1600, 12, work);
    expect(rightDrag.right - rightDrag.left).toBe(1080);
    expect(rightDrag.left).toBeGreaterThan(500);
    expect(rightDrag.top).toBe(0);

    // Secondary left monitor cursor coordinates pack cleanly into signed 16-bit halves
    expect(packCursorLParam(-100, 50)).toBe(BigInt((((50 & 0xffff) << 16) | (-100 & 0xffff)) >>> 0));
  });

  test("derives deterministic window maximize, restore, and fullscreen states", () => {
    const work = { left: 0, top: 0, right: 1920, bottom: 1032 };
    const monitor = { left: 0, top: 0, right: 1920, bottom: 1080 };
    const floating = { left: 260, top: 140, right: 1340, bottom: 860 };

    expect(rectsEqual(work, { left: 1, top: 0, right: 1919, bottom: 1033 })).toBe(true);
    expect(rectsEqual(work, { left: 10, top: 0, right: 1920, bottom: 1032 })).toBe(false);

    // Custom work-area framing reports maximized even when IsZoomed is false
    expect(computeWindowState(work, work, monitor, false, false)).toEqual({
      maximized: true,
      fullscreen: false,
    });
    // OS Aero snap / IsZoomed=true reports maximized even if DWM insets differ slightly
    expect(computeWindowState({ left: 8, top: 8, right: 1912, bottom: 1024 }, work, monitor, true, false)).toEqual({
      maximized: true,
      fullscreen: false,
    });
    // Floating restored rect clears maximized even if fullscreen was false
    expect(computeWindowState(floating, work, monitor, false, false)).toEqual({
      maximized: false,
      fullscreen: false,
    });
    // Fullscreen covering monitor stays fullscreen (not maximized) when wasFullscreen is true
    expect(computeWindowState(monitor, work, monitor, false, true)).toEqual({
      maximized: false,
      fullscreen: true,
    });
    // Leaving fullscreen via external drag/restore clears fullscreen state
    expect(computeWindowState(floating, work, monitor, false, true)).toEqual({
      maximized: false,
      fullscreen: false,
    });
  });
});

describe("hardening edge cases", () => {
  test("sanitizes extreme strings, CJK/RTL/emoji, and invalid SQLite mutations", () => {
    const db = openTrackerDb(":memory:");

    const zwnjSubject = "فیزیک\u200cکوانتوم";
    const addedZwnj = addSubject(db, `  ${zwnjSubject}\u0007  `, "#2E6B56");
    expect(addedZwnj.subjects.some((s) => s.name === zwnjSubject)).toBe(true);

    const longEmoji = "📚".repeat(60);
    const addedLong = addSubject(db, longEmoji, "invalid-hex");
    const longItem = addedLong.subjects.find((s) => s.name.startsWith("📚"));
    expect(longItem).toBeDefined();
    expect(Array.from(longItem!.name).length).toBe(40);
    expect(longItem!.color).toBe("#7F6DF2");

    const rtlSnap = addSession(db, {
      subject: zwnjSubject,
      note: 'تمرین فصل ۱، "بخش دوم"\nکوانتوم 📚',
      seconds: 1500,
    });
    expect(rtlSnap.sessions[0]?.note).toContain("تمرین");

    const csv = formatSessionsCsv(db);
    expect(csv).toContain(zwnjSubject);
    expect(csv).toContain('""بخش دوم""');

    expect(() => addSubject(db, "   \u0000\u0007  ", "#2E6B56")).toThrow();
    expect(() => addTask(db, "   ")).toThrow();
    expect(() => addSession(db, { subject: "X", seconds: 90000 })).toThrow();
    expect(() => saveSettings(db, { focusMin: Number.NaN, chimeVolume: -2, ambientKind: "invalid" as any })).not.toThrow();

    const sanitized = getTrackerSnapshot(db);
    expect(sanitized.settings.focusMin).toBe(25);
    expect(sanitized.settings.chimeVolume).toBe(0);
    expect(sanitized.settings.ambientKind).toBe("off");

    // Cannot delete the last remaining subject
    for (const s of [...sanitized.subjects]) {
      deleteSubject(db, s.id);
    }
    expect(getTrackerSnapshot(db).subjects.length).toBe(1);

    db.close();
  });
});

describe("tracker database", () => {
  test("tracks today, week, streak, and subject totals", () => {
    const db = openTrackerDb(":memory:");
    const day0 = new Date(2026, 11, 15, 14, 0, 0).getTime();
    const day1 = new Date(2026, 11, 14, 18, 0, 0).getTime();
    const day2 = new Date(2026, 11, 13, 18, 0, 0).getTime();
    const oldDay = new Date(2026, 11, 1, 12, 0, 0).getTime();

    addSession(db, { subject: "Math & Science", note: "Calc", seconds: 1800, endedAt: day2 });
    addSession(db, { subject: "Math & Science", seconds: 1200, endedAt: day1 });
    addSession(db, { subject: "Old reading", seconds: 3600, endedAt: oldDay });
    const snap = addSession(db, {
      subject: "Reading & Writing",
      note: "Essay, draft 1",
      seconds: 3000,
      endedAt: day0,
    });

    expect(snap.todaySeconds).toBe(3000);
    expect(snap.weekSeconds).toBe(6000);
    expect(snap.streakDays).toBe(3);
    expect(snap.dailyDays.length).toBe(7);
    expect(snap.subjectTotalsToday[0]?.subject).toBe("Reading & Writing");
    expect(snap.subjectTotalsWeek[0]?.seconds).toBe(3000);

    const csv = formatSessionsCsv(db);
    expect(csv).toContain("id,date,subject,note,minutes,seconds");
    expect(csv).toContain('"Essay, draft 1"');
    expect(localDateKey(new Date(2026, 11, 15, 1, 20, 0).getTime())).toBe("2026-12-15");

    expect(() => addSession(db, { subject: "Bad", seconds: 0 })).toThrow();
    expect(() => deleteSession(db, 0)).toThrow();

    const afterDelete = deleteSession(db, snap.sessions[0]!.id);
    expect(afterDelete.sessions.length).toBe(3);
    expect(getTrackerSnapshot(db, day0).todaySeconds).toBe(0);

    db.close();
  });

  test("manages subjects, tasks, and clamped settings", () => {
    const db = openTrackerDb(":memory:");

    const withSubj = addSubject(db, "Physics", "#DC2626");
    expect(withSubj.subjects.some((s) => s.name === "Physics")).toBe(true);
    const physicsId = withSubj.subjects.find((s) => s.name === "Physics")!.id;
    const afterSubjDel = deleteSubject(db, physicsId);
    expect(afterSubjDel.subjects.some((s) => s.name === "Physics")).toBe(false);

    const withTask = addTask(db, "Finish lab worksheet", "Math & Science");
    expect(withTask.tasks.length).toBe(1);
    const toggled = toggleTask(db, withTask.tasks[0]!.id);
    expect(toggled.tasks[0]?.done).toBe(true);
    const cleared = clearDoneTasks(db);
    expect(cleared.tasks.length).toBe(0);

    const updated = saveSettings(db, {
      focusMin: 999,
      theme: "dark",
      ambientKind: "rain",
      autoStartBreak: true,
    });
    expect(updated.settings.focusMin).toBe(180);
    expect(updated.settings.theme).toBe("dark");
    expect(updated.settings.ambientKind).toBe("rain");
    expect(updated.settings.autoStartBreak).toBe(true);

    db.close();
  });
});
