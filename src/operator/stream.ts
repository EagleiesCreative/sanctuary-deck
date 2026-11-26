// ---------------------------------------------------------------- live stream: the Stream button

// The toolbar's Stream button: a small menu (Start Stream / Stream Settings…), a running timer
// while live, the connection's health on hover, and Stop. Starting with settings missing opens
// Preferences ▸ Streaming with its setup guide instead of an error. The
// picture is drawn like an NDI output (ndi-out.ts setStreamOutput) and encoded in the backend
// (src-tauri/src/stream.rs) with FFmpeg. Settings live in Preferences ▸ Streaming.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { inputSettings } from "../shared/audio-settings";
import { loadOutputs, newOutput, type OutputConfig } from "../shared/outputs";
import { fmtElapsed, loadStream, SERVICES, STREAM_EVENT, STREAM_GO_EVENT, STREAM_STORAGE, streamProblem, streamSize, streamUrl } from "../shared/stream";
import { $, popMenu, toast } from "./dom";
import { setStreamOutput } from "./ndi-out";
import { openPrefs } from "./show-view";

interface StreamStatus {
  running: boolean;
  startedAt: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  speed: number | null;
  error: string | null;
  ffmpeg: string | null;
}

let status: StreamStatus | null = null;
let poll = 0;
let busy = false;

/** The picture the stream shows: an output's layers, or every layer, at the stream's size, on black. */
function streamConfig(): OutputConfig {
  const s = loadStream();
  const { w, h } = streamSize(s);
  const src = loadOutputs().find((o) => o.id === s.source && o.view === "show");
  const base = src ?? newOutput("audience", "stream");
  return { ...base, name: "Stream", dest: "ndi", on: true, view: "show", width: w, height: h, behind: "black" };
}

function render(): void {
  const btn = $("tb-stream");
  const live = !!status?.running;
  btn.classList.toggle("on", live);
  btn.setAttribute("aria-pressed", String(live));
  const slow = live && status?.speed != null && status.speed < 0.95;
  btn.classList.toggle("warn", slow);
  const label = btn.querySelector(".tbb-lb")!;
  label.textContent = live && status?.startedAt ? fmtElapsed(Date.now() - status.startedAt) : "Stream";
  const service = SERVICES.find((x) => x.id === loadStream().service)?.name ?? "the server";
  btn.title = live
    ? [
        `Live on ${service}. Click to stop.`,
        status?.fps != null ? `${Math.round(status.fps)} fps` : "",
        status?.bitrateKbps != null ? `${(status.bitrateKbps / 1000).toFixed(1)} Mbit/s` : "",
        slow ? "The connection or this computer isn't keeping up: try 1280 × 720 or a lower bitrate." : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "Live stream: start, or open its settings";
}

async function refresh(): Promise<void> {
  try {
    const was = status?.running;
    status = await invoke<StreamStatus>("stream_status", { ffmpegPath: loadStream().ffmpegPath || null });
    // Stopped on its own: say why, and stop drawing its picture.
    if (was && !status.running) {
      setStreamOutput(null);
      if (status.error) toast(status.error);
    }
  } catch (err) {
    console.error("stream status", err);
  }
  render();
  if (!status?.running && poll) {
    window.clearInterval(poll);
    poll = 0;
  }
}

/** Starts the stream, or walks the user through setup when something is missing. */
async function goLive(): Promise<void> {
  const s = loadStream();
  let ffmpeg: string | null = null;
  try {
    ffmpeg = (await invoke<StreamStatus>("stream_status", { ffmpegPath: s.ffmpegPath || null })).ffmpeg;
  } catch {
    /* the start below reports it */
  }
  if (streamProblem(s) || !ffmpeg) {
    openPrefs("streaming:setup");
    return;
  }
  const service = SERVICES.find((x) => x.id === s.service)?.name ?? "the stream server";
  const { w, h } = streamSize(s);
  // The sound input's gain and delay from Preferences ▸ Audio.
  const input = s.audio ? inputSettings(s.audio) : null;
  // The picture starts drawing first, so the stream opens on the slide, not on black.
  setStreamOutput(streamConfig());
  try {
    status = await invoke<StreamStatus>("stream_start", {
      args: { url: streamUrl(s), width: w, height: h, fps: 30, bitrateKbps: s.bitrate, audioDevice: s.audio || null,
        audioDelayMs: input?.delayMs ?? 0,
        audioGainDb: input?.gainDb ?? 0,
        ffmpegPath: s.ffmpegPath || null },
    });
    if (!poll) poll = window.setInterval(() => void refresh(), 1000);
    toast(`Live on ${service}`);
  } catch (err) {
    setStreamOutput(null);
    toast(String(err));
  }
  render();
}

/** Stops the stream. Choosing the red Stop Stream in the menu is the confirmation. */
async function stop(): Promise<void> {
  await invoke("stream_stop").catch((err: unknown) => toast(String(err)));
  setStreamOutput(null);
  await refresh();
  toast("Stream stopped");
}

/** Wires the Stream button. Called once from wiring.ts. */
export function initStream(): void {
  const btn = $("tb-stream");
  const run = (job: () => Promise<void>): void => {
    if (busy) return;
    busy = true;
    void job().finally(() => (busy = false));
  };
  const menu = (): void =>
    popMenu(btn, [
      status?.running ? { label: "Stop Stream", danger: true, run: () => run(stop) } : { label: "Start Stream", run: () => run(goLive) },
      "sep",
      { label: "Stream Settings…", run: () => openPrefs("streaming") },
    ]);
  btn.addEventListener("click", menu);
  btn.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    menu();
  });
  // The setup guide's own Start Stream button (Preferences ▸ Streaming).
  void listen(STREAM_GO_EVENT, () => {
    if (!status?.running) run(goLive);
  });
  // What it shows (or its size) changed in Preferences while live: redraw for the new settings.
  const settingsChanged = (): void => {
    if (status?.running) setStreamOutput(streamConfig());
    render();
  };
  void listen(STREAM_EVENT, settingsChanged);
  window.addEventListener("storage", (e) => e.key === STREAM_STORAGE && settingsChanged());
  // A window reload while live: pick the stream back up.
  void refresh().then(() => {
    if (status?.running) {
      setStreamOutput(streamConfig());
      poll = window.setInterval(() => void refresh(), 1000);
    }
  });
}
