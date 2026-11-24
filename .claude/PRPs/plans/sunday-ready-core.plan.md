# Plan: Sunday-ready core

## Summary
Make Stagecast safe and complete enough to replace PPT-in-vMix for one Sunday service. The library moves from `localStorage` to a crash-safe file on disk with rolling backups. Two key outputs ("Key (black)" and "Key (green)") are added for vMix. Bible translations can be imported, such as Indonesian TB, and chosen per service. Importing several `.txt` lyric files at once is fixed. Clipboard and single-file `.txt` import already work and are kept as they are.

## User Story
As a volunteer lyrics operator, I want my songs safely saved, my lyrics keyed cleanly into vMix, and Indonesian scripture available, so I can run the whole Sunday service from Stagecast without falling back to PowerPoint.

## Problem → Solution
The library is one `localStorage` entry (size-limited, no backups, lost if WebView storage is cleared). Outputs always draw a full background, so vMix can't key them. Only the bundled KJV can be shown. Picking several `.txt` files opens the editor once per file, and only the last one survives.
→ The library is saved as a file in the app data folder, written atomically, with rolling backups and automatic recovery. Key outputs draw text on solid black or green for a vMix luma or chroma key. Bible translations are imported from JSON and chosen in the Scripture tab. Several `.txt` files become several songs in one go.

## Metadata
- **Complexity**: Large
- **Source PRD**: `.claude/PRPs/prds/stagecast.prd.md`
- **PRD Phase**: Phase 1, Sunday-ready core
- **Estimated Files**: 13 (3 new)

---

## UX Design

### Before
```
Displays…  role: [Off | Audience | Stage | Stream]
Scripture tab: [John 3:16 ________] [1 verse per slide ▾]      (KJV only)
File ▸ Import ▸ Text File… (pick 3 files) → editor shows only the last one
Library: silently in localStorage; a bad write or cleared storage = everything gone
```

### After
```
Displays…  role: [Off | Audience | Stage | Stream | Key (black) | Key (green)]
Scripture tab: [Yoh 3:16 ________] [TB ▾] [1 verse per slide ▾]
File ▸ Import ▸ Bible Translation…   (JSON file → appears in the TB ▾ list)
File ▸ Import ▸ Text File… (pick 3 files) → 3 songs added, toast "Imported 3 songs"
Library: library.json in the app data folder + backups/; if the file is damaged,
         the newest good backup loads and a toast says so
```

### Interaction Changes
| Touchpoint | Before | After | Notes |
|---|---|---|---|
| Displays role select (`src/prefs.ts:138`) | 4 options | 6 options | New: Key (black), Key (green) |
| Scripture toolbar (`index.html:296`) | Verses-per-slide only | Adds a compact translation select before it | Remembered per machine |
| File ▸ Import menu (`src-tauri/src/lib.rs` `build_menu`) | Images/Videos, PowerPoint, Text, Clipboard | Adds "Bible Translation…" | Keeps the menu bar the home of rare actions (CLAUDE.md rule) |
| Import several `.txt` files | Editor opens N times, only the last survives | N songs created directly and added to the playlist | One file still opens the editor (unchanged) |
| App start | Sync `localStorage` read | Async disk read; first run migrates `localStorage` | `localStorage` copy is left in place as an extra backup |
| Damaged library file | N/A | Newest valid backup loads; toast explains | |

---

## Mandatory Reading

| Priority | File | Lines | Why |
|---|---|---|---|
| P0 | `src/shared/store.ts` | 1-155 | `Library` type, `loadLibrary` normalisation and migration, `saveLibrary`, `parseLyrics`, `titleFromText` |
| P0 | `src/main.ts` | 98-181 | Module-level `const lib = loadLibrary()`, `persist`, `buildFrame`, `push` |
| P0 | `src/main.ts` | 1525-1631 | Import pipeline: `reportError`, `readBytes`, `saveMedia`, `importPptx`, `importText`, `importPaths` |
| P0 | `src/main.ts` | 2325-2339 | Boot sequence, which becomes async |
| P0 | `src-tauri/src/lib.rs` | all | Commands, `ROLES`, `parse_output_label`, `PREFS_LOCK`, `spawn_blocking` pattern, `build_menu`, tests module |
| P1 | `src/shared/bible.ts` | 1-212 | `RawBible`, `BOOKS`, `loadBible` cache, `resolveBook` prefix match, `buildScriptureSong` footer uses `bible.abbr` |
| P1 | `src/shared/render.ts` | 94-227 | `audience()` renderer and `createRenderer` switch, extended for key roles |
| P1 | `src/main.ts` | 1343-1400 | Scripture panel: `bible` state, `ensureBible`, `updateScripture`, `SCRIPTURE_HINT` |
| P1 | `src/prefs.ts` | 123-171 | Output role `<select>` and `setOutput` |
| P2 | `src/shared/types.ts` | 1, 121-156 | `Role`, `Frame`, `OutputInfo` |
| P2 | `src/output.ts` | all | Role parsing from the URL |
| P2 | `index.html` | 36-40, 292-302 | Status dots, scripture toolbar |
| P2 | `src/prefs.ts` | 32-49 | Reads `stagecast.v1` only as a theme fallback. Leave it; `stagecast.theme` normally exists. |

## External Documentation

| Topic | Source | Key Takeaway |
|---|---|---|
| Atomic replace on Windows | Rust `std::fs::rename` docs | On Windows it uses `MoveFileExW` with `MOVEFILE_REPLACE_EXISTING`, so write-temp-then-rename replaces the old file on both OSes |
| vMix keying | vMix docs, "Colour Key" / "Luma Key" | Luma key on black and chroma key on green both work on a window-capture input; true alpha needs NDI (Phase 3) |

No other external research needed. Everything else uses established internal patterns.

---

## Patterns to Mirror

### NAMING_CONVENTION
```ts
// SOURCE: src/shared/store.ts:3,117,149
const KEY = "stagecast.v1";
export function loadLibrary(): Library { … }
export function saveLibrary(lib: Library): void { … }
```
```rust
// SOURCE: src-tauri/src/lib.rs (commands are snake_case, async when they touch windows or disk)
#[tauri::command]
async fn save_media(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> { … }
```
Frontend constants: `UPPER_SNAKE`. Functions: `camelCase` with a one-line `/** doc */` explaining *why*. localStorage keys are prefixed `stagecast.`.

### ERROR_HANDLING
```ts
// SOURCE: src/main.ts:1527-1530: user-visible failures
function reportError(what: string, err: unknown): void {
  console.error(what, err);
  void alertBox(`${what}\n\n${err instanceof Error ? err.message : String(err)}`, { title: "Stagecast", kind: "error" });
}
// SOURCE: src/main.ts:83: non-blocking feedback
toast(`Imported “${song.title}” · ${plural(slides.length, "slide")}`);
```
```rust
// SOURCE: src-tauri/src/lib.rs save_media: errors become String for the frontend; blocking I/O off the async runtime
tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
})
.await
.map_err(|e| e.to_string())?
```

### LOGGING_PATTERN
```ts
// SOURCE: src/shared/store.ts:144,153
console.warn("Could not read saved library, starting fresh", err);
// SOURCE: src/main.ts:442
console.error("could not query displays", err);
```
There's no logging framework. Use `console.warn` for recoverable problems and `console.error` for failures. Rust doesn't log; it returns `Err(String)`.

### REPOSITORY_PATTERN (data access)
```ts
// SOURCE: src/shared/store.ts:117-147: normalise whatever was saved, defaults for missing fields
return {
  songs: parsed.songs,
  playlist: parsed.playlist,
  media: Array.isArray(parsed.media) ? parsed.media : [],
  theme: { ...DEFAULT_THEME, ...(parsed.theme ?? {}) },
  presets: Array.isArray(parsed.presets) ? parsed.presets.map((p) => ({ ...p, style: { ...DEFAULT_THEME, ...p.style } })) : freshPresets(),
};
```

### SERVICE_PATTERN (shared lock and validation in commands)
```rust
// SOURCE: src-tauri/src/lib.rs: allow-list input, then a static lock for one-at-a-time work
const PREFS_TABS: [&str; 2] = ["general", "displays"];
static PREFS_LOCK: Mutex<()> = Mutex::new(());
let _guard = PREFS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
```

### TEST_STRUCTURE
```rust
// SOURCE: src-tauri/src/lib.rs (bottom)
#[cfg(test)]
mod tests {
    use super::parse_output_label;
    #[test]
    fn parses_valid_label() {
        assert_eq!(parse_output_label("output-2-stage-7"), Some((2, "stage".to_string())));
    }
}
```
The frontend has no tests yet. This plan adds Vitest (`src/shared/*.test.ts`) for pure functions only.

---

## Files to Change

| File | Action | Justification |
|---|---|---|
| `src-tauri/src/storage.rs` | CREATE | Library file I/O (atomic write, backups, recovery) and Bible translation files; pure functions plus unit tests |
| `src-tauri/src/lib.rs` | UPDATE | `mod storage;`, new commands, `ROLES` + key roles, menu item `import_bible`, register handlers |
| `src/shared/types.ts` | UPDATE | `Role` gains `"key"` and `"chroma"` |
| `src/shared/store.ts` | UPDATE | `normalizeLibrary` (pure), async `loadLibrary` with migration and recovery, queued `saveLibrary` |
| `src/shared/store.test.ts` | CREATE | Tests for `normalizeLibrary` and `parseLyrics` |
| `src/shared/bible.ts` | UPDATE | Translations by abbreviation, `validateBible`, book names from file |
| `src/shared/bible.test.ts` | CREATE | Tests for `validateBible`, `parseRef` with Indonesian book names |
| `src/shared/render.ts` | UPDATE | Key renderer variant of `audience()` |
| `src/output.ts` | UPDATE | Accept `key` and `chroma` roles |
| `src/prefs.ts` | UPDATE | Two new role options |
| `src/main.ts` | UPDATE | Async boot, save-failure toast, recovery notice, translation select and import, batch `.txt` import, status dots |
| `index.html` | UPDATE | `#sc-bible` select, hidden `st-key` and `st-chroma` dots |
| `package.json` | UPDATE | `vitest` devDependency, `"test": "vitest run"` script |

## NOT Building

- One file per song or a library folder layout (Phase 5, Team sync). Phase 1 keeps a single `library.json`.
- NDI or true alpha output (Phase 3).
- Bundling Indonesian TB. Its licence isn't confirmed, so users import it.
- Converters from other Bible formats (OSIS, Zefania, USFM). Only the Stagecast JSON format is accepted.
- A UI to browse or restore backups. Recovery is automatic; manual restore means copying a file.
- Changing which role shows lower thirds (`stream`) or the stage display.
- Close or quit flushing logic. Saves are immediate (see Task 4), so there's nothing to flush.

---

## Step-by-Step Tasks

### Task 1: Rust storage module
- **ACTION**: Create `src-tauri/src/storage.rs` with pure, testable functions that take a base `&Path` (the app data dir) and don't use Tauri types.
- **IMPLEMENT**:
  - `pub struct SaveState { pub last_seq: u64, pub last_backup_secs: Option<u64> }` with a `pub const fn new() -> Self` (needed for a `static Mutex`).
  - `pub fn read_library(dir: &Path) -> Result<Option<Loaded>, String>`, where `pub struct Loaded { pub json: String, pub recovered_from: Option<String> }` (derive `serde::Serialize`, `#[serde(rename_all = "camelCase")]`).
    - Missing `library.json` with no backups → `Ok(None)`.
    - Read `library.json` and check it with `serde_json::from_str::<serde_json::Value>`. If it's valid, return it.
    - If it's missing or invalid, go through `backups/` newest first (file names sort by time) and return the first valid one with `recovered_from: Some(file_name)`.
    - If nothing is valid but files exist → `Err("library file is damaged and no valid backup was found")`.
  - `pub fn write_library(dir: &Path, json: &str, seq: u64, now_secs: u64, state: &mut SaveState) -> Result<bool, String>`:
    - If `seq <= state.last_seq`, return `Ok(false)` (an older save arrived late).
    - Reject JSON that doesn't parse, so the app never writes garbage.
    - `create_dir_all(dir)`.
    - Back up if `library.json` exists and either `last_backup_secs` is `None` or at least `BACKUP_INTERVAL_SECS = 600` seconds have passed. Copy it to `backups/library-{now_secs:012}.json` (zero-padded so names sort by time), then `prune_backups(dir, KEEP_BACKUPS = 20)`.
    - Write to `library.json.tmp`, call `sync_all()`, then `rename` it over `library.json`.
    - Update the state and return `Ok(true)`.
  - `fn prune_backups(dir: &Path, keep: usize)` deletes the oldest `library-*.json` files beyond `keep`.
  - Bibles: `pub fn valid_abbr(abbr: &str) -> bool` (1–12 ASCII alphanumeric characters). `pub fn list_bibles(dir: &Path) -> Vec<String>` returns the file stems of `bibles/*.json` that pass `valid_abbr`, sorted. `pub fn write_bible(dir, abbr, json)` validates the abbreviation and that the JSON parses, then writes atomically like the library. `pub fn read_bible(dir, abbr)` validates the abbreviation, then reads.
- **MIRROR**: ERROR_HANDLING (Rust), naming. Return `Result<_, String>` with `map_err(|e| e.to_string())`.
- **IMPORTS**: `std::fs`, `std::io::Write`, `std::path::{Path, PathBuf}`, `serde::Serialize`.
- **GOTCHA**: Never build a path from `abbr` before `valid_abbr` passes; that blocks path traversal like `../x`. Keep `library.json.tmp` in the same directory as the target, or `rename` can fail across volumes. Backups copy the *old* file before overwriting it, so they hold the previous good state.
- **VALIDATE**: Unit tests in `storage.rs` using a unique temp dir (`std::env::temp_dir().join(format!("stagecast-test-{}-{}", std::process::id(), name))`, removed at the end). Cover: a round trip; a stale seq ignored; invalid JSON rejected; a damaged main file recovered from the newest backup; the backup interval respected; pruning keeps 20; `valid_abbr` rejects `""`, `"../x"`, `"a b"`, and a 13-character name.

### Task 2: Wire storage commands, key roles and menu in `lib.rs`
- **ACTION**: Expose storage to the frontend and register the new roles and menu item.
- **IMPLEMENT**:
  - `mod storage;` and `static SAVE_STATE: Mutex<storage::SaveState> = Mutex::new(storage::SaveState::new());`
  - A helper `fn data_dir(app: &AppHandle) -> Result<PathBuf, String>` returning `app.path().app_data_dir()`.
  - Commands, each `async` with its I/O inside `tauri::async_runtime::spawn_blocking`:
    - `load_library(app) -> Result<Option<storage::Loaded>, String>`
    - `save_library(app, json: String, seq: u64) -> Result<bool, String>`. Lock `SAVE_STATE` *inside* the blocking closure with `unwrap_or_else(|e| e.into_inner())`. Compute `now_secs` from `SystemTime::now()`, mirroring `save_media`.
    - `list_bibles(app) -> Result<Vec<String>, String>`
    - `save_bible(app, abbr: String, json: String) -> Result<(), String>`
    - `read_bible(app, abbr: String) -> Result<String, String>`
  - Change `ROLES` to `[&str; 5] = ["audience", "stage", "stream", "key", "chroma"]`. Role names must not contain `-`, because `parse_output_label` splits on it.
  - In `build_menu`, add `.item(&item("import_bible", "Bible Translation…", None)?)` to the Import submenu after "Text File…".
  - Add all five commands to `generate_handler!`.
- **MIRROR**: SERVICE_PATTERN (static lock), ERROR_HANDLING (`spawn_blocking`).
- **IMPORTS**: `std::path::PathBuf`.
- **GOTCHA**: Don't hold the `std::sync::Mutex` guard across an `.await`. Take it only inside the `spawn_blocking` closure. `SystemTime` before 1970 should fall back to `0`, mirroring `save_media`.
- **VALIDATE**: `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`, `cargo test`.

### Task 3: `Role` type, output entry and Preferences options
- **ACTION**: Make the new roles available everywhere a role is typed or parsed.
- **IMPLEMENT**:
  - `src/shared/types.ts:1`: `export type Role = "audience" | "stage" | "stream" | "key" | "chroma";`
  - `src/output.ts:7`: `const ROLES: Role[] = ["audience", "stage", "stream", "key", "chroma"];` and `const role: Role = ROLES.includes(requested as Role) ? (requested as Role) : "audience";`
  - `src/prefs.ts:138`: append `${opt("key", "Key (black)")}${opt("chroma", "Key (green)")}`.
  - `index.html:39`: add `<span class="dot hidden-dot" id="st-key"></span><span class="dot hidden-dot" id="st-chroma"></span>`.
  - `src/main.ts:433`: change the loop to `["audience", "stage", "stream", "key", "chroma"] as const`.
- **MIRROR**: The existing `stream` hidden-dot pattern.
- **GOTCHA**: `renderOutputDots` calls `$()` for each role id. Without the new dot elements it throws on boot.
- **VALIDATE**: `npx tsc --noEmit`.

### Task 4: Disk-backed `store.ts`
- **ACTION**: Replace the `localStorage` load and save with disk storage, keeping the normalisation logic.
- **IMPLEMENT**:
  - Extract lines 121–140 into `export function normalizeLibrary(parsed: Partial<Library>): Library | null`. It returns `null` when `songs` or `playlist` isn't an array, and keeps the "Slide N" fold-in loop.
  - `export async function loadLibrary(): Promise<{ lib: Library; notice?: string }>`:
    1. `const loaded = await invoke<{ json: string; recoveredFrom?: string } | null>("load_library")`. If it's present and normalises, return it, with `notice` set to "Recovered your library from a backup (…)" when `recoveredFrom` is present.
    2. Otherwise, if `localStorage.getItem(KEY)` normalises, it's a first-run migration. Call `saveLibrary(lib)` and return `{ lib, notice: "Moved your library to a file on disk" }`. Leave the `localStorage` entry in place as an extra backup.
    3. Otherwise return `{ lib: seed() }` and save it.
    4. Wrap step 1 in `try/catch`. On an error, return `seed()` but **don't save**, so a damaged file is never overwritten. Return `notice: "Could not open your library: <err>. Changes this session will not be saved."` and set a module flag `savingDisabled = true` that makes `saveLibrary` a no-op.
  - `saveLibrary(lib: Library): void` stays synchronous for the 15 existing `persist()` callers. It uses a module-level `seq` counter and a single in-flight queue: if a save is running, set `pending = lib` and return. When the running save finishes, save `pending` once. Each call does `invoke("save_library", { json: JSON.stringify(lib), seq: ++seq })`.
  - `export function onSaveError(cb: (err: unknown) => void)` registers a callback the queue calls on failure.
- **MIRROR**: REPOSITORY_PATTERN, LOGGING_PATTERN (`console.warn`).
- **IMPORTS**: `import { invoke } from "@tauri-apps/api/core";`
- **GOTCHA**: `seq` must increase across the session. Rust drops a save whose seq is ≤ the last one written, which keeps a late-arriving old save from overwriting a newer one. Tauri maps command arguments by name, and `json` and `seq` are single words, so no camelCase or snake_case mismatch arises. Stringify at *send* time, not at queue time, so the pending save carries the latest state.
- **VALIDATE**: `src/shared/store.test.ts` with `normalizeLibrary` cases: missing arrays → `null`; a missing `media` → `[]`; old presets get `DEFAULT_THEME` fields; "Slide 2" after "Verse 1" → "Verse 1". Also existing `parseLyrics` behaviour (a `[Verse 1]` label; an unlabelled block continues the previous section).

### Task 5: Async boot in `main.ts`
- **ACTION**: Load the library before the first render, without top-level `await`. The build target (Vite default, TS `ES2020`) doesn't support it.
- **IMPLEMENT**:
  - Line 100: `const lib: Library = { songs: [], playlist: [], media: [], theme: { ...DEFAULT_THEME }, presets: [] };` so every module-level reference still works.
  - Move lines 101–107 (the `stagecast.theme` merge) into `boot()`, after loading.
  - Line 110: `let selected = -1;`. Set it in `boot()`.
  - Replace the boot block (lines 2327–2339) with `async function boot(): Promise<void> { const { lib: loaded, notice } = await loadLibrary(); Object.assign(lib, loaded); …theme merge…; selected = lib.playlist.length ? 0 : -1; if (!itemSong(selected)) selected = firstSong(); …the existing render calls…; void renderBibleSelect(); if (notice) toast(notice); }` followed by `void boot();`.
  - Register once at module level: `onSaveError((err) => { console.error("could not save library", err); toast("Could not save: check disk space and permissions"); })`. Throttle it to one toast per 30 seconds.
- **MIRROR**: The boot order already in lines 2327–2339. `toast` for feedback.
- **IMPORTS**: `type Library` and `onSaveError` from `./shared/store`; `DEFAULT_THEME` from `./shared/types` (check it's already imported in the `import {` block at line 13).
- **GOTCHA**: `Object.assign(lib, loaded)` replaces the arrays on the same `lib` object, so closures that captured `lib` stay valid. Any module-level code that reads `lib.playlist` *before* boot (for example `selected` at line 110) must move into `boot()`. Search for `lib.` usages outside functions. Listeners registered at module level (`theme-changed`, `output-ready`) may fire before boot finishes. They work on the empty library and are harmless, because `push()` sends an empty frame. But a `theme-changed` before boot would call `persist()` with the empty library. Guard `persist` with a `booted` flag.
- **VALIDATE**: `npx tsc --noEmit`. Then `npm run tauri dev`: the app opens with the old library migrated, and the toast "Moved your library to a file on disk" appears once.

### Task 6: Bible translations in `bible.ts`
- **ACTION**: Support the bundled KJV plus imported translations, keyed by abbreviation.
- **IMPLEMENT**:
  - Extend `RawBible.books` items to `{ name?: string; chapters: string[][] }`.
  - `export function validateBible(raw: unknown): RawBible`. It throws a clear `Error` unless the value has a string `name`, an `abbr` that is 1–12 alphanumeric characters, and `books.length === 66` where every chapter is an array of strings. The message names the first bad book, for example "Book 19 (Psalms) has no chapters".
  - `toBible(raw)` maps books with `name: b.name?.trim() || BOOKS[i][0]`, so a TB file with Indonesian book names (Kejadian, Yohanes…) displays them. `resolveBook`'s prefix match then accepts "Yoh 3:16" automatically.
  - `export const BUNDLED = "KJV";` and `export function loadBible(abbr = BUNDLED): Promise<Bible>` with a `Map<string, Promise<Bible>>` cache. The bundled translation keeps `fetch("/bibles/kjv.json")`. Others use `invoke<string>("read_bible", { abbr })`, then `JSON.parse`, `validateBible` and `toBible`. On failure, delete the cache entry so a retry is possible (mirrors line 117).
  - `export async function importBible(json: string): Promise<string>` runs `validateBible(JSON.parse(json))`, then `invoke("save_bible", { abbr: raw.abbr.toUpperCase(), json })`, drops any cached copy, and returns the abbreviation. Reject the abbreviation `KJV` so the bundled one can't be shadowed.
  - `export const listBibles = async (): Promise<string[]> => [BUNDLED, ...(await invoke<string[]>("list_bibles")).filter((a) => a !== BUNDLED)];`
- **MIRROR**: The existing `loadBible` cache-and-retry pattern (bible.ts:102-121).
- **IMPORTS**: `import { invoke } from "@tauri-apps/api/core";`
- **GOTCHA**: The English alias list in `BOOKS` still applies, so "John 3:16" works in a TB Bible too. That's intentional: volunteers mix languages. Book *order* must match the standard 66-book Protestant canon. Say so in the validation error. `buildScriptureSong` already puts `bible.abbr` in the footer, so TB slides read "Yohanes 3:16 TB" with no change.
- **VALIDATE**: `src/shared/bible.test.ts`: `validateBible` rejects 65 books, a bad abbreviation and non-string verses, and accepts a minimal 66-book fixture built in the test. `parseRef` on that fixture with Indonesian names at indexes 0 ("Kejadian") and 42 ("Yohanes") resolves "Yoh 3:16" and "John 3:16".

### Task 7: Scripture translation select and Bible import in `main.ts` and `index.html`
- **ACTION**: Let the operator pick and import translations.
- **IMPLEMENT**:
  - `index.html`: before `#sc-per` (line 296), add `<select id="sc-bible" class="sc-per" aria-label="Bible translation"></select>`. Reuse the `.sc-per` styling to stay compact.
  - `main.ts`: `let bibleAbbr = BUNDLED;` and read `localStorage.getItem("stagecast.bible")` in a try/catch like line 102. `ensureBible()` loads `loadBible(bibleAbbr)`.
  - `async function renderBibleSelect()` fills the options from `listBibles()`. If the saved abbreviation is gone, fall back to `BUNDLED`.
  - On select change: save to localStorage, set `bible = null`, then `void updateScripture()`.
  - Change `SCRIPTURE_HINT` to drop "King James Version" and say "Offline. Choose the translation on the right."
  - Add `MENU.import_bible`: `open({ filters: [{ name: "Bible", extensions: ["json"] }] })`, then `readBytes`, then `TextDecoder`, then `importBible`. Then `renderBibleSelect()`, select the new abbreviation, `setBin("scripture")`, and `toast(\`Added ${abbr}\`)`. Errors go to `reportError("Could not import the Bible.", err)`.
- **MIRROR**: `pickAndImport`/`readBytes`/`reportError` (main.ts:1527-1631). The `ensureBible` error display (main.ts:1350-1358).
- **GOTCHA**: `stagecast.bible` is a per-machine convenience, so it belongs in localStorage, not the library. The library file will sync between machines in Phase 5 and the Bible files won't. `open()` returns `string | null` for a single file, not an array.
- **VALIDATE**: Manual: import a TB JSON; the select shows "TB"; "Yoh 3:16" resolves; Add to Playlist gives a footer ending in "TB".

### Task 8: Key output renderer
- **ACTION**: Draw text only, on a solid key colour.
- **IMPLEMENT** (`src/shared/render.ts`):
  - Change `audience(root)` to `audience(root: HTMLElement, keyColor?: string)`.
  - When `keyColor` is set: skip `mountBackground` and set `bgEl.style.background = keyColor` once. On `f.blackout`, hide the text, extras and footer (add the `hidden` class) instead of showing the `.sc-blackout` overlay. A black overlay would cut a black hole in a green key.
  - Add named constants `KEY_BLACK = "#000000"` and `KEY_GREEN = "#00b140"`. `createRenderer`: `case "key": return audience(host, KEY_BLACK);` and `case "chroma": return audience(host, KEY_GREEN);`.
- **MIRROR**: The existing `audience` update logic. Change only background and blackout.
- **GOTCHA**: Keep text shadows. Under a luma key the black shadow is keyed with the background, and under a chroma key a dark shadow reads well. Video backgrounds must never play in key outputs, or they waste GPU and spoil the key.
- **VALIDATE**: Manual: Displays → Key (green) in windowed mode. vMix → Add Input → Desktop Capture → that window → Colour Key on green. Lyrics are clean over a camera input. Blackout removes the text; the green stays.

### Task 9: Batch `.txt` import
- **ACTION**: Several text files become several songs; one file keeps the editor flow.
- **IMPLEMENT** (`src/main.ts` `importPaths`):
  - Collect text paths first. If there's exactly 1, call `importTextFile` (unchanged).
  - If there are more than 1, for each path: decode it, then `const slides = parseLyrics(text)`. Skip it if `slides` is empty. Otherwise `lib.songs.push({ id: uid(), kind: "song", title: fileTitle(path), author: "", slides, bg: { kind: "color", value: "#000000" } })` and `addToPlaylist(song.id)`.
  - Then `renderLibrary()` and `toast(\`Imported ${plural(n, "song")}\`)`. Report per-file failures with `reportError`, and carry on with the other files.
- **MIRROR**: `importPptx` song creation (main.ts:1552-1556).
- **GOTCHA**: Check whether `addToPlaylist` (main.ts:493) persists already. If it doesn't, call `persist()` once after the loop. The save queue coalesces repeated saves anyway.
- **VALIDATE**: Manual: pick 3 `.txt` files with `[Verse]` tags. Three songs appear in the library and playlist with correct section labels.

### Task 10: Vitest setup
- **ACTION**: Add a minimal test runner for the pure TypeScript functions.
- **IMPLEMENT**: `npm i -D vitest` and add the script `"test": "vitest run"`. No config file is needed, since Vitest reads `vite.config.ts`.
- **GOTCHA**: The tests import modules that import `@tauri-apps/api/core`. Importing is safe in Node; only *calling* `invoke` needs Tauri. Don't call `loadLibrary`, `loadBible` or `importBible` in tests. `uid()` uses `crypto.randomUUID`, which is available in Node 19 and later.
- **VALIDATE**: `npm test` passes.

---

## Testing Strategy

### Unit Tests

| Test | Input | Expected Output | Edge Case? |
|---|---|---|---|
| storage round trip | write `{"songs":[]}` seq 1, then read | same JSON, `recovered_from: None` | |
| stale save ignored | write seq 5, then seq 4 | second returns `false`; file holds seq 5 content | ✓ |
| invalid JSON rejected | `write_library("{oops", …)` | `Err`; file unchanged | ✓ |
| recovery | valid backup + garbage `library.json` | backup JSON, `recovered_from: Some(name)` | ✓ |
| nothing valid | garbage main, no backups | `Err(…damaged…)` | ✓ |
| backup interval | writes at t=0, 100, 700 | backups at t=100 (first write over an existing file) and t=700 only | |
| prune | 25 backups | 20 newest kept | ✓ |
| `valid_abbr` | `"TB"`, `"KJV"`, `""`, `"../x"`, `"a b"`, 13 chars | true, true, false, false, false, false | ✓ |
| `normalizeLibrary` | `{}` / no `media` / old presets / "Slide 2" | `null` / `[]` / defaults merged / folded label | ✓ |
| `parseLyrics` | `"[Verse 1]\nA\n\nB"` | 2 slides, both labelled "Verse 1" | |
| `validateBible` | 65 books / abbr `"T B"` / numeric verse | throws with a clear message | ✓ |
| `parseRef` (Indonesian names) | "Yoh 3:16", "John 3:16" | both resolve to book index 42, chapter 3, verse 16 | |

### Edge Cases Checklist
- [x] Empty input: empty library file → seed only when nothing exists at all
- [x] Maximum size: a large library is fine (no localStorage quota); Bible about 4 MB over IPC once per translation
- [x] Invalid types: Bible validation; library JSON validation in Rust
- [x] Concurrent access: seq ordering plus a single in-flight save queue
- [ ] Network failure: N/A (local only)
- [x] Permission denied: the save-error toast; load failure disables saving instead of overwriting

---

## Validation Commands

### Static Analysis
```bash
npx tsc --noEmit
```
EXPECT: Zero type errors

```bash
cd src-tauri && cargo clippy --all-targets -- -D warnings && cargo fmt --check
```
EXPECT: Clean

### Unit Tests
```bash
npm test
```
```bash
cd src-tauri && cargo test
```
EXPECT: All pass

### Build
```bash
npm run build
```
EXPECT: Vite build succeeds for all three pages

### Manual Validation (Sunday dry run)
- [ ] First launch after upgrade: the old library appears, "Moved your library…" toast shows once, and `library.json` exists in the app data folder
- [ ] Edit a song, then quit straight away; on relaunch the edit is there
- [ ] Corrupt `library.json` by hand; on relaunch the backup loads and the recovery toast shows
- [ ] Import a TB JSON; pick TB; "Yoh 3:16" and "Mazmur 23" work; the footer shows TB
- [ ] Import 3 `.txt` files at once and get 3 songs; paste from the clipboard and the editor opens (unchanged)
- [ ] Displays → Key (green), windowed; in vMix, Desktop Capture plus Colour Key gives clean text; Blackout hides the text only
- [ ] Key (black) with vMix Luma Key gives clean text
- [ ] Key outputs stay visible on screen, not minimised, so vMix capture doesn't go black
- [ ] A full mock service (pre-service, worship set, scripture, announcements) runs without touching PowerPoint

---

## Acceptance Criteria
- [ ] All tasks completed
- [ ] All validation commands pass
- [ ] Tests written and passing
- [ ] No type errors
- [ ] No lint errors
- [ ] Matches UX design

## Completion Checklist
- [ ] Code follows discovered patterns
- [ ] Error handling matches codebase style (`reportError`, `toast`, `Result<_, String>`)
- [ ] Logging follows codebase conventions (`console.warn` / `console.error`)
- [ ] Tests follow test patterns
- [ ] No hardcoded values outside named constants (`BACKUP_INTERVAL_SECS`, `KEEP_BACKUPS`, `KEY_BLACK`, `KEY_GREEN`)
- [ ] UI stays compact: the new select reuses `.sc-per`, and the Bible import lives in the menu bar
- [ ] No unnecessary scope additions
- [ ] Self-contained; no questions needed during implementation

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Migration loses the library | L | H | Disk write only after a successful normalise; `localStorage` copy never deleted; load errors disable saving instead of overwriting |
| Async boot breaks code that reads `lib` at module level | M | M | Task 5 search for module-level `lib.` reads; a `booted` guard on `persist`; `tsc` and a manual launch |
| Available TB files aren't in Stagecast JSON format | H | M | Clear validation errors; document the format; a converter is a follow-up, not Phase 1 |
| vMix window capture goes black when the output window is minimised or covered (Windows) | M | M | Keep key outputs windowed and visible; included in the dry-run checklist |
| Saving on every change is slow with a very large library | L | L | The single in-flight queue coalesces bursts; measure in the dry run |

## Notes
- The PRD's Phase 1 asked for clipboard and `.txt` import. Both already exist (`importClipboard`, `importTextFile` → editor with reflow, `parseLyrics` with `[Section]` labels). Phase 1 only fixes the multi-file case.
- The PRD architecture suggests one file per song. This plan keeps one `library.json` to fit the Sunday deadline. Phase 5 can split it, because all access goes through `load_library` and `save_library`.
- Bible JSON format (documented for users importing TB): `{ "name": "Terjemahan Baru", "abbr": "TB", "books": [ { "name": "Kejadian", "chapters": [["verse 1", "verse 2", …], …] }, … 66 books in standard order ] }`. `name` per book is optional.
