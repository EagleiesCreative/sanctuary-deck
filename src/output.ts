import { emit, listen } from "@tauri-apps/api/event";
import { applyKeyColor, noBrowserMenu, createRenderer, EMPTY_FRAME, savedKeyColor, savedStageLayout, type Renderer } from "./shared/render";
import {
  loadOutputDiag,
  loadOutputs,
  OUTPUT_DIAG_EVENT,
  OUTPUT_DIAG_STORAGE,
  OUTPUTS_EVENT,
  OUTPUTS_STORAGE,
  saveOutputs,
  type OutputConfig,
  type OutputDiagnostics,
} from "./shared/outputs";
import type { Frame, Role, StageLayout } from "./shared/types";

noBrowserMenu();

// Key colour from Preferences ▸ Displays; changes apply live.
applyKeyColor(savedKeyColor());
void listen<string>("key-color", (e) => applyKeyColor(e.payload));

const params = new URLSearchParams(window.location.search);
const requested = params.get("role");
const ROLES: Role[] = ["audience", "stage", "stream", "key", "chroma"];
const role: Role = ROLES.includes(requested as Role) ? (requested as Role) : "audience";
/** This window's entry in the outputs list (Preferences ▸ Displays), when it was opened from one. */
const outId = params.get("out") ?? "";

const host = document.getElementById("out")!;
let config: OutputConfig | undefined;
let configKey = "";
let renderer: Renderer | undefined;
let last: Frame = EMPTY_FRAME;
let layout: StageLayout = savedStageLayout();
let diag: OutputDiagnostics = loadOutputDiag();
let diagEl: HTMLElement | undefined;

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function applyCalibration(): void {
  const b = config?.brightness ?? 100;
  const c = config?.contrast ?? 100;
  host.style.filter = b === 100 && c === 100 ? "" : `brightness(${b}%) contrast(${c}%)`;
}

function renderDiagnostics(): void {
  diagEl?.remove();
  diagEl = undefined;
  if (!diag.identify && diag.pattern === "off") return;
  const wrap = document.createElement("div");
  wrap.className = "sc-diag";
  const w = config?.width || window.innerWidth;
  const h = config?.height || window.innerHeight;
  const name = config?.name ?? role;
  const target = config?.monitorName || (config?.windowed ? "Windowed" : "Display");
  let patHtml = "";
  if (diag.pattern === "grid") {
    patHtml = `<div class="sc-pat-grid"><div class="sc-pat-safe"><span>${esc(name)} · ${w} × ${h}</span></div></div>`;
  } else if (diag.pattern === "bars") {
    patHtml = `<div class="sc-pat-bars"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>`;
  } else if (diag.pattern === "focus") {
    patHtml = `<div class="sc-pat-focus"><div class="sc-pat-ring"><div></div></div></div>`;
  }
  const idHtml = diag.identify
    ? `<div class="sc-ident"><div class="sc-ident-card"><b>${esc(name)}</b><span>${esc(target)} · ${w} × ${h}</span></div></div>`
    : "";
  wrap.innerHTML = patHtml + idHtml;
  host.appendChild(wrap);
  diagEl = wrap;
}

/**
 * Draws at the output's own resolution, scaled to fit the window (black bars if the shapes
 * differ). "Match display" fills the window as it is.
 */
function placeHost(): void {
  const w = config?.width ?? 0;
  const h = config?.height ?? 0;
  // Set one by one: the renderer keeps its own settings (the transition length) on this element too.
  const st = host.style;
  if (!w || !h) {
    for (const p of ["position", "left", "top", "width", "height", "transform", "transform-origin"]) st.removeProperty(p);
    return;
  }
  const scale = Math.min(window.innerWidth / w, window.innerHeight / h);
  Object.assign(st, { position: "absolute", left: "50%", top: "50%", width: `${w}px`, height: `${h}px`, transformOrigin: "center", transform: `translate(-50%,-50%) scale(${scale})` });
}

/** (Re)builds the renderer when this output's view, layers or backing changed. */
function build(): void {
  config = outId ? loadOutputs().find((o) => o.id === outId) : undefined;
  const screenColor = config?.screenColorOn && config.screenColor ? config.screenColor : undefined;
  const key = JSON.stringify(config ? [config.view, config.layers, config.behind, screenColor] : role);
  placeHost();
  applyCalibration();
  if (renderer && key === configKey) {
    renderDiagnostics();
    return;
  }
  configKey = key;
  renderer?.destroy();
  renderer = config
    ? createRenderer(
        host,
        config.view === "stage" ? "stage" : "audience",
        layout,
        config.view === "stage" ? undefined : { layers: config.layers, behind: config.behind, screenColor },
      )
    : createRenderer(host, role, layout);
  renderer.update(last);
  renderDiagnostics();
  document.title = config ? `Sanctuary Deck · ${config.name}` : "Sanctuary Deck Output";
}

build();
window.addEventListener("resize", () => {
  placeHost();
  if (diag.identify || diag.pattern !== "off") renderDiagnostics();
});
// Preferences changed the outputs list: apply this output's new settings at once.
void listen(OUTPUTS_EVENT, build);
void listen<OutputDiagnostics>(OUTPUT_DIAG_EVENT, (e) => {
  diag = e.payload ?? loadOutputDiag();
  renderDiagnostics();
});
window.addEventListener("storage", (e) => {
  if (e.key === OUTPUTS_STORAGE) build();
  if (e.key === OUTPUT_DIAG_STORAGE) {
    diag = loadOutputDiag();
    renderDiagnostics();
  }
});
// Stage layout from Preferences ▸ Displays; changes apply live.
void listen<StageLayout>("stage-layout", (e) => {
  layout = e.payload;
  renderer?.setLayout?.(e.payload);
});

void listen<Frame>("frame", (e) => {
  last = e.payload;
  renderer?.update(e.payload);
});
// Ask the operator window for the current frame now that we're listening.
void emit("output-ready", { role });

/**
 * Closed with Esc: the output is switched off, not reopened. (Closed with the window's own close
 * button, the operator notices the window has gone and switches it off; see operator/outputs.ts.)
 */
function switchOff(): void {
  if (!outId) return;
  saveOutputs(loadOutputs().map((o) => (o.id === outId ? { ...o, on: false } : o)));
  void emit(OUTPUTS_EVENT);
}

// Esc closes a windowed/fullscreen output as an escape hatch.
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  switchOff();
  window.close();
});
