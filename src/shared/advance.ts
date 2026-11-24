// Announcement loops: a presentation that steps to its next slide on its own.

/** Shortest step allowed, in seconds, so a typo can't flash slides. */
export const MIN_ADVANCE_S = 2;

/** The slide an auto-advancing presentation goes to next, or null when it should stop. */
export function nextAuto(slide: number, count: number, loop: boolean): number | null {
  if (count <= 1) return null;
  if (slide + 1 < count) return slide + 1;
  return loop ? 0 : null;
}

/** Cleans a typed "advance every" value: whole seconds, at least the minimum; empty or 0 means off. */
export function advanceSeconds(raw: string): number | null {
  const n = Math.round(Number(raw));
  if (!raw.trim() || !Number.isFinite(n) || n <= 0) return null;
  return Math.max(MIN_ADVANCE_S, n);
}
