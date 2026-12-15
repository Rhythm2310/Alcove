import { describe, expect, test } from "bun:test";
import { openTrackerDb, addSession, getTrackerSnapshot, formatSessionsCsv } from "../src/db";
import { createMemoryBackend, createMutationQueue } from "../src/lib/vault-backend";

describe("diagnosed bug regressions", () => {
  test("snapshot insights count all >120 sessions in 7 days accurately", () => {
    const db = openTrackerDb(":memory:");
    const now = new Date(2026, 11, 15, 14, 0, 0).getTime();

    for (let i = 0; i < 130; i++) {
      addSession(db, {
        subject: "Math & Science",
        seconds: 300,
        endedAt: now - i * 1000,
      });
    }

    const snap = getTrackerSnapshot(db, now);
    expect(snap.weekSeconds).toBe(130 * 300);
    expect(snap.todayBlockCount).toBe(130);
    expect(snap.insights.weekBlockCount).toBe(130);
    expect(snap.insights.avgBlockSeconds).toBe(300);
    db.close();
  });

  test("memory backend allocates unique monotonic ids within the same millisecond", async () => {
    const fixedNow = new Date(2026, 11, 15, 12, 0, 0).getTime();
    const backend = createMemoryBackend(() => fixedNow);

    const a = await backend.addTask("First", "General study");
    const b = await backend.addTask("Second", "General study");
    const ids = b.tasks.map((t) => t.id);
    expect(new Set(ids).size).toBe(2);
    expect(a.tasks.length).toBe(1);

    const s1 = await backend.saveSession("General study", 600, "Block 1");
    const s2 = await backend.saveSession("General study", 900, "Block 2");
    expect(new Set(s2.sessions.map((s) => s.id)).size).toBe(2);
    expect(s1.todayBlockCount).toBe(1);
    expect(s2.todayBlockCount).toBe(2);
    expect(s2.todaySeconds).toBe(1500);
  });

  test("mutation queue executes concurrent operations strictly in FIFO order", async () => {
    const enqueue = createMutationQueue();
    const order: string[] = [];

    const p1 = enqueue(async () => {
      await Bun.sleep(25);
      order.push("first");
      return 1;
    });
    const p2 = enqueue(async () => {
      order.push("second");
      return 2;
    });
    const p3 = enqueue(async () => {
      order.push("third");
      return 3;
    });

    expect(await Promise.all([p1, p2, p3])).toEqual([1, 2, 3]);
    expect(order).toEqual(["first", "second", "third"]);
  });

  test("CSV neutralizes spreadsheet formula prefixes in subject and note", () => {
    const db = openTrackerDb(":memory:");
    addSession(db, {
      subject: "=SUM(A1:A2)",
      note: "+cmd|'/C calc'!A0",
      seconds: 600,
    });
    const csv = formatSessionsCsv(db);
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'+cmd|'/C calc'!A0");
    db.close();
  });
});
