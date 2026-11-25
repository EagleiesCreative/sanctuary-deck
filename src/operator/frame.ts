import { buildRemoteState } from "../shared/remote";
import { createRenderer, savedTransition, savedTransitionKind } from "../shared/render";
import { type Countdown, type Frame, type NamedTimer, DEFAULT_BG } from "../shared/types";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { $ } from "./dom";
import { itemSong, live, stepItem, ui, themeFor, lib, liveSong, liveOnShown, firstSong, localBg } from "./state";
import { scheduleNdi } from "./ndi-out";
import { mediaFrame } from "./media-layer";
import { renderNow, renderToggles } from "./show-view";

// ---------------------------------------------------------------- frame: preview and push

const preview = createRenderer($("preview"), "audience");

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
    textFrame: slide?.frame,
    boxes: (slide?.boxes ?? []).map((b) => ({ text: b.text, frame: b.frame, theme: { ...themeFor(song, slide), ...(b.style ?? {}) } })),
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
