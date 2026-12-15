import { dlopen, FFIType, ptr, type Pointer } from "bun:ffi";
import type { Webview } from "webview-bun";

export interface WindowState {
  isDesktop: boolean;
  maximized: boolean;
  fullscreen: boolean;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type ResizeHit = 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17;

export interface WindowController {
  getState: () => WindowState;
  setDarkChrome: (dark: boolean) => void;
  minimize: () => WindowState;
  toggleMaximize: () => WindowState;
  toggleFullscreen: (force?: boolean) => WindowState;
  startDrag: () => WindowState;
  startResize: (hitTest: number) => void;
  close: () => void;
}

const GWL_STYLE = -16;
const WS_CAPTION = 0x00c00000;
const WS_THICKFRAME = 0x00040000;
const WS_POPUP = 0x80000000;
const WS_VISIBLE = 0x10000000;
const WS_CLIPSIBLINGS = 0x04000000;
const WS_SYSMENU = 0x00080000;
const WS_MINIMIZEBOX = 0x00020000;
const WS_MAXIMIZEBOX = 0x00010000;

const WM_CLOSE = 0x0010;
const WM_SYSCOMMAND = 0x0112;
const WM_NCLBUTTONDOWN = 0x00a1;
const SC_MINIMIZE = 0xf020;
const HTCAPTION = 2;

const SWP_NOZORDER = 0x0004;
const SWP_FRAMECHANGED = 0x0020;
const SWP_SHOWWINDOW = 0x0040;
const MONITOR_DEFAULTTONEAREST = 2;

const DWMWA_TRANSITIONS_FORCEDISABLED = 3;
const DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
const DWMWA_WINDOW_CORNER_PREFERENCE = 33;
const DWMWCP_DONOTROUND = 1;
const DWMWCP_ROUND = 2;

const MIN_WIDTH = 520;
const MIN_HEIGHT = 400;

const NOOP_STATE: WindowState = { isDesktop: false, maximized: false, fullscreen: false };

export function packCursorLParam(x: number, y: number): bigint {
  return BigInt((((y & 0xffff) << 16) | (x & 0xffff)) >>> 0);
}

export function rectsEqual(a: Rect, b: Rect, tolerance = 2): boolean {
  return (
    Math.abs(a.left - b.left) <= tolerance &&
    Math.abs(a.top - b.top) <= tolerance &&
    Math.abs(a.right - b.right) <= tolerance &&
    Math.abs(a.bottom - b.bottom) <= tolerance
  );
}

export function clampRectToWorkArea(
  rect: Rect,
  work: Rect,
  minW = MIN_WIDTH,
  minH = MIN_HEIGHT,
): Rect {
  const workW = Math.max(minW, work.right - work.left);
  const workH = Math.max(minH, work.bottom - work.top);
  const width = Math.min(workW, Math.max(minW, rect.right - rect.left));
  const height = Math.min(workH, Math.max(minH, rect.bottom - rect.top));
  const left = Math.min(work.right - width, Math.max(work.left, rect.left));
  const top = Math.min(work.bottom - height, Math.max(work.top, rect.top));
  return { left, top, right: left + width, bottom: top + height };
}

/** Derives canonical maximized / fullscreen state directly from OS HWND geometry & IsZoomed. */
export function computeWindowState(
  rect: Rect,
  work: Rect,
  monitor: Rect,
  isZoomed: boolean,
  wasFullscreen: boolean,
): { maximized: boolean; fullscreen: boolean } {
  if (wasFullscreen && rectsEqual(rect, monitor, 4)) {
    return { maximized: false, fullscreen: true };
  }
  const maximized = isZoomed || rectsEqual(rect, work, 2);
  return { maximized, fullscreen: false };
}

/** Anchors an un-maximized window proportionally under the pointer when dragging down from the top bar. */
export function restoreRectAroundCursor(
  savedRect: Rect,
  cursorX: number,
  cursorY: number,
  work: Rect,
): Rect {
  const clamped = clampRectToWorkArea(savedRect, work);
  const savedW = clamped.right - clamped.left;
  const savedH = clamped.bottom - clamped.top;
  const workW = Math.max(1, work.right - work.left);
  const ratioX = Math.min(0.85, Math.max(0.15, (cursorX - work.left) / workW));
  const nextLeft = Math.round(cursorX - savedW * ratioX);
  const nextTop = Math.round(cursorY - 22);
  return clampRectToWorkArea(
    {
      left: nextLeft,
      top: nextTop,
      right: nextLeft + savedW,
      bottom: nextTop + savedH,
    },
    work,
  );
}

let cachedWin32: ReturnType<typeof openWin32> | null = null;

function openWin32() {
  const user32 = dlopen("user32.dll", {
    GetWindowLongPtrW: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i64 },
    SetWindowLongPtrW: { args: [FFIType.ptr, FFIType.i32, FFIType.i64], returns: FFIType.i64 },
    SetWindowPos: {
      args: [
        FFIType.ptr,
        FFIType.ptr,
        FFIType.i32,
        FFIType.i32,
        FFIType.i32,
        FFIType.i32,
        FFIType.u32,
      ],
      returns: FFIType.bool,
    },
    IsZoomed: { args: [FFIType.ptr], returns: FFIType.bool },
    GetWindowRect: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
    MonitorFromWindow: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.ptr },
    GetMonitorInfoW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
    ReleaseCapture: { args: [], returns: FFIType.bool },
    GetCursorPos: { args: [FFIType.ptr], returns: FFIType.bool },
    PostMessageW: {
      args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.i64],
      returns: FFIType.bool,
    },
  });

  const dwmapi = dlopen("dwmapi.dll", {
    DwmSetWindowAttribute: {
      args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32],
      returns: FFIType.i32,
    },
    DwmExtendFrameIntoClientArea: {
      args: [FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
  });

  return { user32, dwmapi };
}

function getWin32() {
  if (!cachedWin32) cachedWin32 = openWin32();
  return cachedWin32;
}

export function attachWindowController(
  webview: Webview,
  preferredWidth = 1080,
  preferredHeight = 720,
): WindowController {
  if (process.platform !== "win32" || !webview.unsafeWindowHandle) {
    return {
      getState: () => ({ ...NOOP_STATE }),
      setDarkChrome: () => {},
      minimize: () => ({ ...NOOP_STATE }),
      toggleMaximize: () => ({ ...NOOP_STATE }),
      toggleFullscreen: () => ({ ...NOOP_STATE }),
      startDrag: () => ({ ...NOOP_STATE }),
      startResize: () => {},
      close: () => webview.destroy(),
    };
  }

  const hwnd = webview.unsafeWindowHandle as Pointer;
  const { user32, dwmapi } = getWin32();

  const readMonitorInfo = (): { monitor: Rect; work: Rect } => {
    const mi = new Int32Array(10);
    mi[0] = 40;
    const mon = user32.symbols.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
    if (mon && user32.symbols.GetMonitorInfoW(mon, ptr(mi))) {
      return {
        monitor: { left: mi[1]!, top: mi[2]!, right: mi[3]!, bottom: mi[4]! },
        work: { left: mi[5]!, top: mi[6]!, right: mi[7]!, bottom: mi[8]! },
      };
    }
    return {
      monitor: { left: 0, top: 0, right: 1280, bottom: 800 },
      work: { left: 0, top: 0, right: 1280, bottom: 760 },
    };
  };

  const readWindowRect = (): Rect => {
    const r = new Int32Array(4);
    user32.symbols.GetWindowRect(hwnd, ptr(r));
    return { left: r[0]!, top: r[1]!, right: r[2]!, bottom: r[3]! };
  };

  const readCursor = (): [number, number] => {
    const pt = new Int32Array(2);
    user32.symbols.GetCursorPos(ptr(pt));
    return [pt[0]!, pt[1]!];
  };

  const setDwmInt = (attr: number, value: number) => {
    try {
      const buf = new Int32Array([value]);
      dwmapi.symbols.DwmSetWindowAttribute(hwnd, attr, ptr(buf), 4);
    } catch {
      // Optional attribute on older Windows builds
    }
  };

  const setDarkChrome = (dark: boolean) => {
    setDwmInt(DWMWA_USE_IMMERSIVE_DARK_MODE, dark ? 1 : 0);
  };

  const centeredDefaultRect = (work: Rect): Rect => {
    const workW = work.right - work.left;
    const workH = work.bottom - work.top;
    const w = Math.min(preferredWidth, Math.max(640, workW - 36));
    const h = Math.min(preferredHeight, Math.max(480, workH - 36));
    const left = work.left + Math.round((workW - w) / 2);
    const top = work.top + Math.round((workH - h) / 2);
    return clampRectToWorkArea({ left, top, right: left + w, bottom: top + h }, work);
  };

  const applyFrame = (
    rect: Rect,
    cornerPref: number,
    flags = SWP_NOZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
  ) => {
    const w = Math.max(MIN_WIDTH, rect.right - rect.left);
    const h = Math.max(MIN_HEIGHT, rect.bottom - rect.top);
    setDwmInt(DWMWA_WINDOW_CORNER_PREFERENCE, cornerPref);
    // Single SetWindowPos emits WM_SIZE directly without webview.size double-reflow flicker
    user32.symbols.SetWindowPos(hwnd, null, rect.left, rect.top, w, h, flags);
  };

  // Strip Win32 caption/border while keeping minimize/maximize box + DWM animations enabled
  const curStyle = Number(user32.symbols.GetWindowLongPtrW(hwnd, GWL_STYLE));
  const framelessStyle =
    (curStyle & ~(WS_CAPTION | WS_THICKFRAME)) |
    WS_POPUP |
    WS_VISIBLE |
    WS_CLIPSIBLINGS |
    WS_SYSMENU |
    WS_MINIMIZEBOX |
    WS_MAXIMIZEBOX;
  user32.symbols.SetWindowLongPtrW(hwnd, GWL_STYLE, BigInt(framelessStyle >>> 0));

  try {
    const margins = new Int32Array([0, 0, 1, 0]);
    dwmapi.symbols.DwmExtendFrameIntoClientArea(hwnd, ptr(margins));
  } catch {
    // Non-fatal fallback
  }
  setDwmInt(DWMWA_TRANSITIONS_FORCEDISABLED, 0);
  setDarkChrome(true);

  const { work: initWork } = readMonitorInfo();
  const initRect = centeredDefaultRect(initWork);
  applyFrame(initRect, DWMWCP_ROUND);

  let maximized = false;
  let fullscreen = false;
  let preFullscreenMaximized = false;
  let savedNormalRect: Rect = { ...initRect };

  const syncFromOs = (): WindowState => {
    const rect = readWindowRect();
    const { monitor, work } = readMonitorInfo();
    const isZoom = Boolean(user32.symbols.IsZoomed(hwnd));
    const derived = computeWindowState(rect, work, monitor, isZoom, fullscreen);
    maximized = derived.maximized;
    fullscreen = derived.fullscreen;
    if (!maximized && !fullscreen && !rectsEqual(rect, work, 4) && !rectsEqual(rect, monitor, 4)) {
      savedNormalRect = rect;
    }
    return { isDesktop: true, maximized, fullscreen };
  };

  const captureNormalBoundsIfFloating = () => {
    const rect = readWindowRect();
    const { monitor, work } = readMonitorInfo();
    if (!rectsEqual(rect, work, 4) && !rectsEqual(rect, monitor, 4) && !user32.symbols.IsZoomed(hwnd)) {
      savedNormalRect = rect;
    }
  };

  const enterMaximized = () => {
    captureNormalBoundsIfFloating();
    const { work } = readMonitorInfo();
    applyFrame(work, DWMWCP_DONOTROUND);
    maximized = true;
    fullscreen = false;
  };

  const restoreNormal = (rect?: Rect) => {
    const { work } = readMonitorInfo();
    const candidate = rect ?? savedNormalRect;
    // If savedNormalRect somehow holds work-area bounds, recover cleanly to centered normal size
    const safeTarget = rectsEqual(candidate, work, 4) ? centeredDefaultRect(work) : candidate;
    const next = clampRectToWorkArea(safeTarget, work);
    savedNormalRect = next;
    applyFrame(next, DWMWCP_ROUND);
    maximized = false;
    fullscreen = false;
  };

  const toggleMaximize = (): WindowState => {
    syncFromOs();
    if (fullscreen) return toggleFullscreen(false);
    if (!maximized) enterMaximized();
    else restoreNormal();
    return { isDesktop: true, maximized, fullscreen };
  };

  const toggleFullscreen = (force?: boolean): WindowState => {
    syncFromOs();
    const target = force ?? !fullscreen;
    if (target === fullscreen) return { isDesktop: true, maximized, fullscreen };

    if (target) {
      captureNormalBoundsIfFloating();
      preFullscreenMaximized = maximized;
      const { monitor } = readMonitorInfo();
      applyFrame(monitor, DWMWCP_DONOTROUND, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
      fullscreen = true;
      maximized = false;
    } else {
      fullscreen = false;
      if (preFullscreenMaximized) enterMaximized();
      else restoreNormal();
    }
    return { isDesktop: true, maximized, fullscreen };
  };

  const startDrag = (): WindowState => {
    syncFromOs();
    if (fullscreen) return { isDesktop: true, maximized, fullscreen };
    const [cx, cy] = readCursor();
    if (maximized) {
      const { work } = readMonitorInfo();
      restoreNormal(restoreRectAroundCursor(savedNormalRect, cx, cy, work));
    }
    user32.symbols.ReleaseCapture();
    user32.symbols.PostMessageW(hwnd, WM_NCLBUTTONDOWN, BigInt(HTCAPTION), packCursorLParam(cx, cy));
    return { isDesktop: true, maximized, fullscreen };
  };

  const startResize = (hitTest: number) => {
    syncFromOs();
    if (fullscreen || maximized) return;
    if (!Number.isInteger(hitTest) || hitTest < 10 || hitTest > 17) return;
    const [cx, cy] = readCursor();
    user32.symbols.ReleaseCapture();
    user32.symbols.PostMessageW(hwnd, WM_NCLBUTTONDOWN, BigInt(hitTest), packCursorLParam(cx, cy));
  };

  const minimize = (): WindowState => {
    captureNormalBoundsIfFloating();
    // Async WM_SYSCOMMAND lets Win32 DWM run its native minimize-to-taskbar transition
    user32.symbols.PostMessageW(hwnd, WM_SYSCOMMAND, BigInt(SC_MINIMIZE), 0n);
    return syncFromOs();
  };

  return {
    getState: syncFromOs,
    setDarkChrome,
    minimize,
    toggleMaximize,
    toggleFullscreen,
    startDrag,
    startResize,
    close: () => {
      user32.symbols.PostMessageW(hwnd, WM_CLOSE, 0n, 0n);
    },
  };
}
