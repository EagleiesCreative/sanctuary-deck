import { buildRemoteState } from "../shared/remote";
import { createRenderer, savedStageLayout, savedTransition, savedTransitionKind, type Renderer } from "../shared/render";
import { isNetwork, loadOutputs, networkLabel, OUTPUTS_EVENT, OUTPUTS_STORAGE } from "../shared/outputs";
import { type Countdown, type Frame, type NamedTimer, DEFAULT_BG } from "../shared/types";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { $ } from "./dom";
import { itemSong, live, stepItem, ui, themeFor, lib, liveSong, liveOnShown, firstSong, localBg, localPath, frameFor, liveVariables } from "./state";
import { boxText } from "../shared/variables";
import { kindOf, lookOf } from "../shared/objects";
import { scheduleNdi } from "./ndi-out";
import { mediaFrame } from "./media-layer";
import { renderNow, renderToggles } from "./show-view";

// ---------------------------------------------------------------- frame: preview and push

// ---- preview: which output it shows

const PREVIEW_STORAGE = "stagecast.previewOut";
/** "audience" (every layer), "stage" (the stage display) or an output's id from the outputs list. */
function savedPreview(): string {
  try {
    return localStorage.getItem(PREVIEW_STORAGE) || "audience";
  } catch {
    return "audience";
  }
}

/** Draws the preview the way the chosen output looks: its layers and what sits behind them. */
function makePreview(): Renderer {
  const host = $("preview");
  const pick = savedPreview();
  const o = loadOutputs().find((x) => x.id === pick);
  if (pick === "stage" || o?.view === "stage") return createRenderer(host, "stage", savedStageLayout());
  if (o) return createRenderer(host, "audience", undefined, { layers: o.layers, behind: o.behind });
  return createRenderer(host, "audience");
}

let preview = makePreview();

function renderPreviewPicker(): void {
  const sel = $<HTMLSelectElement>("pv-pick");
  const pick = savedPreview();
  const outs = loadOutputs();
  const esc = (t: string): string => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const opt = (v: string, label: string): string => `<option value="${esc(v)}"${v === pick ? " selected" : ""}>${esc(label)}</option>`;
  // Every layer, the stage display (unless a Stage output already stands for it), then each output as it is set up.
  sel.innerHTML =
    opt("audience", "All layers") +
    (outs.some((o) => o.view === "stage") ? "" : opt("stage", "Stage display")) +
    (outs.length ? `<optgroup label="Outputs">${outs.map((o) => opt(o.id, isNetwork(o) ? `${o.name} (${networkLabel(o)})` : o.name)).join("")}</optgroup>` : "");
  // The chosen output was deleted: back to Audience.
  if (sel.value !== pick) choosePreview(sel.value);
}

function choosePreview(v: string): void {
  try {
    localStorage.setItem(PREVIEW_STORAGE, v);
  } catch {
    /* storage unavailable: the choice lasts until restart */
  }
  preview.destroy();
  preview = makePreview();
  preview.update(buildFrame());
}

/** Wires the preview picker above the live picture. Called once from wiring.ts. */
export function initPreviewPicker(): void {
  const sel = $<HTMLSelectElement>("pv-pick");
  sel.addEventListener("change", () => choosePreview(sel.value));
  renderPreviewPicker();
  // An output's layers or name changed in Preferences: show it the new way.
  const shape = (): string => {
    const o = loadOutputs().find((x) => x.id === savedPreview());
    return o ? JSON.stringify([o.view, o.layers, o.behind]) : "";
  };
  let last = shape();
  const refresh = (): void => {
    renderPreviewPicker();
    const now = shape();
    if (now !== last) {
      last = now;
      choosePreview(savedPreview());
    }
  };
  void listen(OUTPUTS_EVENT, refresh);
  window.addEventListener("storage", (e) => e.key === OUTPUTS_STORAGE && refresh());
}

/** The first countdown picked for a screen, as the outputs need it. */
function shownTimer(on: (c: Countdown) => boolean): NamedTimer | null {
  const c = lib.countdowns.find(on);
  return c ? { name: c.name, running: c.running, endsAt: c.endsAt, remainingMs: c.remainingMs } : null;
}

export function buildFrame(): Frame {
  const song = liveSong();
  const slide = song?.slides[live.slide];
  let nextText = "";
  if (song && slide) {
    const following = song.slides[live.slide + 1];
    // After the last slide, Next goes to the following item of the service on show.
    nextText = following ? following.text : liveOnShown() ? (itemSong(stepItem(live.item, 1))?.slides[0]?.text ?? "") : (itemSong(firstSong())?.slides[0]?.text ?? "");
  }
  // A media item's picture or video goes on the media layer, so its own slide is see-through.
  const bg = localBg(song?.kind === "media" ? DEFAULT_BG : (slide?.bg ?? song?.bg ?? DEFAULT_BG));
  // A video keeps its start time while it stays on screen (moving between slides that share it).
  if (bg.kind !== "video") live.videoPath = "";
  else if (bg.path !== live.videoPath) {
    live.videoPath = bg.path;
    live.videoStart = Date.now();
  }
  const vars = liveVariables();
  return {
    songTitle: song?.title ?? "",
    label: slide?.label ?? "",
    text: slide?.text ?? "",
    footer: slide?.footer ?? "",
    nextText,
    bg,
    bgStart: bg.kind === "video" ? live.videoStart : undefined,
    media: mediaFrame(),
    transitionMs: savedTransition(),
    transition: savedTransitionKind(),
    blackout: live.blackout,
    clearText: live.clearText,
    lowerThird: ui.lowerThird,
    stageTimer: shownTimer((c) => c.onStage),
    audienceTimer: shownTimer((c) => c.onAudience),
    overlays: lib.overlays
      .filter((o) => ui.overlaysOn.includes(o.id))
      .map((o) => ({ path: o.path, position: o.position, size: o.size, opacity: o.opacity })),
    message: ui.message,
    theme: themeFor(song, slide),
    textFrame: frameFor(song, slide),
    boxes: (slide?.boxes ?? []).map((b) => ({
      ...lookOf(b),
      kind: kindOf(b),
      text: boxText(b, vars),
      frame: b.frame,
      theme: { ...themeFor(song, slide), ...(b.style ?? {}) },
      path: b.path ? localPath(b.path) : undefined,
    })),
    textBelow: slide?.textBelow,
    textLook: slide?.textLook,
  };
}

/**
 * Redraws the preview, pushes the frame to every output window and to connected phones.
 * `toOutputs = false` leaves the outputs alone: used at start-up so a reloaded operator window
 * doesn't blank screens that are still showing the last slide.
 */
export function push(toOutputs = true): void {
  const frame = buildFrame();
  preview.update(frame);
  if (toOutputs) {
    void emit("frame", frame);
    scheduleNdi(frame);
  }
  renderNow(frame.nextText);
  renderToggles();
  // Ignored by the backend while the phone remote is off.
  void invoke("remote_publish", { state: JSON.stringify(buildRemoteState(lib, liveOnShown() ? live : { ...live, item: -1 }, frame.nextText)) }).catch(() => undefined);
}
