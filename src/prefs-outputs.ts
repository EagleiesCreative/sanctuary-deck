// Preferences ▸ Displays: Screen Configuration.
// Left sidebar groups screens into Audience and Stage (each with a master switch, a + menu with
// proportional multi-monitor arrangement diagrams, and Identify Screens / Test Patterns tools).
// Right detail pane previews the selected screen on a dark stage canvas and edits Hardware,
// Alpha Key, and Color settings inside an inset tabbed inspector. What each screen shows (its
// layers, or the stage layout) is set in its own Layout window (layout.ts).
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { icon } from "./shared/icons";
import { savedKeyColor, savedStageLayout, STAGE_LAYOUT_STORAGE } from "./shared/render";
import {
  DEFAULT_FPS,
  FRAME_RATES,
  frameRateOf,
  isNetwork,
  loadOutputDiag,
  loadOutputs,
  MAX_SIZE,
  monitorArrangementRects,
  networkLabel,
  ndiSourceName,
  newOutput,
  normalizeOutput,
  OUTPUT_DIAG_EVENT,
  OUTPUT_DIAG_STORAGE,
  OUTPUTS_EVENT,
  OUTPUTS_STORAGE,
  outputSize,
  prettyDisplay,
  RESOLUTIONS,
  saveOutputDiag,
  saveOutputs,
  type NetworkDest,
  type OutputConfig,
  type OutputDiagnostics,
  type TestPattern,
} from "./shared/outputs";
import { STAGE_LAYOUTS, type MonitorInfo } from "./shared/types";

/** A network transport's state (ndi_status / omt_status). */
interface NdiStatus {
  available: boolean;
  error: string | null;
  running: boolean;
  connections: number;
  /** fps_in: new pictures a second from the operator window; draw_ms: time to draw one. */
  sources: { id: string; name: string; connections: number; fps_in?: number; draw_ms?: number }[];
}

type GroupId = "audience" | "stage";
type TabId = "hardware" | "alpha" | "color";

const GROUPS: { id: GroupId; name: string }[] = [
  { id: "audience", name: "Audience" },
  { id: "stage", name: "Stage" },
];

const PATTERN_LABELS: Record<TestPattern, string> = {
  off: "Test Patterns…",
  grid: "Pattern: Alignment Grid",
  bars: "Pattern: Color Bars",
  focus: "Pattern: Focus Crosshair",
};

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const displayLabel = (m: MonitorInfo): string =>
  m.primary && prettyDisplay(m) !== "Main display" ? `${prettyDisplay(m)} (main)` : prettyDisplay(m);
const groupOf = (o: OutputConfig): GroupId => (o.view === "stage" ? "stage" : "audience");

let list: OutputConfig[] = [];
let monitors: MonitorInfo[] = [];
let net: Record<NetworkDest, NdiStatus | null> = { ndi: null, omt: null };
let selected = "";
let tab: TabId = "hardware";
let menuFor: GroupId | null = null;
let outMenuOpen = false;
let patMenuOpen = false;
let diag: OutputDiagnostics = loadOutputDiag();
const customSize = new Set<string>();

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

function save(): void {
  saveOutputs(list);
  void emit(OUTPUTS_EVENT);
}

function saveDiag(next: Partial<OutputDiagnostics>): void {
  diag = { ...diag, ...next };
  saveOutputDiag(diag);
  void emit(OUTPUT_DIAG_EVENT, diag);
}

function monitorOf(o: OutputConfig): MonitorInfo | undefined {
  if (o.dest !== "display" || o.placeholder) return undefined;
  return (o.monitorName ? monitors.find((m) => m.name === o.monitorName) : undefined) ?? monitors.find((m) => m.index === o.monitor);
}

function sizeOf(o: OutputConfig): { w: number; h: number } | null {
  return outputSize(o, monitorOf(o));
}

function effectiveSize(o: OutputConfig): { w: number; h: number } {
  return sizeOf(o) ?? { w: 1920, h: 1080 };
}

function sizeText(o: OutputConfig): string {
  const s = sizeOf(o);
  return s ? `${s.w} × ${s.h}` : "Match display";
}

function whereText(o: OutputConfig): string {
  if (isNetwork(o)) return `${networkLabel(o)} · ${o.ndiName ?? o.name}`;
  if (o.placeholder) return o.name.startsWith("Placeholder") ? o.name : `Placeholder · ${o.name}`;
  const m = monitorOf(o);
  if (m) return displayLabel(m);
  if (o.windowed) return "Windowed screen";
  return o.monitorName
    ? `${prettyDisplay({ name: o.monitorName, index: o.monitor ?? 0, primary: false })} (disconnected)`
    : "Auto display";
}

function aspectShort(s: { w: number; h: number } | null): string {
  if (!s || !s.w || !s.h) return "16:9";
  const r = s.w / s.h;
  const known: [number, string][] = [
    [16 / 9, "16:9"],
    [9 / 16, "9:16"],
    [4 / 3, "4:3"],
    [16 / 10, "16:10"],
    [21 / 9, "21:9"],
    [1, "1:1"],
  ];
  return known.find(([v]) => Math.abs(v - r) < 0.015)?.[1] ?? `${s.w}:${s.h}`;
}

function aspectText(s: { w: number; h: number } | null): string {
  if (!s || !s.w || !s.h) return "—";
  return `${(s.w / s.h).toFixed(2)} (${aspectShort(s)})`;
}

const isCustom = (o: OutputConfig): boolean =>
  customSize.has(o.id) || !RESOLUTIONS.some((r) => r.w === o.width && r.h === o.height);

/** Renders a proportional multi-monitor arrangement diagram highlighting `activeIndex`. */
function renderArrangement(activeIndex: number, compact = false): string {
  const source = monitors.length
    ? monitors
    : [{ index: activeIndex >= 0 ? activeIndex : 0, name: "Display", width: 1920, height: 1080, x: 0, y: 0, scale: 1, primary: true }];
  const rects = monitorArrangementRects(source);
  return `<span class="cfg-arr${compact ? " compact" : ""}" aria-hidden="true">${rects
    .map(
      (r) =>
        `<i class="${r.index === activeIndex ? "on" : ""}" style="left:${r.left}%;top:${r.top}%;width:${r.width}%;height:${r.height}%"></i>`,
    )
    .join("")}</span>`;
}

// ------------------------------------------------------------ sidebar

function rowBadge(o: OutputConfig): string {
  if (isNetwork(o)) return `<span class="cfg-badge">${networkLabel(o)}</span>`;
  if (o.placeholder) return `<span class="cfg-badge">Placeholder</span>`;
  if (o.windowed) return `<span class="cfg-badge">Win</span>`;
  if (o.view === "show" && o.behind === "key") return `<span class="cfg-badge">Key</span>`;
  return "";
}

function row(o: OutputConfig): string {
  const cur = o.id === selected;
  const s = effectiveSize(o);
  const sub = sizeOf(o) ? `${s.w} × ${s.h}` : "1920 × 1080";
  const dot = o.placeholder
    ? ""
    : `<button type="button" class="cfg-dot${o.on ? " on" : ""}" data-on="${esc(o.id)}" aria-pressed="${o.on}" title="${o.on ? "Live — click to turn off" : "Off — click to go live"}" aria-label="${esc(`${o.name} ${o.on ? "on" : "off"}`)}"></button>`;
  return `<li class="cfg-item${cur ? " cur" : ""}">
    <button type="button" class="cfg-row" data-sel="${esc(o.id)}" aria-current="${cur}">
      <span class="cfg-row-top">
        <span class="cfg-row-name">${esc(o.name)}</span>
        ${rowBadge(o)}
      </span>
      <span class="cfg-row-sub">${esc(sub)}</span>
    </button>
    ${dot}
  </li>`;
}

function renderSide(): void {
  $("cfg-groups").innerHTML = GROUPS.map((g) => {
    const items = list.filter((o) => groupOf(o) === g.id);
    const toggleable = items.filter((o) => !o.placeholder);
    const anyOn = toggleable.some((o) => o.on);
    return `<section class="cfg-group" data-g="${g.id}">
      <header class="cfg-ghead">
        <label class="cfg-switch" title="Turn all ${g.name} outputs ${anyOn ? "off" : "on"}">
          <input type="checkbox" data-gon="${g.id}"${anyOn ? " checked" : ""}${toggleable.length ? "" : " disabled"} aria-label="All ${g.name} outputs" /><span></span>
        </label>
        <span class="cfg-gname">${g.name}</span>
        <button type="button" class="btn icon quiet cfg-add" data-add="${g.id}" title="Add ${g.name} screen" aria-label="Add ${g.name} screen" aria-haspopup="menu" aria-expanded="${menuFor === g.id}">${icon("plus", 15)}</button>
      </header>
      ${items.length ? `<ul class="cfg-items">${items.map(row).join("")}</ul>` : `<p class="cfg-none">No ${g.name.toLowerCase()} screens</p>`}
    </section>`;
  }).join("");

  // Sidebar footer state
  $<HTMLInputElement>("cfg-ident-on").checked = diag.identify;
  const patBtn = $("cfg-pat-btn");
  patBtn.textContent = PATTERN_LABELS[diag.pattern];
  patBtn.classList.toggle("active", diag.pattern !== "off");
  patBtn.setAttribute("aria-expanded", String(patMenuOpen));
  $("cfg-pat-menu").hidden = !patMenuOpen;
  $("cfg-pat-menu")
    .querySelectorAll<HTMLButtonElement>("[data-pat]")
    .forEach((b) => b.classList.toggle("cur", b.dataset.pat === diag.pattern));
  $("cfg-all-off").hidden = !list.some((o) => o.on);

  renderAddMenu();
}

// ------------------------------------------------------------ + menu & hardware device menu

function devicePickerHtml(mode: "add" | "assign", current?: OutputConfig, group: GroupId = "audience"): string {
  const used = new Set(
    list.filter((o) => o.dest === "display" && !o.placeholder && o.id !== current?.id).map((o) => monitorOf(o)?.index),
  );
  const sysRows = monitors.length
    ? monitors
        .map((m) => {
          const w = Math.round(m.width / m.scale);
          const h = Math.round(m.height / m.scale);
          const isCur = mode === "assign" && current?.dest === "display" && !current.placeholder && monitorOf(current)?.index === m.index;
          const act = mode === "add" ? `data-mact="m:${m.index}"` : `data-assign="m:${m.index}"`;
          return `<button type="button" role="menuitem" class="cfg-mitem cfg-mitem-disp${isCur ? " cur" : ""}" ${act}>
            ${renderArrangement(m.index, false)}
            <span class="cfg-mdisp-meta">
              <b>${esc(displayLabel(m))}</b>
              <small>(${w} × ${h})${used.has(m.index) ? " · in use" : ""}</small>
            </span>
          </button>`;
        })
        .join("")
    : `<div class="cfg-mnone">No physical displays detected</div>`;

  if (mode === "assign") {
    const isNdi = current?.dest === "ndi";
    const isOmt = current?.dest === "omt";
    const isWin = current?.dest === "display" && !current.placeholder && !!current.windowed;
    const isPh = !!current?.placeholder;
    return `<div class="cfg-mtitle">System</div>
      ${sysRows}
      <div class="cfg-msep"></div>
      <div class="cfg-mtitle">Network</div>
      <button type="button" role="menuitem" class="cfg-mitem${isNdi ? " cur" : ""}" data-assign="ndi">
        <span>NDI Network Stream</span><small>▸</small>
      </button>
      <button type="button" role="menuitem" class="cfg-mitem${isOmt ? " cur" : ""}" data-assign="omt">
        <span>OMT Network Stream</span><small>Open Media Transport ▸</small>
      </button>
      <div class="cfg-msep"></div>
      <div class="cfg-mtitle">Placeholder</div>
      <button type="button" role="menuitem" class="cfg-mitem${isWin ? " cur" : ""}" data-assign="win">
        <span>Windowed Test Screen</span><small>1280 × 720</small>
      </button>
      <button type="button" role="menuitem" class="cfg-mitem${isPh ? " cur" : ""}" data-assign="placeholder">
        <span>Placeholder (Unassigned)</span><small>1920 × 1080</small>
      </button>`;
  }

  const ndiItems =
    group === "stage"
      ? `<button type="button" role="menuitem" class="cfg-mitem" data-mact="ndi-stage"><span>New NDI Stage Feed</span><small>1080p ▸</small></button>`
      : `<button type="button" role="menuitem" class="cfg-mitem" data-mact="p:ndi-lyrics"><span>New NDI · Lyrics</span><small>1080p Alpha ▸</small></button>
         <button type="button" role="menuitem" class="cfg-mitem" data-mact="p:ndi-lower"><span>New NDI · Lower Third</span><small>1080p Alpha ▸</small></button>
         <button type="button" role="menuitem" class="cfg-mitem" data-mact="p:ndi-program"><span>New NDI · Full Picture</span><small>720p Video ▸</small></button>`;
  // OMT: one starting point; every NDI preset can also be switched to OMT afterwards.
  const omtItem =
    group === "stage"
      ? `<button type="button" role="menuitem" class="cfg-mitem" data-mact="omt-stage"><span>New OMT Stage Feed</span><small>1080p ▸</small></button>`
      : `<button type="button" role="menuitem" class="cfg-mitem" data-mact="omt-lyrics"><span>New OMT · Lyrics</span><small>1080p Alpha ▸</small></button>`;

  const keyItems =
    group === "audience"
      ? `<div class="cfg-msep"></div>
         <div class="cfg-mtitle">Hardware Key</div>
         <button type="button" role="menuitem" class="cfg-mitem" data-mact="p:key-colour"><span>Lyrics on Chroma Key</span><small>ATEM / Switcher</small></button>
         <button type="button" role="menuitem" class="cfg-mitem" data-mact="p:stream"><span>Lower Third on Chroma Key</span><small>Stream</small></button>`
      : "";

  return `<div class="cfg-mtitle">System</div>
    ${sysRows}
    <div class="cfg-msep"></div>
    <div class="cfg-mtitle">Network</div>
    ${ndiItems}
    ${omtItem}
    ${keyItems}
    <div class="cfg-msep"></div>
    <div class="cfg-mtitle">Placeholder</div>
    <button type="button" role="menuitem" class="cfg-mitem" data-mact="win"><span>Windowed Test Screen</span><small>1280 × 720</small></button>
    <button type="button" role="menuitem" class="cfg-mitem" data-mact="placeholder"><span>New Placeholder</span><small>1920 × 1080 ▸</small></button>`;
}

function renderAddMenu(): void {
  const menu = $("cfg-add-menu");
  if (!menuFor) {
    menu.hidden = true;
    menu.innerHTML = "";
    return;
  }
  menu.innerHTML = devicePickerHtml("add", undefined, menuFor);
  menu.hidden = false;
  const trigger = $("cfg-groups").querySelector<HTMLElement>(`[data-add="${menuFor}"]`);
  const sideRect = $("scfg").querySelector(".cfg-side")!.getBoundingClientRect();
  if (trigger) {
    const btnRect = trigger.getBoundingClientRect();
    const rawTop = btnRect.bottom - sideRect.top + 4;
    const maxTop = Math.max(8, sideRect.height - menu.offsetHeight - 8);
    menu.style.top = `${Math.min(rawTop, maxTop)}px`;
  }
}

/** A name not used yet: "Main Sanctuary", "Placeholder - 1", etc. */
function freshName(base: string, dash = false): string {
  const names = new Set(list.map((o) => o.name));
  if (!dash && !names.has(base)) return base;
  let n = dash ? 1 : 2;
  while (names.has(dash ? `${base} - ${n}` : `${base} ${n}`)) n++;
  return dash ? `${base} - ${n}` : `${base} ${n}`;
}

function addFromMenu(g: GroupId, act: string): void {
  const id = crypto.randomUUID();
  let o: OutputConfig;
  if (act === "placeholder") {
    o = newOutput("placeholder", id);
    o.view = g === "stage" ? "stage" : "show";
    o.name = freshName("Placeholder", true);
  } else if (act === "ndi-stage") {
    o = newOutput("ndi-program", id);
    o.view = "stage";
    o.width = 1920;
    o.height = 1080;
    o.name = freshName("NDI Stage");
    o.ndiName = ndiSourceName(freshName("Sanctuary Stage"));
  } else if (act === "omt-lyrics" || act === "omt-stage") {
    o = newOutput(act === "omt-stage" ? "ndi-program" : "ndi-lyrics", id);
    o.dest = "omt";
    if (act === "omt-stage") {
      o.view = "stage";
      o.width = 1920;
      o.height = 1080;
    }
    o.name = freshName(act === "omt-stage" ? "OMT Stage" : "OMT Lyrics");
    o.ndiName = ndiSourceName(freshName(act === "omt-stage" ? "Sanctuary Stage" : "Sanctuary Lyrics"));
  } else if (act.startsWith("p:")) {
    o = newOutput(act.slice(2), id);
    o.name = freshName(o.name);
    if (o.dest === "ndi") o.ndiName = ndiSourceName(freshName(o.ndiName ?? o.name));
  } else {
    o = newOutput(g === "stage" ? "stage" : "audience", id);
    o.name = freshName(g === "stage" ? "Stage Screen" : "Screen");
    if (act.startsWith("m:")) {
      const m = monitors.find((x) => `m:${x.index}` === act);
      o.monitor = m?.index ?? -1;
      o.monitorName = m?.name;
      if (m && g === "audience" && !list.some((x) => groupOf(x) === "audience" && x.dest === "display")) {
        o.name = freshName("Main Screen");
      }
    } else {
      o.windowed = true;
      o.width = 1280;
      o.height = 720;
    }
  }
  list.push(normalizeOutput(o));
  selected = id;
  menuFor = null;
  save();
  render();
  $("cfg-detail").querySelector<HTMLInputElement>(".cfg-name")?.select();
}

function assignDevice(o: OutputConfig, target: string): void {
  if (target === "ndi" || target === "omt") {
    o.dest = target;
    o.placeholder = undefined;
    o.windowed = undefined;
    if (!o.width || !o.height) {
      o.width = 1920;
      o.height = 1080;
    }
    o.ndiName = ndiSourceName(o.ndiName ?? o.name);
    return;
  }
  o.dest = "display";
  if (o.behind === "transparent") o.behind = "black";
  if (target === "placeholder") {
    o.placeholder = true;
    o.windowed = false;
    o.on = false;
    if (!o.width || !o.height) {
      o.width = 1920;
      o.height = 1080;
    }
    return;
  }
  o.placeholder = undefined;
  if (target === "win") {
    o.windowed = true;
    if (!o.width || !o.height) {
      o.width = 1280;
      o.height = 720;
    }
    return;
  }
  if (target.startsWith("m:")) {
    const m = monitors.find((x) => `m:${x.index}` === target);
    o.monitor = m?.index ?? -1;
    o.monitorName = m?.name;
    o.windowed = false;
  }
}

// ------------------------------------------------------------ detail & visual canvas

function deliveryValue(o: OutputConfig): string {
  if (isNetwork(o)) return o.dest;
  if (o.placeholder) return "placeholder";
  if (o.windowed) return "windowed";
  return "fullscreen";
}

function preview(o: OutputConfig): string {
  const s = effectiveSize(o);
  const b = o.brightness ?? 100;
  const c = o.contrast ?? 100;
  const filter = b === 100 && c === 100 ? "" : `filter:brightness(${b}%) contrast(${c}%);`;
  const customBg =
    o.behind === "black" && o.screenColorOn && o.screenColor
      ? `background:${esc(o.screenColor)};`
      : o.placeholder && o.behind === "black"
        ? `background:#3f4249;`
        : "";
  const style = `aspect-ratio:${s.w}/${s.h};--key:${savedKeyColor()};${customBg}${filter}`;

  const winBar =
    o.dest === "display" && o.windowed && !o.placeholder
      ? `<div class="pv-winbar"><i></i><i></i><span>Windowed · ${esc(o.name)}</span></div>`
      : "";

  let body = "";
  if (diag.pattern === "grid") {
    body = `<div class="pv-pat-grid"><div class="pv-pat-safe"><span>${esc(o.name)} · ${s.w} × ${s.h}</span></div></div>`;
  } else if (diag.pattern === "bars") {
    body = `<div class="pv-pat-bars"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>`;
  } else if (diag.pattern === "focus") {
    body = `<div class="pv-pat-focus"><div class="pv-pat-ring"><div></div></div></div>`;
  } else if (o.placeholder) {
    body = `<div class="pv-ph"><span>${esc(whereText(o))}</span></div>`;
  } else if (o.view === "stage") {
    const stg = savedStageLayout();
    body = `<span class="pv-top-label">${esc(whereText(o))}</span>
      <span class="pv-clock">10:45</span>
      <span class="pv-now">${stg === "clock-timer" ? "04:42" : "Amazing grace, how sweet the sound"}</span>
      <span class="pv-next">${stg === "lyrics" ? "" : stg === "clock-timer" ? "Stage Timer" : "Next · That saved a wretch like me"}</span>`;
  } else {
    const L = o.layers;
    const hasBg = (L.media || L.background) && !(o.screenColorOn && o.screenColor);
    body = `${hasBg ? `<span class="pv-bg${L.media && L.background ? "" : L.media ? " media" : ""}"></span>` : ""}
      <span class="pv-top-label">${esc(whereText(o))}</span>
      ${L.text ? `<span class="pv-text">Amazing grace, how sweet the sound<br />That saved a wretch like me</span>` : ""}
      ${L.overlays ? `<span class="pv-logo">LOGO</span>` : ""}
      ${L.lowerThird ? `<span class="pv-lt"><b>Pastor David Chen</b><i>Grace Fellowship</i></span>` : ""}
      ${L.countdown && !isNetwork(o) ? `<span class="pv-cd">04:42</span>` : ""}`;
  }

  const ident = diag.identify
    ? `<div class="pv-ident"><div class="pv-ident-card"><b>${esc(o.name)}</b><span>${esc(whereText(o))} · ${s.w} × ${s.h}</span></div></div>`
    : "";

  const cls = `cfg-pv${o.view === "stage" && !o.placeholder ? " stage" : ""} behind-${o.behind}${!o.on && !o.placeholder ? " dim" : ""}`;
  return `<div class="${cls}" style="${style}" aria-hidden="true">${winBar}<div class="pv-canvas">${body}${ident}</div></div>`;
}

function ndiLine(o: OutputConfig): string {
  if (!isNetwork(o)) return "";
  const label = networkLabel(o);
  const st = net[o.dest];
  let text: string;
  let cls = "";
  if (st && !st.available) {
    text =
      o.dest === "omt"
        ? `OMT could not start: ${st.error ?? "its libraries are missing"}. Reinstall Sanctuary Deck.`
        : "NDI Tools not found. Install NDI Tools (ndi.video/tools), then reopen Sanctuary Deck.";
    cls = " err";
  } else if (!o.on) text = `${label} stream is currently switched off.`;
  else {
    const src = st?.sources.find((x) => x.id === o.id);
    const n = src?.connections ?? 0;
    text = src ? `${label} live · ${n === 0 ? "waiting for receiver" : n === 1 ? "1 receiver connected" : `${n} receivers connected`}.` : `Starting ${label} sender…`;
    // While something moves, how well drawing keeps up: below the frame rate, receivers see repeats.
    if (src?.fps_in && src.fps_in >= 2) {
      const rate = frameRateOf(o);
      const want = rate.n / rate.d;
      const ms = src.draw_ms ? `, ${Math.round(src.draw_ms)} ms each` : "";
      text += ` Drawing ${src.fps_in.toFixed(1)} of ${want.toFixed(2)} fps${ms}.`;
      if (src.fps_in < want * 0.9) text += " Can't keep up: try 1280 × 720 or close other apps.";
    }
  }
  const video =
    o.view === "show" && (o.layers.media || o.layers.background)
      ? ` Streaming live video at ${frameRateOf(o).id} fps; 1280 × 720 uses less CPU.`
      : "";
  return `<p class="cfg-note${cls}" id="cfg-ndi">${esc(text + video)}</p>`;
}

function resOptions(o: OutputConfig): string {
  const custom = isCustom(o);
  return (
    RESOLUTIONS.filter((r) => r.w || (o.dest === "display" && !o.placeholder))
      .map((r) => `<option value="${r.w}x${r.h}"${!custom && r.w === o.width && r.h === o.height ? " selected" : ""}>${r.name}</option>`)
      .join("") + `<option value="custom"${custom ? " selected" : ""}>Custom…</option>`
  );
}

function hardwareTab(o: OutputConfig): string {
  const isNdi = isNetwork(o);
  const m = monitorOf(o);
  const s = effectiveSize(o);
  const nativeMatch = !isNdi && !o.placeholder && o.width === 0 && o.height === 0;

  const outLabel =
    !isNdi && !o.placeholder && m
      ? `${renderArrangement(m.index, true)}<span class="cfg-out-txt">${esc(displayLabel(m))}</span>`
      : `<span class="cfg-out-tag">${isNdi ? networkLabel(o) : o.placeholder ? "PH" : o.windowed ? "WIN" : "DISP"}</span><span class="cfg-out-txt">${esc(whereText(o))}</span>`;

  const rightControl = isNdi
    ? `<label>Resolution <select data-f="res">${resOptions(o)}</select></label>`
    : `<label>Output Target
        <select data-f="target"${o.placeholder ? " disabled" : ""}>
          <option value="full"${!o.windowed ? " selected" : ""}>Full</option>
          <option value="windowed"${o.windowed ? " selected" : ""}>Windowed (Desktop Test Window)</option>
        </select>
      </label>`;

  const nameRow = isNdi
    ? `<div class="cfg-meta-row">
        <span class="cfg-meta-k">Source:</span>
        <input class="cfg-meta-in" data-f="ndiName" value="${esc(o.ndiName ?? "")}" spellcheck="false" aria-label="${networkLabel(o)} source name" />
      </div>
      <div class="cfg-meta-row">
        <span class="cfg-meta-k">Frame Rate:</span>
        <select class="cfg-meta-in cfg-fps" data-f="fps" aria-label="Frame rate" title="Match the receiver's frame rate (in vMix: Settings ▸ General)">
          ${FRAME_RATES.map((r) => `<option value="${r.id}"${r.id === frameRateOf(o).id ? " selected" : ""}>${esc(r.name)}</option>`).join("")}
        </select>
      </div>`
    : `<div class="cfg-meta-row">
        <span class="cfg-meta-k">Name:</span>
        <span class="cfg-meta-v">${esc(whereText(o))}</span>
      </div>`;

  return `<div class="cfg-fields">
      <div class="cfg-out-pick">
        <span class="cfg-flbl">Output</span>
        <button type="button" id="cfg-out-btn" class="cfg-out-btn" data-act="out-menu" aria-haspopup="menu" aria-expanded="${outMenuOpen}">
          <span class="cfg-out-main">${outLabel}</span>
          <span class="cfg-out-caret" aria-hidden="true">⌄</span>
        </button>
        <div id="cfg-out-menu" class="cfg-pop cfg-out-menu" role="menu"${outMenuOpen ? "" : " hidden"}>
          ${outMenuOpen ? devicePickerHtml("assign", o, groupOf(o)) : ""}
        </div>
      </div>
      ${rightControl}
    </div>

    <div class="cfg-meta">
      ${nameRow}
      <div class="cfg-meta-row align-top">
        <span class="cfg-meta-k">Size:</span>
        <div class="cfg-size-wrap">
          <div class="cfg-size-inputs">
            <label class="cfg-px-field">
              <span class="cfg-px-box">
                <input type="number" data-f="w" min="160" max="${MAX_SIZE.w}" step="10" value="${s.w}" aria-label="Width in pixels" />
                <i>px</i>
              </span>
              <small>Width</small>
            </label>
            <label class="cfg-px-field">
              <span class="cfg-px-box">
                <input type="number" data-f="h" min="90" max="${MAX_SIZE.h}" step="10" value="${s.h}" aria-label="Height in pixels" />
                <i>px</i>
              </span>
              <small>Height</small>
            </label>
            ${
              !isNdi && !o.placeholder && !nativeMatch
                ? `<button type="button" class="btn cfg-match-btn" data-act="match-display" title="Reset size to match physical display">Match display</button>`
                : ""
            }
          </div>
        </div>
      </div>
      <div class="cfg-meta-row">
        <span class="cfg-meta-k">Aspect Ratio:</span>
        <span class="cfg-meta-v cfg-num">${esc(aspectText(s))}${nativeMatch && m ? ` <span class="cfg-faint">· native display</span>` : ""}</span>
      </div>
    </div>
    ${ndiLine(o)}
    ${isNdi || o.placeholder ? "" : `<p class="cfg-note">Press Esc inside an active output window to switch it off.</p>`}`;
}

function alphaModeOf(o: OutputConfig): string {
  if (o.behind === "transparent") return "straight-alpha";
  if (o.behind === "key") return "chroma";
  if (!o.layers.media && !o.layers.background) return "luma";
  return "none";
}

function alphaTab(o: OutputConfig): string {
  const mode = alphaModeOf(o);
  return `<div class="cfg-fields">
      <label>Keying &amp; Transparency
        <select data-f="alphaMode">
          <option value="none"${mode === "none" ? " selected" : ""}>Normal (Opaque RGB)</option>
          <option value="straight-alpha"${mode === "straight-alpha" ? " selected" : ""}>Straight Alpha (Transparent NDI/OMT)</option>
          <option value="chroma"${mode === "chroma" ? " selected" : ""}>Chroma Key (Solid Key Colour)</option>
          <option value="luma"${mode === "luma" ? " selected" : ""}>Luma Key (Lyrics on Solid Black)</option>
        </select>
      </label>
      <div class="${mode === "chroma" ? "" : "cfg-dim"}" data-slot="cfg-key"></div>
    </div>
    <p class="cfg-note">
      Use <b>Straight Alpha</b> for NDI or OMT inputs in OBS or vMix (no keyer setup required). Use <b>Chroma Key</b> or <b>Luma Key</b> when feeding an HDMI switcher such as an ATEM Mini.
    </p>`;
}

function colorTab(o: OutputConfig): string {
  const b = o.brightness ?? 100;
  const c = o.contrast ?? 100;
  return `<div class="cfg-cal">
      <label class="cfg-cal-row">
        <span>Brightness</span>
        <input type="range" min="50" max="150" step="1" data-f="brightness" value="${b}" />
        <b class="cfg-num" id="cfg-bright-val">${b}%</b>
      </label>
      <label class="cfg-cal-row">
        <span>Contrast</span>
        <input type="range" min="50" max="150" step="1" data-f="contrast" value="${c}" />
        <b class="cfg-num" id="cfg-contrast-val">${c}%</b>
      </label>
      <div class="cfg-cal-actions">
        <button type="button" class="btn" data-act="reset-color"${b === 100 && c === 100 ? " disabled" : ""}>Reset Calibration</button>
      </div>
    </div>
    <p class="cfg-note">Trims output brightness and contrast on physical displays and projectors without altering slide themes.</p>`;
}

/** Shared DOM controls wired by prefs.ts / bindTransitionPicker: park before re-render, then slot in. */
function parkShared(): void {
  const park = $("cfg-shared");
  for (const id of ["cfg-key"]) {
    const el = document.getElementById(id);
    if (el) park.append(el);
  }
}

function placeShared(): void {
  for (const slot of $("cfg-detail").querySelectorAll<HTMLElement>("[data-slot]")) {
    const target = document.getElementById(slot.dataset.slot!);
    if (target) slot.replaceWith(target);
  }
}

function statusPill(o: OutputConfig): string {
  if (o.placeholder) return `<span class="cfg-pill">Placeholder</span>`;
  if (!o.on) return `<span class="cfg-pill">Off</span>`;
  const label = isNetwork(o) ? `${networkLabel(o)} Live` : o.windowed ? "Windowed" : "Live";
  return `<span class="cfg-pill live">${label}</span>`;
}

function renderDetail(): void {
  parkShared();
  const o = list.find((x) => x.id === selected);
  const host = $("cfg-detail");
  if (!o) {
    host.innerHTML = `<div class="cfg-empty">${list.length ? "Choose a screen on the left." : "No screens configured yet. Click + beside Audience or Stage to add one."}</div>`;
    return;
  }

  const s = effectiveSize(o);
  const deliv = deliveryValue(o);
  const tabBody =
    tab === "hardware" ? hardwareTab(o) : tab === "alpha" ? alphaTab(o) : colorTab(o);

  const tabs: [TabId, string][] = [
    ["hardware", "Hardware"],
    ["alpha", "Alpha Key"],
    ["color", "Color"],
  ];

  host.innerHTML = `<header class="cfg-dhead">
      <div class="cfg-dtitle">
        <div class="cfg-dtitle-row">
          <input class="cfg-name" data-f="name" value="${esc(o.name)}" aria-label="Screen name" spellcheck="false" />
          ${statusPill(o)}
          ${
            o.placeholder
              ? ""
              : `<label class="cfg-switch" title="${o.on ? "Live — click to switch off" : "Off — click to go live"}">
                  <input type="checkbox" data-f="on"${o.on ? " checked" : ""} aria-label="Output live" /><span></span>
                </label>`
          }
        </div>
        <div class="cfg-dsub">${esc(sizeText(o))} · ${esc(whereText(o))}</div>
      </div>
      <div class="cfg-dactions">
        <label class="cfg-scolor-chk" title="Override screen backdrop with a solid colour">
          <input type="checkbox" data-f="screenColorOn"${o.screenColorOn ? " checked" : ""} />
          <span>Screen Color</span>
        </label>
        <input type="color" class="cfg-scolor-pick" data-f="screenColor" value="${esc(o.screenColor ?? "#000000")}" aria-label="Screen Color" title="Screen background colour" />
        <button type="button" class="btn icon quiet cfg-del" data-act="del" title="Remove ${esc(o.name)}" aria-label="Remove ${esc(o.name)}">${icon("trash", 14)}</button>
      </div>
    </header>

    <div class="cfg-stage-wrap">
      <div class="cfg-stage-bar">
        <select class="cfg-mode-sel" data-f="delivery" aria-label="Screen delivery mode">
          <option value="fullscreen"${deliv === "fullscreen" ? " selected" : ""}>Single</option>
          <option value="windowed"${deliv === "windowed" ? " selected" : ""}>Windowed</option>
          <option value="ndi"${deliv === "ndi" ? " selected" : ""}>NDI Stream</option>
          <option value="omt"${deliv === "omt" ? " selected" : ""}>OMT Stream</option>
          <option value="placeholder"${deliv === "placeholder" ? " selected" : ""}>Placeholder</option>
        </select>
        <span class="cfg-canvas-hint">${esc(aspectShort(s))} Output Canvas</span>
      </div>
      <div class="cfg-stage">${preview(o)}</div>
    </div>

    <div class="cfg-lower">
      <div class="cfg-target-head"><span>${esc(whereText(o))}</span>${
        o.view === "stage"
          ? `<label class="cfg-stg-pick">Stage layout <select data-f="stageLayout" aria-label="Stage layout">${STAGE_LAYOUTS.map((l) => `<option value="${esc(l.id)}"${l.id === savedStageLayout() ? " selected" : ""}>${esc(l.name)}</option>`).join("")}</select></label>`
          : `<button type="button" class="btn" data-act="layout" title="Choose the layers this screen shows">Layout…</button>`
      }</div>
      <div class="cfg-box">
        <div class="cfg-tabs" role="tablist" aria-label="Screen settings">
          ${tabs
            .map(
              ([id, label]) =>
                `<button type="button" role="tab" data-tab="${id}" aria-selected="${tab === id}">${esc(label)}</button>`,
            )
            .join("")}
        </div>
        <div class="cfg-panel" role="tabpanel">${tabBody}</div>
      </div>
    </div>`;

  placeShared();
}

function render(): void {
  if (!list.some((o) => o.id === selected)) selected = list[0]?.id ?? "";
  renderSide();
  renderDetail();
}

function renderSoon(): void {
  const a = document.activeElement;
  if (a instanceof HTMLInputElement && $("scfg").contains(a) && a.type !== "checkbox" && a.type !== "range") return;
  render();
}

// ------------------------------------------------------------ changes & actions

function update(id: string, change: (o: OutputConfig) => void, rerender = true): void {
  const o = list.find((x) => x.id === id);
  if (!o) return;
  change(o);
  list = list.map((x) => (x.id === id ? normalizeOutput(x) : x));
  save();
  if (rerender) render();
}

function onChange(e: Event): void {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  if (el.id === "cfg-ident-on") {
    saveDiag({ identify: (el as HTMLInputElement).checked });
    return render();
  }
  if (el.dataset.f === "stageLayout") {
    // Every stage screen shares one layout; open stage windows switch at once.
    try {
      localStorage.setItem(STAGE_LAYOUT_STORAGE, el.value);
    } catch {
      /* this session only */
    }
    void emit("stage-layout", el.value);
    return render();
  }
  const gon = el.dataset.gon as GroupId | undefined;
  if (gon) {
    const on = (el as HTMLInputElement).checked;
    list = list.map((o) => (groupOf(o) === gon && !o.placeholder ? { ...o, on } : o));
    save();
    return render();
  }
  const f = el.dataset.f;
  const id = selected;
  if (!f || !id || !$("cfg-detail").contains(el)) return;
  const value = el.value;
  const checked = el instanceof HTMLInputElement && el.checked;

  switch (f) {
    case "on":
      return update(id, (o) => void (o.on = checked));
    case "name":
      update(id, (o) => void (o.name = value), false);
      if (e.type === "change") render();
      else renderSide();
      return;
    case "fps":
      return update(id, (o) => void (o.fps = value === DEFAULT_FPS ? undefined : value));
    case "ndiName":
      if (e.type === "change") update(id, (o) => void (o.ndiName = ndiSourceName(value)));
      return;
    case "screenColorOn":
      return update(id, (o) => {
        o.screenColorOn = checked;
        o.screenColor ??= "#000000";
      });
    case "screenColor":
      return update(
        id,
        (o) => {
          o.screenColor = value;
          o.screenColorOn = true;
        },
        e.type === "change",
      );
    case "delivery":
      return update(id, (o) => {
        if (value === "ndi" || value === "omt") assignDevice(o, value);
        else if (value === "placeholder") assignDevice(o, "placeholder");
        else if (value === "windowed") assignDevice(o, "win");
        else {
          o.dest = "display";
          o.placeholder = undefined;
          o.windowed = false;
          if (o.behind === "transparent") o.behind = "black";
        }
      });
    case "target":
      return update(id, (o) => void (o.windowed = value === "windowed"));
    case "alphaMode":
      return update(id, (o) => {
        if (value === "straight-alpha") {
          if (!isNetwork(o)) assignDevice(o, "ndi");
          o.behind = "transparent";
          o.layers.media = false;
        } else if (value === "chroma") {
          o.behind = "key";
          o.layers.media = false;
          o.layers.background = false;
        } else if (value === "luma") {
          o.behind = "black";
          o.layers.media = false;
          o.layers.background = false;
          o.layers.text = true;
        } else {
          o.behind = "black";
        }
      });
    case "res":
      if (value === "custom") {
        customSize.add(id);
        return render();
      }
      customSize.delete(id);
      return update(id, (o) => {
        const [w, h] = value.split("x").map(Number);
        [o.width, o.height] = [w, h];
      });
    case "w":
    case "h":
      if (e.type !== "change") return;
      return update(id, (o) => {
        const n = Math.round(Number(value));
        if (!Number.isFinite(n) || n <= 0) return;
        const cur = effectiveSize(o);
        const nextW = f === "w" ? Math.min(MAX_SIZE.w, Math.max(160, n)) : cur.w;
        const nextH = f === "h" ? Math.min(MAX_SIZE.h, Math.max(90, n)) : cur.h;
        o.width = nextW;
        o.height = nextH;
      });
    case "brightness":
    case "contrast": {
      const num = Math.round(Number(value));
      update(
        id,
        (o) => {
          if (f === "brightness") o.brightness = num;
          else o.contrast = num;
        },
        false,
      );
      const valEl = document.getElementById(f === "brightness" ? "cfg-bright-val" : "cfg-contrast-val");
      if (valEl) valEl.textContent = `${num}%`;
      const cur = list.find((x) => x.id === id);
      const pv = $("cfg-detail").querySelector<HTMLElement>(".cfg-pv");
      if (cur && pv) {
        const b = cur.brightness ?? 100;
        const c = cur.contrast ?? 100;
        pv.style.filter = b === 100 && c === 100 ? "" : `brightness(${b}%) contrast(${c}%)`;
      }
      if (e.type === "change") renderDetail();
      return;
    }
  }
}

function onClick(e: MouseEvent): void {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b) return;
  const d = b.dataset;

  if (b.id === "cfg-pat-btn") {
    patMenuOpen = !patMenuOpen;
    menuFor = null;
    outMenuOpen = false;
    return render();
  }
  if (d.pat) {
    patMenuOpen = false;
    saveDiag({ pattern: d.pat as TestPattern });
    return render();
  }
  if (d.add) {
    const g = d.add as GroupId;
    menuFor = menuFor === g ? null : g;
    patMenuOpen = false;
    outMenuOpen = false;
    if (menuFor) void refreshMonitors(false);
    renderSide();
    $("cfg-add-menu").querySelector<HTMLElement>(".cfg-mitem")?.focus();
    return;
  }
  if (d.mact && menuFor) return addFromMenu(menuFor, d.mact);
  if (d.act === "out-menu") {
    outMenuOpen = !outMenuOpen;
    menuFor = null;
    patMenuOpen = false;
    if (outMenuOpen) void refreshMonitors(false);
    return renderDetail();
  }
  if (d.assign && selected) {
    outMenuOpen = false;
    return update(selected, (o) => assignDevice(o, d.assign!));
  }
  if (d.act === "match-display" && selected) {
    customSize.delete(selected);
    return update(selected, (o) => {
      o.width = 0;
      o.height = 0;
    });
  }
  if (d.act === "layout") {
    void invoke("open_layout").catch((err: unknown) => console.error("open layout", err));
    return;
  }
  if (d.act === "reset-color" && selected) {
    return update(selected, (o) => {
      o.brightness = 100;
      o.contrast = 100;
    });
  }
  if (d.sel) {
    selected = d.sel;
    outMenuOpen = false;
    return render();
  }
  if (d.on) return update(d.on, (o) => void (o.on = !o.on));
  if (d.tab) {
    tab = d.tab as TabId;
    outMenuOpen = false;
    return renderDetail();
  }
  if (d.act === "del") {
    const o = list.find((x) => x.id === selected);
    if (!o || !window.confirm(`Remove screen “${o.name}”?`)) return;
    list = list.filter((x) => x.id !== o.id);
    save();
    render();
  }
}

async function refreshMonitors(rerender = true): Promise<void> {
  try {
    monitors = await invoke<MonitorInfo[]>("list_monitors");
  } catch (err) {
    console.error("could not list displays", err);
  }
  if (rerender) renderSoon();
  else {
    if (menuFor) renderAddMenu();
    if (outMenuOpen) renderDetail();
  }
}

async function refreshNdi(): Promise<void> {
  const status = (cmd: string): Promise<NdiStatus | null> => invoke<NdiStatus>(cmd).catch(() => null);
  // OMT is only asked about once an OMT output exists, so its libraries aren't loaded for nothing.
  const omt = list.some((o) => o.dest === "omt");
  const [ndi, omtStatus] = await Promise.all([status("ndi_status"), omt ? status("omt_status") : Promise.resolve(null)]);
  net = { ndi, omt: omtStatus };
  const o = list.find((x) => x.id === selected);
  const el = document.getElementById("cfg-ndi");
  if (o && el) el.outerHTML = ndiLine(o);
}

/** Wires the Screen Configuration in Preferences ▸ Displays. Called once from prefs.ts. */
export function initOutputsEditor(): void {
  list = loadOutputs();
  // Sent here by the toolbar's Outputs button with no screen set up: open Audience's + menu.
  window.addEventListener("prefs-setup", (e) => {
    if ((e as CustomEvent<string>).detail !== "displays" || list.length) return;
    $("cfg-groups").querySelector<HTMLElement>('[data-add="audience"]')?.click();
  });
  diag = loadOutputDiag();

  const root = $("scfg");
  root.addEventListener("change", onChange);
  root.addEventListener("input", (e) => {
    const f = (e.target as HTMLElement).dataset.f;
    if (f === "name" || f === "brightness" || f === "contrast" || f === "screenColor") {
      onChange(e);
      if (f === "screenColor") {
        const cur = list.find((x) => x.id === selected);
        const pv = $("cfg-detail").querySelector<HTMLElement>(".cfg-pv");
        if (cur && pv && cur.behind === "black") pv.style.background = (e.target as HTMLInputElement).value;
      }
    }
  });
  root.addEventListener("click", onClick);

  document.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    if (menuFor && !t.closest("#cfg-add-menu, .cfg-add")) {
      menuFor = null;
      renderAddMenu();
    }
    if (outMenuOpen && !t.closest("#cfg-out-menu, #cfg-out-btn")) {
      outMenuOpen = false;
      renderDetail();
    }
    if (patMenuOpen && !t.closest("#cfg-pat-menu, #cfg-pat-btn")) {
      patMenuOpen = false;
      renderSide();
    }
  });

  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (menuFor || outMenuOpen || patMenuOpen)) {
      const prevGroup = menuFor;
      menuFor = null;
      outMenuOpen = false;
      patMenuOpen = false;
      render();
      if (prevGroup) $("cfg-groups").querySelector<HTMLElement>(`[data-add="${prevGroup}"]`)?.focus();
      e.stopPropagation();
    }
  });

  $("cfg-all-off").addEventListener("click", () => {
    list = list.map((o) => ({ ...o, on: false }));
    save();
    render();
  });

  const reload = (): void => {
    list = loadOutputs();
    renderSoon();
  };
  void listen(OUTPUTS_EVENT, reload);
  void listen("key-color", () => renderDetail());
  void listen("stage-layout", () => renderDetail());
  window.addEventListener("storage", (e) => {
    if (e.key === OUTPUTS_STORAGE) reload();
    if (e.key === OUTPUT_DIAG_STORAGE) {
      diag = loadOutputDiag();
      renderSoon();
    }
  });
  window.addEventListener("focus", () => void refreshMonitors());

  render();
  void refreshMonitors();
  window.setInterval(() => {
    if (!document.getElementById("pane-displays")!.hidden) void refreshNdi();
  }, 2000);
  void refreshNdi();
}
