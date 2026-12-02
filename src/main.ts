import "./base.css";
import "./styles.css";
import { hydrateIcons } from "./shared/icons";
import { noBrowserMenu } from "./shared/render";

noBrowserMenu();
import { loadLibrary } from "./shared/store";
import { initBundles } from "./operator/bundle";
import { initUpdates } from "./operator/updates";
import { type Theme } from "./shared/types";
import { invoke } from "@tauri-apps/api/core";
import { $, esc, initDom, toast } from "./operator/dom";
import { SCRIPTURE_HINT, renderBibleSelect, initScripture } from "./operator/scripture";
import { initListen } from "./operator/listen";
import { applyZoom, initWiring } from "./operator/wiring";
import { setBin, setItab, initTabs } from "./operator/tabs";
import { lib, live, ui, itemSong, firstSong, initState } from "./operator/state";
import { renderLibrary } from "./operator/library";
import { renderMedia, initMedia } from "./operator/media";
import { renderPlaylist, renderStack, refreshOutputs } from "./operator/show-view";
import { push } from "./operator/frame";
import { LIVE_KEY, RESUME_MAX_AGE_MS, goLive } from "./operator/navigation";
import { loadFonts } from "./operator/editor/fonts";
import { initMenu } from "./operator/menu";
import { initVariables } from "./operator/variables";
import { initCountdowns, renderCountdowns } from "./operator/countdowns";
import { initAudio } from "./operator/audio";
import { initOverlays, renderOverlays } from "./operator/overlays";
import { initMacros, renderMacroStrip } from "./operator/macros";
import { initMediaLayer } from "./operator/media-layer";
import { initPlayers } from "./operator/players";
import { bindActiveService, initServices, switchService } from "./operator/services";
import { checkMedia, initSync, initSyncUi } from "./operator/sync";
import { initMediaFolder } from "./operator/media-folder";
import { initPlaylistDrag } from "./operator/playlist";
import { initLibraryFolders } from "./operator/library";
import { initContextMenus } from "./operator/context-menus";

// Each module wires its own controls; the order matches the old single file.
initDom();
initState();
initTabs();
initScripture();
initListen();
initMedia();
initLibraryFolders();
initPlaylistDrag();
initContextMenus();
initMenu();
initWiring();
initCountdowns();
initAudio();
initOverlays();
initMacros();
initMediaLayer();
initPlayers();
initServices();
initVariables();
initSyncUi();
initMediaFolder(() => void checkMedia());

// ---------------------------------------------------------------- boot

async function boot(): Promise<void> {
  hydrateIcons();
  $("sc-results").innerHTML = SCRIPTURE_HINT;
  applyZoom();
  setBin("songs");
  setItab("timers");

  const { lib: loaded, notice } = await loadLibrary();
  Object.assign(lib, loaded);
  // Preferences keeps the default text style under its own key; pick up the latest on start.
  try {
    const saved = localStorage.getItem("stagecast.theme");
    if (saved) lib.theme = { ...lib.theme, ...(JSON.parse(saved) as Partial<Theme>) };
  } catch {
    /* use the theme from the library */
  }
  bindActiveService();
  ui.booted = true;

  ui.selected = lib.playlist.length ? 0 : -1;
  if (!itemSong(ui.selected)) ui.selected = firstSong();
  renderLibrary();
  renderMedia();
  renderPlaylist();
  renderStack();
  renderCountdowns();
  renderOverlays();
  renderMacroStrip();
  push(false);
  // The shared library folder (if any) may bring newer songs and services from other computers.
  await initSync();
  // Bundles double-clicked to start the app, or while it runs.
  initBundles();
  initUpdates();
  void checkMedia();
  void refreshOutputs();
  void renderBibleSelect();
  if (notice) toast(notice);
  startRemoteIfOn();
  await offerResume();
}

/** Turns the phone remote back on at launch if it was on (Preferences ▸ Remote owns the switch). */
function startRemoteIfOn(): void {
  try {
    if (localStorage.getItem("stagecast.remote.on") !== "1") return;
    const pin = localStorage.getItem("stagecast.remote.pin");
    void invoke("remote_start", { pin }).catch((err: unknown) => toast(`The phone remote could not start: ${String(err)}`));
  } catch {
    /* storage unavailable: remote stays off */
  }
}

/** After a crash or a quit mid-service, offers to put the last live slide back up. Never automatic. */
async function offerResume(): Promise<void> {
  type Saved = { itemId: string | null; slide: number; at: number };
  let saved: Saved | null;
  try {
    saved = JSON.parse(localStorage.getItem(LIVE_KEY) ?? "null") as Saved | null;
  } catch {
    return;
  }
  if (!saved?.itemId || Date.now() - saved.at > RESUME_MAX_AGE_MS) return;
  // The item may be in another service than the one shown now.
  const svc = lib.services.find((s) => s.items.some((p) => p.id === saved.itemId));
  if (!svc) return;
  const item = svc.items.findIndex((p) => p.id === saved.itemId);
  const song = lib.songs.find((x) => x.id === svc.items[item]?.songId);
  if (!song?.slides[saved.slide]) return;
  // A bar in the window, not a system dialog: it doesn't block the show, and a reloaded window
  // can't leave a dialog behind that no longer answers.
  const bar = document.createElement("div");
  bar.className = "resume-bar";
  bar.setAttribute("role", "alert");
  bar.innerHTML = `<span class="grow">Resume “${esc(song.title)}”, slide ${saved.slide + 1}?</span>
    <button class="btn" data-act="no">Dismiss</button><button class="btn" data-act="yes">Resume</button>`;
  const done = (yes: boolean) => {
    bar.remove();
    if (yes) {
      switchService(svc.id);
      goLive(item, saved.slide, false);
    }
    else push(); // outputs may still show the old slide; make them match "nothing live"
  };
  bar.addEventListener("click", (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act) done(act === "yes");
  });
  // Going live on anything else answers it.
  window.setTimeout(() => {
    const stop = window.setInterval(() => {
      if (!bar.isConnected) window.clearInterval(stop);
      else if (live.item >= 0) {
        bar.remove();
        window.clearInterval(stop);
      }
    }, 500);
  }, 0);
  document.body.appendChild(bar);
}

void boot();
void loadFonts();
