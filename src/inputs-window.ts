// The Inputs window (Display ▸ Inputs…), like vMix's Add Input: pick a kind on the left (cameras
// and capture cards, screens, windows, NDI sources, a web page, a colour or test pattern), see
// what's available with live previews, and add it. Added inputs are tiles in the operator's
// Media ▸ Video Inputs; "Show" here puts one on the media layer straight away.
import { emit, listen } from "@tauri-apps/api/event";
import "./base.css";
import "./prefs.css";
import "./layout.css";
import "./inputs-window.css";
import { cameraProblem, cameraVideo, camerasSupported, listCameras, type CameraInfo } from "./shared/camera";
import { icon } from "./shared/icons";
import {
  colorCss,
  deviceFor,
  feedFor,
  INPUT_KINDS,
  INPUTS_EVENT,
  INPUTS_STORAGE,
  kindOf,
  loadInputs,
  PATTERNS,
  saveInputs,
  webUrl,
  type FeedSource,
  type InputKind,
  type VideoInput,
} from "./shared/inputs";
import { captureSources, colorBlock, feedImage, webFrame, type FoundSources, type Live } from "./shared/live";
import { noBrowserMenu } from "./shared/render";

noBrowserMenu();

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type View = InputKind | "added";

const KIND_ICON: Record<InputKind, string> = { camera: "camera", screen: "monitor", window: "window", ndi: "wifi", web: "globe", color: "palette" };
const COLORS = ["#000000", "#ffffff", "#1f2937", "#7f1d1d", "#b45309", "#166534", "#0f766e", "#1e3a8a", "#4c1d95", "#9d174d", "#00b140", "#0047bb"];

let view: View = loadInputs().length ? "added" : "camera";
let note = "";
/** Previews open in the main pane; closed whenever it's redrawn. */
let open: Live[] = [];
/** Bumped on every redraw, so a slow search can't draw over a newer view. */
let drawn = 0;
/** Web page and colour being set up. */
const draft = { url: "", color: "#1e3a8a" };

function closePreviews(): void {
  open.forEach((l) => l.release());
  open = [];
}

function save(list: VideoInput[]): void {
  saveInputs(list);
  void emit(INPUTS_EVENT);
}

/** A name not used yet: "Pastor Cam", "Pastor Cam 2"… */
function freeName(base: string, list: VideoInput[]): string {
  const clean = base.trim().slice(0, 48) || "Input";
  const names = new Set(list.map((i) => i.name));
  if (!names.has(clean)) return clean;
  let n = 2;
  while (names.has(`${clean} ${n}`)) n++;
  return `${clean} ${n}`;
}

function add(kind: InputKind, deviceId: string, deviceLabel: string, name: string): void {
  const list = loadInputs();
  const inp: VideoInput = { id: crypto.randomUUID(), name: freeName(name, list), deviceId, deviceLabel };
  if (kind !== "camera") inp.kind = kind;
  save([...list, inp]);
  note = `Added “${inp.name}”. It's in Media ▸ Video Inputs: click it there to show it behind the slides.`;
  render();
}

/** The input using this source already, if any. */
const usedBy = (kind: InputKind, id: string, label: string): VideoInput | undefined =>
  loadInputs().find((i) => kindOf(i) === kind && (i.deviceId === id || (!!label && i.deviceLabel === label)));

// ------------------------------------------------------------ sidebar

function renderSide(): void {
  const n = loadInputs().length;
  const row = (v: View, ico: string, name: string, sub = ""): string =>
    `<li class="cfg-item${view === v ? " cur" : ""}">
      <button type="button" class="cfg-row inp-kind" data-view="${v}" aria-current="${view === v}">
        <span class="inp-kind-top">${icon(ico, 14)}<span class="cfg-row-name">${esc(name)}</span>${sub}</span>
      </button>
    </li>`;
  $("inp-side").innerHTML = `
    <ul class="cfg-items">${row("added", "check", "Your Inputs", n ? `<span class="cfg-badge">${n}</span>` : "")}</ul>
    <header class="lay-ghead inp-ghead">Add an Input</header>
    <ul class="cfg-items">${INPUT_KINDS.map((k) => row(k.id, KIND_ICON[k.id], k.name)).join("")}</ul>`;
}

// ------------------------------------------------------------ main pane

function head(title: string, sub: string, refresh = false): string {
  return `<header class="cfg-dhead">
      <div class="cfg-dtitle">
        <div class="lay-title">${esc(title)}</div>
        <div class="cfg-dsub">${esc(sub)}</div>
      </div>
      ${refresh ? `<button type="button" class="btn quiet" data-act="refresh" title="Look again">${icon("refresh", 13)} Refresh</button>` : ""}
    </header>
    ${note ? `<p class="inp-note" role="status">${esc(note)}</p>` : ""}`;
}

/** A card with a preview slot; `action` is its button. */
function card(i: number, title: string, sub: string, action: string): string {
  return `<div class="inp-card" data-i="${i}">
      <div class="inp-thumb" data-thumb="${i}"></div>
      <div class="inp-cap">
        <div class="inp-text"><b title="${esc(title)}">${esc(title)}</b><small>${esc(sub)}</small></div>
        ${action}
      </div>
    </div>`;
}

const addBtn = (i: number, used?: VideoInput): string =>
  used
    ? `<span class="inp-added" title="Already added as “${esc(used.name)}”">${icon("check", 12)} Added</span>`
    : `<button type="button" class="btn" data-add="${i}">Add</button>`;

function thumb(i: number, live: Live): void {
  const slot = document.querySelector<HTMLElement>(`[data-thumb="${i}"]`);
  if (!slot) return live.release();
  slot.append(live.el);
  open.push(live);
}

function problemBox(text: string, steps: string[]): string {
  return `<div class="inp-problem" role="note"><p>${esc(text)}</p>${steps.length ? `<ol>${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}</div>`;
}

/** What each card on screen adds, by its index. */
let offers: { kind: InputKind; id: string; label: string; name: string }[] = [];

async function renderCameras(token: number): Promise<void> {
  const main = $("inp-main");
  main.innerHTML = `${head("Cameras & Capture", "Webcams, USB capture cards, HDMI grabbers and virtual cameras")}<div class="inp-body"><p class="cfg-none">Looking for cameras…</p></div>`;
  const cams: CameraInfo[] = camerasSupported() ? await listCameras() : [];
  if (token !== drawn) return;
  offers = cams.map((c) => ({ kind: "camera", id: c.deviceId, label: c.label, name: c.label }));
  const body = cams.length
    ? `<div class="inp-grid">${cams.map((c, i) => card(i, c.label, "Camera", addBtn(i, usedBy("camera", c.deviceId, c.label)))).join("")}</div>`
    : problemBox(cameraProblem || "No camera or capture card found.", [
        "Plug in the camera or capture card.",
        "If you said no to camera access: System Settings ▸ Privacy & Security ▸ Camera, turn on Sanctuary Deck.",
        "Press Refresh.",
      ]);
  main.innerHTML = `${head("Cameras & Capture", "Webcams, USB capture cards, HDMI grabbers and virtual cameras", true)}<div class="inp-body">${body}</div>`;
  cams.forEach((c, i) => thumb(i, cameraVideo(c.deviceId)));
}

const FEED_TITLES: Record<"screen" | "window" | "ndi", [string, string]> = {
  screen: ["Screens", "A whole display of this computer, e.g. a laptop running slides or a video call"],
  window: ["Windows", "One app's window, e.g. a browser, Zoom or a presentation"],
  ndi: ["NDI", "Video from other computers and cameras on the network (vMix, OBS, NDI cameras)"],
};

async function renderFeeds(kind: "screen" | "window" | "ndi", token: number): Promise<void> {
  const [title, sub] = FEED_TITLES[kind];
  const main = $("inp-main");
  main.innerHTML = `${head(title, sub)}<div class="inp-body"><p class="cfg-none">${kind === "ndi" ? "Looking on the network…" : "Looking…"}</p></div>`;
  let found: FoundSources;
  try {
    found = await captureSources(kind === "screen" ? "screens" : kind === "window" ? "windows" : "ndi");
  } catch (err) {
    found = { screens: [], windows: [], ndi: [], captureProblem: String(err), ndiProblem: String(err) };
  }
  if (token !== drawn) return;
  const items: (FeedSource & { detail?: string })[] = kind === "screen" ? found.screens : kind === "window" ? found.windows : found.ndi;
  offers = items.map((s) => ({ kind, id: s.id, label: s.label, name: kind === "window" ? s.label.split(" — ")[0] || s.label : s.label }));
  let body: string;
  if (kind === "ndi" && found.ndiProblem) {
    body = problemBox(
      found.ndiProblem === "NDI Tools not found" ? "NDI isn't installed on this computer yet." : found.ndiProblem,
      ["Install NDI Tools (free) from ndi.video.", "Reopen Sanctuary Deck.", "Come back here and press Refresh."],
    );
  } else if (kind !== "ndi" && found.captureProblem) {
    body = problemBox(found.captureProblem, [
      "Open System Settings ▸ Privacy & Security ▸ Screen & System Audio Recording.",
      "Turn on Sanctuary Deck.",
      "Quit and reopen Sanctuary Deck, then press Refresh.",
    ]);
  } else if (!items.length) {
    body =
      kind === "ndi"
        ? problemBox("No NDI sources found on the network.", [
            "Check the other computer or camera is sending NDI and is on the same network.",
            "Wait a few seconds and press Refresh.",
          ])
        : `<p class="cfg-none">${kind === "window" ? "No open windows found. Open the app you want to show, then press Refresh." : "No screens found."}</p>`;
  } else {
    body = `<div class="inp-grid">${items.map((s, i) => card(i, s.label, s.detail ?? "NDI source", addBtn(i, usedBy(kind, s.id, s.label)))).join("")}</div>`;
  }
  main.innerHTML = `${head(title, sub, true)}<div class="inp-body">${body}</div>`;
  if (!found.captureProblem || kind === "ndi") items.forEach((s, i) => thumb(i, feedImage(s.id, 320)));
}

function renderWeb(): void {
  const url = webUrl(draft.url);
  $("inp-main").innerHTML = `${head("Web Page", "A page shown full screen behind the slides: a countdown, a live feed page, a social wall")}
    <div class="inp-body inp-form">
      <label class="inp-field"><span>Address</span><input id="inp-url" type="url" placeholder="example.com/countdown" value="${esc(draft.url)}" spellcheck="false" /></label>
      <label class="inp-field"><span>Name</span><input id="inp-name" placeholder="${esc(url ? new URL(url).host : "Web page")}" /></label>
      <div class="inp-big" data-thumb="0">${url ? "" : `<span class="cfg-none">Type an address to see the page here.</span>`}</div>
      <p class="cfg-note">YouTube and Vimeo links play in their own player, looping. Other sites may refuse to be shown inside apps and stay blank. Sound plays from this computer once (not from every screen). NDI outputs get a captured copy of the page.</p>
      <div class="inp-actions"><button type="button" class="btn" data-act="add-web"${url ? "" : " disabled"}>Add Web Page</button></div>
    </div>`;
  // The preview stays silent; the show plays the sound.
  if (url) thumb(0, webFrame(url, { muted: true }));
}

function renderColor(): void {
  const sw = (value: string, name: string): string =>
    `<button type="button" class="inp-swatch${draft.color === value ? " cur" : ""}" data-color="${esc(value)}" title="${esc(name)}" aria-label="${esc(name)}" aria-pressed="${draft.color === value}" style="background:${colorCss(value)}"></button>`;
  const isPattern = draft.color.startsWith("pattern:");
  const name = isPattern ? (PATTERNS.find((p) => `pattern:${p.id}` === draft.color)?.name ?? "Pattern") : draft.color.toUpperCase();
  $("inp-main").innerHTML = `${head("Colour & Patterns", "A solid colour behind the slides, or a test pattern to line up projectors")}
    <div class="inp-body inp-form">
      <div class="inp-swatches" role="group" aria-label="Colours">${COLORS.map((c) => sw(c, c.toUpperCase())).join("")}
        <label class="inp-custom" title="Any colour">${icon("plus", 12)}<input id="inp-color" type="color" value="${isPattern ? "#1e3a8a" : esc(draft.color)}" aria-label="Any colour" /></label>
      </div>
      <div class="inp-swatches" role="group" aria-label="Test patterns">${PATTERNS.map((p) => sw(`pattern:${p.id}`, p.name)).join("")}</div>
      <label class="inp-field"><span>Name</span><input id="inp-name" placeholder="${esc(name)}" /></label>
      <div class="inp-big" data-thumb="0"></div>
      <div class="inp-actions"><button type="button" class="btn" data-act="add-color">Add ${esc(isPattern ? name : "Colour")}</button></div>
    </div>`;
  thumb(0, colorBlock(draft.color));
}

async function renderAdded(token: number): Promise<void> {
  const list = loadInputs();
  const main = $("inp-main");
  if (!list.length) {
    main.innerHTML = `${head("Your Inputs", "What's in Media ▸ Video Inputs")}<div class="cfg-empty lay-empty"><p>No inputs yet. Choose a kind on the left to add one.</p></div>`;
    return;
  }
  const kinds = new Set(list.map(kindOf));
  const wantFeeds = kinds.has("screen") || kinds.has("window") || kinds.has("ndi");
  const kindName = (k: InputKind): string => INPUT_KINDS.find((x) => x.id === k)?.name ?? k;
  const draw = (cams: CameraInfo[] | null, feeds: FeedSource[] | null): (Live | null)[] => {
    main.innerHTML = `${head("Your Inputs", "What's in Media ▸ Video Inputs. Show puts one behind the slides now.")}
      <div class="inp-body"><div class="inp-grid">${list
        .map((inp, i) => {
          const k = kindOf(inp);
          const sub = k === "web" ? inp.deviceId : k === "color" ? kindName(k) : inp.deviceLabel || kindName(k);
          return card(
            i,
            inp.name,
            sub,
            `<span class="inp-btns">
              <button type="button" class="btn" data-show="${i}">Show</button>
              <button type="button" class="btn icon quiet" data-rename="${i}" title="Rename" aria-label="Rename ${esc(inp.name)}">${icon("edit", 12)}</button>
              <button type="button" class="btn icon quiet" data-del="${i}" title="Remove" aria-label="Remove ${esc(inp.name)}">${icon("trash", 12)}</button>
            </span>`,
          );
        })
        .join("")}</div></div>`;
    return list.map((inp, i) => {
      const t = target(inp, cams, feeds);
      const slot = document.querySelector<HTMLElement>(`[data-thumb="${i}"]`);
      if (!t) {
        if (slot) slot.innerHTML = `<span class="inp-off">${cams === null && feeds === null ? "Looking…" : "Not available"}</span>`;
        return null;
      }
      const live = t.kind === "camera" ? cameraVideo(t.path) : t.kind === "feed" ? feedImage(t.path, 320) : t.kind === "color" ? colorBlock(t.path) : null;
      if (t.kind === "web" && slot) slot.innerHTML = `<span class="inp-off">${icon("globe", 18)}</span>`;
      if (live) thumb(i, live);
      return live;
    });
  };
  draw(null, null);
  const [cams, feeds] = await Promise.all([
    kinds.has("camera") && camerasSupported() ? listCameras() : Promise.resolve([] as CameraInfo[]),
    wantFeeds ? captureSources("all").then((s) => [...s.screens, ...s.windows, ...s.ndi], () => [] as FeedSource[]) : Promise.resolve([] as FeedSource[]),
  ]);
  if (token !== drawn) return;
  closePreviews();
  resolvedCams = cams;
  resolvedFeeds = feeds;
  draw(cams, feeds);
}

let resolvedCams: CameraInfo[] = [];
let resolvedFeeds: FeedSource[] = [];

/** What an input shows on this computer now; null when it isn't available. */
function target(inp: VideoInput, cams: CameraInfo[] | null, feeds: FeedSource[] | null): { kind: "camera" | "feed" | "web" | "color"; path: string } | null {
  const k = kindOf(inp);
  if (k === "web") return inp.deviceId ? { kind: "web", path: inp.deviceId } : null;
  if (k === "color") return { kind: "color", path: inp.deviceId || "#000000" };
  if (k === "camera") {
    const d = cams ? deviceFor(inp, cams) : undefined;
    return d ? { kind: "camera", path: d.deviceId } : null;
  }
  const s = feeds ? feedFor(inp, feeds) : undefined;
  return s ? { kind: "feed", path: s.id } : null;
}

function render(): void {
  closePreviews();
  const token = ++drawn;
  renderSide();
  offers = [];
  if (view === "added") void renderAdded(token);
  else if (view === "camera") void renderCameras(token);
  else if (view === "screen" || view === "window" || view === "ndi") void renderFeeds(view, token);
  else if (view === "web") renderWeb();
  else renderColor();
}

// ------------------------------------------------------------ wiring

document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b || (b as HTMLButtonElement).disabled) return;
  const d = b.dataset;
  if (d.view) {
    view = d.view as View;
    note = "";
    render();
  } else if (d.act === "refresh") {
    note = "";
    render();
  } else if (d.add !== undefined) {
    const o = offers[Number(d.add)];
    if (o) add(o.kind, o.id, o.label, o.name);
  } else if (d.act === "add-web") {
    const url = webUrl(draft.url);
    if (!url) return;
    add("web", url, new URL(url).host, $<HTMLInputElement>("inp-name").value || new URL(url).host);
    draft.url = "";
  } else if (d.act === "add-color") {
    const p = PATTERNS.find((x) => `pattern:${x.id}` === draft.color);
    add("color", draft.color, "", $<HTMLInputElement>("inp-name").value || (p ? p.name : `Colour ${draft.color.toUpperCase()}`));
  } else if (d.color) {
    draft.color = d.color;
    renderColor();
  } else if (d.show !== undefined) {
    const inp = loadInputs()[Number(d.show)];
    const t = inp && target(inp, resolvedCams, resolvedFeeds);
    if (!inp || !t) {
      note = inp ? `“${inp.name}” isn't available right now.` : "";
      render();
      return;
    }
    void emit("show-input", { kind: t.kind, path: t.path, label: inp.name });
    note = `Showing “${inp.name}” behind the slides.`;
    const p = document.querySelector(".inp-note");
    if (p) p.textContent = note;
    else $("inp-main").querySelector(".cfg-dhead")?.insertAdjacentHTML("afterend", `<p class="inp-note" role="status">${esc(note)}</p>`);
  } else if (d.rename !== undefined) {
    renameInPlace(Number(d.rename));
  } else if (d.del !== undefined) {
    const list = loadInputs();
    const inp = list[Number(d.del)];
    if (!inp) return;
    save(list.filter((x) => x !== inp));
    note = `Removed “${inp.name}”.`;
    render();
  }
});

/** Turns a card's name into a text field; Enter or leaving it saves, Escape cancels. */
function renameInPlace(i: number): void {
  const b = document.querySelector<HTMLElement>(`.inp-card[data-i="${i}"] .inp-text b`);
  const inp = loadInputs()[i];
  if (!b || !inp) return;
  const field = document.createElement("input");
  field.className = "inp-rename";
  field.value = inp.name;
  field.setAttribute("aria-label", "Input name");
  b.replaceWith(field);
  field.focus();
  field.select();
  let done = false;
  const finish = (keep: boolean): void => {
    if (done) return;
    done = true;
    const list = loadInputs();
    const cur = list.find((x) => x.id === inp.id);
    const name = field.value.trim().slice(0, 48);
    if (keep && cur && name && name !== cur.name) {
      cur.name = name;
      save(list);
    }
    render();
  };
  field.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  field.addEventListener("blur", () => finish(true));
}

// Double-clicking a source card adds it.
document.addEventListener("dblclick", (e) => {
  const c = (e.target as HTMLElement).closest<HTMLElement>(".inp-card");
  const btn = c?.querySelector<HTMLElement>("[data-add]");
  btn?.click();
});

let urlTimer = 0;
document.addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "inp-url") {
    draft.url = t.value;
    // Load the preview once typing pauses, keeping the caret where it is.
    window.clearTimeout(urlTimer);
    urlTimer = window.setTimeout(() => {
      const at = t.selectionStart;
      renderWeb();
      const again = $<HTMLInputElement>("inp-url");
      again.focus();
      if (at !== null) again.setSelectionRange(at, at);
    }, 600);
  } else if (t.id === "inp-color") {
    draft.color = t.value;
    const big = document.querySelector<HTMLElement>('.inp-big > div');
    if (big) big.style.background = t.value;
    document.querySelectorAll(".inp-swatch.cur").forEach((s) => s.classList.remove("cur"));
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.target as HTMLElement).id === "inp-url") {
    window.clearTimeout(urlTimer);
    renderWeb();
  }
});

// Inputs changed in the operator window or Preferences.
void listen(INPUTS_EVENT, () => view === "added" && render());
window.addEventListener("storage", (e) => e.key === INPUTS_STORAGE && view === "added" && render());
window.addEventListener("beforeunload", closePreviews);

render();
