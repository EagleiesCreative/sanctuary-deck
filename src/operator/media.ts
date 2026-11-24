import { uid } from "../shared/store";
import { type MediaItem, type Song } from "../shared/types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { lib, ui, persist, songOf } from "./state";
import { $, esc, SVG, IMAGE_EXT, VIDEO_EXT, AUDIO_EXT, extOf, baseName, toast, plural, delegate } from "./dom";
import { icon } from "../shared/icons";
import { previewAudio } from "./audio";
import { addToPlaylist } from "./playlist";
import { showMedia } from "./media-layer";
import { intoMediaFolder } from "./media-folder";

// ---------------------------------------------------------------- library: media

export function renderMedia(): void {
  const count = (k: typeof ui.mediaFilter) => (k === "all" ? lib.media.length : lib.media.filter((m) => m.kind === k).length);
  $("count-media").textContent = lib.media.length ? String(lib.media.length) : "";
  $("media-cats").innerHTML = (
    [
      ["all", "All"],
      ["image", "Images"],
      ["video", "Videos"],
      ["audio", "Audio"],
    ] as const
  )
    .map(([k, label]) => `<button data-act="cat" data-cat="${k}" aria-selected="${ui.mediaFilter === k}">${label} ${count(k)}</button>`)
    .join("");

  const host = $("media-grid");
  const items = lib.media.filter((m) => ui.mediaFilter === "all" || m.kind === ui.mediaFilter);
  if (!items.length) {
    host.innerHTML = `<div class="empty" style="grid-column:1/-1">${
      lib.media.length ? "Nothing in this category." : "No media yet. Import files, drop them on the window, or paste an image."
    }</div>`;
    return;
  }
  host.innerHTML = items
    .map((m) => {
      const url = esc(convertFileSrc(m.path));
      const pic =
        m.kind === "image"
          ? `<div class="pic" style="background-image:url(&quot;${url}&quot;)"></div>`
          : m.kind === "audio"
            ? `<div class="pic audio-pic">${icon("music", 22)}</div>`
            : `<div class="pic"><video src="${url}#t=0.1" preload="metadata" muted></video></div>`;
      const action = m.kind === "audio" ? "Play" : "Show";
      const hint = m.kind === "audio" ? "Click to play (as slide audio)" : "Click to show behind the slides (media layer)";
      return `<div class="media-tile" data-act="show" data-id="${esc(m.id)}" tabindex="0" role="button" aria-label="${action} ${esc(m.name)}" title="${hint}">
        ${pic}
        <div class="cap">${esc(m.name)}</div>
        <div class="tools">
          <button data-act="media-add" data-id="${esc(m.id)}" title="Add to playlist" aria-label="Add to playlist">${SVG.plus}</button>
          <button data-act="media-del" data-id="${esc(m.id)}" title="Remove from library" aria-label="Remove from library">${SVG.x}</button>
        </div>
      </div>`;
    })
    .join("");
}

export async function importMedia(): Promise<void> {
  const picked = await open({ multiple: true, filters: [{ name: "Images, videos and audio", extensions: [...IMAGE_EXT, ...VIDEO_EXT, ...AUDIO_EXT] }] });
  // With a team media folder, the files are copied in first so every computer can find them.
  addMediaPaths(await intoMediaFolder(Array.isArray(picked) ? picked : []));
}

/** Adds image, video and audio files to the media library (skipping duplicates). Returns how many were new. */
export function addMediaPaths(paths: string[], name?: string): number {
  let added = 0;
  for (const path of paths) {
    if (lib.media.some((m) => m.path === path)) continue;
    const ext = extOf(path);
    const kind = VIDEO_EXT.includes(ext) ? "video" : IMAGE_EXT.includes(ext) ? "image" : AUDIO_EXT.includes(ext) ? "audio" : null;
    if (!kind) continue;
    lib.media.push({ id: uid(), kind, path, name: name ?? baseName(path) });
    added++;
  }
  persist();
  renderMedia();
  if (added) toast(`Added ${plural(added, "file")} to Media`);
  return added;
}

/** Finds or creates the playlist entry for a media item. */
function playlistIndexForMedia(item: MediaItem): number {
  const existing = lib.playlist.findIndex((p) => songOf(p.songId)?.mediaId === item.id);
  if (existing >= 0) return existing;
  // An audio item plays on the Cue channel and shows nothing (like an empty slide).
  const song: Song =
    item.kind === "audio"
      ? {
          id: uid(),
          kind: "audio",
          title: item.name,
          author: "",
          mediaId: item.id,
          slides: [{ id: uid(), label: "Audio", text: "", audio: { path: item.path, name: item.name } }],
          bg: { kind: "transparent" },
        }
      : {
          id: uid(),
          kind: "media",
          title: item.name,
          author: "",
          mediaId: item.id,
          slides: [{ id: uid(), label: item.kind === "video" ? "Video" : "Image", text: "" }],
          bg: { kind: item.kind, path: item.path },
        };
  lib.songs.push(song);
  return addToPlaylist(song.id);
}

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initMedia(): void {

  delegate($("media-grid"), "click", (act, el, ev) => {
    const item = lib.media.find((m) => m.id === el.dataset.id);
    if (!item) return;
    if (act === "media-add") {
      ev.stopPropagation();
      playlistIndexForMedia(item);
      toast(`Added “${item.name}” to the playlist`);
    } else if (act === "media-del") {
      ev.stopPropagation();
      lib.media = lib.media.filter((m) => m.id !== item.id);
      persist();
      renderMedia();
    } else if (act === "show") {
      // Pictures and videos go on the media layer, under whatever slide is live.
      if (item.kind === "audio") previewAudio(item);
      else showMedia(item);
    }
  });
  $("media-grid").addEventListener("keydown", (e) => {
    const tile = (e.target as HTMLElement).closest<HTMLElement>(".media-tile");
    if (tile && e.target === tile && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      tile.click();
    }
  });
  delegate($("media-cats"), "click", (act, el) => {
    if (act === "cat") {
      ui.mediaFilter = el.dataset.cat as typeof ui.mediaFilter;
      renderMedia();
    }
  });
}
