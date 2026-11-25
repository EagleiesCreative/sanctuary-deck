import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import "./base.css";
import "./prefs.css";
import { hydrateIcons } from "./shared/icons";
import { cssFont, outputWindowed, rememberOutputAssign, savedWindowed, WINDOWED_STORAGE, KEY_COLOR_STORAGE, savedKeyColor, savedStageLayout, STAGE_LAYOUT_STORAGE, bindTransitionPicker } from "./shared/render";
import { DEFAULT_THEME, STAGE_LAYOUTS, type MonitorInfo, type OutputInfo, type Role, type StageLayout, type Theme } from "./shared/types";

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};
const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]);

// ---------------------------------------------------------------- panes

function showPane(name: string): void {
  if (!document.getElementById(`pane-${name}`)) return;
  document.querySelectorAll<HTMLElement>("[data-pane]").forEach((b) => {
    const on = b.dataset.pane === name;
    b.setAttribute("aria-selected", String(on));
    $(`pane-${b.dataset.pane}`).hidden = !on;
  });
  if (name === "displays") void refreshOutputs();
}
document.querySelectorAll<HTMLElement>("[data-pane]").forEach((b) => b.addEventListener("click", () => showPane(b.dataset.pane!)));
void listen<string>("prefs-tab", (e) => showPane(e.payload));

// ---------------------------------------------------------------- text defaults

const THEME_KEY = "stagecast.theme";
const LIBRARY_KEY = "stagecast.v1";

/** The default theme lives under its own key so this window never overwrites the operator's library. */
function loadTheme(): Theme {
  try {
    const own = localStorage.getItem(THEME_KEY);
    if (own) return { ...DEFAULT_THEME, ...(JSON.parse(own) as Partial<Theme>) };
    const lib = localStorage.getItem(LIBRARY_KEY);
    if (lib) {
      const theme = (JSON.parse(lib) as { theme?: Partial<Theme> }).theme;
      if (theme) return { ...DEFAULT_THEME, ...theme };
    }
  } catch {
    /* fall through to defaults */
  }
  return { ...DEFAULT_THEME };
}

let theme = loadTheme();
const sample = $("sample-text");

function renderTheme(): void {
  sample.style.fontFamily = theme.font;
  sample.style.color = theme.color;
  sample.style.textAlign = theme.align;
  sample.style.fontWeight = theme.bold ? "700" : "400";
  sample.style.fontStyle = theme.italic ? "italic" : "normal";
  sample.style.textTransform = theme.upper ? "uppercase" : "none";
  sample.style.textShadow = theme.shadow ? "0 1px 6px rgba(0,0,0,.85)" : "none";
  sample.style.fontSize = `${((theme.size / DEFAULT_THEME.size) * 6).toFixed(2)}cqw`;
  const pressed = (id: string, on: boolean) => $(id).setAttribute("aria-pressed", String(on));
  pressed("th-bold", theme.bold);
  pressed("th-italic", theme.italic);
  pressed("th-upper", theme.upper);
  document.querySelectorAll<HTMLElement>("[data-align]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.align === theme.align)));
}

function changeTheme(patch: Partial<Theme>): void {
  theme = { ...theme, ...patch };
  try {
    localStorage.setItem(THEME_KEY, JSON.stringify(theme));
  } catch {
    /* storage unavailable: the live update below still works for this session */
  }
  void emit("theme-changed", theme);
  renderTheme();
}

// Every font installed on this computer, each shown in its own face (as in the editor's picker).
const font = $<HTMLSelectElement>("th-font");
const firstFamily = (f: string): string => f.split(",")[0].trim().replace(/^["']|["']$/g, "");
function fillFonts(names: string[]): void {
  const current = firstFamily(theme.font);
  const list = names.includes(current) || !current ? names : [current, ...names];
  font.replaceChildren(
    ...list.map((n) => {
      const o = new Option(n, n === current ? theme.font : n);
      o.style.fontFamily = cssFont(n);
      return o;
    }),
  );
  font.value = theme.font;
}
fillFonts([]);
void invoke<string[]>("list_fonts")
  .then((names) => Array.isArray(names) && names.length && fillFonts(names))
  .catch(() => undefined);
$<HTMLInputElement>("th-size").value = String(theme.size);
$<HTMLInputElement>("th-color").value = theme.color;
$<HTMLInputElement>("th-shadow").checked = theme.shadow;

font.addEventListener("input", () => changeTheme({ font: font.value }));
$<HTMLInputElement>("th-size").addEventListener("input", (e) => changeTheme({ size: Number((e.target as HTMLInputElement).value) }));
$<HTMLInputElement>("th-color").addEventListener("input", (e) => changeTheme({ color: (e.target as HTMLInputElement).value }));
$<HTMLInputElement>("th-shadow").addEventListener("change", (e) => changeTheme({ shadow: (e.target as HTMLInputElement).checked }));
$("th-bold").addEventListener("click", () => changeTheme({ bold: !theme.bold }));
$("th-italic").addEventListener("click", () => changeTheme({ italic: !theme.italic }));
$("th-upper").addEventListener("click", () => changeTheme({ upper: !theme.upper }));
document.querySelectorAll<HTMLElement>("[data-align]").forEach((b) =>
  b.addEventListener("click", () => changeTheme({ align: b.dataset.align as Theme["align"] })),
);

// ---------------------------------------------------------------- displays

let monitors: MonitorInfo[] = [];
let outputs: OutputInfo[] = [];

const isWindowed = (m: MonitorInfo): boolean => outputWindowed(m, monitors.length);
function setWindowed(m: number, on: boolean): void {
  try {
    localStorage.setItem(WINDOWED_STORAGE, JSON.stringify({ ...savedWindowed(), [String(m)]: on }));
  } catch {
    /* ignore */
  }
}
const prettyDisplay = (m: MonitorInfo): string => m.name.replace(/^\\\\\.\\DISPLAY(\d+)$/i, "Display $1");

function renderOutputs(): void {
  const host = $("outputs");
  if (!monitors.length) {
    host.innerHTML = `<div class="empty">No displays found.</div>`;
    return;
  }
  host.innerHTML = monitors
    .map((m) => {
      const out = outputs.find((o) => o.monitor_index === m.index);
      const role = out?.role ?? "off";
      const opt = (v: string, label: string) => `<option value="${v}"${role === v ? " selected" : ""}>${label}</option>`;
      return `<div class="output${out ? " on" : ""}">
        <div class="name">${esc(prettyDisplay(m))}${m.primary ? " (main)" : ""}</div>
        <div class="meta">${m.width}×${m.height}</div>
        <select data-m="${m.index}" aria-label="Output for ${esc(prettyDisplay(m))}">
          ${opt("off", "Off")}${opt("audience", "Audience")}${opt("stage", "Stage")}${opt("stream", "Stream")}${opt("key", "Key (black)")}${opt("chroma", "Key (colour)")}
        </select>
        <label class="check"><input type="checkbox" data-w="${m.index}"${isWindowed(m) ? " checked" : ""} /> Windowed</label>
      </div>`;
    })
    .join("");
}

async function refreshOutputs(): Promise<void> {
  try {
    monitors = await invoke<MonitorInfo[]>("list_monitors");
    outputs = await invoke<OutputInfo[]>("list_outputs");
  } catch (err) {
    console.error("could not query displays", err);
  }
  renderOutputs();
}

async function setOutput(monitorIndex: number, role: Role | "off"): Promise<void> {
  try {
    if (role === "off") await invoke("close_output", { monitorIndex });
    else {
      const mon = monitors.find((m) => m.index === monitorIndex);
      rememberOutputAssign(role, monitorIndex);
      await invoke("open_output", { monitorIndex, role, fullscreen: mon ? !isWindowed(mon) : false });
    }
  } catch (err) {
    console.error("output change failed", err);
    window.alert(`Could not change output: ${String(err)}`);
  }
  window.setTimeout(async () => {
    await refreshOutputs();
    void emit("outputs-changed");
  }, 250);
}

$("outputs").addEventListener("change", (e) => {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  if (el instanceof HTMLSelectElement && el.dataset.m) void setOutput(Number(el.dataset.m), el.value as Role | "off");
  else if (el instanceof HTMLInputElement && el.dataset.w) {
    const m = Number(el.dataset.w);
    setWindowed(m, el.checked);
    const out = outputs.find((o) => o.monitor_index === m);
    if (out) void setOutput(m, out.role); // reopen so the new window mode takes effect
  }
});
$("btn-refresh-outputs").addEventListener("click", () => void refreshOutputs());
$("btn-close-outputs").addEventListener("click", async () => {
  await invoke("close_all_outputs");
  window.setTimeout(async () => {
    await refreshOutputs();
    void emit("outputs-changed");
  }, 250);
});
window.addEventListener("focus", () => void refreshOutputs());

// ---------------------------------------------------------------- key colour

const keyPreset = $<HTMLSelectElement>("key-preset");
const keyColor = $<HTMLInputElement>("key-color");

function showKeyColor(color: string): void {
  keyColor.value = color;
  const preset = [...keyPreset.options].find((o) => o.value.toLowerCase() === color.toLowerCase());
  keyPreset.value = preset ? preset.value : "custom";
}

/** Saves the key colour and tells open outputs, which repaint at once. */
function setKeyColor(color: string): void {
  try {
    localStorage.setItem(KEY_COLOR_STORAGE, color);
  } catch {
    /* applies to open outputs for this session */
  }
  showKeyColor(color);
  void emit("key-color", color);
}

keyPreset.addEventListener("change", () => {
  if (keyPreset.value === "custom") keyColor.click();
  else setKeyColor(keyPreset.value);
});
keyColor.addEventListener("input", () => setKeyColor(keyColor.value));

// ---------------------------------------------------------------- stage layout

const stageLayout = $<HTMLSelectElement>("stage-layout");
for (const l of STAGE_LAYOUTS) stageLayout.add(new Option(l.name, l.id));
stageLayout.value = savedStageLayout();
stageLayout.addEventListener("change", () => {
  const layout = stageLayout.value as StageLayout;
  try {
    localStorage.setItem(STAGE_LAYOUT_STORAGE, layout);
  } catch {
    /* applies to open outputs for this session */
  }
  void emit("stage-layout", layout);
});

// ---------------------------------------------------------------- transitions

// The operator reads this on every change it sends, so there's nothing to announce.
bindTransitionPicker($<HTMLSelectElement>("transition"), $<HTMLInputElement>("transition-secs"));

// ---------------------------------------------------------------- shared library folder

// The folder is chosen per computer; the operator window opens it (src/operator/sync.ts).
const SHARED_FOLDER = "stagecast.shared.folder";

function showFolder(): void {
  let path = "";
  try {
    path = localStorage.getItem(SHARED_FOLDER) ?? "";
  } catch {
    /* not shared */
  }
  $("lib-folder").textContent = path || "Not shared — this computer only";
  $("lib-folder").classList.toggle("faint", !path);
  $("lib-folder").title = path;
  $("lib-stop").hidden = !path;
  $("lib-choose").textContent = path ? "Change…" : "Choose…";
}

function setFolder(path: string): void {
  try {
    if (path) localStorage.setItem(SHARED_FOLDER, path);
    else localStorage.removeItem(SHARED_FOLDER);
  } catch {
    /* the operator still gets the event below */
  }
  showFolder();
  void emit("shared-folder-changed", path);
}

$("lib-choose").addEventListener("click", async () => {
  const picked = await openDialog({ directory: true, title: "Choose the shared library folder" });
  if (typeof picked === "string" && picked) setFolder(picked);
});
$("lib-stop").addEventListener("click", () => setFolder(""));
showFolder();

// The team media folder (src/operator/media-folder.ts does the copying).
const MEDIA_FOLDER = "stagecast.media.folder";

function showMediaFolder(): void {
  let path = "";
  try {
    path = localStorage.getItem(MEDIA_FOLDER) ?? "";
  } catch {
    /* none */
  }
  $("media-folder").textContent = path || "None — media stays where it is";
  $("media-folder").classList.toggle("faint", !path);
  $("media-folder").title = path;
  $("media-clear").hidden = !path;
  $("media-gather").hidden = !path;
  $("media-choose").textContent = path ? "Change…" : "Choose…";
}

function setMediaFolder(path: string): void {
  try {
    if (path) localStorage.setItem(MEDIA_FOLDER, path);
    else localStorage.removeItem(MEDIA_FOLDER);
  } catch {
    /* the operator still gets the event below */
  }
  showMediaFolder();
  void emit("media-folder-changed", path);
}

$("media-choose").addEventListener("click", async () => {
  const picked = await openDialog({ directory: true, title: "Choose the team media folder" });
  if (typeof picked === "string" && picked) setMediaFolder(picked);
});
$("media-clear").addEventListener("click", () => setMediaFolder(""));
$("media-gather").addEventListener("click", () => void emit("media-gather"));
showMediaFolder();

// ---------------------------------------------------------------- audio output device

const AUDIO_DEVICE = "stagecast.audio.device";
const audioDevice = $<HTMLSelectElement>("audio-device");

interface AudioDeviceInfo {
  name: string;
  isDefault: boolean;
}

async function refreshAudioDevices(): Promise<void> {
  let saved = "";
  try {
    saved = localStorage.getItem(AUDIO_DEVICE) ?? "";
  } catch {
    /* default */
  }
  try {
    const list = await invoke<AudioDeviceInfo[]>("audio_devices");
    audioDevice.replaceChildren(new Option("System default", ""), ...list.map((d) => new Option(d.isDefault ? `${d.name} (current default)` : d.name, d.name)));
    if (saved && !list.some((d) => d.name === saved)) audioDevice.add(new Option(`${saved} (not connected)`, saved));
    audioDevice.value = saved;
    const st = await invoke<{ deviceNote: string | null }>("audio_status");
    $("audio-note").textContent = st.deviceNote ?? "";
  } catch (err) {
    $("audio-note").textContent = `Audio devices could not be listed: ${String(err)}`;
  }
}

audioDevice.addEventListener("change", async () => {
  const name = audioDevice.value;
  try {
    localStorage.setItem(AUDIO_DEVICE, name);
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
$("audio-refresh").addEventListener("click", () => void refreshAudioDevices());
void listen<string>("audio-device-lost", () => void refreshAudioDevices());
void refreshAudioDevices();

// ---------------------------------------------------------------- phone remote

interface RemoteInfo {
  url: string;
  pin: string;
  qrSvg: string;
  clients: number;
  otherUrls: string[];
}
const RM_ON = "stagecast.remote.on";
const RM_PIN = "stagecast.remote.pin";
const rmOn = $<HTMLInputElement>("rm-on");

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* setting lasts for this session only */
  }
}

function showClients(n: number): void {
  $("rm-clients").textContent = n === 0 ? "No phone connected." : n === 1 ? "1 phone connected." : `${n} phones connected.`;
}

function renderRemote(info: RemoteInfo | null, error = ""): void {
  rmOn.checked = !!info;
  $("rm-box").hidden = !info;
  $("rm-err").hidden = !error;
  $("rm-err").textContent = error;
  if (!info) return;
  // The SVG is generated by Stagecast itself (not user content); still only accept an SVG document.
  const svg = info.qrSvg.trimStart();
  $("rm-qr").innerHTML = svg.startsWith("<svg") || svg.startsWith("<?xml") ? svg : "";
  $("rm-url").textContent = info.url;
  $("rm-pin").textContent = info.pin;
  showClients(info.clients);
  $("rm-other").hidden = !info.otherUrls.length;
  $("rm-other").textContent = info.otherUrls.length ? `If the phone can't connect, try: ${info.otherUrls.join("  ·  ")}` : "";
}

async function startRemote(pin: string | null): Promise<void> {
  try {
    const info = await invoke<RemoteInfo>("remote_start", { pin });
    store(RM_ON, "1");
    store(RM_PIN, info.pin);
    renderRemote(info);
  } catch (err) {
    renderRemote(null, `Could not start the phone remote: ${String(err)}`);
  }
}

rmOn.addEventListener("change", () => {
  if (rmOn.checked) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(RM_PIN);
    } catch {
      /* a new PIN is chosen */
    }
    void startRemote(saved);
  } else {
    store(RM_ON, "0");
    void invoke("remote_stop").then(() => renderRemote(null));
  }
});
$("rm-new-pin").addEventListener("click", () => void startRemote(null));
void listen<number>("remote-clients", (e) => showClients(e.payload));
void invoke<RemoteInfo | null>("remote_status").then((info) => renderRemote(info));

// ---------------------------------------------------------------- NDI

interface NdiStatus {
  available: boolean;
  error: string | null;
  running: boolean;
  connections: number;
}
const NDI_ON = "stagecast.ndi.on";
const ndiOn = $<HTMLInputElement>("ndi-on");
const ndiStatusEl = $("ndi-status");

function renderNdi(st: NdiStatus | null, error = ""): void {
  ndiStatusEl.classList.toggle("ndi-err", !!error || (!!st && !st.available));
  if (error) {
    ndiStatusEl.textContent = error;
    return;
  }
  if (!st) return;
  ndiOn.disabled = !st.available;
  ndiOn.checked = st.running;
  if (!st.available) {
    ndiStatusEl.textContent = "NDI Tools not found. Install NDI Tools (ndi.video/tools), then reopen Stagecast.";
  } else if (!st.running) {
    ndiStatusEl.textContent = "Off.";
  } else {
    const n = st.connections;
    ndiStatusEl.textContent = `Sending · ${n === 0 ? "no receivers yet" : n === 1 ? "1 receiver" : `${n} receivers`}`;
  }
}

async function refreshNdi(): Promise<void> {
  try {
    renderNdi(await invoke<NdiStatus>("ndi_status"));
  } catch (err) {
    renderNdi(null, `Could not check NDI: ${String(err)}`);
  }
}

ndiOn.addEventListener("change", () => {
  const on = ndiOn.checked;
  ndiOn.disabled = true;
  void (async () => {
    try {
      if (on) {
        renderNdi(await invoke<NdiStatus>("ndi_start"));
      } else {
        await invoke("ndi_stop");
        await refreshNdi();
      }
      store(NDI_ON, on ? "1" : "0");
      await emit("ndi-changed", on);
    } catch (err) {
      ndiOn.checked = false;
      renderNdi(null, `Could not start NDI: ${String(err)}`);
    } finally {
      ndiOn.disabled = false;
    }
  })();
});
// The receiver count changes as vMix connects; refresh it while the Displays pane is open.
window.setInterval(() => {
  if (!$("pane-displays").hidden) void refreshNdi();
}, 2000);
void refreshNdi();

// ---------------------------------------------------------------- boot

hydrateIcons();
renderTheme();
showKeyColor(savedKeyColor());
showPane(new URLSearchParams(window.location.search).get("tab") ?? "general");
