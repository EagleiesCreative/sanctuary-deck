// Preferences ▸ Audio: the output (device, volume, delay, a test sound) and the audio inputs
// (a live level, gain and delay for each). The output settings go to the backend's audio engine
// at once (src-tauri/src/audio.rs); the input settings apply to the live stream's sound
// (operator/stream.ts). Everything is kept on this computer.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  clampDelay,
  clampGain,
  inputSettings,
  loadAudioInputs,
  loadAudioOutput,
  meterPercent,
  outputArgs,
  saveAudioInputs,
  saveAudioOutput,
  type AudioOutputSettings,
} from "./shared/audio-settings";
import { loadStream } from "./shared/stream";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const isWindows = navigator.userAgent.includes("Windows");

interface DeviceInfo {
  name: string;
  isDefault: boolean;
}

// ---------------------------------------------------------------- output

const DEVICE_KEY = "stagecast.audio.device";
let out: AudioOutputSettings = loadAudioOutput();

function applyOutput(): void {
  saveAudioOutput(out);
  void invoke("audio_set_output", outputArgs(out)).catch((err: unknown) => console.error("audio output", err));
}

function renderOutput(): void {
  const vol = $<HTMLInputElement>("au-volume");
  vol.value = String(out.volume);
  $("au-volume-out").textContent = `${out.volume}%`;
  const delay = $<HTMLInputElement>("au-delay");
  if (document.activeElement !== delay) delay.value = String(out.delayMs);
}

async function refreshDevices(): Promise<void> {
  const sel = $<HTMLSelectElement>("audio-device");
  let saved = "";
  try {
    saved = localStorage.getItem(DEVICE_KEY) ?? "";
  } catch {
    /* default */
  }
  try {
    const list = await invoke<DeviceInfo[]>("audio_devices");
    sel.replaceChildren(new Option("System default", ""), ...list.map((d) => new Option(d.isDefault ? `${d.name} (current default)` : d.name, d.name)));
    if (saved && !list.some((d) => d.name === saved)) sel.add(new Option(`${saved} (not connected)`, saved));
    sel.value = saved;
    const st = await invoke<{ deviceNote: string | null }>("audio_status");
    $("audio-note").textContent = st.deviceNote ?? "";
  } catch (err) {
    $("audio-note").textContent = `Audio devices could not be listed: ${String(err)}`;
  }
}

// ---------------------------------------------------------------- inputs

let inputs: DeviceInfo[] = [];

function renderInputs(): void {
  const host = $("au-inputs");
  if (!inputs.length) {
    host.innerHTML = `<div class="au-empty">No audio inputs found. Connect an audio interface or microphone, then press Refresh.</div>`;
    return;
  }
  const streamInput = loadStream().audio;
  const all = loadAudioInputs();
  host.innerHTML = inputs
    .map((d) => {
      const s = all[d.name] ?? inputSettings(d.name);
      const tags = [d.isDefault ? `<span class="au-tag">Default</span>` : "", d.name === streamInput ? `<span class="au-tag on">Stream</span>` : ""].join("");
      const n = esc(d.name);
      return `<div class="au-row" data-name="${n}">
        <span class="au-name" title="${n}"><span class="au-label">${n}</span>${tags}</span>
        <span class="au-meter" aria-hidden="true"><i></i></span>
        <span class="au-num"><input type="number" data-f="gain" min="-30" max="30" step="0.5" value="${s.gainDb}" aria-label="${n} gain" /><span class="faint">dB</span></span>
        <span class="au-num"><input type="number" data-f="delay" min="0" max="2000" step="10" value="${s.delayMs}" aria-label="${n} delay" /><span class="faint">ms</span></span>
      </div>`;
    })
    .join("");
}

async function refreshInputs(): Promise<void> {
  try {
    inputs = await invoke<DeviceInfo[]>("audio_inputs");
  } catch (err) {
    console.error("audio inputs", err);
    inputs = [];
  }
  renderInputs();
}

// ---- level meters (only while the pane is showing)

interface Meter {
  name: string;
  stream: MediaStream;
  analyser: AnalyserNode;
  buf: Float32Array<ArrayBuffer>;
  level: number;
}
let meters: Meter[] = [];
let ctx: AudioContext | null = null;
let raf = 0;
/** Bumped when meters stop, so a start still waiting on a device gives up. */
let generation = 0;

/** The browser's device for an input name (its label can carry extra words, e.g. "(Built-in)"). */
function matchDevice(name: string, devs: MediaDeviceInfo[]): MediaDeviceInfo | undefined {
  const n = name.toLowerCase();
  return (
    devs.find((d) => d.label.toLowerCase() === n) ??
    devs.find((d) => d.label.toLowerCase().startsWith(n) || n.startsWith(d.label.toLowerCase())) ??
    devs.find((d) => d.label.toLowerCase().includes(n))
  );
}

function stopMeters(): void {
  generation++;
  cancelAnimationFrame(raf);
  for (const m of meters) m.stream.getTracks().forEach((t) => t.stop());
  meters = [];
  void ctx?.close().catch(() => undefined);
  ctx = null;
  $("au-inputs")
    .querySelectorAll<HTMLElement>(".au-meter i")
    .forEach((i) => (i.style.width = "100%"));
}

async function startMeters(): Promise<void> {
  stopMeters();
  const gen = generation;
  const note = $("au-in-note");
  note.textContent = "";
  if (!inputs.length || !navigator.mediaDevices?.getUserMedia) return;
  try {
    // Device names are only readable once access is allowed.
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
    probe.getTracks().forEach((t) => t.stop());
  } catch {
    if (gen !== generation) return;
    note.textContent = isWindows
      ? "Levels need microphone access: turn it on for Sanctuary Deck in Settings ▸ Privacy & security ▸ Microphone."
      : "Levels need microphone access: allow Sanctuary Deck in System Settings ▸ Privacy & Security ▸ Microphone.";
    return;
  }
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications");
  if (gen !== generation) return;
  const audio = new AudioContext();
  ctx = audio;
  for (const inp of inputs) {
    const dev = matchDevice(inp.name, devs);
    if (!dev) continue;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: dev.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (gen !== generation) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      audio.createMediaStreamSource(stream).connect(analyser);
      meters.push({ name: inp.name, stream, analyser, buf: new Float32Array(analyser.fftSize), level: -90 });
    } catch (err) {
      console.error("input level", inp.name, err);
    }
  }
  if (!meters.length) note.textContent = "Levels couldn't be read from these inputs.";
  tick();
}

/** Draws each meter: the input's peak, with its gain, falling back smoothly. */
function tick(): void {
  const all = loadAudioInputs();
  for (const m of meters) {
    m.analyser.getFloatTimeDomainData(m.buf);
    let peak = 0;
    for (const v of m.buf) peak = Math.max(peak, Math.abs(v));
    const db = (peak > 0 ? 20 * Math.log10(peak) : -90) + (all[m.name]?.gainDb ?? 0);
    m.level = Math.max(db, m.level - 1.2);
    const row = $("au-inputs").querySelector<HTMLElement>(`.au-row[data-name="${CSS.escape(m.name)}"]`);
    const cover = row?.querySelector<HTMLElement>(".au-meter i");
    if (cover) cover.style.width = `${100 - meterPercent(m.level)}%`;
    row?.classList.toggle("clip", m.level >= -0.5);
  }
  raf = requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- wiring

/** Wires Preferences ▸ Audio. Called once from prefs.ts. */
export function initAudioEditor(): void {
  // Output
  $<HTMLSelectElement>("audio-device").addEventListener("change", async (e) => {
    const name = (e.target as HTMLSelectElement).value;
    try {
      localStorage.setItem(DEVICE_KEY, name);
    } catch {
      /* applies for this session */
    }
    try {
      const st = await invoke<{ deviceNote: string | null }>("audio_set_device", { name: name || null });
      $("audio-note").textContent = st.deviceNote ?? "";
    } catch (err) {
      $("audio-note").textContent = `Could not switch: ${String(err)}`;
    }
  });
  $("audio-refresh").addEventListener("click", () => {
    void refreshDevices();
    void refreshInputs().then(() => !$("pane-audio").hidden && void startMeters());
  });
  $<HTMLInputElement>("au-volume").addEventListener("input", (e) => {
    out.volume = Math.round(Number((e.target as HTMLInputElement).value));
    renderOutput();
    applyOutput();
  });
  $<HTMLInputElement>("au-delay").addEventListener("change", (e) => {
    out.delayMs = clampDelay((e.target as HTMLInputElement).value);
    (e.target as HTMLInputElement).value = String(out.delayMs);
    applyOutput();
  });
  $("au-test").addEventListener("click", () => void invoke("audio_test_tone").catch((err: unknown) => ($("audio-note").textContent = String(err))));

  // Inputs: gain and delay, saved as they change.
  $("au-inputs").addEventListener("change", (e) => {
    const field = e.target as HTMLInputElement;
    const name = field.closest<HTMLElement>(".au-row")?.dataset.name;
    if (!name || !field.dataset.f) return;
    const all = loadAudioInputs();
    const s = all[name] ?? inputSettings(name);
    if (field.dataset.f === "gain") s.gainDb = clampGain(field.value);
    else s.delayMs = clampDelay(field.value);
    field.value = String(field.dataset.f === "gain" ? s.gainDb : s.delayMs);
    all[name] = s;
    saveAudioInputs(all);
  });

  void listen<string>("audio-device-lost", () => void refreshDevices());
  navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    if ($("pane-audio").hidden) return;
    void refreshDevices();
    void refreshInputs().then(() => void startMeters());
  });

  // Devices are listed and meters run only while the pane shows.
  const pane = $("pane-audio");
  const shown = (): void => {
    out = loadAudioOutput();
    renderOutput();
    void refreshDevices();
    void refreshInputs().then(() => !pane.hidden && void startMeters());
  };
  new MutationObserver(() => (pane.hidden ? stopMeters() : shown())).observe(pane, { attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("pagehide", stopMeters);
  renderOutput();
  void refreshDevices();
  if (!pane.hidden) shown();
}
