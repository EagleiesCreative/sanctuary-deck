// Moving a run of entries within a list (dragging playlist rows and whole sections).

/** The entries a drag of row `i` carries: a section header brings every row up to the next header. */
export function blockAt(list: readonly { header?: unknown }[], i: number): { from: number; count: number } {
  if (!list[i]?.header) return { from: i, count: 1 };
  let end = i + 1;
  while (end < list.length && !list[end].header) end++;
  return { from: i, count: end - i };
}

/**
 * Moves `count` entries starting at `from` so they land before what is now at `to` (0..length; length
 * is the end). Returns the new list and where each old index ends up, or null when nothing would move.
 */
export function moveBlock<T>(list: readonly T[], from: number, count: number, to: number): { list: T[]; map: (old: number) => number } | null {
  if (count < 1 || from < 0 || from + count > list.length || to < 0 || to > list.length) return null;
  if (to >= from && to <= from + count) return null;
  const ins = to > from ? to - count : to;
  const rest = [...list.slice(0, from), ...list.slice(from + count)];
  const next = [...rest.slice(0, ins), ...list.slice(from, from + count), ...rest.slice(ins)];
  const map = (old: number): number => {
    if (old < 0 || old >= list.length) return old;
    if (old >= from && old < from + count) return ins + (old - from);
    const r = old < from ? old : old - count;
    return r < ins ? r : r + count;
  };
  return { list: next, map };
}
