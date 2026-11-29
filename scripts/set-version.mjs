// Sets the app version everywhere it is written (before tagging a release).
// Usage: npm run set-version 0.2.0   then commit, and push the tag v0.2.0.
import { readFileSync, writeFileSync } from "node:fs";

const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v ?? "")) throw new Error("usage: npm run set-version <major.minor.patch>");

const swap = (path, re, to) => {
  const s = readFileSync(path, "utf8");
  if (!re.test(s)) throw new Error(`no version found in ${path}`);
  writeFileSync(path, s.replace(re, to));
};
swap("package.json", /^(  "version": ")[^"]+/m, `$1${v}`);
swap("package-lock.json", /^(  "version": ")[^"]+/m, `$1${v}`);
swap("package-lock.json", /("": \{\r?\n      "name": "stagecast",\r?\n      "version": ")[^"]+/, `$1${v}`);
swap("src-tauri/tauri.conf.json", /^(  "version": ")[^"]+/m, `$1${v}`);
swap("src-tauri/Cargo.toml", /^(version = ")[^"]+/m, `$1${v}`);
swap("src-tauri/Cargo.lock", /(name = "stagecast"\r?\nversion = ")[^"]+/, `$1${v}`);
console.log(`Version set to ${v}. Commit, then: git tag v${v} && git push origin v${v}`);
