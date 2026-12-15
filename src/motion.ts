import { tick } from "svelte";

export type ViewTransitionKind = "prefs" | "manual" | "zen" | "view";

let activeTransition: ViewTransition | null = null;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function canUseViewTransitions(reduced = prefersReducedMotion()): boolean {
  return (
    !reduced &&
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function"
  );
}

/**
 * Wraps a synchronous/async DOM state update in a native View Transition when
 * available and motion is allowed; falls back cleanly to a direct update.
 */
export async function runViewTransition(
  kind: ViewTransitionKind,
  mutate: () => void | Promise<void>,
  reduced = prefersReducedMotion(),
): Promise<boolean> {
  if (!canUseViewTransitions(reduced)) {
    await mutate();
    return false;
  }

  // Cancel any in-flight transition cleanly before starting a new gesture
  if (activeTransition) {
    try {
      activeTransition.skipTransition();
    } catch {
      // Ignore already finished transitions
    }
    activeTransition = null;
  }

  const root = document.documentElement;
  root.dataset.vt = kind;

  let vt: ViewTransition;
  try {
    vt = document.startViewTransition(async () => {
      await mutate();
      await tick();
    });
  } catch {
    delete root.dataset.vt;
    await mutate();
    return false;
  }

  activeTransition = vt;
  void vt.finished
    .catch(() => {})
    .finally(() => {
      if (activeTransition === vt) {
        activeTransition = null;
        delete root.dataset.vt;
      }
    });

  try {
    await vt.ready;
  } catch {
    // Transition skipped before ready — DOM update already applied
  }
  return true;
}
