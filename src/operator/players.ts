// ---------------------------------------------------------------- timeline players

// Under the preview: one small player for the media layer (a video gets play/pause, restart,
// a scrub bar and loop; a picture just its name) and one for slide audio while it plays.
import { hydrateIcons } from "../shared/icons";
import { fmtTimer } from "../shared/render";
import { cuePause, cueSeek, cueState, stopCue } from "./audio";
import { $, esc } from "./dom";
import { clearMedia, mediaLayer, mediaPosition, pauseMedia, playMedia, seekMedia, setMediaLoop } from "./media-layer";
import { lib, persist } from "./state";

/** What the players were last built for; they're rebuilt only when this changes. */
let shape = "";
/** A scrub bar being dragged isn't moved by the clock. */
let dragging: "media" | "cue" | null = null;

const time = (sec: number): string => fmtTimer(Math.max(0, sec) * 1000);

function btn(act: string, iconName: string, label: string, pressed?: boolean): string {
  const p = pressed === undefined ? "" : ` aria-pressed="${pressed}"`;
  return `<button class="btn icon quiet" data-act="${act}" title="${label}" aria-label="${label}"${p}><span data-icon="${iconName}" data-size="11"></span></button>`;
}

function build(): void {
  const host = $("players");
  const v = mediaLayer.view;
  const cue = cueState();
  const parts: string[] = [];
  if (v) {
    const video = v.kind === "video";
    const paused = v.pausedAt !== undefined;
    parts.push(`<div class="player" data-src="media">
      <div class="row">
        <span class="p-kind" data-icon="${video ? "film" : "image"}" data-size="11"></span>
        <span class="grow p-name" title="Media layer">${esc(mediaLayer.name)}</span>
        ${video ? btn("media-loop", "repeat", v.loop ? "Looping (click to play once)" : "Plays once (click to loop)", !!v.loop) : ""}
        ${btn("media-clear", "x", "Take the media off")}
      </div>
      ${
        video
          ? `<div class="row">
        ${btn("media-play", paused ? "play" : "pause", paused ? "Play" : "Pause")}
        ${btn("media-restart", "reset", "Play from the start")}
        <input class="grow p-scrub" data-src="media" type="range" min="0" max="1" step="0.05" value="0" aria-label="Video position" />
        <span class="p-time" data-src="media"></span>
      </div>`
          : ""
      }
    </div>`);
  }
  if (cue) {
    parts.push(`<div class="player" data-src="cue">
      <div class="row">
        <span class="p-kind" data-icon="music" data-size="11"></span>
        <span class="grow p-name" title="Slide audio">${esc(cue.name)}</span>
        ${btn("cue-stop", "x", "Stop slide audio")}
      </div>
      <div class="row">
        ${btn("cue-play", cue.paused ? "play" : "pause", cue.paused ? "Play" : "Pause")}
        <input class="grow p-scrub" data-src="cue" type="range" min="0" max="1" step="0.1" value="0" aria-label="Audio position"${cue.durationMs ? "" : " disabled"} />
        <span class="p-time" data-src="cue"></span>
      </div>
    </div>`);
  }
  host.innerHTML = parts.join("");
  hydrateIcons(host);
}

/** Moves the scrub bars and times; rebuilds the players when what's playing changes. */
function tick(): void {
  const v = mediaLayer.view;
  const cue = cueState();
  const next = JSON.stringify([v?.kind, v?.path, v?.pausedAt !== undefined, v?.loop, mediaLayer.name, cue?.name, cue?.paused, !!cue?.durationMs]);
  if (next !== shape) {
    shape = next;
    build();
  }
  const host = $("players");
  if (v?.kind === "video") {
    const dur = mediaLayer.duration;
    const pos = mediaPosition();
    const bar = host.querySelector<HTMLInputElement>('.p-scrub[data-src="media"]');
    if (bar && dragging !== "media") {
      bar.max = String(dur || 1);
      bar.value = String(pos);
    }
    const t = host.querySelector('.p-time[data-src="media"]');
    if (t) t.textContent = dur ? `${time(pos)} / ${time(dur)}` : time(pos);
  }
  if (cue) {
    const bar = host.querySelector<HTMLInputElement>('.p-scrub[data-src="cue"]');
    if (bar && dragging !== "cue" && cue.durationMs) {
      bar.max = String(cue.durationMs / 1000);
      bar.value = String(cue.positionMs / 1000);
    }
    const t = host.querySelector('.p-time[data-src="cue"]');
    if (t) t.textContent = cue.durationMs ? `${time(cue.positionMs / 1000)} / ${time(cue.durationMs / 1000)}` : time(cue.positionMs / 1000);
  }
}

/** Remembers "play once" on the media item, so it comes back the same next time. */
function saveLoop(loop: boolean): void {
  const item = lib.media.find((m) => m.id === mediaLayer.itemId);
  if (item) {
    item.once = loop ? undefined : true;
    persist();
  }
}

/** Wires the players. Called once from main.ts. */
export function initPlayers(): void {
  const host = $("players");
  host.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!b) return;
    const v = mediaLayer.view;
    switch (b.dataset.act) {
      case "media-play":
        if (v?.pausedAt !== undefined) playMedia();
        else pauseMedia();
        break;
      case "media-restart":
        seekMedia(0);
        break;
      case "media-loop":
        if (v) {
          setMediaLoop(!v.loop);
          saveLoop(!!mediaLayer.view?.loop);
        }
        break;
      case "media-clear":
        clearMedia();
        break;
      case "cue-play":
        cuePause(!cueState()?.paused);
        break;
      case "cue-stop":
        stopCue(300);
        break;
    }
    tick();
  });
  host.addEventListener("pointerdown", (e) => {
    const bar = (e.target as HTMLElement).closest<HTMLInputElement>(".p-scrub");
    if (bar) dragging = bar.dataset.src as "media" | "cue";
  });
  // Seeks once the bar is let go (or moved with the keyboard), not on every step of a drag.
  host.addEventListener("change", (e) => {
    const bar = (e.target as HTMLElement).closest<HTMLInputElement>(".p-scrub");
    if (!bar) return;
    const sec = Number(bar.value);
    if (bar.dataset.src === "media") seekMedia(sec);
    else cueSeek(sec * 1000);
    dragging = null;
    tick();
  });
  window.addEventListener("pointerup", () => window.setTimeout(() => (dragging = null), 0));
  window.setInterval(tick, 250);
  tick();
}
