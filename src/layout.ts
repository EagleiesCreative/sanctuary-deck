// The Layout window (Display ▸ Layout…): what each screen shows. Audience screens pick their
// layers (media, background, text, logos, lower third, countdown); stage screens pick the shared
// stage layout. Screens themselves are added and wired in Preferences ▸ Displays.
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import "./base.css";
import "./prefs.css";
import "./layout.css";
import { bindTransitionPicker, noBrowserMenu, savedStageLayout, STAGE_LAYOUT_STORAGE } from "./shared/render";
import {
  applyFeedPreset,
  feedPresetOf,
  isNetwork,
  loadOutputs,
  networkLabel,
  normalizeOutput,
  OUTPUT_LAYERS,
  OUTPUTS_EVENT,
  OUTPUTS_STORAGE,
  saveOutputs,
  type OutputConfig,
  type OutputLayer,
} from "./shared/outputs";
import { STAGE_LAYOUTS, type StageLayout } from "./shared/types";

noBrowserMenu();

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STAGE_LAYOUT_DESC: Record<StageLayout, string> = {
  "lyrics-next": "Current slide & next line",
  lyrics: "Large current lyrics only",
  "next-large": "50/50 split for worship band",
  "clock-timer": "Speaker countdown focus",
};

let list: OutputConfig[] = loadOutputs();
let selected = "";

const isStage = (o: OutputConfig): boolean => o.view === "stage";
const kindText = (o: OutputConfig): string =>
  isNetwork(o) ? `${networkLabel(o)} · ${o.ndiName ?? o.name}` : o.placeholder ? "Placeholder" : o.windowed ? "Windowed" : "Display";

function save(): void {
  saveOutputs(list);
  void emit(OUTPUTS_EVENT);
}

function update(change: (o: OutputConfig) => void): void {
  list = list.map((o) => {
    if (o.id !== selected) return o;
    const next = structuredClone(o);
    change(next);
    return normalizeOutput(next);
  });
  save();
  render();
}

function setStageLayout(layout: StageLayout): void {
  try {
    localStorage.setItem(STAGE_LAYOUT_STORAGE, layout);
  } catch {
    /* applies to open outputs for this session */
  }
  void emit("stage-layout", layout);
  render();
}

// ------------------------------------------------------------ render

function renderSide(): void {
  const groups: [string, OutputConfig[]][] = [
    ["Audience", list.filter((o) => !isStage(o))],
    ["Stage", list.filter(isStage)],
  ];
  $("lay-groups").innerHTML = groups
    .map(
      ([name, items]) => `<section class="lay-group">
        <header class="lay-ghead">${name}</header>
        ${
          items.length
            ? `<ul class="cfg-items">${items
                .map(
                  (o) => `<li class="cfg-item${o.id === selected ? " cur" : ""}">
                    <button type="button" class="cfg-row" data-sel="${esc(o.id)}" aria-current="${o.id === selected}">
                      <span class="cfg-row-name">${esc(o.name)}</span>
                      <span class="cfg-row-sub">${esc(kindText(o))}</span>
                    </button>
                  </li>`,
                )
                .join("")}</ul>`
            : `<p class="cfg-none">No ${name.toLowerCase()} screens</p>`
        }
      </section>`,
    )
    .join("");
}

function audienceBody(o: OutputConfig): string {
  const preset = feedPresetOf(o);
  const layers = OUTPUT_LAYERS.map((l) => {
    const na = isNetwork(o) && l.id === "countdown";
    return `<label class="cfg-layer${na ? " na" : ""}">
      <input type="checkbox" data-f="layer" data-l="${l.id}"${o.layers[l.id] && !na ? " checked" : ""}${na ? " disabled" : ""} />
      <span>${esc(l.name)}</span>
      <small>${esc(na ? `Not drawn on ${networkLabel(o)}` : l.hint)}</small>
    </label>`;
  }).join("");
  const opt = (v: string, label: string): string => `<option value="${v}"${preset === v ? " selected" : ""}>${label}</option>`;
  return `<div class="cfg-fields">
      <label>Shows
        <select data-f="feedPreset">
          ${opt("audience", "Full Presentation (Media + Slides + Logos)")}
          ${opt("lyrics-only", "Lyrics Only (Clean Keying)")}
          ${opt("stream", "Lower Third Only (Stream Props)")}
          ${opt("custom", "Custom Layer Selection")}
        </select>
      </label>
      <div data-slot="lay-trans"></div>
    </div>
    <div class="cfg-layers" role="group" aria-label="Layers">${layers}</div>`;
}

function stageBody(): string {
  const cur = savedStageLayout();
  const cards = STAGE_LAYOUTS.map(
    (l) => `<button type="button" class="cfg-stcard${l.id === cur ? " cur" : ""}" data-stglayout="${esc(l.id)}" aria-pressed="${l.id === cur}">
      <b>${esc(l.name)}</b>
      <span>${esc(STAGE_LAYOUT_DESC[l.id])}</span>
    </button>`,
  ).join("");
  return `<div class="cfg-stgrid" role="group" aria-label="Stage layout">${cards}</div>
    <p class="cfg-note">Every stage screen shares this layout; changes show at once.</p>`;
}

function renderDetail(): void {
  $("lay-shared").append($("lay-trans"));
  const host = $("lay-detail");
  const o = list.find((x) => x.id === selected);
  if (!o) {
    host.innerHTML = `<div class="cfg-empty lay-empty">
      <p>${list.length ? "Choose a screen on the left." : "No screens yet. Add one first, then choose what it shows here."}</p>
      ${list.length ? "" : `<button type="button" class="btn" data-act="displays">Add a Screen…</button>`}
    </div>`;
    return;
  }
  host.innerHTML = `<header class="cfg-dhead">
      <div class="cfg-dtitle">
        <div class="lay-title">${esc(o.name)}</div>
        <div class="cfg-dsub">${esc(kindText(o))}${o.on || o.placeholder ? "" : " · off"}</div>
      </div>
      <label class="lay-role">Role
        <select data-f="view" aria-label="Screen role">
          <option value="show"${isStage(o) ? "" : " selected"}>Audience</option>
          <option value="stage"${isStage(o) ? " selected" : ""}>Stage</option>
        </select>
      </label>
    </header>
    <div class="lay-body">${isStage(o) ? stageBody() : audienceBody(o)}</div>`;
  host.querySelector('[data-slot="lay-trans"]')?.replaceWith($("lay-trans"));
}

function render(): void {
  if (!list.some((o) => o.id === selected)) selected = list[0]?.id ?? "";
  renderSide();
  renderDetail();
}

// ------------------------------------------------------------ wiring

const openDisplays = (): void =>
  void invoke("open_prefs", { tab: list.length ? "displays" : "displays:setup" }).catch((err: unknown) => console.error("open displays", err));

document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b) return;
  if (b.dataset.sel) {
    selected = b.dataset.sel;
    render();
  } else if (b.dataset.stglayout) setStageLayout(b.dataset.stglayout as StageLayout);
  else if (b.dataset.act === "displays" || b.id === "lay-displays") openDisplays();
});

$("lay-detail").addEventListener("change", (e) => {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  const f = el.dataset.f;
  if (f === "view") update((o) => void (o.view = el.value === "stage" ? "stage" : "show"));
  else if (f === "feedPreset" && el.value !== "custom") update((o) => applyFeedPreset(o, el.value));
  else if (f === "layer") update((o) => void (o.layers[el.dataset.l as OutputLayer] = (el as HTMLInputElement).checked));
});

bindTransitionPicker($<HTMLSelectElement>("lay-trans-kind"), $<HTMLInputElement>("lay-trans-secs"));

// Screens added, renamed or rewired in Preferences show up here at once.
const reload = (): void => {
  list = loadOutputs();
  render();
};
void listen(OUTPUTS_EVENT, reload);
void listen("stage-layout", () => render());
window.addEventListener("storage", (e) => e.key === OUTPUTS_STORAGE && reload());
window.addEventListener("focus", reload);

render();
