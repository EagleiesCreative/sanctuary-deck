// Gets a tagged release ready for the in-app updater (src-tauri/src/update.rs): copies the signed
// Windows installer and its signature into release/ under a name without spaces, and writes
// release/latest.json, which installed copies read to find the update.
//
// Run by the Windows installer workflow after `tauri build` with createUpdaterArtifacts on.
// Usage: node scripts/updater-manifest.mjs <tag, e.g. v0.2.0> <owner/repo>
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [tag, repo] = process.argv.slice(2);
if (!tag || !repo) throw new Error("usage: updater-manifest.mjs <tag> <owner/repo>");

const version = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).version;
// The app compares its own version with this one; a tag that doesn't match would offer the
// same update forever.
if (tag !== `v${version}`) {
  throw new Error(`tag ${tag} doesn't match the app version ${version}: run npm run set-version first`);
}

const dir = "src-tauri/target/release/bundle/nsis";
const exe = readdirSync(dir).find((f) => f.endsWith("-setup.exe"));
if (!exe || !readdirSync(dir).includes(`${exe}.sig`)) {
  throw new Error(`no signed installer in ${dir} (is TAURI_SIGNING_PRIVATE_KEY set?)`);
}

const name = `Sanctuary-Deck_${version}_x64-setup.exe`;
mkdirSync("release", { recursive: true });
copyFileSync(join(dir, exe), join("release", name));
copyFileSync(join(dir, `${exe}.sig`), join("release", `${name}.sig`));

const manifest = {
  version,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature: readFileSync(join(dir, `${exe}.sig`), "utf8").trim(),
      url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
    },
  },
};
writeFileSync(join("release", "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`release/latest.json: ${version} → ${manifest.platforms["windows-x86_64"].url}`);
