import { icon } from "../shared/icons";
import { firstLine } from "../shared/remote";
import { mediaCueAt } from "../shared/store";
import { VALIGN } from "../shared/render";
import { CQW, kindOf, lookCss, shapeHtml } from "../shared/objects";
import { type Song, type Background, type Theme, DEFAULT_THEME, type BoxFrame, type OutputInfo } from "../shared/types";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { buildFrame } from "./frame";
import { mediaFrame } from "./media-layer";
import { itemSong, live, lib, ui, songOf, persist, themeFor, editable, liveSong, liveOnShown, localPath, mediaPaths, frameFor, shownVariables } from "./state";
import { boxText } from "../shared/variables";
import { $, plural, SVG, esc, tagColor } from "./dom";

// ---------------------------------------------------------------- rendering

export function renderNow(nextText = buildFrame().nextText): void {
  const song = liveSong();
  const slide = song?.slides[live.slide];
  // What Space brings up next, so the operator is never surprised.
  const nextLine = slide ? firstLine(nextText) : "";
  $("live-next").textContent = nextLine ? `Next: ${nextLine}` : "";
  $("live-next").hidden = !nextLine;
  if (song && slide) {
    $("live-title").textContent = song.title;
    $("live-sub").textContent = song.kind === "media" ? "Media" : song.kind === "audio" ? "Audio" : `${slide.label} · slide ${live.slide + 1} of ${song.slides.length}`;
  } else {
    $("live-title").textContent = "Nothing live";
    $("live-sub").textContent = "";
  }
  $("live-dot").classList.toggle("on", !!slide);
  $("preview-label").textContent = live.blackout ? "Blackout" : live.clearText ? "Text hidden" : "";
  const items = lib.playlist.filter((p) => p.songId).length;
  $("pl-sub").textContent = `${plural(items, "item")}${song ? ` · ${song.title} is live` : ""}`;
}

/** Lights each Clear button in its own colour while that layer is on air. */
export function renderToggles(): void {
  const slide = liveSong()?.slides[live.slide];
  const props = ui.lowerThird.visible || ui.overlaysOn.length > 0 || !!ui.message;
  const media = !!mediaFrame();
  // The lit colour says what's on air; screen readers hear it as part of the button's name.
  const on = (id: string, v: boolean, said = "on screen"): void => {
    const b = $(id);
    b.classList.toggle("on", v);
    const name = (b.dataset.label ??= b.getAttribute("aria-label") ?? "");
    b.setAttribute("aria-label", v ? `${name} (${said})` : name);
  };
  on("clr-slide", !!slide);
  on("btn-clear", !!slide?.text.trim() && !live.clearText, "text on screen");
  on("clr-media", media);
  on("clr-props", props);
  on("clr-all", !!slide || media || props, "something on screen");
  $("btn-blackout").classList.toggle("on", live.blackout);
  $("btn-blackout").setAttribute("aria-pressed", String(live.blackout));
  // Text hidden: the button shows that the slide's words are being held back.
  $("btn-clear").setAttribute("aria-pressed", String(live.clearText));
  $("btn-clear").classList.toggle("held", live.clearText && !!slide);
  $("lt-toggle").setAttribute("aria-pressed", String(ui.lowerThird.visible));
  $("lt-toggle").textContent = ui.lowerThird.visible ? "Hide" : "Show";
}

function kindIcon(song: Song | undefined): string {
  if (song?.kind === "scripture") return icon("book", 13);
  if (song?.kind === "media") return icon(song.bg?.kind === "video" ? "film" : "image", 13);
  if (song?.kind === "audio") return icon("play", 13);
  return icon("music", 13);
}

export function renderPlaylist(): void {
  const f = ui.plFilter.trim().toLowerCase();
  const host = $("playlist");
  const n = lib.playlist.filter((p) => !p.header).length;
  $("pl-count").textContent = n ? `${n} item${n === 1 ? "" : "s"}` : "No items";
  if (!lib.playlist.length) {
    host.innerHTML = `<li class="empty">Your playlist is empty.<br>Double-click a song below to add it.</li>`;
    return;
  }
  const move = (i: number): string =>
    `<button data-act="up" data-i="${i}" title="Move up" aria-label="Move up">${SVG.up}</button>
     <button data-act="down" data-i="${i}" title="Move down" aria-label="Move down">${SVG.down}</button>
     <button data-act="remove" data-i="${i}" title="Remove from playlist" aria-label="Remove from playlist">${SVG.x}</button>`;
  const rows = lib.playlist.map((p, i) => {
    if (p.header) {
      if (f) return "";
      const title =
        ui.renaming === i
          ? `<input class="sec-input" value="${esc(p.header.title)}" aria-label="Section name" />`
          : `<span class="title">${esc(p.header.title)}</span>`;
      return `<li class="pl-section" style="--c:${esc(p.header.color)}" data-i="${i}" title="Drag to move this section and its items; double-click to rename">
        <button class="swatch" data-act="color" data-i="${i}" title="Change colour" aria-label="Change section colour"></button>
        ${title}
        <span class="actions"><button data-act="rename" data-i="${i}" title="Rename" aria-label="Rename section">${SVG.pencil}</button>${move(i)}</span>
      </li>`;
    }
    const s = songOf(p.songId);
    if (f && !(s?.title ?? "").toLowerCase().includes(f)) return "";
    const macro = lib.macros.find((m) => m.id === p.macroId);
    const macroMark = macro ? `<span class="macro-mark" style="color:${esc(macro.color)}" title="Runs “${esc(macro.name)}” when this goes live">${icon("zap", 11)}</span>` : "";
    const macroBtn = `<button data-act="macro" data-i="${i}" title="Run a macro when this goes live" aria-label="Macro for this item">${icon("zap", 11)}</button>`;
    return `<li class="pl-item${i === ui.selected ? " selected" : ""}" data-act="select" data-i="${i}" tabindex="0">
      <span class="kind">${kindIcon(s)}</span>
      <span class="title">${esc(s?.title ?? "(missing item)")}</span>
      ${macroMark}
      ${i === live.item && liveOnShown() ? '<span class="live-mark" title="Live"></span>' : `<span class="count">${s ? s.slides.length : ""}</span>`}
      <span class="actions">${macroBtn}${move(i)}</span>
    </li>`;
  });
  host.innerHTML = rows.join("") || `<li class="empty">No items match.</li>`;

  if (ui.renaming >= 0) {
    const input = host.querySelector<HTMLInputElement>(".sec-input");
    if (!input) return;
    input.focus();
    input.select();
    let done = false;
    const finish = (commit: boolean): void => {
      if (done) return;
      done = true;
      const header = lib.playlist[ui.renaming]?.header;
      ui.renaming = -1;
      if (header && commit) {
        header.title = input.value.trim() || header.title;
        persist();
      }
      renderPlaylist();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
  }
}

export function thumbStyle(bg: Background | undefined): string {
  if (!bg) return "background:#141416";
  if (bg.kind === "color") return `background:${esc(bg.value)}`;
  if (bg.kind === "transparent") return "background:var(--checker)";
  if (bg.kind === "image") return `background-image:url(&quot;${esc(convertFileSrc(localPath(bg.path)))}&quot;)`;
  return "background:#0b0b0d";
}

/** A still from a video background (its first frames), under the tile's text. */
function thumbVideo(bg: Background | undefined): string {
  if (bg?.kind !== "video") return "";
  return `<video class="thumb-vid" src="${esc(convertFileSrc(localPath(bg.path)))}#t=0.1" preload="metadata" muted playsinline></video>`;
}

/** Inline CSS for slide-thumbnail text, so thumbnails match what the output will show. */
export function textStyle(t: Theme): string {
  const scale = Math.min(1.6, Math.max(0.5, t.size / DEFAULT_THEME.size));
  return [
    `font-family:${esc(t.font)}`,
    `color:${esc(t.color)}`,
    `text-align:${t.align}`,
    `font-weight:${t.bold ? 700 : 600}`,
    `font-style:${t.italic ? "italic" : "normal"}`,
    `text-transform:${t.upper ? "uppercase" : "none"}`,
    `text-shadow:${t.shadow ? "0 1px 4px rgba(0,0,0,.85)" : "none"}`,
    `font-size:${(6.4 * scale).toFixed(2)}cqw`,
    `line-height:${t.lineHeight ?? 1.18}`,
    `letter-spacing:${t.tracking ?? 0}em`,
    // Outline is % of output height; a 16:9 thumbnail's height is 56.25% of its width.
    `-webkit-text-stroke:${t.outline > 0 ? `${(t.outline * 0.5625).toFixed(3)}cqw ${esc(t.outlineColor)}` : "0"}`,
    "paint-order:stroke fill",
  ].join(";");
}

export function slideCard(song: Song, sl: Song["slides"][number], i: number, opts: { item?: number; isLive?: boolean }): string {
  const isLive = !!opts.isLive;
  // Video items and slides with audio carry a small mark; an audio item shows its file name.
  const audioName = sl.audio ? `<span class="audio-tag" title="${esc(sl.audio.name)}">${icon("music", 12)}${song.kind === "audio" ? ` ${esc(sl.audio.name)}` : ""}</span>` : "";
  const shownBg = sl.bg ?? song.bg;
  const missing = shownBg && "path" in shownBg && mediaPaths.missing.has(shownBg.path) ? `<span class="missing-tag" title="${esc(shownBg.path)} isn't on this computer">missing</span>` : "";
  const mediaMark = (song.kind === "media" && song.bg?.kind === "video" ? `<span class="media-tag">${icon("film", 16)}</span>` : "") + audioName + missing;
  const attrs = opts.item === undefined ? 'class="slide static"' : `class="slide${isLive ? " live" : ""}" data-act="go" data-item="${opts.item}" data-i="${i}" tabindex="0" role="button"`;
  // Media dropped on this slide or an earlier one: shown behind a see-through slide, faded where it's carried over.
  const cue = mediaCueAt(song, i);
  const cueBg =
    cue && (!shownBg || shownBg.kind === "transparent")
      ? cue.cue.kind === "input"
        ? `<div class="cue-bg cue-input${cue.from === i ? "" : " carried"}">${icon("camera", 22)}<span>${esc(cue.cue.name)}</span></div>`
        : `<div class="cue-bg${cue.from === i ? "" : " carried"}" style="${thumbStyle({ kind: cue.cue.kind, path: cue.cue.path } as Background)}">${thumbVideo({ kind: cue.cue.kind, path: cue.cue.path } as Background)}</div>`
      : "";
  const cueTag =
    cue?.from === i
      ? `<span class="cue-tag" title="${esc(cue.cue.name)}: goes behind this slide and stays until a slide has its own">${icon(cue.cue.kind === "video" ? "film" : cue.cue.kind === "input" ? "camera" : "image", 11)}${
          opts.item !== undefined ? `<button data-act="cue-off" data-item="${opts.item}" data-i="${i}" title="Remove from this slide" aria-label="Remove ${esc(cue.cue.name)} from this slide">${icon("x", 10)}</button>` : ""
        }</span>`
      : "";
  const theme = themeFor(song, sl);
  const pos = (fr: BoxFrame | undefined, fallback = ""): string =>
    fr ? `inset:auto;left:${fr.x}%;top:${fr.y}%;width:${fr.w}%;height:${fr.h}%` : fallback;
  // Objects in stacking order: those under the main text, then those over it.
  // Pictures on playlist slides stay put; right-click one for more (slide-pictures.ts).
  const vars = shownVariables();
  const objHtml = (sl.boxes ?? []).map((b, k) => {
    const movable = opts.item !== undefined && kindOf(b) === "image" ? `data-box="${k}" title="Right-click for more"` : "";
    if (kindOf(b) !== "text") return shapeHtml(b, (p) => convertFileSrc(localPath(p)), movable);
    const bt = { ...theme, ...(b.style ?? {}) };
    return `<div class="tb" style="${pos(b.frame)};align-items:${VALIGN[bt.valign]};${lookCss(b, "text", CQW)}"><div class="t" style="${textStyle(bt)}">${esc(boxText(b, vars))}</div></div>`;
  });
  const below = Math.max(0, sl.textBelow ?? 0);
  const underText = objHtml.slice(0, below).join("");
  const extras = objHtml.slice(below).join("");
  return `<div ${attrs} aria-label="Slide ${i + 1}: ${esc(sl.label)}" style="--tag:${tagColor(sl.label, song.kind)}">
    <div class="thumb" style="${thumbStyle(sl.bg ?? song.bg)}">
      ${cueBg}
      ${thumbVideo(sl.bg ?? song.bg)}
      ${mediaMark}${cueTag}
      ${underText}
      <div class="tb" style="${pos(frameFor(song, sl), sl.footer ? "bottom:15%" : "")};align-items:${VALIGN[theme.valign]};${lookCss(sl.textLook, "text", CQW)}"><div class="t" style="${textStyle(theme)}">${esc(sl.text)}</div></div>
      ${extras}
      ${sl.footer ? `<div class="ref">${esc(sl.footer)}</div>` : ""}
    </div>
    <div class="cap"><span class="n">${i + 1}</span><span class="tag">${esc(sl.label)}</span>${isLive ? '<span class="live-word">Live</span>' : ""}</div>
  </div>`;
}

/** Every playlist item's slides, one after another, like a running order you can play from. */
export function renderStack(): void {
  const host = $("stack");
  const parts: string[] = [];
  lib.playlist.forEach((p, i) => {
    const song = songOf(p.songId);
    if (!song) return;
    const meta = [plural(song.slides.length, "slide"), song.author].filter(Boolean).join(" · ");
    parts.push(`<section class="pres${i === ui.selected ? " selected" : ""}" id="pres-${i}">
      <div class="pres-head" data-act="pick" data-i="${i}">
        <span class="p-title">${esc(song.title)}</span>
        <span class="p-meta">${esc(meta)}</span>
        <span class="grow"></span>
        ${editable(song) ? `<button class="p-edit" data-act="edit" data-i="${i}" title="Edit text and style">Edit</button>` : ""}
      </div>
      <div class="pres-slides">${song.slides.map((sl, j) => slideCard(song, sl, j, { item: i, isLive: i === live.item && liveOnShown() && j === live.slide })).join("")}</div>
    </section>`);
  });
  keepVideos(host, () => {
    host.innerHTML = parts.length
      ? parts.join("")
      : `<div class="empty" style="padding-top:80px">Nothing in the playlist yet.<br>Double-click a song in the library below, or press Cmd/Ctrl+N to write one.</div>`;
  });
}

/** Which tile a video belongs to, and what it shows. */
function videoKey(v: HTMLVideoElement): string {
  const card = v.closest<HTMLElement>(".slide");
  return [card?.dataset.item, card?.dataset.i, v.parentElement?.className, v.getAttribute("src")].join("|");
}

/**
 * Re-renders `host` but keeps its video tiles' existing <video> elements, so moving to the next
 * slide (which redraws every tile) doesn't flash each video tile black while it loads again.
 */
function keepVideos(host: HTMLElement, render: () => void): void {
  const old = new Map<string, HTMLVideoElement>();
  host.querySelectorAll("video").forEach((v) => old.set(videoKey(v), v));
  render();
  if (!old.size) return;
  host.querySelectorAll("video").forEach((v) => {
    const key = videoKey(v);
    const keep = old.get(key);
    if (!keep) return;
    old.delete(key);
    v.replaceWith(keep);
  });
}

export async function refreshOutputs(): Promise<void> {
  try {
    ui.outputs = await invoke<OutputInfo[]>("list_outputs");
  } catch (err) {
    console.error("could not query displays", err);
  }
}

export type PrefsTab = "general" | "displays" | "inputs" | "streaming" | "audio" | "library" | "remote";
/** Opens Preferences on a pane; "pane:setup" also walks the user through what that pane still needs (prefs.ts showPane). */
/** Opens the Layout window: what each screen shows. */
export const openLayout = (): void => void invoke("open_layout").catch((err: unknown) => console.error("open layout", err));
export const openPrefs = (tab: PrefsTab | `${PrefsTab}:setup`): void =>
  void invoke("open_prefs", { tab }).catch((err: unknown) => console.error("open preferences", err));

/** Selects a playlist item and brings its slides into view. */
export function selectItem(i: number, scroll = true): void {
  if (!itemSong(i)) return;
  ui.selected = i;
  renderPlaylist();
  document.querySelectorAll(".pres.selected").forEach((el) => el.classList.remove("selected"));
  const pres = document.getElementById(`pres-${i}`);
  pres?.classList.add("selected");
  if (scroll) pres?.scrollIntoView({ block: "start", behavior: "smooth" });
}
