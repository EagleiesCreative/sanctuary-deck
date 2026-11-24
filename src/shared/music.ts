// Walk-in music order, kept pure so it can be tested. `order` holds indexes into a playlist's tracks.

/** Play order for `count` tracks starting at `start`: in order, or shuffled with `start` first. */
export function playOrder(count: number, start: number, shuffle: boolean, random: () => number = Math.random): number[] {
  const all = Array.from({ length: count }, (_, i) => i);
  if (!count) return [];
  const first = Math.min(Math.max(0, start), count - 1);
  if (!shuffle) return [...all.slice(first), ...all.slice(0, first)];
  const rest = all.filter((i) => i !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [first, ...rest];
}

/** Position in `order` after `pos`, or null at the end without loop. */
export function nextPos(order: number[], pos: number, loop: boolean): number | null {
  if (!order.length) return null;
  if (pos + 1 < order.length) return pos + 1;
  return loop ? 0 : null;
}

/** Position in `order` before `pos` (stays on the first track at the start without loop). */
export function prevPos(order: number[], pos: number, loop: boolean): number {
  if (pos > 0) return pos - 1;
  return loop && order.length ? order.length - 1 : 0;
}

/** Track list with `removed` taken out; returns the new list and where the current track moved to (-1 if it was removed). */
export function removeTrack(trackIds: string[], removed: number, current: number): { trackIds: string[]; current: number } {
  const next = trackIds.filter((_, i) => i !== removed);
  if (current === removed) return { trackIds: next, current: -1 };
  return { trackIds: next, current: current > removed ? current - 1 : current };
}
