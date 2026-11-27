// Spoken Scripture: while listening, the app turns the sermon into text on this computer
// (src-tauri/src/listen.rs) and this module spots Bible references in it ("Yohanes pasal tiga ayat
// enam belas"). Each one becomes a chip above the bin: Show fills Scripture, Go Live adds and
// shows it. Nothing goes live by itself. The first time, a short setup asks for the input, the
// speech model (downloaded once) and the language.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { findSpokenRefs, indonesianName, spokenLabel, WHISPER_HINT, type SpokenRef } from "../shared/spoken-ref";
import { $, esc, toast } from "./dom";
import { addPassage, currentBible } from "./scripture";

const SETTINGS = "stagecast.listen";
/** The same book heard again within this long corrects or completes its chip. */
const MERGE_MS = 15_000;
const MAX_CHIPS = 5;

interface Settings {
  device: string;
  lang: "id" | "en";
  model: string;
}

interface Chip {
  ref: SpokenRef;
  label: string;
  heard: string;
  at: number;
}

interface ModelState {
  id: string;
  name: string;
  size: number;
  installed: boolean;
}

let listening = false;
let chips: Chip[] = [];
let note = "";
let downloading = "";

function load(): Settings {
  const fallback: Settings = { device: "", lang: "id", model: "accurate" };
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(SETTINGS) ?? "{}") as Partial<Settings>) };
  } catch {
    return fallback;
  }
}

function save(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS, JSON.stringify(s));
  } catch {
    /* kept for this session */
  }
}

// ---------------------------------------------------------------- the strip of heard references

function renderStrip(): void {
  const host = $("sc-heard");
  host.hidden = !listening && !chips.length;
  const btn = $("sc-listen");
  btn.setAttribute("aria-pressed", String(listening));
  btn.querySelector(".listen-label")!.textContent = listening ? "Listening" : "Listen";
  btn.title = listening ? "Listening for Bible references. Click to stop (Cmd/Ctrl+Shift+J)" : "Listen for Bible references in the sermon (Cmd/Ctrl+Shift+J)";
  const status = listening
    ? `<span class="heard-status">${note ? esc(note) : chips.length ? "Heard:" : "Listening… references the pastor says appear here"}</span>`
    : `<span class="heard-status">Stopped. Heard:</span>`;
  host.innerHTML = `${status}${chips
    .map(
      (c, i) => `<span class="heard-chip" title="Heard: “${esc(c.heard)}”">
        <b>${esc(c.label)}</b>
        <button type="button" data-heard="show" data-i="${i}" title="Show it in Scripture">Show</button>
        <button type="button" data-heard="live" data-i="${i}" class="go" title="Add it and put it live">Go Live</button>
        <button type="button" data-heard="drop" data-i="${i}" class="x" title="Dismiss" aria-label="Dismiss ${esc(c.label)}">×</button>
      </span>`,
    )
    .join("")}<span class="grow"></span>${
    listening
      ? `<button type="button" data-heard="settings" class="heard-tool">Settings…</button><button type="button" data-heard="stop" class="heard-tool">Stop</button>`
      : `<button type="button" data-heard="clear" class="heard-tool">Clear</button>`
  }`;
}

/** Adds what was heard: a new chip, or a correction or completion of a recent one for the same book. */
export function addHeard(list: Chip[], refs: SpokenRef[], label: (r: SpokenRef) => string, at: number): Chip[] {
  const out = [...list];
  for (const ref of refs) {
    const chip: Chip = { ref, label: label(ref), heard: ref.heard, at };
    const recent = out.find((c) => c.ref.book === ref.book && at - c.at < MERGE_MS);
    if (recent) {
      // "Mazmur 128" then "Mazmur 128 ayat yang kedua": the fuller one wins. A different chapter
      // for the same book moments later is the next window correcting a mishearing (25 → 23).
      const replaces = ref.chapter !== recent.ref.chapter || ref.from !== undefined || recent.ref.from === undefined;
      if (replaces) Object.assign(recent, chip);
      else recent.at = at;
      continue;
    }
    out.unshift(chip);
  }
  return out.slice(0, MAX_CHIPS);
}

async function onText(text: string, at: number): Promise<void> {
  const bible = await currentBible();
  const counts = bible ? (b: number) => bible.books[b]?.chapters.map((c) => c.length) : undefined;
  const refs = findSpokenRefs(text, counts);
  if (!refs.length) return;
  // The Bible's own names when it has them ("Yohanes" in TB), so Scripture reads the reference back.
  const name = (b: number): string => bible?.books[b]?.name || indonesianName(b);
  chips = addHeard(chips, refs, (r) => spokenLabel(r, name), at);
  renderStrip();
}

// ---------------------------------------------------------------- starting and stopping

async function begin(s: Settings): Promise<void> {
  await invoke("listen_start", { device: s.device || null, model: s.model, lang: s.lang, hint: WHISPER_HINT });
  listening = true;
  note = "";
  renderStrip();
  toast(s.lang === "id" ? "Mendengarkan. Tidak ada yang tampil tanpa diklik." : "Listening. Nothing goes live without a click.");
}

export async function startListening(): Promise<void> {
  try {
    await begin(load());
  } catch (err) {
    // No model yet, or the input can't be opened: walk through setup, with the reason shown.
    openSetup(String(err) === "NO_MODEL" ? "" : String(err));
  }
}

export async function stopListening(): Promise<void> {
  listening = false;
  note = "";
  await invoke("listen_stop").catch(() => undefined);
  renderStrip();
}

export function toggleListening(): void {
  void (listening ? stopListening() : startListening());
}

// ---------------------------------------------------------------- setup

const MB = (b: number): string => `${Math.round(b / 1_000_000)} MB`;

async function renderModels(): Promise<ModelState[]> {
  const s = load();
  let list: ModelState[] = [];
  try {
    list = (await invoke<{ models: ModelState[] }>("model_list")).models;
  } catch (err) {
    console.error("models", err);
  }
  $("listen-model").innerHTML =
    list
      .map((m) => {
        const hint = m.id === "accurate" ? "Recommended: reads verse numbers reliably" : "Lighter, but mishears more numbers";
        const action =
          downloading === m.id
            ? `<span class="model-progress"><i></i></span><button type="button" class="btn" data-model="cancel">Cancel</button>`
            : m.installed
              ? `<span class="model-ok">Ready</span>`
              : `<button type="button" class="btn" data-model="download" data-id="${esc(m.id)}">Download ${MB(m.size)}</button>`;
        return `<label class="model-row"><input type="radio" name="listen-model" value="${esc(m.id)}"${s.model === m.id ? " checked" : ""} />
          <span class="model-name"><b>${esc(m.name)}</b><small>${hint}</small></span>${action}</label>`;
      })
      .join("") + `<button type="button" class="link-btn" data-model="import">Use a model file I already have…</button>`;
  return list;
}

async function renderDevices(): Promise<void> {
  const s = load();
  let inputs: { name: string; isDefault: boolean }[] = [];
  try {
    inputs = await invoke<{ name: string; isDefault: boolean }[]>("audio_inputs");
  } catch {
    inputs = [];
  }
  const sel = $<HTMLSelectElement>("listen-device");
  sel.innerHTML =
    `<option value="">System default input</option>` +
    inputs.map((i) => `<option value="${esc(i.name)}"${s.device === i.name ? " selected" : ""}>${esc(i.name)}${i.isDefault ? " (default)" : ""}</option>`).join("");
  if (s.device && !inputs.some((i) => i.name === s.device)) sel.insertAdjacentHTML("beforeend", `<option value="${esc(s.device)}" selected>${esc(s.device)} (not connected)</option>`);
}

function message(text: string): void {
  const p = $("listen-msg");
  p.textContent = text;
  p.hidden = !text;
}

export function openSetup(problem = ""): void {
  const dlg = $<HTMLDialogElement>("listen-dlg");
  $<HTMLSelectElement>("listen-lang").value = load().lang;
  message(problem);
  void renderDevices();
  void renderModels();
  if (!dlg.open) dlg.showModal();
}

function readSetup(): Settings {
  const model = document.querySelector<HTMLInputElement>('input[name="listen-model"]:checked')?.value ?? load().model;
  const s: Settings = { device: $<HTMLSelectElement>("listen-device").value, lang: $<HTMLSelectElement>("listen-lang").value === "en" ? "en" : "id", model };
  save(s);
  return s;
}

async function download(id: string): Promise<void> {
  downloading = id;
  message("");
  await renderModels();
  try {
    await invoke("model_download", { id });
    toast("Speech model ready");
  } catch (err) {
    if (String(err) !== "cancelled") message(String(err));
  }
  downloading = "";
  await renderModels();
}

async function importModel(): Promise<void> {
  const picked = await open({ multiple: false, filters: [{ name: "Speech model", extensions: ["bin"] }] });
  if (typeof picked !== "string") return;
  message("Checking the file…");
  try {
    const id = await invoke<string>("model_import", { path: picked });
    save({ ...readSetup(), model: id });
    message("");
    toast("Speech model ready");
  } catch (err) {
    message(String(err));
  }
  await renderModels();
}

// ---------------------------------------------------------------- wiring

/** Wires the Listen button, the heard strip and setup. Called once from main.ts. */
export function initListen(): void {
  $("sc-listen").addEventListener("click", toggleListening);

  $("sc-heard").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-heard]");
    if (!b) return;
    const chip = chips[Number(b.dataset.i)];
    const act = b.dataset.heard;
    if (act === "show" && chip) void addPassage(chip.label, false);
    else if (act === "live" && chip) void addPassage(chip.label, true);
    else if (act === "drop") chips = chips.filter((c) => c !== chip);
    else if (act === "stop") void stopListening();
    else if (act === "settings") openSetup();
    else if (act === "clear") chips = [];
    renderStrip();
  });

  const dlg = $<HTMLDialogElement>("listen-dlg");
  $("listen-cancel").addEventListener("click", () => dlg.close());
  $("listen-go").addEventListener("click", async () => {
    const s = readSetup();
    const models = await renderModels();
    if (!models.find((m) => m.id === s.model)?.installed) {
      message("Download the speech model first (once), or use a model file you already have.");
      return;
    }
    message("Starting…");
    try {
      await invoke("listen_stop");
      await begin(s);
      dlg.close();
    } catch (err) {
      message(String(err) === "NO_MODEL" ? "Download the speech model first." : String(err));
    }
  });
  $("listen-model").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-model]");
    if (!b) return;
    e.preventDefault();
    if (b.dataset.model === "download") void download(b.dataset.id!);
    else if (b.dataset.model === "cancel") void invoke("model_cancel");
    else if (b.dataset.model === "import") void importModel();
  });
  $("listen-model").addEventListener("change", () => readSetup());

  void listen<{ text: string; at: number }>("speech-text", (e) => void onText(e.payload.text, e.payload.at));
  void listen<number>("listen-level", (e) => {
    // RMS 0–1 → a meter in dB from -50 to 0.
    const db = 20 * Math.log10(Math.max(e.payload, 1e-5));
    const pct = Math.max(0, Math.min(100, ((db + 50) / 50) * 100));
    document.querySelector<HTMLElement>("#sc-listen .lvl i")?.style.setProperty("width", `${pct}%`);
  });
  void listen<string>("listen-error", (e) => {
    listening = false;
    note = "";
    renderStrip();
    openSetup(e.payload);
  });
  void listen<{ behind: boolean }>("listen-status", (e) => {
    note = e.payload.behind ? "This computer is falling behind; suggestions may come late" : "";
    renderStrip();
  });
  void listen<{ id: string; done: number; total: number }>("model-progress", (e) => {
    const bar = document.querySelector<HTMLElement>(".model-progress i");
    if (bar && e.payload.total) bar.style.width = `${Math.round((e.payload.done / e.payload.total) * 100)}%`;
  });
  renderStrip();
}
