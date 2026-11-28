// Fetches the Open Media Transport libraries (libomt + the libvmx codec, MIT licensed) that
// Sanctuary Deck ships for its OMT outputs, into src-tauri/omt/<platform>/ (not checked in).
// Runs after `npm install` / `npm ci`; does nothing when the files are already there.
// The release zip is pinned by version and checked against its SHA-256.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

const VERSION = "1.0.0.19";
const URL = `https://github.com/openmediatransport/libomtnet/releases/download/v${VERSION}/OpenMediaTransport.Binaries.Release.v${VERSION}.zip`;
const SHA256 = "c62460174499dabe703e3e57372daf5f1dd95f890355d11e30052b9ed35bdac4";

/** Files kept, by platform folder: zip path -> file name. */
const FILES = {
  macos: { "Libraries/MacOS/libomt.dylib": "libomt.dylib", "Libraries/MacOS/libvmx.dylib": "libvmx.dylib" },
  windows: { "Libraries/Winx64/libomt.dll": "libomt.dll", "Libraries/Winx64/libvmx.dll": "libvmx.dll" },
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "omt");
const stamp = join(root, "VERSION");
const all = Object.entries(FILES).flatMap(([dir, files]) => Object.values(files).map((f) => join(root, dir, f)));

if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === VERSION && all.every((f) => existsSync(f))) {
  process.exit(0);
}

console.log(`Fetching Open Media Transport ${VERSION} libraries…`);
const res = await fetch(URL);
if (!res.ok) throw new Error(`OMT download failed: HTTP ${res.status} for ${URL}`);
const zip = new Uint8Array(await res.arrayBuffer());
const got = createHash("sha256").update(zip).digest("hex");
if (got !== SHA256) throw new Error(`OMT download has the wrong checksum ${got}, expected ${SHA256}`);

const wanted = new Set(["LICENSE.txt", ...Object.values(FILES).flatMap((f) => Object.keys(f))]);
const entries = unzipSync(zip, { filter: (f) => wanted.has(f.name) });
for (const [dir, files] of Object.entries(FILES)) {
  mkdirSync(join(root, dir), { recursive: true });
  for (const [from, to] of Object.entries(files)) {
    if (!entries[from]) throw new Error(`OMT zip has no ${from}`);
    writeFileSync(join(root, dir, to), entries[from]);
  }
}
if (entries["LICENSE.txt"]) writeFileSync(join(root, "LICENSE.txt"), entries["LICENSE.txt"]);
writeFileSync(stamp, `${VERSION}\n`);
console.log(`OMT libraries are in ${root}`);
