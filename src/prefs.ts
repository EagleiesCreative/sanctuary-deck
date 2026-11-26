import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import "./base.css";
import "./prefs.css";
import { initOutputsEditor } from "./prefs-outputs";
import { initInputsEditor } from "./prefs-inputs";
import { initStreamingEditor } from "./prefs-streaming";
import { initAudioEditor } from "./prefs-audio";
import { hydrateIcons } from "./shared/icons";
import { cssFont, noBrowserMenu, KEY_COLOR_STORAGE, savedKeyColor, bindTransitionPicker } from "./shared/render";
import { DEFAULT_THEME, type Theme } from "./shared/types";

noBrowserMenu();

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

// ---------------------------------------------------------------- panes

/**
 * Shows a pane. "streaming:setup" also asks the pane to walk the user through what's missing
 * (a button that needs settings sent them here); the pane hears it as a "prefs-setup" event.
 */
function showPane(tab: string): void {
  const [name, hint] = tab.split(":");
  if (!document.getElementById(`pane-${name}`)) return;
  document.querySelectorAll<HTMLElement>("[data-pane]").forEach((b) => {
    const on = b.dataset.pane === name;
    b.setAttribute("aria-selected", String(on));
    $(`pane-${b.dataset.pane}`).hidden = !on;
  });
  if (hint === "setup") window.dispatchEvent(new CustomEvent("prefs-setup", { detail: name }));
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

// The outputs list: screens and NDI sources, each with its own resolution and layers.
initOutputsEditor();
initInputsEditor();
initStreamingEditor();
initAudioEditor();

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
// Sent here by "copy media" with no media folder yet: point at Choose.
window.addEventListener("prefs-setup", (e) => {
  if ((e as CustomEvent<string>).detail !== "library") return;
  const row = $("media-choose").closest(".key-row");
  row?.classList.add("sg-focus");
  $("media-choose").focus();
  $("media-choose").addEventListener("click", () => row?.classList.remove("sg-focus"), { once: true });
});
$("media-gather").addEventListener("click", () => void emit("media-gather"));
showMediaFolder();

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

// ---------------------------------------------------------------- boot

hydrateIcons();
renderTheme();
showKeyColor(savedKeyColor());
showPane(new URLSearchParams(window.location.search).get("tab") ?? "general");
