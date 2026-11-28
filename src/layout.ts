// The Layout window (Display ▸ Layout…, or Layout in the top bar): which layers each audience
// screen shows. Left: the Live look and saved presets. Right: one row per layer, one column per
// audience screen. Stage screens pick their layout in Preferences ▸ Displays, where screens are added.
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import "./base.css";
import "./prefs.css";
import "./layout.css";
import { hydrateIcons, icon } from "./shared/icons";
import { bindTransitionPicker, noBrowserMenu } from "./shared/render";
import {
  isNetwork,
  loadOutputDiag,
  loadOutputs,
  networkLabel,
  normalizeOutput,
  OUTPUT_DIAG_EVENT,
  OUTPUT_LAYERS,
  OUTPUTS_EVENT,
  OUTPUTS_STORAGE,
  saveOutputDiag,
  saveOutputs,
  type OutputConfig,
  type OutputLayer,
} from "./shared/outputs";
import { applyLook, captureLook, loadLooks, LOOKS_STORAGE, lookIsLive, saveLooks, type Look } from "./shared/looks";

noBrowserMenu();

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const LAYER_ICON: Record<OutputLayer, string> = {
  media: "image",
  input: "camera",
  background: "palette",
  text: "type",
  overlays: "layers",
  lowerThird: "props",
  countdown: "clock",
};

let list: OutputConfig[] = loadOutputs();
let looks: Look[] = loadLooks();
/** "live" or a look's id. */
let selected = "live";

const audience = (): OutputConfig[] => list.filter((o) => o.view !== "stage");
const uid = (): string => `look-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const kindText = (o: OutputConfig): string =>
  isNetwork(o) ? `${networkLabel(o)} · ${o.ndiName ?? o.name}` : o.placeholder ? "Placeholder" : o.windowed ? "Windowed" : "Display";
const notDrawn = (o: OutputConfig, l: OutputLayer): boolean => isNetwork(o) && l === "countdown";

// A first preset, so there is always one to go back to.
if (!looks.length && audience().length) {
  looks = [captureLook(list, uid(), "Default")];
  saveLooks(looks);
}

function saveList(): void {
  saveOutputs(list);
  void emit(OUTPUTS_EVENT);
}

function storeLooks(): void {
  saveLooks(looks);
  render();
}

// ------------------------------------------------------------ render

function renderSide(): void {
  const liveLook = looks.find((l) => lookIsLive(l, list));
  const row = (id: string, name: string, sub: string, extra = ""): string =>
    `<li class="cfg-item${id === selected ? " cur" : ""}">
      <button type="button" class="cfg-row lay-lrow" data-sel="${esc(id)}" aria-current="${id === selected}">
        <span class="cfg-row-name">${esc(name)}</span>${sub ? `<span class="lay-lsub">${esc(sub)}</span>` : ""}${extra}
      </button>
    </li>`;
  $("lay-looks").innerHTML = `<ul class="cfg-items lay-live">${row("live", "Live", liveLook?.name ?? "Custom")}</ul>
    <header class="lay-ghead"><span>Presets</span>
      <button type="button" class="btn icon quiet lay-add" data-act="add" title="Save what the screens show now as a preset" aria-label="New preset">${icon("plus", 13)}</button>
    </header>
    ${
      looks.length
        ? `<ul class="cfg-items">${looks.map((l) => row(l.id, l.name, "", lookIsLive(l, list) ? `<i class="lay-dot" title="Live now"></i>` : "")).join("")}</ul>`
        : `<p class="cfg-none">No presets yet</p>`
    }`;
}

/** The layers shown for a screen: its live ones, or the selected preset's. */
function layersOf(o: OutputConfig, look: Look | undefined): Record<OutputLayer, boolean> {
  return look ? (look.screens[o.id] ?? o.layers) : o.layers;
}

function grid(look: Look | undefined): string {
  const screens = audience();
  const head = screens.map((o) => `<th scope="col" title="${esc(kindText(o))}"><span class="lay-sname">${esc(o.name)}</span></th>`).join("");
  const rows = OUTPUT_LAYERS.map((l) => {
    const cells = screens
      .map((o) =>
        notDrawn(o, l.id)
          ? `<td><span class="lay-na" title="Not drawn on ${esc(networkLabel(o))}">${icon("ban", 14)}</span></td>`
          : `<td><input type="checkbox" class="lay-check" data-f="layer" data-o="${esc(o.id)}" data-l="${l.id}"${layersOf(o, look)[l.id] ? " checked" : ""} aria-label="${esc(`${l.name} on ${o.name}`)}" /></td>`,
      )
      .join("");
    return `<tr><th scope="row" title="${esc(l.hint)}"><span class="lay-lname">${esc(l.name)}</span><span class="lay-lic">${icon(LAYER_ICON[l.id], 13)}</span></th>${cells}</tr>`;
  }).join("");
  return `<table class="lay-grid"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

function renderDetail(): void {
  const host = $("lay-detail");
  if (!audience().length) {
    host.innerHTML = `<div class="cfg-empty lay-empty">
      <p>No audience screens yet. Add one, then choose what it shows here.</p>
      <button type="button" class="btn" data-act="displays">Add a Screen…</button>
    </div>`;
    return;
  }
  const look = looks.find((l) => l.id === selected);
  const ident = loadOutputDiag().identify;
  const identBtn = `<button type="button" class="btn" data-act="identify" aria-pressed="${ident}" title="Show each screen's name on it">${ident ? "Identifying" : "Identify"}</button>`;
  const head = look
    ? `<input class="cfg-name lay-name" data-f="name" value="${esc(look.name)}" aria-label="Preset name" spellcheck="false" />
       <div class="cfg-dactions">${identBtn}
         <button type="button" class="btn" data-act="make-live"${lookIsLive(look, list) ? " disabled" : ""} title="Show this preset on the screens">Make Live</button>
         <button type="button" class="btn icon quiet" data-act="del" title="Delete ${esc(look.name)}" aria-label="Delete preset">${icon("trash", 13)}</button>
       </div>`
    : `<div class="lay-title">Live</div>
       <div class="cfg-dactions">${identBtn}</div>`;
  host.innerHTML = `<header class="cfg-dhead">${head}</header>
    <div class="lay-body">${grid(look)}
      <p class="cfg-note">${look ? "Changes here are saved in the preset; Make Live shows them." : "Changes here show on the screens at once."}</p>
    </div>`;
}

function render(): void {
  if (selected !== "live" && !looks.some((l) => l.id === selected)) selected = "live";
  renderSide();
  renderDetail();
}

// ------------------------------------------------------------ wiring

const openDisplays = (): void =>
  void invoke("open_prefs", { tab: list.length ? "displays" : "displays:setup" }).catch((err: unknown) => console.error("open displays", err));

document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b) return;
  const act = b.dataset.act;
  if (b.dataset.sel) {
    selected = b.dataset.sel;
    render();
  } else if (act === "add") {
    const look = captureLook(list, uid(), `Look ${looks.length + 1}`);
    looks = [...looks, look];
    selected = look.id;
    storeLooks();
    $("lay-detail").querySelector<HTMLInputElement>(".lay-name")?.select();
  } else if (act === "make-live") {
    const look = looks.find((l) => l.id === selected);
    if (!look) return;
    list = applyLook(look, list).map(normalizeOutput);
    saveList();
    render();
  } else if (act === "del") {
    const look = looks.find((l) => l.id === selected);
    if (!look || !confirm(`Delete the preset “${look.name}”?`)) return;
    looks = looks.filter((l) => l !== look);
    selected = "live";
    storeLooks();
  } else if (act === "identify") {
    const diag = { ...loadOutputDiag(), identify: b.getAttribute("aria-pressed") !== "true" };
    saveOutputDiag(diag);
    void emit(OUTPUT_DIAG_EVENT, diag);
    renderDetail();
  } else if (act === "displays" || b.id === "lay-displays") openDisplays();
});

$("lay-detail").addEventListener("change", (e) => {
  const el = e.target as HTMLInputElement;
  if (el.dataset.f === "name") {
    const look = looks.find((l) => l.id === selected);
    if (look) look.name = el.value.trim() || look.name;
    return storeLooks();
  }
  if (el.dataset.f !== "layer") return;
  const id = el.dataset.o!;
  const layer = el.dataset.l as OutputLayer;
  const look = looks.find((l) => l.id === selected);
  if (look) {
    const o = list.find((x) => x.id === id);
    if (!o) return;
    look.screens[id] = { ...layersOf(o, look), [layer]: el.checked };
    return storeLooks();
  }
  list = list.map((o) => (o.id === id ? normalizeOutput({ ...o, layers: { ...o.layers, [layer]: el.checked } }) : o));
  saveList();
  render();
});

hydrateIcons();
bindTransitionPicker($<HTMLSelectElement>("lay-trans-kind"), $<HTMLInputElement>("lay-trans-secs"));

// Screens added, renamed or rewired in Preferences show up here at once.
const reload = (): void => {
  list = loadOutputs();
  looks = loadLooks();
  render();
};
void listen(OUTPUTS_EVENT, reload);
void listen(OUTPUT_DIAG_EVENT, () => renderDetail());
window.addEventListener("storage", (e) => (e.key === OUTPUTS_STORAGE || e.key === LOOKS_STORAGE) && reload());
window.addEventListener("focus", () => {
  // Don't redraw under a name being typed.
  if (!(document.activeElement instanceof HTMLInputElement && document.activeElement.dataset.f === "name")) reload();
});

render();
