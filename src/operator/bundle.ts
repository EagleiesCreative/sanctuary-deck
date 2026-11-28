// Export and import of Sanctuary Bundles (.snct): see src/shared/bundle.ts for what goes in.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { BUNDLE_EXT, packBundle, parseManifest, unpackBundle, type BundleSelection } from "../shared/bundle";
import { plural, toast } from "./dom";
import { reportError } from "./import";
import { openFolder, renderLibrary } from "./library";
import { renderMedia } from "./media";
import { mediaFolder } from "./media-folder";
import { switchService } from "./services";
import { lib, persist } from "./state";
import { setBin } from "./tabs";

const FILTER = [{ name: "Sanctuary Bundle", extensions: [BUNDLE_EXT] }];

/** A file name from a title: no characters Windows or macOS refuse. */
const safeFileName = (title: string): string => title.replace(/[\u0000-\u001f/\\:*?"<>|]/g, "-").trim().slice(0, 80) || "Sanctuary Bundle";

/** Asks where to save, then writes the bundle. */
export async function exportBundle(sel: BundleSelection): Promise<void> {
  const { manifest, files } = packBundle(lib, sel);
  if (!manifest.songs.length && !manifest.folders.length && !manifest.playlist) {
    toast("Nothing to export");
    return;
  }
  const dest = await save({ title: "Export Sanctuary Bundle", defaultPath: `${safeFileName(manifest.title)}.${BUNDLE_EXT}`, filters: FILTER });
  if (!dest) return;
  toast(`Exporting “${manifest.title}”…`);
  try {
    const missing = await invoke<string[]>("bundle_export", { dest, manifest: JSON.stringify(manifest), files });
    const songs = manifest.songs.filter((s) => !s.kind || s.kind === "song").length;
    const packed = files.length - missing.length;
    toast(
      `Exported ${plural(songs, "song")}${packed ? ` with ${plural(packed, "media file")}` : ""}` +
        (missing.length ? ` · ${plural(missing.length, "file")} not found on this computer, left out` : ""),
    );
  } catch (err) {
    reportError("Could not export the bundle.", err);
  }
}

/** Opens a bundle and adds what it holds to the library. */
export async function importBundle(path: string): Promise<void> {
  try {
    const opened = await invoke<{ manifest: string; files: [string, string][] }>("bundle_import", { path, teamDir: mediaFolder() || null });
    const manifest = parseManifest(opened.manifest);
    const res = unpackBundle(lib, manifest, new Map(opened.files));
    persist();
    renderLibrary();
    if (manifest.media.length) renderMedia();
    if (res.serviceId) switchService(res.serviceId);
    else {
      setBin("songs");
      if (res.folder) openFolder(res.folder);
    }
    const parts = [res.added ? `${plural(res.added, "song")} added` : "", res.existing ? `${plural(res.existing, "song")} already here` : ""].filter(Boolean);
    toast(`Imported “${manifest.title}”${parts.length ? ` · ${parts.join(", ")}` : ""}${res.serviceId ? " · playlist opened" : ""}`);
  } catch (err) {
    reportError("Could not import the bundle.", err);
  }
}

/** File ▸ Import ▸ Sanctuary Bundle… */
export async function pickBundle(): Promise<void> {
  const picked = await open({ title: "Import Sanctuary Bundle", multiple: true, filters: FILTER });
  const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
  for (const p of paths) await importBundle(p);
}

/** Imports bundles opened by double-click: any waiting from launch, and later ones as they come. */
async function importOpened(): Promise<void> {
  const paths = await invoke<string[]>("take_opened_files").catch(() => []);
  for (const p of paths) await importBundle(p);
}

/** Wires double-clicked bundles. Called once from main.ts, after the library has loaded. */
export function initBundles(): void {
  void listen("files-opened", () => void importOpened());
  void importOpened();
}
