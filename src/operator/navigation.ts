import { lib, live, itemSong, ui, firstSong, stepItem, liveItems, liveOnShown, liveSong, localPath } from "./state";
import { activeServiceId } from "./services";
import { renderPlaylist, renderStack } from "./show-view";
import { push } from "./frame";
import { nextAuto } from "../shared/advance";
import { mediaCueAt } from "../shared/store";
import { playSlideAudio, stopCue, syncVideoSound } from "./audio";
import { hideAllOverlays } from "./overlays";
import { runItemMacro } from "./macros";
import { clearMedia, mediaLayer, showMedia } from "./media-layer";
import { showInput } from "./media";
import { invoke } from "@tauri-apps/api/core";
import { savedTransition } from "../shared/render";

/** What slide media put on the media layer, so removing it from the slide can take it off. */
let slideView: typeof mediaLayer.view = null;
/** Counts slide changes, so a slow input that opens after the show moved on isn't shown. */
let slideSeq = 0;

/**
 * Puts the media in force on the live slide on the media layer: the media of that slide or the
 * nearest earlier one, so it carries on behind the next slides until a slide has its own. With
 * `clearIfNone`, takes off what slide media put there when no slide media is in force any more.
 */
export function applySlideMedia(clearIfNone = false): void {
  const seq = ++slideSeq;
  const song = itemSong(live.item);
  const at = song && liveOnShown() ? mediaCueAt(song, live.slide) : null;
  if (!at) {
    if (clearIfNone && slideView && mediaLayer.view === slideView) clearMedia();
    return;
  }
  if (at.cue.kind === "input") {
    void showInput(at.cue.path, () => seq === slideSeq).then((p) => {
      if (p && seq === slideSeq) slideView = mediaLayer.view;
    });
    return;
  }
  showMedia({ id: at.cue.id ?? at.cue.path, kind: at.cue.kind, path: localPath(at.cue.path), name: at.cue.name });
  slideView = mediaLayer.view;
}

// ---------------------------------------------------------------- navigation

// What was live is remembered so the show can resume after a crash or restart.
export const LIVE_KEY = "stagecast.live";
export const RESUME_MAX_AGE_MS = 3 * 60 * 60 * 1000;
function rememberLive(): void {
  try {
    localStorage.setItem(LIVE_KEY, JSON.stringify({ itemId: liveItems()[live.item]?.id ?? null, slide: live.slide, at: Date.now() }));
  } catch {
    /* resume just won't be offered */
  }
}

// An announcement loop steps on its own. Any manual change (Next/Prev within it, Clear, Blackout) stops it;
// going live on it again (a click, the phone, Next from the item before) starts it again.
let advanceTimer = 0;

function stopAdvance(): void {
  window.clearTimeout(advanceTimer);
  advanceTimer = 0;
}

/** Schedules the next step of the live presentation if it auto-advances; returns the step length in ms. */
function scheduleAdvance(item: number, slide: number): number {
  const song = itemSong(item);
  if (!song?.advance) return 0;
  const to = nextAuto(slide, song.slides.length, song.advance.loop);
  if (to === null) return 0;
  const ms = song.advance.seconds * 1000;
  advanceTimer = window.setTimeout(() => goLive(item, to), ms);
  return ms;
}

/** Shows a slide. `play: false` keeps an announcement loop from starting (manual steps, resume after a crash). */
export function goLive(item: number, slide: number, play = true): void {
  const song = itemSong(item);
  if (!song || !song.slides[slide]) return;
  stopAdvance();
  const entering = item !== live.item || !liveOnShown();
  live.held = null;
  live.item = item;
  live.serviceId = activeServiceId();
  live.slide = slide;
  live.blackout = false;
  live.clearText = false;
  ui.selected = item;
  rememberLive();
  renderPlaylist();
  renderStack();
  push();
  const audio = song.slides[slide].audio;
  if (song.kind === "media" && song.bg && song.bg.kind !== "color" && song.bg.kind !== "transparent") {
    // A media cue puts its picture or video on the media layer; the next lyrics play over it.
    const m = lib.media.find((x) => x.id === song.mediaId);
    showMedia(m ?? { id: song.id, kind: song.bg.kind, path: localPath(song.bg.path), name: song.title });
    slideView = null;
    slideSeq++;
    syncVideoSound(null);
  } else {
    // Media dropped on this slide (or an earlier one) goes on the media layer; showMedia leaves it
    // alone when it's already playing, so it carries on behind the next slides.
    applySlideMedia();
    if (audio) playSlideAudio({ ...audio, path: localPath(audio.path) });
    else
      syncVideoSound(song.slides[slide].bg ?? song.bg ?? null, () => {
        // Opening the file takes a moment: start the pictures' clock when the sound really begins.
        live.videoStart = Date.now();
        push();
      });
  }
  // An item's macro runs once, when the show moves onto it (not on a resume after a crash).
  if (entering && play) runItemMacro(item);
  const card = document.querySelector(`#pres-${item} .slide.live`);
  card?.scrollIntoView({ block: "nearest" });
  const ms = play ? scheduleAdvance(item, slide) : 0;
  if (ms && card) {
    // A thin line that fills until the next step.
    const bar = document.createElement("span");
    bar.className = "auto-bar";
    bar.style.animationDuration = `${ms}ms`;
    card.appendChild(bar);
  }
}

export function next(): void {
  if (live.item < 0) {
    const start = itemSong(ui.selected) ? ui.selected : firstSong();
    if (start >= 0) goLive(start, 0);
    return;
  }
  if (!liveOnShown()) {
    // The live item is in another service than the one on show: finish its slides, then carry on here.
    const song = liveSong();
    if (song && live.slide + 1 < song.slides.length) stepLiveSlide(1);
    else if (firstSong() >= 0) goLive(firstSong(), 0);
    return;
  }
  const song = itemSong(live.item);
  if (song && live.slide + 1 < song.slides.length) {
    goLive(live.item, live.slide + 1, false);
    return;
  }
  const following = stepItem(live.item, 1);
  if (following >= 0) goLive(following, 0);
  else stopAdvance();
}

export function prev(): void {
  if (live.item < 0) return;
  if (!liveOnShown()) {
    if (live.slide > 0) stepLiveSlide(-1);
    return;
  }
  if (live.slide > 0) {
    goLive(live.item, live.slide - 1, false);
    return;
  }
  const before = stepItem(live.item, -1);
  const song = itemSong(before);
  if (song) goLive(before, Math.max(0, song.slides.length - 1), false);
  else stopAdvance();
}

/** Moves through the live item's slides while another service is on show (no audio, macros or loops). */
function stepLiveSlide(dir: 1 | -1): void {
  stopAdvance();
  live.held = null;
  live.slide += dir;
  live.blackout = false;
  live.clearText = false;
  rememberLive();
  push();
}

/** Takes the slide off screen but keeps props (lower third, message, timer) up. */
export function clearSlide(): void {
  stopAdvance();
  live.held = null;
  live.item = -1;
  live.slide = -1;
  live.clearText = false;
  rememberLive();
  renderPlaylist();
  renderStack();
  push();
  syncVideoSound(null);
}

export function clearProps(): void {
  hideAllOverlays();
  ui.lowerThird = { ...ui.lowerThird, visible: false };
  ui.message = "";
  push();
}

export function clearAll(): void {
  stopCue(500);
  clearMedia();
  hideAllOverlays();
  live.blackout = false;
  ui.lowerThird = { ...ui.lowerThird, visible: false };
  ui.message = "";
  clearSlide();
}

export function toggleBlackout(): void {
  stopAdvance();
  live.blackout = !live.blackout;
  // Blackout silences what belongs to the picture (video sound, slide audio); walk-in music carries on.
  const fadeMs = Math.max(150, savedTransition());
  void invoke("audio_control", { channel: "cue", action: live.blackout ? "mute" : "unmute", fadeMs }).catch(() => undefined);
  push();
}

export function toggleClear(): void {
  stopAdvance();
  live.clearText = !live.clearText;
  push();
}
