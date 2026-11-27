import { type BinTab, type InspTab } from "./state";
import { $ } from "./dom";
import { closeLiveThumbs, renderMedia } from "./media";
import { scInput } from "./scripture";
import { renderLibrary } from "./library";

// ---------------------------------------------------------------- tabs: bin, inspector, mode

export function setBin(tab: BinTab): void {
  $("bin-root").textContent = tab === "media" ? "Media" : "Library";
  $("bin-name").textContent = tab === "songs" ? "Songs" : tab === "scripture" ? "Scripture" : "Media";
  document.querySelectorAll<HTMLElement>(".side-row[data-bin]").forEach((b) => b.classList.toggle("active", b.dataset.bin === tab));
  $("tools-songs").hidden = tab !== "songs";
  $("tools-scripture").hidden = tab !== "scripture";
  $("tools-media").hidden = tab !== "media";
  $("library").hidden = tab !== "songs";
  $("sc-results").hidden = tab !== "scripture";
  $("media-grid").hidden = tab !== "media";
  // Live camera thumbnails run only while they can be seen.
  // Redraws the lists beside the bin (their marks) and, for Media, the right kind.
  renderMedia();
  renderLibrary();
  if (tab !== "media") closeLiveThumbs();
  if (tab === "scripture") scInput.focus();
}

export function setItab(tab: InspTab): void {
  document.querySelectorAll<HTMLElement>("[data-itab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.itab === tab)));
  $("itab-timers").hidden = tab !== "timers";
  $("itab-messages").hidden = tab !== "messages";
  $("itab-props").hidden = tab !== "props";
  $("itab-audio").hidden = tab !== "audio";
}

export function setModeTabs(mode: "show" | "edit" | "reflow"): void {
  document.querySelectorAll<HTMLElement>(".toolbar [data-mode]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === mode)));
}

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initTabs(): void {

  document.querySelectorAll<HTMLElement>("[data-bin]").forEach((b) => b.addEventListener("click", () => setBin(b.dataset.bin as BinTab)));
  document.querySelectorAll<HTMLElement>("[data-itab]").forEach((b) => b.addEventListener("click", () => setItab(b.dataset.itab as InspTab)));
}
