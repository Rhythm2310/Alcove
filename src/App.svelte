<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import { cubicOut } from "svelte/easing";
  import { fade, fly } from "svelte/transition";
  import {
    Button,
    Checkbox,
    Input,
    Meter,
    Popover,
    Progress,
    RadioGroup,
    ScrollArea,
    Select,
    Separator,
    Slider,
    Tabs,
    Toggle,
    Tooltip,
  } from "bits-ui";
  import type { StudyTask, TrackerSnapshot } from "./db";
  import type { WindowState } from "./window";
  import { AmbientEngine, disposeChimes, playChime } from "./audio";
  import {
    createMemoryBackend,
    createMutationQueue,
    createWebviewBackend,
    type HostBridgeRpc,
  } from "./lib/vault-backend";
  import {
    DEFAULT_SETTINGS,
    MODE_LABELS,
    clipText,
    computeAggregates,
    formatClock,
    formatDuration,
    localDateKey,
    nextModeAfter,
    type AmbientKind,
    type AppSettings,
    type Mode,
    type ThemeMode,
  } from "./timer";
  import { canUseViewTransitions, prefersReducedMotion, runViewTransition } from "./motion";
  import Icon from "./components/Icon.svelte";
  import TrackerPanel from "./components/TrackerPanel.svelte";
  import SettingsDialog from "./components/SettingsDialog.svelte";
  import ManualSessionDialog from "./components/ManualSessionDialog.svelte";
  import AboutDialog from "./components/AboutDialog.svelte";

  interface HostBridge extends HostBridgeRpc {
    setWindowTitle?: (title: string) => Promise<void>;
    openExternal?: (url: string) => Promise<boolean>;
    winGetState?: () => Promise<WindowState>;
    winMinimize?: () => Promise<void>;
    winToggleMaximize?: () => Promise<WindowState>;
    winToggleFullscreen?: (force?: boolean) => Promise<WindowState>;
    winStartDrag?: () => Promise<WindowState>;
    winStartResize?: (hit: number) => Promise<void>;
    winClose?: () => Promise<void>;
  }

  type WorkspaceView = "focus" | "analytics" | "log";
  const VIEW_ORDER: Record<WorkspaceView, number> = { focus: 0, analytics: 1, log: 2 };

  const host = window as unknown as HostBridge;
  const backend = host.getTracker ? createWebviewBackend(host) : createMemoryBackend();
  const enqueue = createMutationQueue();
  const ambient = new AmbientEngine();

  const initialAgg = computeAggregates([]);
  let snap = $state<TrackerSnapshot>({
    ...initialAgg,
    sessions: [],
    subjects: [
      { id: 1, name: "General study", color: "#9C581E" },
      { id: 2, name: "Math & Science", color: "#2E6B56" },
      { id: 3, name: "Reading & Writing", color: "#B37D36" },
    ],
    tasks: [],
    settings: { ...DEFAULT_SETTINGS },
  });

  let activeView = $state<WorkspaceView>("focus");
  let viewDir = $state<1 | -1>(1);
  let mode = $state<Mode>("focus");
  let customMinutes = $state<Partial<Record<Mode, number>>>({});
  let remaining = $state(DEFAULT_SETTINGS.focusMin * 60);
  let startedTotalSeconds = $state(DEFAULT_SETTINGS.focusMin * 60);
  let isPristine = $state(true);
  let running = $state(false);
  let targetEndMs = $state<number | null>(null);
  let completedCycles = $state(0);

  let activeSubject = $state("General study");
  let sessionNote = $state("");
  let newTaskTitle = $state("");
  let statusNote = $state("");
  let statusError = $state(false);
  let zenMode = $state(false);
  let settingsOpen = $state(false);
  let manualOpen = $state(false);
  let aboutOpen = $state(false);
  let soundPopoverOpen = $state(false);
  let deskMenuOpen = $state(false);
  let winState = $state<WindowState>({
    isDesktop: false,
    maximized: false,
    fullscreen: false,
  });

  let reducedMotion = $state(false);
  let clockNudge = $state<"up" | "down" | null>(null);
  let clockNudgeTimer: ReturnType<typeof setTimeout> | null = null;
  let windowSettling = $state(false);
  let windowMinimizing = $state(false);
  let windowSettleTimer: ReturnType<typeof setTimeout> | null = null;
  let minimizeTimer: ReturnType<typeof setTimeout> | null = null;
  let settingsSeq = 0;
  let timerEpoch = 0;
  let destroyed = false;

  let vtEnabled = $derived(canUseViewTransitions(reducedMotion));

  function triggerWindowSettle() {
    if (destroyed || reducedMotion || prefersReducedMotion()) return;
    if (windowSettleTimer) clearTimeout(windowSettleTimer);
    windowSettling = false;
    requestAnimationFrame(() => {
      if (destroyed) return;
      windowSettling = true;
      windowSettleTimer = setTimeout(() => {
        windowSettling = false;
        windowSettleTimer = null;
      }, 220);
    });
  }

  function setSettingsOpen(next: boolean) {
    if (next === settingsOpen) return;
    const isReduced = reducedMotion || prefersReducedMotion();
    void runViewTransition("prefs", () => {
      settingsOpen = next;
    }, isReduced);
  }

  function setManualOpen(next: boolean) {
    if (next === manualOpen) return;
    const isReduced = reducedMotion || prefersReducedMotion();
    void runViewTransition("manual", () => {
      manualOpen = next;
    }, isReduced);
  }

  function openExternalUrl(url: string) {
    if (host.openExternal) {
      void host.openExternal(url);
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function setZenMode(next: boolean) {
    if (next === zenMode) return;
    if (winState.isDesktop && host.winToggleFullscreen) {
      await toggleFullscreen(next, false);
      if (destroyed) return;
      zenMode = next;
      if (next) {
        hasNavigated = false;
        activeView = "focus";
      }
      triggerWindowSettle();
      return;
    }
    const isReduced = reducedMotion || prefersReducedMotion();
    void toggleFullscreen(next, false);
    void runViewTransition(
      "zen",
      () => {
        zenMode = next;
        if (next) {
          hasNavigated = false;
          activeView = "focus";
        }
      },
      isReduced,
    );
  }

  function triggerClockNudge(dir: "up" | "down") {
    if (reducedMotion) return;
    clockNudge = null;
    queueMicrotask(() => {
      if (destroyed) return;
      clockNudge = dir;
      if (clockNudgeTimer) clearTimeout(clockNudgeTimer);
      clockNudgeTimer = setTimeout(() => {
        clockNudge = null;
      }, 220);
    });
  }
  let completing = false;
  let banking = $state(false);
  let submittingTask = $state(false);
  let loadedDateKey = localDateKey(Date.now());

  function setStatus(message: string, isError = false) {
    statusNote = message;
    statusError = isError;
  }

  // Measured sliding indicator state for native segmented navigation & mode switcher
  let viewNavEl = $state<HTMLElement | null>(null);
  let viewPill = $state({ x: 0, w: 0, ready: false });
  let modeNavEl = $state<HTMLElement | null>(null);
  let modePill = $state({ x: 0, w: 0, ready: false });

  function modeMinutes(m: Mode): number {
    if (customMinutes[m] !== undefined) return customMinutes[m]!;
    if (m === "focus") return snap.settings.focusMin;
    if (m === "short") return snap.settings.shortMin;
    return snap.settings.longMin;
  }

  let configuredSeconds = $derived(modeMinutes(mode) * 60);
  let totalSeconds = $derived(isPristine ? configuredSeconds : startedTotalSeconds);
  let elapsedSeconds = $derived(Math.max(0, totalSeconds - remaining));
  let progressFrac = $derived(
    totalSeconds > 0 ? Math.min(1, Math.max(0, elapsedSeconds / totalSeconds)) : 0,
  );

  let activeSubjectObj = $derived(
    snap.subjects.find((s) => s.name === activeSubject) ?? snap.subjects[0],
  );
  let hasDoneTasks = $derived(snap.tasks.some((t) => t.done));
  let openTasksCount = $derived(snap.tasks.filter((t) => !t.done).length);
  let goalSeconds = $derived(Math.max(60, snap.settings.dailyGoalMin * 60));
  let goalFrac = $derived(Math.min(1, Math.max(0, snap.todaySeconds / goalSeconds)));
  let cyclePosition = $derived(
    (completedCycles % snap.settings.longBreakEvery) + 1,
  );
  let isZenFocus = $derived(zenMode && activeView === "focus");

  function subjectColorFor(name: string): string {
    return snap.subjects.find((s) => s.name === name)?.color ?? "#9c581e";
  }

  function syncPristineClock() {
    if (!isPristine || running) return;
    const nextSec = modeMinutes(mode) * 60;
    remaining = nextSec;
    startedTotalSeconds = nextSec;
  }

  function applySnapshot(next: TrackerSnapshot, preserveLocalSettings = false) {
    snap = preserveLocalSettings ? { ...next, settings: snap.settings } : next;
    if (!next.subjects.some((s) => s.name === activeSubject) && next.subjects[0]) {
      activeSubject = next.subjects[0].name;
    }
    syncPristineClock();
  }

  async function runSerializedMutation(
    op: () => Promise<TrackerSnapshot>,
    errorMessage: string,
  ): Promise<boolean> {
    const seqAtStart = settingsSeq;
    try {
      const next = await enqueue(op);
      applySnapshot(next, settingsSeq !== seqAtStart);
      return true;
    } catch {
      setStatus(errorMessage, true);
      return false;
    }
  }

  async function persistSettings(partial: Partial<AppSettings>) {
    const seq = ++settingsSeq;
    const merged: AppSettings = { ...snap.settings, ...partial };
    snap = { ...snap, settings: merged };

    if ("focusMin" in partial || "shortMin" in partial || "longMin" in partial) {
      const nextCustom = { ...customMinutes };
      if ("focusMin" in partial) delete nextCustom.focus;
      if ("shortMin" in partial) delete nextCustom.short;
      if ("longMin" in partial) delete nextCustom.long;
      customMinutes = nextCustom;
      syncPristineClock();
    }

    try {
      const updated = await enqueue(() => backend.saveSettings(partial));
      applySnapshot(updated, seq !== settingsSeq);
    } catch {
      setStatus("Could not save preferences to local storage.", true);
    }
  }

  function toggleTheme(explicit?: ThemeMode) {
    const nextTheme: ThemeMode = explicit ?? (snap.settings.theme === "dark" ? "light" : "dark");
    if (snap.settings.theme === nextTheme) return;
    document.documentElement.dataset.theme = nextTheme;
    void persistSettings({ theme: nextTheme });
  }

  async function persistFocus(subject: string, seconds: number, note: string): Promise<boolean> {
    if (seconds < 1) return false;
    const cleanSubject = clipText(subject, 60) || "General study";
    const cleanNote = clipText(note, 140);
    const ok = await runSerializedMutation(
      () => backend.saveSession(cleanSubject, seconds, cleanNote),
      "Could not save study session to local storage.",
    );
    if (ok) loadedDateKey = localDateKey(Date.now());
    return ok;
  }

  function stopTimer() {
    running = false;
    targetEndMs = null;
  }

  function switchMode(next: Mode, autoStart = false, preserveStatus = false) {
    timerEpoch += 1;
    stopTimer();
    mode = next;
    const nextSec = modeMinutes(next) * 60;
    remaining = nextSec;
    startedTotalSeconds = nextSec;
    isPristine = !autoStart;
    if (!preserveStatus) statusNote = "";
    if (autoStart) {
      targetEndMs = Date.now() + remaining * 1000;
      running = true;
    }
  }

  function toggleRun() {
    timerEpoch += 1;
    if (running) {
      if (targetEndMs !== null) {
        remaining = Math.max(0, Math.ceil((targetEndMs - Date.now()) / 1000));
      }
      stopTimer();
      setStatus("");
      return;
    }
    ambient.resume();
    if (remaining <= 0) {
      const nextSec = modeMinutes(mode) * 60;
      remaining = nextSec;
      startedTotalSeconds = nextSec;
    } else if (isPristine) {
      startedTotalSeconds = modeMinutes(mode) * 60;
      remaining = startedTotalSeconds;
    }
    isPristine = false;
    targetEndMs = Date.now() + remaining * 1000;
    running = true;
    setStatus("");
  }

  function resetTimer() {
    timerEpoch += 1;
    stopTimer();
    const nextSec = modeMinutes(mode) * 60;
    remaining = nextSec;
    startedTotalSeconds = nextSec;
    isPristine = true;
    setStatus("");
  }

  function adjustMinutes(delta: number) {
    if (running) return;
    timerEpoch += 1;
    const currentBase = isPristine ? modeMinutes(mode) : Math.max(1, Math.round(remaining / 60));
    const nextMin = Math.min(180, Math.max(1, currentBase + delta));
    customMinutes = { ...customMinutes, [mode]: nextMin };
    remaining = nextMin * 60;
    startedTotalSeconds = remaining;
    isPristine = true;
    triggerClockNudge(delta > 0 ? "up" : "down");
  }

  async function completeSession() {
    if (completing) return;
    completing = true;
    const epoch = timerEpoch;
    try {
      stopTimer();
      remaining = 0;
      if (snap.settings.chimeEnabled) {
        playChime(snap.settings.chimeVolume);
      }

      const finishedMode = mode;
      const loggedTotal = startedTotalSeconds;
      if (finishedMode === "focus") {
        const saved = await persistFocus(activeSubject, loggedTotal, sessionNote);
        if (!saved || epoch !== timerEpoch) return;
        completedCycles += 1;
        setStatus(`Logged ${formatDuration(loggedTotal)} in ${activeSubject}`);
      } else {
        if (epoch !== timerEpoch) return;
        setStatus(`${MODE_LABELS[finishedMode]} complete`);
      }

      const upcoming = nextModeAfter(
        finishedMode,
        completedCycles,
        snap.settings.longBreakEvery,
      );
      const shouldAuto =
        upcoming === "focus"
          ? snap.settings.autoStartFocus
          : snap.settings.autoStartBreak;
      switchMode(upcoming, shouldAuto, true);
    } finally {
      completing = false;
    }
  }

  async function bankElapsed() {
    if (mode !== "focus" || elapsedSeconds < 60 || banking) return;
    banking = true;
    try {
      const logged = elapsedSeconds;
      const saved = await persistFocus(activeSubject, logged, sessionNote);
      if (saved) {
        timerEpoch += 1;
        stopTimer();
        const nextSec = modeMinutes(mode) * 60;
        remaining = nextSec;
        startedTotalSeconds = nextSec;
        isPristine = true;
        setStatus(`Logged ${formatDuration(logged)} in ${activeSubject}`);
      }
    } finally {
      banking = false;
    }
  }

  function skipMode() {
    const next = nextModeAfter(
      mode,
      mode === "focus" ? completedCycles + 1 : completedCycles,
      snap.settings.longBreakEvery,
    );
    switchMode(next, false);
  }

  let hasNavigated = $state(false);

  function selectView(next: WorkspaceView) {
    if (next === activeView) return;
    hasNavigated = true;
    viewDir = VIEW_ORDER[next] > VIEW_ORDER[activeView] ? 1 : -1;
    activeView = next;
  }

  function cycleAmbient() {
    const order: AmbientKind[] = ["off", "brown", "rain"];
    const next = order[(order.indexOf(snap.settings.ambientKind) + 1) % order.length]!;
    void persistSettings({ ambientKind: next });
  }

  function ambientLabel(kind: AmbientKind): string {
    if (kind === "brown") return "Brown noise";
    if (kind === "rain") return "Rain";
    return "Off";
  }

  function focusTask(task: StudyTask) {
    if (snap.subjects.some((s) => s.name === task.subject)) {
      activeSubject = task.subject;
    }
    sessionNote = task.title;
    statusNote = `Focused on ${task.subject}`;
  }

  async function handleAddTask(e: SubmitEvent) {
    e.preventDefault();
    const title = clipText(newTaskTitle, 120);
    if (!title || submittingTask) return;
    submittingTask = true;
    const draft = newTaskTitle;
    newTaskTitle = "";
    try {
      const ok = await runSerializedMutation(
        () => backend.addTask(title, activeSubject),
        "Could not save checklist item.",
      );
      if (!ok) newTaskTitle = draft;
    } finally {
      submittingTask = false;
    }
  }

  function handleToggleTask(id: number) {
    void runSerializedMutation(() => backend.toggleTask(id), "Could not update checklist item.");
  }

  function handleDeleteTask(id: number) {
    void runSerializedMutation(() => backend.removeTask(id), "Could not remove checklist item.");
  }

  function handleClearDoneTasks() {
    void runSerializedMutation(() => backend.clearDoneTasks(), "Could not clear completed items.");
  }

  function handleDeleteSession(id: number) {
    void runSerializedMutation(() => backend.removeSession(id), "Could not delete study session.");
  }

  async function handleAddSubject(name: string, color: string) {
    const cleaned = clipText(name, 40);
    if (!cleaned) return;
    const ok = await runSerializedMutation(
      () => backend.addSubject(cleaned, color),
      "Could not save subject.",
    );
    if (ok) activeSubject = cleaned;
  }

  function handleDeleteSubject(id: number) {
    void runSerializedMutation(() => backend.removeSubject(id), "Could not remove subject.");
  }

  async function handleExportCsv(): Promise<{ ok: boolean; message: string }> {
    try {
      return await backend.exportCsv();
    } catch {
      return { ok: false, message: "Could not export study log." };
    }
  }

  function measureIndicator(
    container: HTMLElement | null,
    selector: string,
    setter: (next: { x: number; w: number; ready: boolean }) => void,
  ) {
    if (!container) return;
    const active = container.querySelector<HTMLElement>(selector);
    if (!active) return;
    setter({ x: active.offsetLeft, w: active.offsetWidth, ready: true });
  }

  $effect(() => {
    void activeView;
    void isZenFocus;
    void tick().then(() =>
      measureIndicator(viewNavEl, '[data-state="active"]', (next) => (viewPill = next)),
    );
  });

  $effect(() => {
    void mode;
    void activeView;
    void tick().then(() =>
      measureIndicator(modeNavEl, '[data-state="active"]', (next) => (modePill = next)),
    );
  });

  $effect(() => {
    const vEl = viewNavEl;
    const mEl = modeNavEl;
    if (!vEl && !mEl) return;
    const ro = new ResizeObserver(() => {
      measureIndicator(viewNavEl, '[data-state="active"]', (next) => (viewPill = next));
      measureIndicator(modeNavEl, '[data-state="active"]', (next) => (modePill = next));
    });
    if (vEl) ro.observe(vEl);
    if (mEl) ro.observe(mEl);
    return () => ro.disconnect();
  });

  async function toggleFullscreen(force?: boolean, settle = true) {
    if (host.winToggleFullscreen) {
      const prevFs = winState.fullscreen;
      const prevMax = winState.maximized;
      const next = await host.winToggleFullscreen(force);
      if (destroyed) return;
      winState = next;
      if (settle && (next.fullscreen !== prevFs || next.maximized !== prevMax)) {
        triggerWindowSettle();
      }
      return;
    }
    const want = force ?? !document.fullscreenElement;
    try {
      if (want && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else if (!want && document.fullscreenElement) {
        await document.exitFullscreen();
      }
      winState = { ...winState, fullscreen: Boolean(document.fullscreenElement) };
    } catch {
      // Ignore fullscreen denial in restricted iframes
    }
  }

  async function toggleMaximize() {
    if (!host.winToggleMaximize) return;
    const prevMax = winState.maximized;
    const prevFs = winState.fullscreen;
    const next = await host.winToggleMaximize();
    if (destroyed) return;
    winState = next;
    if (next.maximized !== prevMax || next.fullscreen !== prevFs) {
      triggerWindowSettle();
    }
  }

  async function minimizeWindow() {
    if (!host.winMinimize) return;
    if (minimizeTimer) {
      clearTimeout(minimizeTimer);
      minimizeTimer = null;
    }
    if (!reducedMotion && !prefersReducedMotion()) {
      windowMinimizing = true;
      await new Promise<void>((resolve) => {
        minimizeTimer = setTimeout(() => {
          minimizeTimer = null;
          resolve();
        }, 70);
      });
      if (destroyed) return;
    }
    try {
      winState = await host.winMinimize();
    } finally {
      // Ensure minimizing visual state recovers cleanly if focus remains on desktop
      minimizeTimer = setTimeout(() => {
        if (!destroyed) windowMinimizing = false;
        minimizeTimer = null;
      }, 320);
    }
  }

  function isInteractiveTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('button, [role="tab"], [role="menuitem"], input, textarea, [role="combobox"], a, label'));
  }

  function handleHeaderPointerDown(e: PointerEvent) {
    if (!winState.isDesktop || e.button !== 0 || e.detail >= 2) return;
    if (isInteractiveTarget(e.target)) return;
    void host.winStartDrag?.().then((next) => {
      if (next) winState = next;
    });
  }

  function handleHeaderDoubleClick(e: MouseEvent) {
    if (!winState.isDesktop || winState.fullscreen) return;
    if (isInteractiveTarget(e.target)) return;
    void toggleMaximize();
  }

  $effect(() => {
    document.documentElement.dataset.theme = snap.settings.theme;
    document.documentElement.dataset.mode = mode;
  });

  $effect(() => {
    const kind = snap.settings.ambientKind;
    const vol = snap.settings.ambientVolume;
    ambient.set(kind, vol);
  });

  $effect(() => {
    const title = running
      ? `${formatClock(remaining)} — ${activeSubject}`
      : "Alcove";
    document.title = title;
    void host.setWindowTitle?.(title);
  });

  $effect(() => {
    if (!running || targetEndMs === null) return;
    const id = setInterval(() => {
      const secs = Math.max(0, Math.ceil((targetEndMs! - Date.now()) / 1000));
      remaining = secs;
      if (secs <= 0) {
        void completeSession();
      }
    }, 250);
    return () => clearInterval(id);
  });

  onMount(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion = mq.matches;
    const onMq = (e: MediaQueryListEvent) => (reducedMotion = e.matches);
    mq.addEventListener("change", onMq);

    void enqueue(() => backend.getTracker()).then(
      (next) => {
        loadedDateKey = localDateKey(Date.now());
        applySnapshot(next, settingsSeq > 0);
      },
      () => setStatus("Could not load saved sessions from local SQLite.", true),
    );

    if (host.winGetState) {
      void host.winGetState().then(
        (s) => (winState = s),
        () => {},
      );
    }

    const onBrowserFs = () => {
      if (!winState.isDesktop) {
        const fs = Boolean(document.fullscreenElement);
        winState = { ...winState, fullscreen: fs };
        if (!fs && zenMode) zenMode = false;
      }
    };
    document.addEventListener("fullscreenchange", onBrowserFs);

    const syncDayAndWake = () => {
      ambient.resume();
      if (running && targetEndMs !== null) {
        const secs = Math.max(0, Math.ceil((targetEndMs - Date.now()) / 1000));
        remaining = secs;
        if (secs <= 0) void completeSession();
      }
      const nowKey = localDateKey(Date.now());
      if (nowKey !== loadedDateKey) {
        loadedDateKey = nowKey;
        void enqueue(() => backend.getTracker()).then(
          (next) => applySnapshot(next, settingsSeq > 0),
          () => {},
        );
      }
    };

    const syncDesktopWindowState = (settleIfChanged = false) => {
      if (!host.winGetState) return;
      void host.winGetState().then(
        (next) => {
          if (destroyed) return;
          const changed = next.maximized !== winState.maximized || next.fullscreen !== winState.fullscreen;
          winState = next;
          if (settleIfChanged && changed) triggerWindowSettle();
        },
        () => {},
      );
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        syncDayAndWake();
        if (windowMinimizing) {
          windowMinimizing = false;
          triggerWindowSettle();
        }
        if (winState.isDesktop) syncDesktopWindowState(true);
      }
    };
    let resizeSyncTimer: ReturnType<typeof setTimeout> | null = null;
    const onWinResize = () => {
      if (!winState.isDesktop) return;
      if (resizeSyncTimer) clearTimeout(resizeSyncTimer);
      resizeSyncTimer = setTimeout(() => {
        resizeSyncTimer = null;
        syncDesktopWindowState(false);
      }, 120);
    };
    const onWindowFocus = () => {
      if (windowMinimizing) {
        windowMinimizing = false;
        triggerWindowSettle();
      }
      if (winState.isDesktop) syncDesktopWindowState(true);
    };
    const onPointerUnlock = () => ambient.resume();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("resize", onWinResize);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("pointerdown", onPointerUnlock, { passive: true });
    const dayTick = setInterval(syncDayAndWake, 30000);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        void setZenMode(!zenMode);
        return;
      }
      if (
        e.key === "Escape" &&
        (zenMode || winState.fullscreen) &&
        !settingsOpen &&
        !manualOpen &&
        !aboutOpen &&
        !soundPopoverOpen &&
        !deskMenuOpen
      ) {
        e.preventDefault();
        if (zenMode) void setZenMode(false);
        else void toggleFullscreen(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const role = target?.getAttribute("role");
      const editing =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable;
      if (editing || settingsOpen || manualOpen || aboutOpen || soundPopoverOpen) {
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        deskMenuOpen = !deskMenuOpen;
        return;
      }
      if (deskMenuOpen) return;

      if (e.code === "Space" && tag !== "BUTTON" && role !== "combobox" && role !== "tab") {
        e.preventDefault();
        toggleRun();
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        resetTimer();
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        skipMode();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        cycleAmbient();
      } else if (e.key === "z" || e.key === "Z") {
        e.preventDefault();
        setZenMode(!zenMode);
      } else if (e.key === "1" || e.key === "2" || e.key === "3") {
        if (running) {
          statusNote = "Pause timer before switching modes";
          return;
        }
        if (e.key === "1") switchMode("focus");
        else if (e.key === "2") switchMode("short");
        else switchMode("long");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerUnlock);
      window.removeEventListener("resize", onWinResize);
      window.removeEventListener("focus", onWindowFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("fullscreenchange", onBrowserFs);
      if (resizeSyncTimer) clearTimeout(resizeSyncTimer);
      clearInterval(dayTick);
      mq.removeEventListener("change", onMq);
    };
  });

  onDestroy(() => {
    destroyed = true;
    ambient.stop();
    disposeChimes();
    if (clockNudgeTimer) clearTimeout(clockNudgeTimer);
    if (windowSettleTimer) clearTimeout(windowSettleTimer);
    if (minimizeTimer) clearTimeout(minimizeTimer);
  });
</script>

<Tooltip.Provider delayDuration={240} skipDelayDuration={120}>
  <div
    class="room-shell"
    class:zen={isZenFocus}
    class:fullscreen={winState.fullscreen}
    class:maximized={winState.maximized}
    class:settling={windowSettling}
    class:minimizing={windowMinimizing}
  >
    {#if winState.isDesktop && !winState.maximized && !winState.fullscreen}
      <div role="presentation" class="resize-edge edge-n" onpointerdown={(e) => { if (e.button === 0) void host.winStartResize?.(12); }}></div>
      <div role="presentation" class="resize-edge edge-s" onpointerdown={(e) => { if (e.button === 0) void host.winStartResize?.(15); }}></div>
      <div role="presentation" class="resize-edge edge-w" onpointerdown={(e) => { if (e.button === 0) void host.winStartResize?.(10); }}></div>
      <div role="presentation" class="resize-edge edge-e" onpointerdown={(e) => { if (e.button === 0) void host.winStartResize?.(11); }}></div>
      <div role="presentation" class="resize-edge edge-nw" onpointerdown={(e) => { if (e.button === 0) void host.winStartResize?.(13); }}></div>
      <div role="presentation" class="resize-edge edge-ne" onpointerdown={(e) => { if (e.button === 0) void host.winStartResize?.(14); }}></div>
      <div role="presentation" class="resize-edge edge-sw" onpointerdown={(e) => { if (e.button === 0) void host.winStartResize?.(16); }}></div>
      <div role="presentation" class="resize-edge edge-se" onpointerdown={(e) => { if (e.button === 0) void host.winStartResize?.(17); }}></div>
    {/if}

    {#if isZenFocus}
      <h1 class="sr-only">Alcove — Zen Focus</h1>
      <div class="zen-float" transition:fade={{ duration: vtEnabled ? 0 : reducedMotion ? 100 : 180 }}>
        <Button.Root
          class="util-chip"
          onclick={() => setZenMode(false)}
          aria-label="Exit Zen mode"
        >
          <Icon name="zen" size={14} />
          <span>Exit Zen (Z)</span>
        </Button.Root>
      </div>
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <header
        class="room-bar"
        onpointerdown={handleHeaderPointerDown}
        ondblclick={handleHeaderDoubleClick}
        in:fade={{ duration: vtEnabled ? 0 : reducedMotion ? 100 : 160 }}
      >
        <div class="bar-brand">
          <span class="brand-icon">
            <Icon name="lamp" size={17} />
          </span>
          <h1 class="brand-name">Alcove</h1>
        </div>

        <Tabs.Root
          value={activeView}
          onValueChange={(v) => selectView(v as WorkspaceView)}
          class="bar-tabs"
        >
          <div class="nav-shell" bind:this={viewNavEl}>
            <Tabs.List class="view-nav" aria-label="Workspace views">
              {#if viewPill.ready}
                <span
                  class="nav-pill"
                  style:width={`${viewPill.w}px`}
                  style:transform={`translate3d(${viewPill.x}px, 0, 0)`}
                  aria-hidden="true"
                ></span>
              {/if}
              <Tabs.Trigger value="focus" class="view-tab">Focus Desk</Tabs.Trigger>
              <Tabs.Trigger value="analytics" class="view-tab">Weekly Overview</Tabs.Trigger>
              <Tabs.Trigger value="log" class="view-tab">Session Log</Tabs.Trigger>
            </Tabs.List>
          </div>
        </Tabs.Root>

        <div class="bar-right">
          <Popover.Root bind:open={soundPopoverOpen}>
            <Tooltip.Root>
              <Tooltip.Trigger>
                {#snippet child({ props: tipProps })}
                  <Popover.Trigger
                    {...tipProps}
                    class="util-icon"
                    data-active={snap.settings.ambientKind !== "off"}
                    aria-label="Ambient focus audio"
                  >
                    <Icon name="headphones" size={16} />
                  </Popover.Trigger>
                {/snippet}
              </Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Content side="bottom" sideOffset={8} forceMount>
                  {#snippet child({ wrapperProps, props, open })}
                    <div {...wrapperProps}>
                      {#if open && !soundPopoverOpen && !aboutOpen && !settingsOpen && !manualOpen}
                        <div {...props} class="tooltip-box" transition:fly={{ y: -4, duration: 140 }}>
                          {snap.settings.ambientKind === "off"
                            ? "Soundscape (M)"
                            : `Audio: ${ambientLabel(snap.settings.ambientKind)} (M)`}
                        </div>
                      {/if}
                    </div>
                  {/snippet}
                </Tooltip.Content>
              </Tooltip.Portal>
            </Tooltip.Root>

            <Popover.Portal>
              <Popover.Content side="bottom" sideOffset={8} align="end" forceMount>
                {#snippet child({ wrapperProps, props, open })}
                  <div {...wrapperProps}>
                    {#if open}
                      <div {...props} class="popover-box" transition:fly={{ y: -6, duration: 150 }}>
                        <div class="popover-title">Study soundscape</div>
                        <RadioGroup.Root
                          value={snap.settings.ambientKind}
                          onValueChange={(v) => void persistSettings({ ambientKind: v as AmbientKind })}
                          class="radio-stack"
                        >
                          {#each [["off", "Off"], ["brown", "Brown noise"], ["rain", "Rain"]] as [val, text]}
                            <RadioGroup.Item value={val} class="radio-row">
                              {#snippet children({ checked })}
                                <span class="radio-dot" data-checked={checked}></span>
                                <span>{text}</span>
                              {/snippet}
                            </RadioGroup.Item>
                          {/each}
                        </RadioGroup.Root>

                        <Separator.Root class="sep-h" />

                        <div class="slider-field">
                          <div class="slider-head">
                            <span>Volume</span>
                            <span class="muted tabular">{Math.round(snap.settings.ambientVolume * 100)}%</span>
                          </div>
                          <Slider.Root
                            type="single"
                            min={0}
                            max={100}
                            step={5}
                            value={Math.round(snap.settings.ambientVolume * 100)}
                            onValueChange={(v) => void persistSettings({ ambientVolume: v / 100 })}
                            aria-label="Ambient soundscape volume"
                            class="slider-root"
                          >
                            {#snippet children()}
                              <span class="slider-track">
                                <Slider.Range class="slider-range" />
                              </span>
                              <Slider.Thumb
                                index={0}
                                aria-label="Ambient soundscape volume"
                                class="slider-thumb"
                              />
                            {/snippet}
                          </Slider.Root>
                        </div>
                      </div>
                    {/if}
                  </div>
                {/snippet}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>

          <Tooltip.Root>
            <Tooltip.Trigger>
              {#snippet child({ props })}
                <Button.Root
                  {...props}
                  class={settingsOpen ? "util-icon" : "util-icon vt-prefs-el"}
                  onclick={() => setSettingsOpen(true)}
                  aria-label="Study preferences"
                >
                  <Icon name="sliders" size={16} />
                </Button.Root>
              {/snippet}
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content side="bottom" sideOffset={8} forceMount>
                {#snippet child({ wrapperProps, props, open })}
                  <div {...wrapperProps}>
                    {#if open && !aboutOpen && !settingsOpen && !manualOpen}
                      <div {...props} class="tooltip-box" transition:fly={{ y: -4, duration: 140 }}>
                        Preferences
                      </div>
                    {/if}
                  </div>
                {/snippet}
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>

          <Popover.Root bind:open={deskMenuOpen}>
            <Tooltip.Root>
              <Tooltip.Trigger>
                {#snippet child({ props: tipProps })}
                  <Popover.Trigger
                    {...tipProps}
                    class="util-icon"
                    data-active={deskMenuOpen}
                    aria-label="Desk options and shortcuts"
                  >
                    <Icon name="more" size={16} />
                  </Popover.Trigger>
                {/snippet}
              </Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Content side="bottom" sideOffset={8} forceMount>
                  {#snippet child({ wrapperProps, props, open })}
                    <div {...wrapperProps}>
                      {#if open && !deskMenuOpen && !aboutOpen && !settingsOpen && !manualOpen}
                        <div {...props} class="tooltip-box" transition:fly={{ y: -4, duration: 140 }}>
                          Desk &amp; shortcuts (?)
                        </div>
                      {/if}
                    </div>
                  {/snippet}
                </Tooltip.Content>
              </Tooltip.Portal>
            </Tooltip.Root>

            <Popover.Portal>
              <Popover.Content side="bottom" sideOffset={8} align="end" forceMount>
                {#snippet child({ wrapperProps, props, open })}
                  <div {...wrapperProps}>
                    {#if open}
                      <div {...props} class="popover-box desk-menu-pop" transition:fly={{ y: -6, duration: 150 }}>
                        <div class="desk-menu-actions">
                          <Button.Root
                            class="menu-action-row"
                            onclick={() => {
                              deskMenuOpen = false;
                              setZenMode(!zenMode);
                            }}
                            aria-label="Toggle Zen mode"
                          >
                            <span class="menu-row-main">
                              <Icon name="zen" size={15} />
                              <span>Zen focus</span>
                            </span>
                            <kbd>Z</kbd>
                          </Button.Root>

                          <Button.Root
                            class="menu-action-row"
                            onclick={() => toggleTheme()}
                            aria-label="Toggle color theme"
                          >
                            <span class="menu-row-main">
                              <Icon name={snap.settings.theme === "dark" ? "sun" : "moon"} size={15} />
                              <span>{snap.settings.theme === "dark" ? "Daylight theme" : "Evening theme"}</span>
                            </span>
                            <span class="menu-pill-tag">
                              {snap.settings.theme === "dark" ? "Dark" : "Light"}
                            </span>
                          </Button.Root>
                        </div>

                        <Separator.Root class="sep-h" />

                        <div class="popover-title">Shortcuts</div>
                        <ul class="shortcuts-list">
                          <li><span>Play / Pause</span><kbd>Space</kbd></li>
                          <li><span>Reset / Skip</span><kbd>R / S</kbd></li>
                          <li><span>Cycle audio</span><kbd>M</kbd></li>
                          <li><span>Zen fullscreen</span><kbd>Z / F11</kbd></li>
                          <li><span>Switch mode</span><kbd>1–3</kbd></li>
                        </ul>

                        <Separator.Root class="sep-h" />

                        <Button.Root
                          class="menu-action-row"
                          onclick={() => {
                            deskMenuOpen = false;
                            aboutOpen = true;
                          }}
                          aria-label="About Alcove and developer"
                        >
                          <span class="menu-row-main">
                            <Icon name="info" size={15} />
                            <span>About Alcove</span>
                          </span>
                          <span class="menu-pill-tag">A.S.</span>
                        </Button.Root>
                      </div>
                    {/if}
                  </div>
                {/snippet}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>

          <Button.Root
            class={manualOpen ? "util-chip btn-log-quick" : "util-chip btn-log-quick vt-manual-el"}
            onclick={() => setManualOpen(true)}
            aria-label="Log completed session"
          >
            <Icon name="plus" size={14} />
            <span>Log</span>
          </Button.Root>

          {#if winState.isDesktop}
            <Separator.Root orientation="vertical" class="bar-sep" />

            <div class="win-controls" aria-label="Window controls">
              <Button.Root
                class="win-btn"
                onclick={() => void minimizeWindow()}
                aria-label="Minimize window"
              >
                <Icon name="minimize" size={14} />
              </Button.Root>

              <Button.Root
                class="win-btn"
                onclick={() => void toggleMaximize()}
                aria-label={winState.maximized ? "Restore window" : "Maximize window"}
              >
                <Icon name={winState.maximized ? "restore" : "maximize"} size={13} />
              </Button.Root>

              <Button.Root
                class="win-btn win-close"
                onclick={() => void host.winClose?.()}
                aria-label="Close window"
              >
                <Icon name="close" size={14} />
              </Button.Root>
            </div>
          {/if}
        </div>
      </header>
    {/if}

    <main class="room-stage">
      {#if activeView === "focus"}
        <section
          class="view-pane view-focus"
          class:anim-right={hasNavigated && viewDir === 1}
          class:anim-left={hasNavigated && viewDir === -1}
          aria-label="Focus Desk"
        >
            <div class="desk-layout" class:zen={zenMode}>
              <section class="focus-stage" aria-label="Active focus timer">
                <div class="stage-top">
                  <Tabs.Root value={mode} onValueChange={(v) => switchMode(v as Mode)}>
                    <div class="mode-shell" bind:this={modeNavEl}>
                      <Tabs.List class="mode-pills" aria-label="Timer mode">
                        {#if modePill.ready}
                          <span
                            class="mode-pill-bg"
                            style:width={`${modePill.w}px`}
                            style:transform={`translate3d(${modePill.x}px, 0, 0)`}
                            aria-hidden="true"
                          ></span>
                        {/if}
                        <Tabs.Trigger value="focus" class="mode-pill">Focus</Tabs.Trigger>
                        <Tabs.Trigger value="short" class="mode-pill">Short break</Tabs.Trigger>
                        <Tabs.Trigger value="long" class="mode-pill">Long break</Tabs.Trigger>
                      </Tabs.List>
                    </div>
                  </Tabs.Root>

                  <Tooltip.Root>
                    <Tooltip.Trigger>
                      {#snippet child({ props })}
                        <button
                          {...props}
                          type="button"
                          class="cycle-anchor"
                          aria-label={`Cycle block ${cyclePosition} of ${snap.settings.longBreakEvery} before long break`}
                        >
                          <span class="cycle-label tabular">
                            Block {cyclePosition}/{snap.settings.longBreakEvery}
                          </span>
                          <span class="cycle-pips" aria-hidden="true">
                            {#each Array.from({ length: snap.settings.longBreakEvery }) as _, idx}
                              <span
                                class="cycle-pip"
                                class:done={idx < cyclePosition - 1}
                                class:current={idx === cyclePosition - 1}
                              ></span>
                            {/each}
                          </span>
                        </button>
                      {/snippet}
                    </Tooltip.Trigger>
                    <Tooltip.Portal>
                      <Tooltip.Content side="top" sideOffset={6} forceMount>
                        {#snippet child({ wrapperProps, props, open })}
                          <div {...wrapperProps}>
                            {#if open}
                              <div {...props} class="tooltip-box" transition:fly={{ y: 4, duration: 140 }}>
                                Block {cyclePosition} of {snap.settings.longBreakEvery} before a long break
                              </div>
                            {/if}
                          </div>
                        {/snippet}
                      </Tooltip.Content>
                    </Tooltip.Portal>
                  </Tooltip.Root>
                </div>

                <div class="clock-block" class:nudge-up={clockNudge === "up"} class:nudge-down={clockNudge === "down"}>
                  <time class="clock tabular" aria-live="off">{formatClock(remaining)}</time>

                  <div class="horizon-track" aria-hidden="true">
                    <div class="horizon-fill" style:transform={`scaleX(${progressFrac})`}></div>
                  </div>
                  <Progress.Root
                    value={elapsedSeconds}
                    max={totalSeconds}
                    class="sr-only"
                    aria-label="Session progress"
                  />
                </div>

                <div class="session-meta">
                  <Select.Root type="single" bind:value={activeSubject}>
                    <Select.Trigger class="subject-chip" aria-label="Active study subject">
                      <span class="subj-dot" style:background={activeSubjectObj?.color ?? "#9c581e"}></span>
                      <span class="subj-label" dir="auto" title={activeSubject}>{activeSubject}</span>
                      <Icon name="chevron" size={14} />
                    </Select.Trigger>
                    <Select.Portal>
                      <Select.Content sideOffset={6} forceMount>
                        {#snippet child({ wrapperProps, props, open })}
                          <div {...wrapperProps}>
                            {#if open}
                              <div {...props} class="select-content" transition:fly={{ y: -4, duration: 150 }}>
                                <Select.Viewport>
                                  {#each snap.subjects as subj (subj.id)}
                                    <Select.Item value={subj.name} label={subj.name} class="select-item">
                                      <span class="subj-dot" style:background={subj.color}></span>
                                      <span dir="auto">{subj.name}</span>
                                    </Select.Item>
                                  {/each}
                                </Select.Viewport>
                              </div>
                            {/if}
                          </div>
                        {/snippet}
                      </Select.Content>
                    </Select.Portal>
                  </Select.Root>

                  <span class="meta-sep" aria-hidden="true"></span>

                  <div class="topic-wrap">
                    <Input.Root
                      id="session-note"
                      type="text"
                      class="topic-input"
                      maxlength={140}
                      dir="auto"
                      placeholder="Add chapter, lecture, or problem set..."
                      aria-label="Study topic or note"
                      bind:value={sessionNote}
                    />
                    {#if sessionNote.trim()}
                      <Button.Root
                        class="btn-icon topic-clear"
                        onclick={() => (sessionNote = "")}
                        aria-label="Clear topic"
                      >
                        <Icon name="close" size={13} />
                      </Button.Root>
                    {/if}
                  </div>
                </div>

                <div class="controls-area">
                  <div class="primary-controls">
                    <Button.Root
                      class="btn-secondary btn-step"
                      onclick={() => adjustMinutes(-5)}
                      disabled={running || (isPristine ? modeMinutes(mode) : Math.round(remaining / 60)) <= 1}
                      aria-label="Subtract 5 minutes"
                    >
                      -5m
                    </Button.Root>

                    <Button.Root
                      class="btn-primary btn-run"
                      onclick={toggleRun}
                      aria-label={running ? "Pause timer (Space)" : "Start timer (Space)"}
                    >
                      <Icon name={running ? "pause" : "play"} size={15} />
                      <span>
                        {running
                          ? "Pause"
                          : !isPristine && remaining < totalSeconds
                            ? "Resume"
                            : "Start"}
                      </span>
                    </Button.Root>

                    <Button.Root
                      class="btn-secondary btn-step"
                      onclick={() => adjustMinutes(5)}
                      disabled={running || (isPristine ? modeMinutes(mode) : Math.round(remaining / 60)) >= 180}
                      aria-label="Add 5 minutes"
                    >
                      +5m
                    </Button.Root>
                  </div>

                  <div class="secondary-controls">
                    <Button.Root
                      class="btn-ghost"
                      onclick={resetTimer}
                      disabled={!running && isPristine}
                      title="Reset (R)"
                    >
                      <Icon name="reset" size={14} />
                      <span>Reset</span>
                    </Button.Root>

                    {#if mode === "focus" && elapsedSeconds >= 60}
                      <Button.Root class="btn-secondary btn-bank" onclick={bankElapsed} disabled={banking}>
                        Log {formatDuration(elapsedSeconds)}
                      </Button.Root>
                    {/if}

                    <Button.Root class="btn-ghost" onclick={skipMode} title="Skip (S)">
                      <Icon name="skip" size={14} />
                      <span>Skip</span>
                    </Button.Root>
                  </div>
                </div>

                <div class="status-slot" aria-live="polite">
                  {#if statusNote}
                    <p
                      class="status-banner"
                      class:error={statusError}
                      transition:fade={{ duration: 150 }}
                      role={statusError ? "alert" : "status"}
                    >
                      {statusNote}
                    </p>
                  {/if}
                </div>
              </section>

              {#if !zenMode}
                <aside
                  class="folio-column"
                  aria-label="Daily goal and study checklist"
                  transition:fade={{ duration: vtEnabled ? 0 : reducedMotion ? 90 : 180 }}
                >
                  <div class="goal-strip">
                    <div class="goal-strip-head">
                      <span class="goal-copy tabular">
                        Today <strong>{formatDuration(snap.todaySeconds)}</strong> of {formatDuration(goalSeconds)}
                      </span>
                      <span class="streak-tag tabular" title="Consecutive days with study time">
                        <Icon name="flame" size={13} />
                        {snap.streakDays}d streak
                      </span>
                    </div>
                    <Meter.Root
                      value={snap.todaySeconds}
                      max={goalSeconds}
                      class="folio-meter-track"
                      aria-label="Daily goal meter"
                    >
                      <div class="folio-meter-fill" style:transform={`scaleX(${goalFrac})`}></div>
                    </Meter.Root>
                  </div>

                  <div class="checklist-card">
                    <div class="checklist-head">
                      <div class="checklist-title-wrap">
                        <h2 class="checklist-title">Study checklist</h2>
                        {#if snap.tasks.length > 0}
                          <span class="task-count tabular">{openTasksCount} left</span>
                        {/if}
                      </div>
                      {#if hasDoneTasks}
                        <Button.Root class="clear-btn" onclick={handleClearDoneTasks}>
                          Clear done
                        </Button.Root>
                      {/if}
                    </div>

                    <form class="task-form" onsubmit={handleAddTask}>
                      <div class="task-input-wrap">
                        <span
                          class="subj-dot task-form-dot"
                          style:background={activeSubjectObj?.color ?? "#9c581e"}
                          title={`New tasks will be tagged "${activeSubject}"`}
                          aria-hidden="true"
                        ></span>
                        <Input.Root
                          type="text"
                          class="task-input"
                          maxlength={120}
                          dir="auto"
                          placeholder={`Add a task for ${activeSubject}...`}
                          bind:value={newTaskTitle}
                          aria-label={`New checklist task for ${activeSubject}`}
                        />
                      </div>
                      <Button.Root class="btn-secondary btn-add-task" type="submit" disabled={submittingTask}>Add</Button.Root>
                    </form>

                    {#if snap.tasks.length === 0}
                      <p class="task-empty">
                        Add chapters, problem sets, or review items for this study block and check them off as you go.
                      </p>
                    {:else}
                      <ScrollArea.Root class="scroll-root task-scroll">
                        <ScrollArea.Viewport class="scroll-viewport">
                          <ul class="task-list">
                            {#each snap.tasks as task (task.id)}
                              <li
                                class="task-row"
                                class:done={task.done}
                                in:fly={{ y: reducedMotion ? 0 : -6, duration: reducedMotion ? 80 : 170, easing: cubicOut }}
                                out:fade={{ duration: reducedMotion ? 60 : 120 }}
                              >
                                <Checkbox.Root
                                  checked={task.done}
                                  onCheckedChange={() => handleToggleTask(task.id)}
                                  class="task-check"
                                  aria-label={`Toggle ${task.title}`}
                                >
                                  {#snippet children({ checked })}
                                    {#if checked}
                                      <Icon name="check" size={13} />
                                    {/if}
                                  {/snippet}
                                </Checkbox.Root>
                                <div class="task-main">
                                  <span class="task-text selectable" dir="auto" title={task.title}>{task.title}</span>
                                  <span class="task-subj" title={task.subject}>
                                    <span class="subj-dot" style:background={subjectColorFor(task.subject)}></span>
                                    <span dir="auto">{task.subject}</span>
                                  </span>
                                </div>
                                <div class="task-actions">
                                  {#if !task.done}
                                    <Button.Root
                                      class="btn-icon task-action-btn"
                                      onclick={() => focusTask(task)}
                                      title="Set as active session topic"
                                      aria-label={`Focus on ${task.title}`}
                                    >
                                      <Icon name="target" size={14} />
                                    </Button.Root>
                                  {/if}
                                  <Button.Root
                                    class="btn-icon danger task-action-btn"
                                    onclick={() => handleDeleteTask(task.id)}
                                    aria-label={`Delete ${task.title}`}
                                  >
                                    <Icon name="close" size={13} />
                                  </Button.Root>
                                </div>
                              </li>
                            {/each}
                          </ul>
                        </ScrollArea.Viewport>
                        <ScrollArea.Scrollbar orientation="vertical" class="scrollbar">
                          <ScrollArea.Thumb class="scroll-thumb" />
                        </ScrollArea.Scrollbar>
                      </ScrollArea.Root>
                    {/if}
                  </div>
                </aside>
              {/if}
            </div>
        </section>
      {:else}
        <section
          class="view-pane"
          class:view-analytics={activeView === "analytics"}
          class:view-log={activeView === "log"}
          class:anim-right={hasNavigated && viewDir === 1}
          class:anim-left={hasNavigated && viewDir === -1}
          aria-label={activeView === "analytics" ? "Weekly Overview" : "Session Log"}
        >
          <TrackerPanel
            view={activeView}
            todaySeconds={snap.todaySeconds}
            todayBlockCount={snap.todayBlockCount}
            weekSeconds={snap.weekSeconds}
            dailyGoalMin={snap.settings.dailyGoalMin}
            streakDays={snap.streakDays}
            dailyDays={snap.dailyDays}
            subjectTotalsToday={snap.subjectTotalsToday}
            subjectTotalsWeek={snap.subjectTotalsWeek}
            insights={snap.insights}
            sessions={snap.sessions}
            onDeleteSession={handleDeleteSession}
            onExportCsv={handleExportCsv}
          />
        </section>
      {/if}
    </main>
  </div>
</Tooltip.Provider>

<ManualSessionDialog
  open={manualOpen}
  subjects={snap.subjects}
  {activeSubject}
  useViewTransition={vtEnabled && !prefersReducedMotion()}
  onRequestOpenChange={(next) => setManualOpen(next)}
  onSubmit={async (subj, mins, note) => {
    const saved = await persistFocus(subj, mins * 60, note);
    if (saved) setStatus(`Logged ${mins}m in ${subj}`);
  }}
/>

<SettingsDialog
  open={settingsOpen}
  settings={snap.settings}
  subjects={snap.subjects}
  {activeSubject}
  subjectTotalsToday={snap.subjectTotalsToday}
  subjectTotalsWeek={snap.subjectTotalsWeek}
  blockInProgress={!isPristine}
  useViewTransition={vtEnabled && !prefersReducedMotion()}
  onRequestOpenChange={(next) => setSettingsOpen(next)}
  onSaveSettings={(partial) => void persistSettings(partial)}
  onSelectSubject={(name) => (activeSubject = name)}
  onToggleTheme={(next) => toggleTheme(next)}
  onAddSubject={(name, color) => void handleAddSubject(name, color)}
  onDeleteSubject={(id) => handleDeleteSubject(id)}
/>

<AboutDialog
  bind:open={aboutOpen}
  onOpenUrl={(url) => openExternalUrl(url)}
/>

<style>
  .room-shell {
    position: relative;
    height: 100%;
    display: grid;
    grid-template-rows: 48px minmax(0, 1fr);
    background: var(--bg);
    color: var(--ink);
  }

  .room-shell.settling > .room-bar,
  .room-shell.settling > .room-stage,
  .room-shell.settling > .zen-float {
    animation: windowSettle 210ms var(--ease-out) both;
  }

  .room-shell.minimizing > .room-bar,
  .room-shell.minimizing > .room-stage,
  .room-shell.minimizing > .zen-float {
    opacity: 0.72;
    transform: scale(0.978) translate3d(0, 6px, 0);
    transition: opacity 85ms ease-out, transform 85ms ease-out;
  }

  @keyframes windowSettle {
    from {
      opacity: 0.84;
      transform: scale(0.988);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  .room-shell.zen {
    grid-template-rows: minmax(0, 1fr);
  }

  .resize-edge {
    position: fixed;
    z-index: 60;
  }

  .edge-n { top: 0; left: 8px; right: 8px; height: 5px; cursor: ns-resize; }
  .edge-s { bottom: 0; left: 8px; right: 8px; height: 5px; cursor: ns-resize; }
  .edge-w { left: 0; top: 8px; bottom: 8px; width: 5px; cursor: ew-resize; }
  .edge-e { right: 0; top: 8px; bottom: 8px; width: 5px; cursor: ew-resize; }
  .edge-nw { top: 0; left: 0; width: 8px; height: 8px; cursor: nwse-resize; }
  .edge-ne { top: 0; right: 0; width: 8px; height: 8px; cursor: nesw-resize; }
  .edge-sw { bottom: 0; left: 0; width: 8px; height: 8px; cursor: nesw-resize; }
  .edge-se { bottom: 0; right: 0; width: 8px; height: 8px; cursor: nwse-resize; }

  .zen-float {
    position: fixed;
    top: 16px;
    right: 20px;
    z-index: 40;
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .room-bar {
    display: grid;
    grid-template-columns: minmax(max-content, 1fr) auto minmax(max-content, 1fr);
    align-items: center;
    gap: 14px;
    padding: 0 12px 0 20px;
    background: var(--bg-shell);
    border-bottom: 1px solid var(--border);
  }

  .bar-brand {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    white-space: nowrap;
  }

  .brand-icon {
    width: 26px;
    height: 26px;
    border-radius: var(--radius-sm);
    background: var(--mode-soft);
    color: var(--mode-accent);
    display: grid;
    place-items: center;
    transition: background-color var(--color-dur) var(--ease-out), color var(--color-dur) var(--ease-out);
  }

  .brand-name {
    margin: 0;
    font-size: 0.92rem;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: var(--ink);
  }

  :global(.bar-tabs) {
    min-width: 0;
    justify-self: center;
  }

  .nav-shell {
    position: relative;
  }

  :global(.view-nav) {
    position: relative;
    display: inline-flex;
    align-items: stretch;
    gap: 6px;
    height: 48px;
  }

  .nav-pill {
    position: absolute;
    bottom: 0;
    left: 0;
    height: 2.5px;
    border-radius: 2px 2px 0 0;
    background: var(--mode-accent);
    transition:
      transform var(--motion-dur) var(--ease-out),
      width var(--motion-dur) var(--ease-out),
      background-color var(--color-dur) var(--ease-out);
    pointer-events: none;
  }

  :global(.view-tab) {
    position: relative;
    z-index: 1;
    height: 48px;
    padding: 0 12px;
    border: 0;
    background: transparent;
    color: var(--ink-muted);
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: color var(--color-dur) var(--ease-out);
  }

  :global(.view-tab:hover),
  :global(.view-tab[data-state="active"]) {
    color: var(--ink);
  }

  .bar-right {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }

  :global(.util-chip) {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--ink-secondary);
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition:
      background-color var(--color-dur) var(--ease-out),
      border-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out),
      transform 120ms var(--ease-out);
  }

  :global(.util-chip:hover) {
    background: var(--bg-subtle);
    color: var(--ink);
  }

  :global(.util-chip:active) {
    transform: scale(0.97);
  }

  :global(.util-chip[data-active="true"]) {
    background: var(--mode-soft);
    border-color: var(--mode-accent);
    color: var(--ink);
  }

  :global(.util-chip[data-active="true"] svg) {
    color: var(--mode-accent);
  }

  :global(.btn-log-quick) {
    height: 30px;
    padding: 0 10px;
    border-color: transparent;
    background: var(--bg-subtle);
    color: var(--ink);
  }

  :global(.btn-log-quick:hover) {
    background: var(--bg-elevated);
  }

  :global(.util-icon) {
    width: 32px;
    height: 32px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    color: var(--ink-secondary);
    display: grid;
    place-items: center;
    cursor: pointer;
    padding: 0;
    transition:
      background-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out),
      transform 120ms var(--ease-out);
  }

  :global(.util-icon:hover) {
    background: var(--bg-hover);
    color: var(--ink);
  }

  :global(.util-icon:active) {
    transform: scale(0.95);
  }

  :global(.util-icon[data-state="on"]),
  :global(.util-icon[data-active="true"]) {
    background: var(--mode-soft);
    color: var(--mode-accent);
  }

  :global(.bar-sep) {
    width: 1px;
    height: 16px;
    background: var(--border);
    opacity: 0.7;
    margin: 0 4px;
  }

  .win-controls {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  :global(.win-btn) {
    width: 34px;
    height: 30px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    color: var(--ink-secondary);
    display: grid;
    place-items: center;
    cursor: pointer;
    padding: 0;
    transition:
      background-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out),
      transform 110ms var(--ease-out);
  }

  :global(.win-btn:hover) {
    background: var(--bg-hover);
    color: var(--ink);
  }

  :global(.win-btn[data-active="true"]) {
    background: var(--mode-soft);
    color: var(--mode-accent);
  }

  :global(.win-btn.win-close:hover) {
    background: #c42b1c;
    color: #ffffff;
  }

  :global(.win-btn:active) {
    transform: scale(0.94);
  }

  .popover-title {
    font-size: 0.82rem;
    font-weight: 700;
    color: var(--ink);
  }

  :global(.radio-stack) {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  :global(.radio-row) {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    padding: 7px 9px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: 0.84rem;
    color: var(--ink-secondary);
    text-align: left;
    cursor: pointer;
    transition: background-color 140ms var(--ease-out), color 140ms var(--ease-out);
  }

  :global(.radio-row:hover) {
    background: var(--bg-hover);
    color: var(--ink);
  }

  :global(.radio-row[data-state="checked"]) {
    background: var(--mode-soft);
    color: var(--ink);
    font-weight: 600;
  }

  .radio-dot {
    width: 14px;
    height: 14px;
    border-radius: 999px;
    border: 1.5px solid var(--border-strong);
    flex-shrink: 0;
  }

  .radio-dot[data-checked="true"] {
    border-color: var(--mode-accent);
    background: radial-gradient(circle, var(--mode-accent) 44%, transparent 48%);
  }

  .shortcuts-pop {
    width: 240px;
  }

  .shortcuts-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .shortcuts-list li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.82rem;
    color: var(--ink-secondary);
  }

  .shortcuts-list kbd,
  .desk-menu-actions kbd {
    padding: 2px 7px;
    border-radius: 4px;
    background: var(--bg-shell);
    border: 1px solid var(--border);
    font-family: inherit;
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--ink);
  }

  :global(.desk-menu-pop) {
    width: 248px;
  }

  .desk-menu-actions {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  :global(.menu-action-row) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    padding: 7px 8px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--ink);
    font-size: 0.83rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 140ms var(--ease-out);
  }

  :global(.menu-action-row:hover) {
    background: var(--bg-hover);
  }

  .menu-row-main {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .menu-pill-tag {
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--ink-muted);
  }

  .slider-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .slider-head {
    display: flex;
    justify-content: space-between;
    font-size: 0.8rem;
    color: var(--ink-secondary);
  }

  .muted {
    color: var(--ink-muted);
  }

  /* Overlapping grid stage for smooth directional view transitions */
  .room-stage {
    min-height: 0;
    display: grid;
    grid-template-areas: "stage";
    overflow: hidden;
  }

  .view-pane {
    grid-area: stage;
    min-height: 0;
    min-width: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    scrollbar-width: thin;
    scrollbar-color: var(--border) transparent;
  }

  .view-pane.anim-right {
    animation: viewSlideRight 260ms var(--ease-out) both;
  }

  .view-pane.anim-left {
    animation: viewSlideLeft 260ms var(--ease-out) both;
  }

  @keyframes viewSlideRight {
    from {
      opacity: 0.72;
      transform: translate3d(14px, 0, 0);
    }
    to {
      opacity: 1;
      transform: translate3d(0, 0, 0);
    }
  }

  @keyframes viewSlideLeft {
    from {
      opacity: 0.72;
      transform: translate3d(-14px, 0, 0);
    }
    to {
      opacity: 1;
      transform: translate3d(0, 0, 0);
    }
  }

  @keyframes viewFadeOnly {
    from {
      opacity: 0.75;
    }
    to {
      opacity: 1;
    }
  }

  /* Focus Desk */
  .desk-layout {
    width: 100%;
    max-width: 1120px;
    margin: auto;
    padding: 28px 40px 32px;
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(320px, 0.85fr);
    gap: 44px;
    align-items: center;
    flex-shrink: 0;
  }

  .desk-layout.zen {
    grid-template-columns: minmax(0, 620px);
    justify-content: center;
  }

  .focus-stage {
    display: flex;
    flex-direction: column;
    gap: 22px;
    min-width: 0;
  }

  .desk-layout.zen .focus-stage {
    align-items: center;
    text-align: center;
  }

  .stage-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    width: 100%;
  }

  .mode-shell {
    position: relative;
  }

  :global(.mode-pills) {
    position: relative;
    display: inline-flex;
    gap: 2px;
    padding: 4px;
    border-radius: 999px;
    background: var(--bg-shell);
  }

  .mode-pill-bg {
    position: absolute;
    top: 4px;
    bottom: 4px;
    left: 0;
    border-radius: 999px;
    background: var(--mode-accent);
    transition:
      transform var(--motion-dur) var(--ease-out),
      width var(--motion-dur) var(--ease-out),
      background-color var(--color-dur) var(--ease-out);
    pointer-events: none;
  }

  :global(.mode-pill) {
    position: relative;
    z-index: 1;
    border: 0;
    border-radius: 999px;
    padding: 7px 14px;
    background: transparent;
    color: var(--ink-secondary);
    font-size: 0.83rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: color var(--color-dur) var(--ease-out);
  }

  :global(.mode-pill:hover) {
    color: var(--ink);
  }

  :global(.mode-pill[data-state="active"]) {
    color: var(--ink-on-accent);
  }

  .cycle-anchor {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 6px 11px;
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--bg-shell);
    color: inherit;
    cursor: default;
  }

  .cycle-label {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--ink-secondary);
  }

  .cycle-pips {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .cycle-pip {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    background: var(--bg-subtle);
    transition: background-color var(--color-dur) var(--ease-out);
  }

  .cycle-pip.done {
    background: var(--break-accent);
  }

  .cycle-pip.current {
    background: var(--mode-accent);
  }

  .clock-block {
    display: flex;
    flex-direction: column;
    gap: 18px;
    width: 100%;
  }

  .clock-block.nudge-up .clock {
    animation: clockNudgeUp 200ms var(--ease-spring) both;
  }

  .clock-block.nudge-down .clock {
    animation: clockNudgeDown 200ms var(--ease-spring) both;
  }

  @keyframes clockNudgeUp {
    0% { transform: translate3d(0, 3px, 0) scale(0.992); opacity: 0.78; }
    100% { transform: translate3d(0, 0, 0) scale(1); opacity: 1; }
  }

  @keyframes clockNudgeDown {
    0% { transform: translate3d(0, -3px, 0) scale(0.992); opacity: 0.78; }
    100% { transform: translate3d(0, 0, 0) scale(1); opacity: 1; }
  }

  .clock {
    display: block;
    font-size: clamp(4.25rem, 8vw, 7rem);
    line-height: 0.96;
    font-weight: 700;
    letter-spacing: -0.03em;
    color: var(--ink);
    user-select: none;
  }

  .horizon-track {
    width: 100%;
    height: 5px;
    border-radius: 999px;
    background: var(--bg-shell);
    overflow: hidden;
  }

  .horizon-fill {
    width: 100%;
    height: 100%;
    border-radius: 999px;
    background: var(--mode-accent);
    transform-origin: left;
    transition: transform var(--motion-dur) var(--ease-out), background-color var(--color-dur) var(--ease-out);
  }

  .session-meta {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 4px 0;
  }

  :global(.subject-chip) {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: min(210px, 100%);
    height: 34px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--ink);
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    transition:
      background-color var(--color-dur) var(--ease-out),
      border-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out);
  }

  :global(.subject-chip .subj-label) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  :global(.subject-chip:hover) {
    background: var(--bg-shell);
    border-color: var(--border-strong);
  }

  .meta-sep {
    width: 1px;
    height: 18px;
    background: var(--border);
    flex-shrink: 0;
  }

  .topic-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  :global(.topic-input) {
    width: 100%;
    min-width: 0;
    height: 34px;
    padding: 0 28px 0 4px;
    border: 0;
    border-bottom: 1px solid transparent;
    background: transparent;
    color: var(--ink);
    font-size: 0.92rem;
    transition: border-color var(--color-dur) var(--ease-out), color var(--color-dur) var(--ease-out);
  }

  :global(.topic-input::placeholder) {
    color: var(--ink-muted);
  }

  :global(.topic-input:hover) {
    border-bottom-color: var(--border);
  }

  :global(.topic-input:focus:not(:focus-visible)) {
    outline: none;
  }

  :global(.topic-input:focus) {
    border-bottom-color: var(--mode-accent);
  }

  :global(.topic-clear) {
    position: absolute;
    right: 0;
    width: 26px;
    height: 26px;
  }

  .controls-area {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    width: 100%;
    padding-top: 4px;
  }

  .desk-layout.zen .controls-area {
    justify-content: center;
  }

  .primary-controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  :global(.btn-run) {
    min-width: 126px;
    height: 42px;
    padding: 0 24px;
    font-size: 0.94rem;
  }

  :global(.btn-step) {
    height: 42px;
    padding: 0 13px;
    font-variant-numeric: tabular-nums;
  }

  .secondary-controls {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  :global(.btn-bank) {
    height: 34px;
    padding: 0 12px;
    font-size: 0.82rem;
  }

  .status-slot {
    min-height: 24px;
    display: flex;
    align-items: center;
  }

  .status-banner {
    margin: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.84rem;
    font-weight: 600;
    color: var(--break-accent);
  }

  .status-banner.error {
    color: var(--danger);
  }

  /* Right Study Folio */
  .folio-column {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 20px 22px;
    background: var(--bg-shell);
    border-radius: var(--radius-lg);
    min-height: 0;
    max-height: calc(100vh - 116px);
  }

  .goal-strip {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
  }

  .goal-strip-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 0.84rem;
  }

  .goal-copy {
    color: var(--ink-secondary);
  }

  .goal-copy strong {
    color: var(--ink);
    font-weight: 700;
  }

  .streak-tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--mode-accent);
  }

  :global(.folio-meter-track) {
    height: 6px;
    width: 100%;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
    transition: background-color var(--color-dur) var(--ease-out);
  }

  .folio-meter-fill {
    width: 100%;
    height: 100%;
    border-radius: 999px;
    background: var(--break-accent);
    transform-origin: left;
    transition: transform var(--motion-dur) var(--ease-out), background-color var(--color-dur) var(--ease-out);
  }

  .checklist-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
    flex: 1;
  }

  .checklist-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .checklist-title-wrap {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }

  .checklist-title {
    margin: 0;
    font-size: 0.94rem;
    font-weight: 700;
    color: var(--ink);
  }

  .task-count {
    font-size: 0.76rem;
    font-weight: 600;
    color: var(--ink-muted);
  }

  :global(.clear-btn) {
    border: 0;
    background: transparent;
    color: var(--ink-muted);
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    padding: 4px 7px;
    border-radius: var(--radius-sm);
  }

  :global(.clear-btn:hover) {
    color: var(--ink);
    background: var(--bg-hover);
  }

  .task-form {
    display: flex;
    gap: 8px;
  }

  .task-input-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .task-form-dot {
    position: absolute;
    left: 11px;
    pointer-events: none;
  }

  :global(.task-input) {
    width: 100%;
    min-width: 0;
    height: 36px;
    padding: 0 11px 0 28px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    color: var(--ink);
    font-size: 0.85rem;
    transition:
      background-color var(--color-dur) var(--ease-out),
      border-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out);
  }

  :global(.task-input::placeholder) {
    color: var(--ink-muted);
  }

  :global(.task-input:focus:not(:focus-visible)) {
    outline: none;
  }

  :global(.task-input:focus) {
    border-color: var(--mode-accent);
  }

  :global(.btn-add-task) {
    height: 36px;
    padding: 0 13px;
    font-size: 0.82rem;
  }

  .task-empty {
    margin: 0;
    padding: 10px 0;
    color: var(--ink-muted);
    font-size: 0.84rem;
    line-height: 1.5;
  }

  :global(.task-scroll) {
    flex: 1;
    min-height: 110px;
    max-height: 310px;
  }

  .task-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .task-row {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 9px 10px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    transition:
      background-color var(--color-dur) var(--ease-out),
      border-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out);
  }

  .task-row:hover {
    border-color: var(--border);
  }

  :global(.task-check) {
    width: 20px;
    height: 20px;
    margin-top: 1px;
    border-radius: 5px;
    border: 1.5px solid var(--border-strong);
    background: transparent;
    color: var(--ink-on-accent);
    display: grid;
    place-items: center;
    cursor: pointer;
    padding: 0;
    flex-shrink: 0;
    transition:
      background-color var(--color-dur) var(--ease-out),
      border-color var(--color-dur) var(--ease-out),
      color var(--color-dur) var(--ease-out);
  }

  :global(.task-check[data-state="checked"]) {
    background: var(--break-accent);
    border-color: var(--break-accent);
  }

  .task-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px 8px;
  }

  .task-text {
    font-size: 0.85rem;
    font-weight: 500;
    line-height: 1.38;
    color: var(--ink);
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .task-row.done .task-text {
    text-decoration: line-through;
    color: var(--ink-muted);
  }

  .task-subj {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 118px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--bg-shell);
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--ink-secondary);
    flex-shrink: 0;
  }

  .task-subj span:last-child {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .task-actions {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  :global(.task-action-btn) {
    width: 28px;
    height: 28px;
    opacity: 0.65;
  }

  .task-row:hover :global(.task-action-btn),
  :global(.task-action-btn:focus-visible) {
    opacity: 1;
  }

  @media (max-width: 1020px) {
    .room-bar {
      grid-template-columns: auto 1fr auto;
      padding: 0 10px 0 16px;
      gap: 10px;
    }

    :global(.bar-tabs) {
      justify-self: start;
    }

    :global(.view-tab) {
      padding: 0 10px;
      font-size: 0.81rem;
    }
  }

  @media (max-width: 900px) {
    .desk-layout {
      grid-template-columns: 1fr;
      gap: 24px;
      padding: 24px 20px 32px;
      margin: 0;
    }

    .folio-column {
      max-height: none;
    }
  }

  @media (max-width: 640px) {
    .room-shell {
      grid-template-rows: auto minmax(0, 1fr);
    }

    .room-bar {
      grid-template-columns: auto 1fr;
      grid-template-rows: auto auto;
      padding: 10px 14px 0;
      gap: 4px 10px;
    }

    .bar-brand {
      grid-column: 1;
      grid-row: 1;
    }

    .bar-right {
      grid-column: 2;
      grid-row: 1;
      gap: 4px;
    }

    :global(.bar-tabs) {
      grid-column: 1 / -1;
      grid-row: 2;
      justify-self: stretch;
    }

    .nav-shell {
      width: 100%;
    }

    :global(.view-nav) {
      width: 100%;
      height: 40px;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0;
    }

    :global(.view-tab) {
      height: 40px;
      padding: 0 6px;
      font-size: 0.8rem;
      text-align: center;
    }

    .stage-top {
      justify-content: center;
    }

    .session-meta {
      flex-wrap: wrap;
      gap: 10px;
    }

    .meta-sep {
      display: none;
    }

    .topic-wrap {
      flex: 1 1 100%;
    }

    :global(.topic-input) {
      border-bottom-color: var(--border);
      font-size: 1rem;
    }

    :global(.task-input) {
      font-size: 1rem;
    }

    .controls-area {
      flex-direction: column;
      align-items: stretch;
    }

    .primary-controls,
    .secondary-controls {
      justify-content: center;
    }

    .status-slot {
      justify-content: center;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .mode-pill-bg {
      display: none;
    }

    .nav-pill {
      transition: none;
    }

    :global(.mode-pill[data-state="active"]) {
      background: var(--mode-accent);
    }

    .view-pane.anim-right,
    .view-pane.anim-left {
      animation: viewFadeOnly 120ms ease-out both;
    }

    .room-shell.settling > .room-bar,
    .room-shell.settling > .room-stage,
    .room-shell.settling > .zen-float {
      animation: none;
    }

    .room-shell.minimizing > .room-bar,
    .room-shell.minimizing > .room-stage,
    .room-shell.minimizing > .zen-float {
      transition: none;
      transform: none;
    }
  }
</style>
