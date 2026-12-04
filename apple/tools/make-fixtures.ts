// Writes a sample shared library folder (format 1) exactly as the Windows app lays it out, for the
// Swift tests. Run from the repo root: npx vite-node apple/tools/make-fixtures.ts
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { sharedFiles } from "../../src/shared/sync-diff";
import { DEFAULT_PRESETS, DEFAULT_THEME, type Service, type Song } from "../../src/shared/types";

const out = "apple/StagecastCore/Tests/StagecastCoreTests/Fixtures/windows-folder";

const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]))
      : v;
const pretty = (json: string): string => JSON.stringify(sorted(JSON.parse(json)), null, 2);

const amazing = {
  id: "song-amazing",
  title: "Amazing Grace",
  author: "John Newton",
  futureThing: { a: [1, 2.5] },
  advance: { seconds: 5, loop: true },
  bg: { kind: "image", path: "C:\\Media\\sky.jpg" },
  slides: [
    {
      id: "s1",
      label: "Verse 1",
      text: "Amazing grace, how sweet the sound\nThat saved a wretch like me",
      frame: { x: 6, y: 6, w: 88, h: 88 },
      boxes: [{ id: "b1", text: "Extra", frame: { x: 10, y: 80, w: 30, h: 10 }, style: { size: 5 } }],
      audio: { path: "C:\\Media\\cue.mp3", name: "cue", volume: 0.8, loop: false },
      bg: { kind: "color", value: "#112233" },
    },
    { id: "s2", label: "Verse 1", text: "I once was lost, but now am found", footer: "John Newton" },
  ],
} as unknown as Song;
const plain = { id: "song-plain", title: "Plain", author: "", slides: [{ id: "p1", label: "", text: "Hello" }] } as Song;
const service = {
  id: "svc-1",
  name: "1 Dec Morning",
  date: "2026-12-01",
  updatedAt: 1764000000000,
  items: [
    { id: "i1", header: { title: "Worship", color: "#2b5ea8" } },
    { id: "i2", songId: "song-amazing", macroId: "m1" },
  ],
} as Service;

const files = sharedFiles({ songs: [amazing, plain], services: [service], theme: DEFAULT_THEME, presets: DEFAULT_PRESETS });
rmSync(out, { recursive: true, force: true });
for (const d of ["songs", "services", "trash"]) mkdirSync(`${out}/${d}`, { recursive: true });
writeFileSync(`${out}/stagecast-library.json`, '{\n  "format": 1\n}');
for (const [key, json] of files) {
  const path = key === "look" ? `${out}/look.json` : `${out}/${key.startsWith("song:") ? "songs" : "services"}/${key.slice(key.indexOf(":") + 1)}.json`;
  writeFileSync(path, pretty(json));
}
