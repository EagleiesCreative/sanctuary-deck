// Preferences ▸ Streaming: where the live stream goes (service, server, key), what it shows (an
// output's layers or every layer), its size and bitrate, its sound (an audio input) and which
// FFmpeg encodes it. Saved at once; the toolbar's Stream button uses them (src/operator/stream.ts).
// While something is missing, a setup guide at the top walks through it one step at a time; the
// Stream button opens the pane that way ("streaming:setup") instead of showing an error.
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { loadOutputs, OUTPUTS_EVENT } from "./shared/outputs";
import { loadStream, saveStream, SERVICES, STREAM_EVENT, STREAM_GO_EVENT, STREAM_SIZES, type StreamService, type StreamSettings } from "./shared/stream";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const opt = (value: string, label: string, selected: boolean): string => `<option value="${esc(value)}"${selected ? " selected" : ""}>${esc(label)}</option>`;

let s: StreamSettings = loadStream();
let inputs: { name: string; isDefault: boolean }[] = [];
/** Whether FFmpeg was found (null = not checked yet). */
let ffmpegFound: boolean | null = null;
/** Opened from a button that needed these settings: the guide stays up to the Start Stream step. */
let guided = false;
const isWindows = navigator.userAgent.includes("Windows");
const installCmd = isWindows ? "winget install ffmpeg" : "brew install ffmpeg";

/** Where each service hands out its stream key. */
const KEY_HELP: Record<StreamService, { text: string; link?: { label: string; url: string } }> = {
  youtube: {
    text: "In YouTube Studio, choose Create ▸ Go live, then Stream. Copy the stream key and paste it below. For a first test, set the stream to Private.",
    link: { label: "Open YouTube Studio", url: "https://studio.youtube.com" },
  },
  facebook: {
    text: "In Facebook Live Producer, choose Streaming software, copy the stream key and paste it below.",
    link: { label: "Open Live Producer", url: "https://www.facebook.com/live/producer" },
  },
  custom: { text: "Paste the stream key from your server's settings below." },
};

type StepId = "ffmpeg" | "where" | "key" | "sound";
interface Step {
  id: StepId;
  label: string;
  done: boolean;
  optional?: boolean;
}

function steps(): Step[] {
  const list: Step[] = [];
  if (ffmpegFound === false) list.push({ id: "ffmpeg", label: "Install FFmpeg", done: false });
  list.push({ id: "where", label: "Where to stream", done: /^rtmps?:\/\//i.test(s.server.trim()) });
  list.push({ id: "key", label: "Stream key", done: !!s.key.trim() });
  list.push({ id: "sound", label: "Sound", done: !!s.audio, optional: true });
  return list;
}

/** The field each step is about, ringed while it's the step to do. */
const STEP_FIELD: Partial<Record<StepId, string>> = { where: "st-server", key: "st-key", sound: "st-audio" };

const CHECK = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

/** The step to do now: the first required one left, else the optional sound. */
function currentStep(all: Step[]): Step {
  return all.find((x) => !x.done && !x.optional) ?? all[all.length - 1];
}

function renderGuide(): void {
  const all = steps();
  const ready = all.every((x) => x.done || x.optional);
  const box = $("st-guide");
  box.hidden = ready && !guided;
  document.querySelectorAll("#pane-streaming .sg-focus").forEach((el) => el.classList.remove("sg-focus"));
  if (box.hidden) return;
  const cur = currentStep(all);
  $("st-steps").innerHTML = all
    .map(
      (x, i) =>
        `<li class="${x.done ? "done" : x === cur ? "cur" : ""}"><span class="sg-n">${x.done ? CHECK : i + 1}</span>${esc(x.label)}${x.optional ? '<span class="sg-opt">optional</span>' : ""}</li>`,
    )
    .join("");
  const text = $("st-guide-text");
  const link = $<HTMLButtonElement>("st-guide-link");
  link.hidden = true;
  $("st-guide-copy").hidden = cur.id !== "ffmpeg";
  $("st-guide-recheck").hidden = cur.id !== "ffmpeg";
  $("st-go").hidden = !ready;
  if (cur.id === "ffmpeg") {
    text.innerHTML = isWindows
      ? `Sanctuary Deck sends the stream with FFmpeg, a free tool. Open <b>PowerShell</b>, run <code>${installCmd}</code>, then press Check again.`
      : `Sanctuary Deck sends the stream with FFmpeg, a free tool. Open <b>Terminal</b>, run <code>${installCmd}</code> (it needs Homebrew from brew.sh), then press Check again.`;
  } else if (cur.id === "where") {
    text.textContent = "Choose where the stream goes. For another server, type its address: it starts with rtmp:// or rtmps://.";
  } else if (cur.id === "key") {
    const help = KEY_HELP[s.service];
    text.textContent = help.text;
    if (help.link) {
      link.hidden = false;
      link.textContent = help.link.label;
      link.dataset.url = help.link.url;
    }
  } else {
    text.textContent = s.audio
      ? "All set. Press Start Stream to go live, or use the Stream button in the toolbar."
      : "All set. Optional: choose the Sound input the sound desk feeds; without one the stream is silent. Then press Start Stream.";
  }
  const field = STEP_FIELD[cur.id];
  if (field && !(cur.optional && s.audio)) $(field).closest(".in-field")?.classList.add("sg-focus");
}

function save(): void {
  saveStream(s);
  void emit(STREAM_EVENT);
}

function render(): void {
  $<HTMLSelectElement>("st-service").innerHTML = SERVICES.map((x) => opt(x.id, x.name, x.id === s.service)).join("");
  const server = $<HTMLInputElement>("st-server");
  if (document.activeElement !== server) server.value = s.server;
  const key = $<HTMLInputElement>("st-key");
  if (document.activeElement !== key) key.value = s.key;
  // Any output that shows slides lends its layers; stage displays can't be streamed.
  const outs = loadOutputs().filter((o) => o.view === "show");
  const sources = [opt("all", "All layers", s.source === "all"), ...outs.map((o) => opt(o.id, `Same as “${o.name}”`, o.id === s.source))];
  if (s.source !== "all" && !outs.some((o) => o.id === s.source)) sources.unshift(opt(s.source, "(removed output) · all layers", true));
  $<HTMLSelectElement>("st-source").innerHTML = sources.join("");
  $<HTMLSelectElement>("st-size").innerHTML = STREAM_SIZES.map((x) => opt(x.id, x.name, x.id === s.size)).join("");
  const br = $<HTMLInputElement>("st-bitrate");
  if (document.activeElement !== br) br.value = String(s.bitrate);
  const audio = [opt("", "No sound", !s.audio), ...inputs.map((i) => opt(i.name, i.isDefault ? `${i.name} (system default)` : i.name, i.name === s.audio))];
  if (s.audio && !inputs.some((i) => i.name === s.audio)) audio.push(opt(s.audio, `${s.audio} (not connected)`, true));
  $<HTMLSelectElement>("st-audio").innerHTML = audio.join("");
  const ff = $<HTMLInputElement>("st-ffmpeg");
  if (document.activeElement !== ff) ff.value = s.ffmpegPath;
  renderGuide();
}

async function checkFfmpeg(): Promise<void> {
  const note = $("st-ffmpeg-note");
  try {
    const st = await invoke<{ ffmpeg: string | null }>("stream_status", { ffmpegPath: s.ffmpegPath || null });
    note.textContent = st.ffmpeg ? `Using ${st.ffmpeg}.` : `FFmpeg isn't installed. Install it with “${installCmd}” in a terminal, or set its path above.`;
    note.classList.toggle("err", !st.ffmpeg);
    ffmpegFound = !!st.ffmpeg;
  } catch {
    note.textContent = "";
  }
  renderGuide();
}

/** A button that needed these settings sent the user here: show the guide and put them on the step to do. */
async function onSetup(): Promise<void> {
  guided = true;
  s = loadStream();
  render();
  await checkFfmpeg();
  focusStep();
}

/** Puts the cursor in the field of the step to do (when FFmpeg isn't the step). */
function focusStep(): void {
  const field = STEP_FIELD[currentStep(steps()).id];
  if (field && ffmpegFound !== false) $(field).focus();
}

async function refreshInputs(): Promise<void> {
  try {
    inputs = await invoke<{ name: string; isDefault: boolean }[]>("audio_inputs");
  } catch (err) {
    console.error("audio inputs", err);
    inputs = [];
  }
  render();
}

/** Wires Preferences ▸ Streaming. Called once from prefs.ts. */
export function initStreamingEditor(): void {
  $<HTMLSelectElement>("st-service").addEventListener("change", (e) => {
    const id = (e.target as HTMLSelectElement).value as StreamService;
    s.service = id;
    // A known service fills in its server; Other keeps whatever was typed.
    const known = SERVICES.find((x) => x.id === id)?.server;
    if (known) s.server = known;
    save();
    render();
  });
  for (const [id, field] of [
    ["st-server", "server"],
    ["st-key", "key"],
    ["st-ffmpeg", "ffmpegPath"],
  ] as const) {
    $<HTMLInputElement>(id).addEventListener("input", (e) => {
      s[field] = (e.target as HTMLInputElement).value.trim();
      if (field === "server") s.service = SERVICES.find((x) => x.server && x.server === s.server)?.id ?? "custom";
      save();
      if (field === "server") $<HTMLSelectElement>("st-service").value = s.service;
      renderGuide();
    });
  }
  $<HTMLInputElement>("st-ffmpeg").addEventListener("change", () => void checkFfmpeg());
  $("st-key-show").addEventListener("click", () => {
    const key = $<HTMLInputElement>("st-key");
    const show = key.type === "password";
    key.type = show ? "text" : "password";
    $("st-key-show").textContent = show ? "Hide" : "Show";
    $("st-key-show").setAttribute("aria-pressed", String(show));
  });
  $<HTMLSelectElement>("st-source").addEventListener("change", (e) => {
    s.source = (e.target as HTMLSelectElement).value;
    save();
  });
  $<HTMLSelectElement>("st-size").addEventListener("change", (e) => {
    s.size = (e.target as HTMLSelectElement).value;
    // A sensible bitrate for the size, which can still be changed.
    s.bitrate = STREAM_SIZES.find((x) => x.id === s.size)?.bitrate ?? s.bitrate;
    save();
    render();
  });
  $<HTMLInputElement>("st-bitrate").addEventListener("change", (e) => {
    const n = Math.round(Number((e.target as HTMLInputElement).value));
    s.bitrate = Number.isFinite(n) ? Math.min(20000, Math.max(500, n)) : s.bitrate;
    save();
    render();
  });
  $<HTMLSelectElement>("st-audio").addEventListener("change", (e) => {
    s.audio = (e.target as HTMLSelectElement).value;
    save();
    renderGuide();
  });
  // The setup guide's buttons.
  $("st-guide-link").addEventListener("click", (e) => {
    const url = (e.currentTarget as HTMLElement).dataset.url;
    if (url) void openUrl(url).catch((err: unknown) => console.error("open link", err));
  });
  $("st-guide-copy").addEventListener("click", (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    void navigator.clipboard
      .writeText(installCmd)
      .then(() => {
        b.textContent = "Copied";
        window.setTimeout(() => (b.textContent = "Copy command"), 1500);
      })
      .catch(() => (b.textContent = installCmd));
  });
  $("st-guide-recheck").addEventListener("click", () => void checkFfmpeg().then(focusStep));
  $("st-go").addEventListener("click", () => {
    guided = false;
    renderGuide();
    void emit(STREAM_GO_EVENT);
  });
  window.addEventListener("prefs-setup", (e) => {
    if ((e as CustomEvent<string>).detail === "streaming") void onSetup();
  });
  // Back from installing FFmpeg in a terminal: look again.
  window.addEventListener("focus", () => {
    if (!$("pane-streaming").hidden && ffmpegFound === false) void checkFfmpeg();
  });
  // The outputs list changed (an output renamed or removed).
  void listen(OUTPUTS_EVENT, render);
  // Devices and FFmpeg are looked up when the pane is shown.
  const pane = $("pane-streaming");
  new MutationObserver(() => {
    if (pane.hidden) return;
    s = loadStream();
    render();
    void refreshInputs();
    void checkFfmpeg();
  }).observe(pane, { attributes: true, attributeFilter: ["hidden"] });
  render();
  if (!pane.hidden) {
    void refreshInputs();
    void checkFfmpeg();
  }
}
