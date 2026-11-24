import type { Library } from "./store";

/** One slide as the phone lists it: its label and its first line. */
export interface RemoteSlide {
  label: string;
  line: string;
}

/** A playlist entry, at the same index as in the library's playlist (so `go` can name it by index). */
export type RemoteEntry = { header: string } | { title: string; slides: RemoteSlide[] };

/** Everything the phone remote shows; sent on every change. */
export interface RemoteState {
  title: string;
  label: string;
  now: string;
  next: string;
  blackout: boolean;
  clear: boolean;
  live: { item: number; slide: number };
  playlist: RemoteEntry[];
}

/** What a phone can ask for (parsed and checked by the Rust side before it gets here). */
export type RemoteCommand = { cmd: "next" | "prev" | "clear" | "blackout" } | { cmd: "go"; item: number; slide: number };

const MAX_LINE = 60;

/** First non-empty line of a slide, shortened for a phone list. */
export function firstLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim())?.trim() ?? "";
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line;
}

export function buildRemoteState(
  lib: Pick<Library, "songs" | "playlist">,
  live: { item: number; slide: number; blackout: boolean; clearText: boolean },
  nextText: string,
): RemoteState {
  const songOf = (id: string | undefined) => (id ? lib.songs.find((s) => s.id === id) : undefined);
  const song = songOf(lib.playlist[live.item]?.songId);
  const slide = song?.slides[live.slide];
  return {
    title: slide && song ? song.title : "",
    label: slide?.label ?? "",
    now: slide?.text ?? "",
    next: slide ? nextText : "",
    blackout: live.blackout,
    clear: live.clearText,
    live: { item: slide ? live.item : -1, slide: slide ? live.slide : -1 },
    playlist: lib.playlist.map((p): RemoteEntry => {
      if (p.header) return { header: p.header.title };
      const s = songOf(p.songId);
      return { title: s?.title ?? "(missing)", slides: (s?.slides ?? []).map((sl) => ({ label: sl.label, line: firstLine(sl.text) })) };
    }),
  };
}
