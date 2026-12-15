import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { SizeHint, Webview } from "webview-bun";
import {
  addSession,
  addSubject,
  addTask,
  clearDoneTasks,
  deleteSession,
  deleteSubject,
  deleteTask,
  formatSessionsCsv,
  getTrackerSnapshot,
  localDateKey,
  openTrackerDb,
  saveSettings,
  toggleTask,
  type AppSettings,
} from "./src/db";
import html from "./dist/index.html" with { type: "text" };
import { attachWindowController } from "./src/window";

const isCompiled =
  import.meta.dir.includes("~BUN") || import.meta.dir.includes("$bunfs");
const dataDir = isCompiled
  ? join(
      process.env.LOCALAPPDATA ?? dirname(process.execPath),
      "Alcove",
    )
  : import.meta.dir;
mkdirSync(dataDir, { recursive: true });

const db = openTrackerDb(join(dataDir, "study-tracker.sqlite"));
const webview = new Webview(false, {
  width: 1080,
  height: 720,
  hint: SizeHint.NONE,
});

webview.title = "Alcove";
const win = attachWindowController(webview, 1080, 720);
win.setDarkChrome(getTrackerSnapshot(db).settings.theme === "dark");

webview.bind("winGetState", () => win.getState());
webview.bind("winMinimize", () => win.minimize());
webview.bind("winToggleMaximize", () => win.toggleMaximize());
webview.bind("winToggleFullscreen", (force?: unknown) =>
  win.toggleFullscreen(typeof force === "boolean" ? force : undefined),
);
webview.bind("winStartDrag", () => win.startDrag());
webview.bind("winStartResize", (hit: unknown) =>
  win.startResize(typeof hit === "number" ? hit : Number(hit)),
);
webview.bind("winClose", () => win.close());

webview.bind("getTracker", () => getTrackerSnapshot(db));

webview.bind(
  "saveSession",
  (subject: unknown, seconds: unknown, note: unknown) =>
    addSession(db, {
      subject: typeof subject === "string" ? subject : "",
      seconds: typeof seconds === "number" ? seconds : Number(seconds),
      note: typeof note === "string" ? note : "",
    }),
);

webview.bind("removeSession", (id: unknown) =>
  deleteSession(db, typeof id === "number" ? id : Number(id)),
);

webview.bind("addSubject", (name: unknown, color: unknown) =>
  addSubject(
    db,
    typeof name === "string" ? name : "",
    typeof color === "string" ? color : "#7F6DF2",
  ),
);

webview.bind("removeSubject", (id: unknown) =>
  deleteSubject(db, typeof id === "number" ? id : Number(id)),
);

webview.bind("addTask", (title: unknown, subject: unknown) =>
  addTask(
    db,
    typeof title === "string" ? title : "",
    typeof subject === "string" ? subject : "General study",
  ),
);

webview.bind("toggleTask", (id: unknown) =>
  toggleTask(db, typeof id === "number" ? id : Number(id)),
);

webview.bind("removeTask", (id: unknown) =>
  deleteTask(db, typeof id === "number" ? id : Number(id)),
);

webview.bind("clearDoneTasks", () => clearDoneTasks(db));

webview.bind("saveSettings", (partial: unknown) => {
  const snap = saveSettings(
    db,
    partial && typeof partial === "object"
      ? (partial as Partial<AppSettings>)
      : {},
  );
  win.setDarkChrome(snap.settings.theme === "dark");
  return snap;
});

webview.bind("exportCsv", async () => {
  const stamp = localDateKey(Date.now());
  const filename = `study-log-${stamp}.csv`;
  const target = join(dataDir, filename);
  await Bun.write(target, `\uFEFF${formatSessionsCsv(db)}`);
  return `Saved ${target}`;
});

webview.bind("setWindowTitle", (title: unknown) => {
  if (typeof title === "string") {
    const cleaned = title.replace(/[\u0000-\u001F\u007F]/g, "").trim();
    if (cleaned.length > 0) {
      webview.title = Array.from(cleaned).slice(0, 140).join("");
    }
  }
});

const ALLOWED_EXTERNAL_URLS = new Set([
  "https://github.com/Rhythm2310",
  "https://github.com/Rhythm2310/Alcove",
]);

webview.bind("openExternal", (url: unknown) => {
  if (typeof url !== "string" || !ALLOWED_EXTERNAL_URLS.has(url)) {
    return false;
  }
  try {
    if (process.platform === "win32") {
      Bun.spawn(["cmd", "/c", "start", "", url], { stdout: "ignore", stderr: "ignore" });
    } else if (process.platform === "darwin") {
      Bun.spawn(["open", url], { stdout: "ignore", stderr: "ignore" });
    } else {
      Bun.spawn(["xdg-open", url], { stdout: "ignore", stderr: "ignore" });
    }
    return true;
  } catch {
    return false;
  }
});

webview.setHTML(html);

try {
  webview.run();
} finally {
  db.close();
}
