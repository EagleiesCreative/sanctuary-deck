# Plan: Team sync, step 1 — shared library folder

## Summary
Let a church keep its Stagecast library in a folder that a sync app shares between computers (Google Drive for Desktop, Dropbox, OneDrive or a NAS). Songs, services and the shared look are stored one file per item, so two people can prepare the same service from different computers. Stagecast watches the folder and picks up the other person's edits within seconds. A save never silently overwrites someone else's change: when two edits collide, both are kept and the operator chooses. The library also gains several services (one running order per Sunday) instead of one playlist.

## User Story
As a media-team volunteer, I want my songs and this Sunday's service to be the same on my laptop and the booth computer, so that I can prepare at home and the booth operator sees my work without copying files.

## Problem → Solution
One `library.json` per computer; one playlist; no way to share → a chosen shared folder holding one file per song, one per service and one for the shared look; changes are written per item and read back by a folder watcher; colliding edits become visible conflict copies; a service picker replaces the single playlist.

## Metadata
- **Complexity**: Large
- **Source PRD**: `.claude/PRPs/prds/stagecast.prd.md`
- **PRD Phase**: 5, Team sync (step 1 only; step 2 real-time sync is a later plan)
- **Estimated Files**: ~16 (4 new)

---

## Decisions (from the user, 24 Nov 2026)

| Question | Answer |
|---|---|
| Scope | Shared folder only. Real-time sync gets its own plan once this file format has proven itself. |
| Shared | Songs and presentations (including scripture, media and audio cues), service playlists, the global theme and text presets. |
| Local to each computer | Media library and media files, walk-in music playlists, overlays, macros, countdowns, outputs, audio device, transition and every other Preferences setting. |
| Services | Several services, each its own file. |
| Folder type | **Any synced folder** (user left the choice to us). Chosen over the Google Drive API because it works offline during a service, needs no Google Cloud project, OAuth screen or app review, and works with Drive for Desktop, Dropbox, OneDrive and network shares alike. Real-time sync (step 2) needs its own backend either way. |

---

## UX Design

### Before
```
Toolbar title: "Playlist · 8 items"
Sidebar:  Playlist  +        (one running order, kept only on this computer)
Preferences: General | Displays | Audio | Remote
```

### After
```
Toolbar title: "1 Dec Morning ▾ · 8 items"         (service picker: list, New service…, Rename…, Delete…)
Sidebar:  Service  +   (same list as before, for the chosen service)
          a quiet status line under the sidebar filter:
          "Shared · up to date"  |  "Shared · saving…"  |  "Shared · folder offline"  |  "2 conflicts ›"
Preferences: General | Displays | Audio | Library | Remote
  Library pane:
    Shared folder   [ /Users/…/Google Drive/Stagecast ]  [Choose…]  [Stop sharing]
    hint: "Put this folder in Google Drive, Dropbox or OneDrive (or a shared drive) and choose the
           same folder on every computer. Media files stay on each computer."
Conflicts dialog (from "2 conflicts ›"):
    Amazing Grace — changed on two computers
      [Keep mine] [Keep theirs] [Keep both]       (both = the other version becomes "Amazing Grace (copy)")
Missing media marker: a slide tile whose picture/video isn't on this computer shows a small
    "missing" tag; the media layer shows nothing instead of an error.
```

### Interaction Changes
| Touchpoint | Before | After | Notes |
|---|---|---|---|
| Playlist | One list | One list per service; picker in the toolbar title | Active service remembered per computer (localStorage `stagecast.service`) |
| Editing a song | Saves whole library | Saves whole local cache **and** writes only that song's file to the shared folder | Unchanged for users without a shared folder |
| Another computer edits | Never seen | Appears within ~2 s (sync app speed + 500 ms debounce) | The item on air keeps showing what's on screen until the operator moves (see Task 7) |
| Two people edit one song | n/a | Second save becomes a conflict copy; status line shows "1 conflict ›" | Never merged silently (PRD risk table) |
| Delete a song/service | Gone | Moved to the shared folder's `trash/` | Recoverable by hand |

---

## Mandatory Reading

| Priority | File | Lines | Why |
|---|---|---|---|
| P0 | `src-tauri/src/storage.rs` | 1-160, 195-300 | Atomic write, backups, read-with-recovery, TempDir test helper: mirror all of it |
| P0 | `src/shared/store.ts` | 8-19, 130-260 | `Library` type, `normalizeLibrary`, `loadLibrary`, `saveLibrary` queue with `seq` |
| P0 | `src/operator/state.ts` | 1-60 | `lib`, `live`, `ui`, `persist`, `itemSong` (49 uses of `lib.playlist` depend on it) |
| P0 | `src-tauri/src/lib.rs` | 420-480, 640-700 | Command style (`blocking`, `data_dir`), `setup` event wiring (`audio::init` emits) |
| P1 | `src/main.ts` | all | `boot()` order, resume bar (uses playlist item ids) |
| P1 | `src/operator/playlist.ts`, `show-view.ts` | all | Playlist editing and rendering |
| P1 | `src/prefs.ts`, `prefs.html` | audio pane | Pattern for a new Library pane |
| P1 | `src/shared/remote.ts` | all | Phone remote reads `lib.playlist`; must follow the active service |
| P2 | `src/operator/ndi-out.ts` | `pruneHidden` | Drops generated songs no playlist uses; must look at **all** services |
| P2 | `src/shared/macros.ts` | `cleanMacros` | Macros are local; playlist `macroId`s from another computer may dangle |

## External Documentation

| Topic | Source | Key Takeaway |
|---|---|---|
| File watching | `notify` 8.2 + `notify-debouncer-full` 0.7 (both in the local cargo registry) | `new_debouncer(Duration, None, tx)` then `.watch(path, RecursiveMode::Recursive)`; events arrive batched; keep the debouncer alive (store it) or watching stops |
| Sync-app conflict names | Dropbox: `name (Computer's conflicted copy 2026-12-01).json`; OneDrive: `name-COMPUTER.json`; Drive for Desktop: `name (1).json` | Rule used here: the real file of an item is exactly `<id>.json`; any other `.json` in `songs/` or `services/` that parses is a conflict copy of the item whose `id` it contains |
| Google Drive for Desktop | "Mirror" vs "Stream" mode | In Stream mode files are fetched on demand; first open of a big library can be slow. The Library pane hint recommends "Mirror files" for the booth computer |

---

## Shared folder format (format 1)

```
<Shared folder>/
  stagecast-library.json         {"format": 1, "createdBy": "Stagecast 0.x"}
  songs/<id>.json                one Song (any kind: song, scripture, media, audio)
  services/<id>.json             {"id","name","date"?: "2026-12-01","items": PlaylistItem[],"updatedAt": 1795500000000}
  look.json                      {"theme": Theme, "presets": TextPreset[]}
  trash/<kind>-<id>-<epochsecs>.json   deleted items
```
- Every item file is pretty-printed JSON (2 spaces) so sync apps and people can diff it.
- Written with the existing temp-file-then-rename (`write_atomic`). Temp names end in `.tmp` and are ignored by the reader and watcher.
- A conflict copy written by Stagecast itself is `songs/<id>.conflict-<machine>-<epochsecs>.json` (`machine` = sanitized computer name, max 24 chars). Conflict copies stay next to the real file so sync apps carry them to every computer.

### No-lost-edit rule (optimistic concurrency)
Rust remembers, per item file, the hash of the content it last read or wrote (`known: HashMap<PathBuf, u64>`). A write carries the hash the page based its edit on:
1. File missing and `base` is `None` → write (new item).
2. Current file hash == `base` → write; remember the new hash.
3. Otherwise someone else changed it since → **do not overwrite**. Write ours as a conflict copy, return `Conflict { theirs_json, theirs_hash }`. The page loads theirs as the item and the status line shows the conflict.

The page sends `base` = the hash it got when it last loaded or saved that item (kept in `sync.ts`).

---

## Patterns to Mirror

### ATOMIC WRITE + ERRORS AS STRINGS
// SOURCE: src-tauri/src/storage.rs:64-74
```rust
fn write_atomic(path: &Path, contents: &str) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let mut file = fs::File::create(&tmp).map_err(|e| e.to_string())?;
    file.write_all(contents.as_bytes()).map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}
```
Make it `pub(crate)` and reuse it from `shared.rs`.

### TAURI COMMAND STYLE
// SOURCE: src-tauri/src/lib.rs:451-467
```rust
#[tauri::command]
async fn save_library(app: AppHandle, json: String, seq: u64) -> Result<bool, String> {
    let dir = data_dir(&app)?;
    blocking(move || { /* plain fn taking &Path */ }).await
}
```

### EVENTS FROM A BACKGROUND THREAD
// SOURCE: src-tauri/src/lib.rs:655-665
```rust
audio::init(move |e| match e {
    audio::Event::Ended { channel, path } => {
        let _ = events.emit("audio-ended", serde_json::json!({ "channel": channel.name(), "path": path }));
    }
    ...
});
```

### SAVE QUEUE IN THE PAGE
// SOURCE: src/shared/store.ts:228-245 — one save in flight, the latest pending one replaces older ones, `seq` increases. Mirror it per item key in `sync.ts`.

### PREFERENCES PANE
// SOURCE: prefs.html:104-112, src/prefs.ts "audio output device" section — `<section id="pane-…" class="pane" hidden>`, `<h1>`, `.hint`, `.key-row` label + control; add the tab id to `PREFS_TABS` in lib.rs and to `openPrefs`'s type.

### RUST TESTS
// SOURCE: src-tauri/src/storage.rs:195-235 — `TempDir::new("name")` in `std::env::temp_dir()`, removed on drop; plain `assert_eq!` on `Result`s.

### TS TESTS
// SOURCE: src/shared/music.test.ts — pure functions in `src/shared/*.ts`, `describe/it/expect`, no DOM.

---

## Files to Change

| File | Action | Justification |
|---|---|---|
| `src-tauri/Cargo.toml` | UPDATE | `notify = "8.2"`, `notify-debouncer-full = "0.7"` |
| `src-tauri/src/shared.rs` | CREATE | Folder format: open/read all, write with base hash, delete to trash, conflict scan, resolve, watcher |
| `src-tauri/src/storage.rs` | UPDATE | `write_atomic` → `pub(crate)` |
| `src-tauri/src/lib.rs` | UPDATE | Commands `shared_open`, `shared_write`, `shared_delete`, `shared_resolve`, `shared_close`, `paths_exist`; `shared-changed` / `shared-conflicts` / `shared-status` events; `PREFS_TABS` += "library" |
| `src/shared/types.ts` | UPDATE | `Service`, `SharedStatus`, `ConflictInfo` |
| `src/shared/store.ts` | UPDATE | `Library.services`; migrate `playlist` → first service "Service"; `normalizeLibrary` defaults |
| `src/shared/sync-diff.ts` | CREATE | Pure: split a library into item files, diff against last-written snapshot, merge incoming items |
| `src/shared/sync-diff.test.ts` | CREATE | Tests for the above |
| `src/operator/sync.ts` | CREATE | Page side: hashes, per-item write queue, apply incoming changes, status line, conflicts dialog |
| `src/operator/services.ts` | CREATE | Service list, switch, new/rename/delete; keeps `lib.playlist` pointing at the active service's `items` |
| `src/operator/state.ts` | UPDATE | `persist()` also calls `syncChanges()` |
| `src/operator/ndi-out.ts` | UPDATE | `pruneHidden` keeps songs any service uses |
| `src/operator/show-view.ts` | UPDATE | Missing-media tag on tiles; toolbar title shows the service picker |
| `src/shared/render.ts` | UPDATE | A media/background file that fails to load shows nothing (no broken-image icon) |
| `index.html`, `src/styles.css` | UPDATE | Service picker, sync status line, conflicts dialog, missing tag |
| `prefs.html`, `src/prefs.ts` | UPDATE | Library pane |
| `src/main.ts` | UPDATE | `initServices()`, `initSync()` before `boot()` renders; resume bar finds the item across services |

## NOT Building
- Real-time sync, live library updates across campuses, campus themes (step 2, separate plan; the PRD's backend question stays open).
- Google Drive API, sign-in, or any network code; Stagecast only reads and writes a folder.
- Copying media files into the shared folder (user chose to keep media local).
- Merging two edits of one song field by field; conflicts are whole-item and resolved by a person.
- Sharing macros, overlays, music playlists, countdowns, outputs or Preferences.
- Edit locks ("Daniel is editing Amazing Grace"); conflicts are rare for a small team and visible when they happen.
- Reordering the service list by drag; services sort by date, then name.

---

## Step-by-Step Tasks

### Task 1: Services in the library (no sharing yet)
- **ACTION**: Replace the single playlist with several services, keeping every `lib.playlist` reader working.
- **IMPLEMENT**:
  - `types.ts`: `export interface Service { id: string; name: string; date?: string; items: PlaylistItem[]; updatedAt: number }`.
  - `store.ts`: `Library.services: Service[]`. `normalizeLibrary`: if `services` is missing, create one `{ name: "Service", items: parsed.playlist }`. Keep `Library.playlist` as the **active service's `items` array** (the same object, not a copy) so the 49 existing uses keep working; only `services.ts` assigns it.
  - `services.ts`: `activeService()`, `switchService(id)` (sets `lib.playlist = svc.items`, `ui.selected = -1`, re-renders playlist + stack). Switching must not change what's on screen: store `live.serviceId` and resolve `itemSong(live.item)` through that service until the operator goes live on something in the new one. `newService(name, date?)`, `renameService` (inline, like `mu-name`), `deleteService` (never the last; confirm with the dialog plugin's `ask`).
  - Active service id in localStorage `stagecast.service`; fallback = nearest upcoming `date`, else the first.
  - `persist()` stamps `updatedAt` on the active service when its items changed (compare JSON with the last stamp).
  - Toolbar title (`.tb-title`): `<button id="svc-pick" class="tb-title">1 Dec Morning ▾</button>` opening a small popover (pattern: `#macro-picker`) listing services + "New service…", "Rename…", "Delete…". Compact, no bright buttons (CLAUDE.md).
- **MIRROR**: `macros.ts` picker popover; `audio.ts` inline rename.
- **IMPORTS**: `ask` from `@tauri-apps/plugin-dialog`; `uid` from `../shared/store`.
- **GOTCHA**: The resume bar stores `itemId`; search all services and switch to that service before going live. `pruneHidden` must scan `lib.services.flatMap(s => s.items)`. The phone remote shows `lib.playlist` — fine, it follows the active service.
- **VALIDATE**: vitest for the migration (old library with `playlist` → one service with the same items); manual: two services, switch while live → screen unchanged, Next still steps through the live service.

### Task 2: Rust shared-folder module, read side
- **ACTION**: Create `shared.rs` with the format above.
- **IMPLEMENT**:
  - `ItemFile { kind: Kind /* Song | Service | Look */, id: String, json: String, hash: u64 }`, `ConflictFile { kind, id, file: String, json: String, modified_secs: u64 }`, `Snapshot { items: Vec<ItemFile>, conflicts: Vec<ConflictFile> }`.
  - `open(root) -> Result<Snapshot, String>`: create `songs/`, `services/`, `trash/` and the marker if missing; refuse (`Err("This folder has a library from a newer Stagecast (format N)")`) if `format > 1`. Read every `*.json` in `songs/` and `services/` (skip `*.tmp` and hidden files); parse to `serde_json::Value` and read `id`; a file named `<id>.json` → item, anything else → conflict copy of that id. A file that doesn't parse is skipped (a sync app may be mid-download).
  - `hash(bytes) -> u64` with `std::hash::DefaultHasher`. A `Mutex<State>` holds the root and `known: HashMap<PathBuf, u64>`.
- **MIRROR**: storage.rs structure and error style.
- **GOTCHA**: Drive for Desktop "Stream" placeholders can fail to read while downloading: treat as "not yet" (skip; the watcher reports it again), never as a delete.
- **VALIDATE**: Rust tests: empty folder initialises; `<id>.json` read as item; `x (1).json` with the same id reported as conflict; bad JSON skipped; format 2 refused.

### Task 3: Rust write side with the no-lost-edit rule
- **ACTION**: `write(root, kind, id, json, base: Option<u64>, machine) -> Result<WriteResult, String>`; `WriteResult::Written { hash } | WriteResult::Conflict { theirs_json, theirs_hash, copy_file }`.
- **IMPLEMENT**: the three cases in "No-lost-edit rule". Pretty-print with `serde_json::to_string_pretty` from the parsed value so files are stable. `delete(root, kind, id, base)` moves the file to `trash/<kind>-<id>-<secs>.json` (same hash check; a mismatch returns Conflict and deletes nothing). `resolve(root, conflict_file, action: KeepMine | KeepTheirs | KeepBoth)`: KeepTheirs = the conflict copy replaces `<id>.json`, copy removed; KeepMine = copy removed; KeepBoth = the copy becomes a new item (new id, `title + " (copy)"`), copy removed. All through `write_atomic`.
- **GOTCHA**: Validate ids (`[A-Za-z0-9-]{1,64}`, mirroring `valid_abbr`) before building any path, so a crafted file can't make Stagecast write outside the folder.
- **VALIDATE**: tests for all three write cases, delete with a stale base, each resolve action, and rejecting `../x`.

### Task 4: Folder watcher
- **ACTION**: Watch the root recursively with `notify-debouncer-full` (500 ms). For each changed/created/removed `.json` under `songs/`, `services/` or `look.json`: re-read; if its hash equals `known` (our own write) ignore it; else update `known` and report it.
- **IMPLEMENT**: `watch(root, on_event: impl Fn(Change) + Send + Sync + 'static)`; `Change::Item(ItemFile) | Change::Removed { kind, id } | Change::Conflicts(Vec<ConflictFile>) | Change::Offline(String) | Change::Online`. Re-scan conflicts after any change. Store the debouncer in `State` so it lives until `close()`. If the folder disappears (network share gone, Drive quit) → `Offline`; check every 5 s for it to come back → `Online` + full rescan.
- **MIRROR**: `audio::init` callback style; lib.rs emits `shared-changed` (`{kind,id,json,hash}` or `{kind,id,removed:true}`), `shared-conflicts`, `shared-status` (`"ok" | "offline"`).
- **GOTCHA**: Sync apps write via temp files and renames: treat Rename as remove + create; ignore `.tmp`, `~$*`, `.DS_Store`, `desktop.ini`. Debouncing collapses bursts during a big sync.
- **VALIDATE**: Rust test with a real temp folder: a file written by the test itself → callback gets `Item` within 2 s; a `write()` by Stagecast → no callback.

### Task 5: Commands and settings
- **ACTION**: lib.rs commands `shared_open(path) -> Snapshot`, `shared_write(kind,id,json,base) -> WriteResult`, `shared_delete`, `shared_resolve`, `shared_close`, `paths_exist(paths) -> Vec<bool>`. Machine name from `COMPUTERNAME` (Windows) / `scutil --get ComputerName` (macOS), fallback "computer".
- **IMPLEMENT**: The shared folder path is kept by the **page** in localStorage `stagecast.shared.folder` (per computer, like the audio device). `PREFS_TABS` += `"library"`.
- **VALIDATE**: `cargo clippy --all-targets -- -D warnings`, `cargo test`.

### Task 6: Pure diff/merge helpers (TS)
- **ACTION**: `src/shared/sync-diff.ts`.
- **IMPLEMENT**:
  - `sharedFiles(lib): Map<string /* "song:<id>" | "service:<id>" | "look" */, string /* canonical JSON */>` — songs, services, `{theme, presets}`.
  - `changedFiles(now, last) → { write: [key, json][], remove: key[] }`.
  - `applyIncoming(lib, kind, id, json | null)` → what changed (`"song" | "service" | "look"`), replacing in place (array order kept; new songs appended; a removed active service switches to another).
  - `isLiveAffected(liveSongId, kind, id)`.
- **VALIDATE**: `sync-diff.test.ts`: unchanged library → nothing to write; edited song → one write; deleted service → one remove; incoming song replaces by id; unknown incoming song appended; incoming removal of the active service.

### Task 7: Page sync module
- **ACTION**: `src/operator/sync.ts`.
- **IMPLEMENT**:
  - `initSync()`: if a folder is set, `shared_open`. If the folder has no items and this computer has songs → ask "Put this computer's songs, services and look into the shared folder?" (Yes: write all; No: stop sharing). Otherwise load the shared items into `lib` (songs, services, theme, presets), keeping local-only parts from the local cache. Record `last = sharedFiles(lib)` and the hashes from the snapshot.
  - `syncChanges()` (called from `persist`): `changedFiles(sharedFiles(lib), last)`; queue per key, one write in flight per key, latest content wins. On `Written` update hash + `last`. On `Conflict` load theirs via `applyIncoming`, update hash + `last`, add to conflicts, toast "“Amazing Grace” was also changed on another computer — both versions kept".
  - Listen to `shared-changed`: `applyIncoming`, update hash + `last` (so it isn't written back), re-render library/playlist/stack. If it touches the song on air: update the library but do **not** `push()`; the next go-live uses the new slides (clamp `live.slide`).
  - Listen to `shared-conflicts` / `shared-status` → status line.
  - The local cache (`saveLibrary`) keeps working, so the computer still opens offline with the last known shared library.
- **GOTCHA**: Never write back what was just received (that's why `last` updates on receive). Never push frames from sync. Generated songs (scripture/media cues) are shared too; `pruneHidden` removing an unused one becomes a remove (moves to `trash/`).
- **VALIDATE**: manual two-computer test (Task 11).

### Task 8: Status line and conflicts dialog
- **ACTION**: Under the sidebar filter: `<div id="sync-status" class="sync-status" hidden>`; a `<dialog id="conflicts-dlg">` listing conflicts with Keep mine / Keep theirs / Keep both (small `.btn`s).
- **IMPLEMENT**: Label each version by file time and computer ("19:42 on BOOTH-PC" / "19:44 on this computer"), taken from the conflict file name when Stagecast wrote it, else the file's modified time. The choice calls `shared_resolve`.
- **VALIDATE**: manual: edit the same song on two computers before the sync app catches up.

### Task 9: Missing media on another computer
- **ACTION**: A shared song may point at a picture/video path that doesn't exist here.
- **IMPLEMENT**: Resolve a media path in order: the exact path exists → use it; a local media library item with the same file name → use its path; else "missing". `render.ts`: on `error` of img/video in `mountBackground`, remove that layer (nothing shows behind the text). Tiles get a small faint "missing" tag. Existence checked with `paths_exist` after load and after incoming changes; results cached.
- **VALIDATE**: manual: a song whose background path doesn't exist here → tile shows "missing", output shows the text over black, no error toasts.

### Task 10: Preferences ▸ Library
- **ACTION**: New pane: folder path, Choose… (`open({ directory: true })`), Stop sharing, and the hints from the UX section. Changing the folder emits `shared-folder-changed` to the operator, which re-runs `initSync()`.
- **MIRROR**: Audio pane.
- **VALIDATE**: manual.

### Task 11: Validation pass
- Point the dev app on this Mac and the Windows booth PC (or a second Mac) at one Google Drive folder and run the manual list below. On one Mac alone: the dev app plus edits made by hand to the item files in a text editor (an edit appears in the app; editing in both places makes a conflict).

---

## Testing Strategy

### Unit Tests
| Test | Input | Expected Output | Edge Case? |
|---|---|---|---|
| migrate playlist → service | old library with `playlist` | one service "Service", same items | no |
| open empty folder | empty dir | marker + subfolders created, no items | no |
| read conflict copy | `songs/a.json` + `songs/a (1).json` | 1 item, 1 conflict for `a` | yes |
| write new / matching base / stale base | per rule | Written / Written / Conflict + copy file | yes |
| delete with stale base | changed file | Conflict, nothing moved | yes |
| unsafe id | `../evil` | Err | yes |
| changedFiles | edit one song | exactly one write | no |
| applyIncoming removes active service | remove | another service active | yes |
| watcher ignores own write | `write()` | no event | yes |

### Edge Cases Checklist
- [x] Empty folder / first computer
- [x] Folder from a newer Stagecast (format 2)
- [x] Half-downloaded or unreadable file (skip, retry on next event)
- [x] Folder goes offline mid-service (keep running from memory; status "folder offline")
- [x] Same song edited on two computers
- [x] Song on air changed by someone else
- [x] Media path missing on this computer
- [x] Large library (500 songs): opening reads ~500 small files; target < 1 s on SSD

---

## Validation Commands

### Static Analysis
```bash
npx tsc --noEmit
```
EXPECT: Zero type errors

```bash
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings
```
EXPECT: Clean

### Unit Tests
```bash
npx vitest run
```
```bash
cd src-tauri && cargo test
```
EXPECT: All pass

### Build
```bash
npx vite build
```

### Manual Validation
- [ ] Preferences ▸ Library: choose an empty folder in Google Drive → songs, services and look.json appear as files
- [ ] Second computer chooses the same folder → same songs and services
- [ ] Edit a song on A → appears on B within a few seconds
- [ ] Edit the same song on both before it syncs → "1 conflict"; each resolve choice works
- [ ] Song on air on B edited on A → B's screen doesn't jump; the next go-live shows the edit
- [ ] Quit Google Drive mid-show → "folder offline", show continues; restart Drive → "up to date"
- [ ] New service on A, pick it on B; switching services while live keeps the screen
- [ ] Background picture that only exists on A → B shows the "missing" tag and text over black

---

## Acceptance Criteria
- [ ] All tasks completed
- [ ] All validation commands pass
- [ ] Tests written and passing
- [ ] No silent overwrite in any test or manual run
- [ ] UI stays compact (CLAUDE.md): picker and status are small, no bright buttons

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Sync apps name conflict copies differently | M | M | Rule "only `<id>.json` is real" catches all of them |
| Drive Stream mode slow / placeholder read errors | M | M | Skip unreadable files; hint to use Mirror on the booth PC |
| An incoming change disturbs a live show | L | H | Never push from sync; the live item updates on the next go-live |
| Two people delete/edit the same service | L | M | Delete is hash-checked and goes to `trash/` |
| `lib.playlist` alias goes stale after switching | M | H | Only `services.ts` assigns it; tests + switch-while-live check |
| Watcher thread dies silently | L | M | Status goes "offline" without a heartbeat; reopened when Preferences changes |

## Notes
- Step 2 (real-time, cross-campus) can reuse these item files and the hash rule as its wire format; the PRD's backend question stays open.
- Confidence for a single-pass build: 7/10. The services alias and live-safety are the delicate parts; the Rust file layer is straightforward and well tested.

---

## Implementation status (24 Nov 2026)

Built: Tasks 1–10.
- Services: `src/operator/services.ts` (picker in the toolbar title, new/rename/delete dialog); `live.serviceId` keeps the live item in its own service while another is shown; `live.held` keeps the on-air song as it was when another computer edits it.
- Rust: `src-tauri/src/shared.rs` (format 1, no-lost-edit writes, trash, conflict scan/resolve, watcher with offline/online), commands in `lib.rs`; 10 tests including a real watcher.
- Page: `src/shared/sync-diff.ts` (+11 tests), `src/operator/sync.ts` (per-file write queue, incoming changes, status line, conflicts dialog, missing-media lookup by file name), Preferences ▸ Library.
- Browser test with a stand-in folder: join an empty folder, single-file writes, another computer's edit arriving, on-air hold, conflict + Keep both, switching services while live.

Not yet done: the two-computer test over a real Google Drive folder (Task 11 manual list).

### Added: team media folder (24 Nov 2026)
Media files stay out of the shared library. Each computer sets a **media folder** (Preferences ▸ Library), normally the team's "Stagecast Media" folder in Google Drive:
- Imports (Media bin, drops, slide backgrounds, slide audio) are copied into it; pasted and PowerPoint pictures are saved in its `Imported/` folder. Same name + same size = reused, a different file with the same name gets " (2)".
- "Copy this computer's media into it" gathers the files the library already uses and points the songs at the copies (one-time, when a computer joins).
- A song's file that isn't at its path is found in the media folder by file name (then in the local Media library), else marked "missing".
Code: `shared.rs` (`index_media`, `copy_into_media`, test), `lib.rs` (`media_index`, `media_copy_in`, `save_media` `x-dir`), `src/operator/media-folder.ts`, `sync.ts` `checkMedia`.
