// Preferences ▸ Inputs: the named video inputs (cameras and capture cards). A list with + and −,
// a live preview of the chosen input, and its name and device. Saved at once; the operator window
// shows them in the media bin under Video Inputs (src/operator/media.ts).
import { emit, listen } from "@tauri-apps/api/event";
import { cameraProblem, cameraVideo, camerasSupported, listCameras, type CameraInfo } from "./shared/camera";
import { deviceFor, INPUTS_EVENT, INPUTS_STORAGE, kindOf, loadInputs, mergeInputs, nextInputName, saveInputs, type VideoInput } from "./shared/inputs";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CAM_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2" /><path d="m16 10 6-3v10l-6-3z" /></svg>';

let list: VideoInput[] = [];
const cameraInputs = (): VideoInput[] => loadInputs().filter((i) => kindOf(i) === "camera");
let cams: CameraInfo[] = [];
let selected = "";
/** The device the preview has open, and how to close it. */
let preview: { deviceId: string; release: () => void } | null = null;

const pane = (): HTMLElement => $("pane-inputs");
const current = (): VideoInput | undefined => list.find((i) => i.id === selected);

function save(): void {
  // This pane edits the cameras; screens, windows, NDI, web pages and colours are kept as they are.
  saveInputs(mergeInputs(loadInputs(), list, (i) => kindOf(i) === "camera"));
  void emit(INPUTS_EVENT);
}

function renderList(): void {
  if (!list.some((i) => i.id === selected)) selected = list[0]?.id ?? "";
  $("in-list").innerHTML = list.length
    ? list
        .map((inp, n) => {
          const sel = inp.id === selected;
          return `<li class="in-row${sel ? " sel" : ""}" role="option" aria-selected="${sel}" data-id="${esc(inp.id)}" tabindex="${sel ? 0 : -1}">${CAM_ICON}<span>Input ${n + 1}:</span> <i>${esc(inp.name)}</i></li>`;
        })
        .join("")
    : `<li class="in-empty">No video inputs yet. Press + to add one.</li>`;
  ($("in-del") as HTMLButtonElement).disabled = !current();
}

function renderDetail(): void {
  const inp = current();
  $("in-detail").hidden = !inp;
  if (!inp) return closePreview();
  const name = $<HTMLInputElement>("in-name");
  if (document.activeElement !== name) name.value = inp.name;
  const found = deviceFor(inp, cams);
  const opts = [`<option value="">— No video source —</option>`];
  if (inp.deviceLabel && !found) opts.push(`<option value="__missing" selected>${esc(inp.deviceLabel)} (not connected)</option>`);
  for (const c of cams) opts.push(`<option value="${esc(c.deviceId)}"${found?.deviceId === c.deviceId ? " selected" : ""}>${esc(c.label)}</option>`);
  $<HTMLSelectElement>("in-device").innerHTML = opts.join("");
  const note = $("in-note");
  if (cameraProblem) note.textContent = cameraProblem;
  else if (!camerasSupported()) note.textContent = "Cameras can't be used in this window.";
  else if (!cams.length) note.textContent = "No camera or capture card found. If you said no to camera access, allow it in System Settings ▸ Privacy & Security ▸ Camera, then reopen this pane.";
  else if (inp.deviceLabel && !found) note.textContent = `“${inp.deviceLabel}” isn't connected. It comes back by itself when it's plugged in again.`;
  else note.textContent = "";
  showPreview(found?.deviceId ?? "");
}

/** The live picture of the chosen input, only while this pane is showing. */
function showPreview(deviceId: string): void {
  const want = pane().hidden ? "" : deviceId;
  if (preview?.deviceId === want) return;
  closePreview();
  if (!want) return;
  const cam = cameraVideo(want);
  $("in-video").append(cam.el);
  // If the device wouldn't open, say why under the preview.
  void cam.ready.then(() => {
    if (cameraProblem && preview?.deviceId === want) $("in-note").textContent = cameraProblem;
  });
  preview = { deviceId: want, release: cam.release };
}

function closePreview(): void {
  preview?.release();
  preview = null;
  $("in-video").replaceChildren();
}

function render(): void {
  renderList();
  renderDetail();
}

async function refreshCams(): Promise<void> {
  cams = await listCameras();
  // An input whose device came back under a new id takes the new id.
  let changed = false;
  for (const inp of list) {
    const d = deviceFor(inp, cams);
    if (d && d.deviceId !== inp.deviceId) {
      inp.deviceId = d.deviceId;
      changed = true;
    }
  }
  if (changed) save();
  render();
}

/** Wires Preferences ▸ Inputs. Called once from prefs.ts. */
export function initInputsEditor(): void {
  list = cameraInputs();
  $("in-add").addEventListener("click", () => {
    const inp: VideoInput = { id: crypto.randomUUID(), name: nextInputName(loadInputs()), deviceId: "", deviceLabel: "" };
    // A new input takes the first device no other input uses.
    const used = new Set(list.map((i) => deviceFor(i, cams)?.deviceId));
    const free = cams.find((c) => !used.has(c.deviceId));
    if (free) {
      inp.deviceId = free.deviceId;
      inp.deviceLabel = free.label;
    }
    list.push(inp);
    selected = inp.id;
    save();
    render();
    $<HTMLInputElement>("in-name").select();
  });
  // Sent here by Media ▸ Video Inputs: add the first input if there's none, then point at its device.
  window.addEventListener("prefs-setup", (e) => {
    if ((e as CustomEvent<string>).detail !== "inputs") return;
    if (!list.length) $("in-add").click();
    const dev = $<HTMLSelectElement>("in-device");
    dev.closest(".in-field")?.classList.add("sg-focus");
    dev.focus();
    dev.addEventListener("change", () => dev.closest(".in-field")?.classList.remove("sg-focus"), { once: true });
  });
  $("in-del").addEventListener("click", () => {
    const inp = current();
    if (!inp || !window.confirm(`Remove the video input “${inp.name}”?`)) return;
    list = list.filter((i) => i.id !== inp.id);
    save();
    render();
  });
  $("in-list").addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-id]");
    if (!row) return;
    selected = row.dataset.id!;
    render();
  });
  $("in-list").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const i = list.findIndex((x) => x.id === selected) + (e.key === "ArrowDown" ? 1 : -1);
    if (!list[i]) return;
    selected = list[i].id;
    render();
    $("in-list").querySelector<HTMLElement>(".sel")?.focus();
  });
  $<HTMLInputElement>("in-name").addEventListener("input", () => {
    const inp = current();
    if (!inp) return;
    inp.name = $<HTMLInputElement>("in-name").value.trim() || "Input";
    save();
    renderList();
  });
  $<HTMLSelectElement>("in-device").addEventListener("change", () => {
    const inp = current();
    const v = $<HTMLSelectElement>("in-device").value;
    if (!inp || v === "__missing") return;
    const cam = cams.find((c) => c.deviceId === v);
    inp.deviceId = cam?.deviceId ?? "";
    inp.deviceLabel = cam?.label ?? "";
    save();
    render();
  });
  // Another window changed the list.
  const reload = (): void => {
    list = cameraInputs();
    render();
  };
  void listen(INPUTS_EVENT, reload);
  window.addEventListener("storage", (e) => e.key === INPUTS_STORAGE && reload());
  // The devices are looked up (and the preview opened) when the pane is shown, and closed when it isn't.
  new MutationObserver(() => {
    if (pane().hidden) closePreview();
    else void refreshCams();
  }).observe(pane(), { attributes: true, attributeFilter: ["hidden"] });
  navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    if (!pane().hidden) void refreshCams();
  });
  render();
  if (!pane().hidden) void refreshCams();
}
