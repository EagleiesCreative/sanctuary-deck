# Plan: Volunteer operation

## Summary
Make Stagecast hard to get wrong during a live service, and controllable from a phone. The main window keeps its single view (no separate "live mode") but gains:
- a keyboard shortcut card
- a "Next" line under what's live
- a confirmation before removing playlist items mid-service
- crash safety: errors don't stop the show, a reloaded operator window doesn't blank the outputs, and the app offers to resume where it was

A phone remote runs on the local network. A small web server inside the app serves a remote page, paired by a QR code with a PIN built in. The phone shows the current and next slide text and controls Next/Prev, Clear, Blackout, and jumping to any playlist slide.

## User Story
As a volunteer operator, I want the shortcuts in front of me, to always see what comes next, and to trust that a mistake or a glitch won't blank the screens, so I can run a service after 10 minutes of training. As a worship leader, I want to advance slides from my phone, so I don't depend on the booth.

## Problem → Solution
- Shortcuts exist (Space/→ next, ←, B, C) but are invisible. → A "?" card lists them.
- Only the live slide is shown. → A "Next:" line shows what Space will bring up.
- Removing a playlist item has no confirmation, even mid-service. → Confirm while something is live.
- An operator-window reload pushes an empty frame and blanks every output. → The startup frame stays out of the outputs.
- An uncaught error is silent and can leave the UI half-updated. → A global handler logs it and shows a toast.
- No way to get back after a crash or restart. → Offer to resume the last live slide.
- No remote. → Phone remote over the church Wi-Fi.

## Metadata
- **Complexity**: Large
- **Source PRD**: `.claude/PRPs/prds/stagecast.prd.md`
- **PRD Phase**: Phase 2, Volunteer operation
- **Estimated Files**: 15 (5 new)

## Decisions (from the user, 2026-11-22)
| Question | Choice |
|---|---|
| Simpler volunteer view | **Keep one view, add guidance**: shortcut card, Now/Next line, confirm before delete during a service. No locked live mode. |
| Remote scope | **Control + see text**: Next/Prev, tap any playlist slide, Clear, Blackout, current and next text. No stage-display view. |
| Pairing | **QR code + PIN**: Preferences ▸ Remote shows a QR code with the PIN built in; typing the address asks for the PIN. |

---

## UX Design

### Before
```
Right panel:  ● Amazing Grace
              Verse 1 · slide 2 of 4
Playlist "×" removes an item instantly, even the live one.
No remote. Reloading the operator window blanks all outputs.
```

### After
```
Right panel:  ● Amazing Grace
              Verse 1 · slide 2 of 4
              Next: I once was lost, but now am found…        ← new
Toolbar: … [?]  → Keyboard shortcuts card (also "?" key, Help ▸ Keyboard Shortcuts)
Removing a playlist item while something is live → "Remove “X” from the playlist?"
On launch after a crash/quit mid-service → "Go back to Amazing Grace, slide 2?"

Preferences ▸ Remote
  [✓] Allow phone remote
  ▓▓▓▓  http://192.168.1.20:5175      PIN 4821  [New PIN]
  ▓QR▓  Scan with the phone camera. 1 phone connected.

Phone (browser):
  Amazing Grace · Verse 1
  NOW   Amazing grace! How sweet the sound…
  NEXT  I once was lost, but now am found…
  [ ◀ Prev ]          [ Next ▶ ]
  [ Clear ]  [ Blackout ]
  Playlist ▾ (tap a slide to go live)
```

### Interaction Changes
| Touchpoint | Before | After | Notes |
|---|---|---|---|
| `?` key / toolbar `?` / Help ▸ Keyboard Shortcuts (Cmd/Ctrl+/) | – | Shortcut card dialog | Reuses `.dlg` styles from Phase 1 |
| Now panel (`index.html:333`) | Title + label | + "Next: …" line | Same text the stage display's "NEXT" uses |
| Playlist remove (`removeItem`) | Instant | Confirm while `live.item >= 0` | Native `ask()` like other deletes |
| Operator reload / restart | Outputs go black | Outputs keep their last frame; a resume prompt is offered | |
| Uncaught JS error | Silent | Logged + toast "Something went wrong, the show is still running" | Throttled |
| Display ▸ Phone Remote… | – | Opens Preferences ▸ Remote | |
| Phone browser | – | Remote page | Served by the app; no install |

---

## Mandatory Reading

| Priority | File | Lines | Why |
|---|---|---|---|
| P0 | `src/main.ts` | 98-185 | `lib`, `live`, `buildFrame`, `push()`: the one place frames go to outputs |
| P0 | `src/main.ts` | 195-295 | `goLive`, `next`, `prev`, `clearSlide`, `clearAll`, `toggleBlackout`, `toggleClear`, `renderNow`, `renderToggles` |
| P0 | `src/main.ts` | 2492-2559 | Operator keyboard handler (shortcuts to document) |
| P0 | `src-tauri/src/lib.rs` | all | Command style, `blocking()` helper, `PREFS_TABS`, menu, `generate_handler!` |
| P0 | `src-tauri/src/storage.rs` | 1-60, tests | Pure-function + `TempDir` test pattern to mirror in `remote.rs` |
| P1 | `src/main.ts` | 531-546 | `removeItem` (gets the confirmation) |
| P1 | `src/main.ts` | 1344, 993 | Existing `ask()` confirmation wording |
| P1 | `src/main.ts` | "lyrics import dialog" section | `<dialog>` + `.dlg` pattern to reuse for the shortcut card |
| P1 | `src/main.ts` | boot() at the end | Boot order; the resume prompt and remote start go here |
| P1 | `src/prefs.ts`, `prefs.html` | all | Panes, `showPane`, the Keying section added in Phase 1 (pattern for the Remote pane) |
| P2 | `index.html` | 30-45, 325-345 | Toolbar buttons, Now panel |

## External Documentation

| Topic | Source | Key Takeaway |
|---|---|---|
| axum 0.8 WebSocket | docs.rs/axum/0.8 `extract::ws` | `WebSocketUpgrade` extractor; `ws.on_upgrade(\|socket\| …)`; needs feature `ws` |
| axum serve | docs.rs/axum/0.8 `serve` | `axum::serve(tokio::net::TcpListener, router).with_graceful_shutdown(fut)` |
| qrcode 0.15 | docs.rs/qrcode | `QrCode::new(url)?.render::<qrcode::render::svg::Color>().min_dimensions(200,200).build()` gives an SVG string |
| local-ip-address 0.6 | docs.rs/local-ip-address | `local_ip()` gives the primary LAN IPv4 |

```
KEY_INSIGHT: tokio 1.54 and hyper 1.x are already in Cargo.lock (via Tauri), so axum adds little.
APPLIES_TO: Task 1 (Cargo.toml)
GOTCHA: declare tokio explicitly with features ["net", "sync", "macros", "time"]; Tauri's tokio features may not include "net".

KEY_INSIGHT: Binding 0.0.0.0 triggers the OS firewall prompt (macOS "accept incoming connections", Windows Defender) the first time.
APPLIES_TO: Task 2, Manual Validation
GOTCHA: only start the server when the user ticks "Allow phone remote", never by default, and say in the pane that the OS may ask.
```

---

## Patterns to Mirror

### NAMING_CONVENTION
```rust
// SOURCE: src-tauri/src/lib.rs: snake_case async commands returning Result<_, String>
#[tauri::command]
async fn load_library(app: AppHandle) -> Result<Option<storage::Loaded>, String> { … }
```
```ts
// SOURCE: src/main.ts: localStorage keys prefixed "stagecast.", UPPER_SNAKE constants
const IMPORT_PREFS = "stagecast.import";
```

### ERROR_HANDLING
```ts
// SOURCE: src/main.ts reportError / toast; onSaveError throttling (Phase 1)
let lastSaveWarning = 0;
onSaveError((err) => {
  console.error("could not save library", err);
  if (Date.now() - lastSaveWarning < 30_000) return;
  lastSaveWarning = Date.now();
  toast("Could not save your library. Check disk space and permissions.");
});
```

### CONFIRMATION
```ts
// SOURCE: src/main.ts:1344
if (!(await ask(`Delete “${song.title}”? It will also leave the playlist.`, { title: "Delete presentation", kind: "warning" }))) return;
```

### DIALOG
```html
<!-- SOURCE: index.html import-dlg (Phase 1) -->
<dialog id="import-dlg" class="dlg" aria-labelledby="imp-heading"><form method="dialog"> … <div class="dlg-actions"> … </div></form></dialog>
```

### SERVICE_PATTERN (Rust shared state)
```rust
// SOURCE: src-tauri/src/lib.rs
static SAVE_STATE: Mutex<storage::SaveState> = Mutex::new(storage::SaveState::new());
```

### TEST_STRUCTURE
```rust
// SOURCE: src-tauri/src/storage.rs tests: pure functions, no Tauri
#[test]
fn abbreviation_rules() { assert!(valid_abbr("TB")); assert!(!valid_abbr("../x")); }
```
```ts
// SOURCE: src/shared/store.test.ts: vitest, pure functions only
describe("normalizeLibrary", () => { it("rejects data that isn't a library", () => { … }); });
```

---

## Files to Change

| File | Action | Justification |
|---|---|---|
| `src-tauri/Cargo.toml` | UPDATE | `axum` (ws), `tokio` (net, sync, macros, time), `qrcode`, `local-ip-address` |
| `src-tauri/src/remote.rs` | CREATE | Web server, PIN check and rate limit, command parsing, state broadcast, QR |
| `src-tauri/remote/index.html` | CREATE | The phone page (self-contained HTML/CSS/JS, embedded with `include_str!`) |
| `src-tauri/src/lib.rs` | UPDATE | `mod remote;`, commands, `PREFS_TABS` + "remote", menu items (Help ▸ Keyboard Shortcuts, Display ▸ Phone Remote…) |
| `src/shared/remote.ts` | CREATE | `RemoteState`/`RemoteCommand` types and pure `buildRemoteState()` |
| `src/shared/remote.test.ts` | CREATE | Tests for `buildRemoteState` |
| `src/main.ts` | UPDATE | Next line, shortcut card, confirm remove, error handler, safe boot push, resume prompt, remote wiring, `openPrefs` accepts `"remote"` |
| `index.html` | UPDATE | `?` button, `#live-next`, `#keys-dlg` |
| `src/styles.css` | UPDATE | `.now-next`, shortcut table |
| `prefs.html` | UPDATE | Remote pane and nav tab |
| `src/prefs.ts` | UPDATE | Remote pane: toggle, QR, PIN, status |
| `src/prefs.css` | UPDATE | Remote pane layout |

## NOT Building

- A locked or simplified "live mode" view (the user chose guidance in one view).
- A stage-display or confidence-monitor view on the phone.
- Internet or cloud access to the remote (local network only, per the PRD).
- HTTPS for the remote. It's a LAN page; the PIN is the access control, and HTTPS needs certificates the phone would reject.
- A native phone app.
- Recovering from a Rust panic (the whole process ends; release builds use `panic = "abort"`). Covered by the resume prompt on the next launch.
- Timer, lower third or message control from the phone.

---

## Step-by-Step Tasks

### Task 1: Dependencies
- **ACTION**: Add to `src-tauri/Cargo.toml` `[dependencies]`:
  ```toml
  axum = { version = "0.8", features = ["ws"] }
  tokio = { version = "1", features = ["net", "sync", "macros", "time"] }
  qrcode = { version = "0.15", default-features = false, features = ["svg"] }
  local-ip-address = "0.6"
  ```
- **GOTCHA**: Check `qrcode` feature names with `cargo add qrcode --no-default-features -F svg --dry-run` if the build complains. Run `cargo build` once to update the lockfile.
- **VALIDATE**: `cargo check`.

### Task 2: `remote.rs`, the server
- **ACTION**: Create `src-tauri/src/remote.rs`.
- **IMPLEMENT**:
  - **Pure, tested parts:**
    - `pub fn valid_pin(pin: &str) -> bool`: exactly 4 ASCII digits.
    - `pub fn new_pin() -> String`: 4 random digits. Use `std::collections::hash_map::RandomState` hashing the time and a counter, to avoid adding the `rand` crate. Document that it's not cryptographic and doesn't need to be (rate-limited 4-digit PIN on a LAN).
    - `pub struct Attempts { fails: u32, locked_until: Option<Instant> }` with `fn check(&mut self, ok: bool, now: Instant) -> bool`. Lock for 60 s after 10 failures; a success resets it.
    - `#[derive(Deserialize)] #[serde(tag = "cmd", rename_all = "lowercase")] pub enum Command { Next, Prev, Clear, Blackout, Go { item: usize, slide: usize } }`. Unknown commands fail to parse and are dropped.
    - `pub fn qr_svg(url: &str) -> Result<String, String>`.
  - **Server state:** `pub struct Remote { shutdown: tokio::sync::oneshot::Sender<()>, pub url: String, pub pin: String, state_tx: tokio::sync::watch::Sender<String>, clients: Arc<AtomicUsize> }`, kept in `static REMOTE: Mutex<Option<Remote>>`.
  - `pub async fn start(app: AppHandle, pin: String) -> Result<Info, String>`:
    - Bind `0.0.0.0:5175`. If that's taken, bind `0.0.0.0:0` and use the port it got.
    - URL is `http://{local_ip}:{port}/`.
    - Routes:
      - `GET /` returns `include_str!("../remote/index.html")` with `content-type: text/html; charset=utf-8` and `cache-control: no-store`.
      - `GET /ws?pin=NNNN` checks the PIN through `Attempts` (a `Mutex` in the shared state). A wrong PIN or a lockout returns `401` before the upgrade.
    - On upgrade: increment `clients` and `app.emit("remote-clients", n)`. Send the latest `state_tx.borrow()` immediately, then loop with `tokio::select!` over `state_rx.changed()` (send) and `socket.recv()`.
    - For each incoming text frame, `serde_json::from_str::<Command>` and on success `app.emit_to("main", "remote", cmd_json)`. Re-serialize the parsed enum so only clean JSON reaches the frontend.
    - Ignore frames longer than 256 bytes.
    - Decrement `clients` on close.
    - A PIN change or stop must also close the existing sockets: hold a `watch::Receiver<bool>` "closing" signal in each socket loop.
  - `pub fn stop()` sends the shutdown signal. `pub fn publish(state: String)` does `state_tx.send_replace` when running, and nothing otherwise.
  - `pub struct Info { url, pin, qr_svg, clients }` (serde, camelCase).
- **MIRROR**: The storage.rs module layout (pure functions on top, tests at the bottom). Errors as `String`.
- **IMPORTS**: `axum::{Router, routing::get, extract::{ws::{WebSocketUpgrade, Message}, Query, State}, response::{Html, IntoResponse}, http::StatusCode}`, `tokio::{net::TcpListener, sync::{watch, oneshot}}`, `serde::{Deserialize, Serialize}`, `tauri::{AppHandle, Emitter}`.
- **GOTCHA**:
  - Start the server with `tauri::async_runtime::spawn`, not `std::thread`, so it shares Tauri's tokio runtime.
  - Never hold the `std::sync::Mutex` guard across `.await`. Take what you need, drop the guard, then await.
  - Compare the PIN with a constant-time comparison (a manual XOR fold over the 4 bytes) to avoid a timing side channel. It's cheap.
- **VALIDATE**: Unit tests: `valid_pin`; `new_pin` always passes `valid_pin` (100 iterations); `Attempts` locks after 10 failures, unlocks after 60 s (inject `now`), and resets on success; `Command` parses `{"cmd":"next"}` and `{"cmd":"go","item":2,"slide":0}` but rejects `{"cmd":"rm -rf"}` and `{"cmd":"go"}`; `qr_svg` returns a string starting with `<?xml` or `<svg`.

### Task 3: Commands and menu in `lib.rs`
- **IMPLEMENT**:
  - `mod remote;`
  - Commands:
    - `remote_start(app, pin: Option<String>) -> Result<remote::Info, String>`. It uses the given PIN if `valid_pin`, otherwise `new_pin()`. It stops a running server first.
    - `remote_stop()`
    - `remote_status() -> Option<remote::Info>`
    - `remote_publish(state: String)`. Ignore payloads over 256 KB.
  - Change `PREFS_TABS` to `["general", "displays", "remote"]`.
  - Display submenu: add `.item(&item("remote", "Phone Remote…", None)?)`.
  - A "Help" submenu (both OSes) with `item("shortcuts", "Keyboard Shortcuts", Some("CmdOrCtrl+/"))`.
  - Register the commands in `generate_handler!`.
- **GOTCHA**: The menu sends ids to `main` as the `menu` event, so the frontend `MENU` map must handle `remote` and `shortcuts` (Task 6).
- **VALIDATE**: `cargo clippy --all-targets -- -D warnings`, `cargo test`.

### Task 4: The phone page `src-tauri/remote/index.html`
- **ACTION**: A single self-contained page with inline CSS and JS and no external requests. Dark, compact, large touch targets (at least 56px buttons), `viewport` meta, and `user-select: none` on buttons.
- **IMPLEMENT**:
  - The PIN comes from `?pin=` (QR) or from `localStorage["stagecast.remote.pin"]`; otherwise show a 4-digit PIN form. On a 401 (the WebSocket closes before opening), clear the stored PIN and show the form with "Wrong PIN".
  - Connect `ws://${location.host}/ws?pin=…`. Reconnect with backoff (1, 2, 4… up to 10 s) and show "Reconnecting…".
  - Render state (see Task 5 for the shape): title and label, NOW text, NEXT text, the Blackout/Clear buttons pressed when active, and a collapsible playlist (sections as headers, each slide as a row with its label and first line; the live slide highlighted). Tapping a slide sends `{"cmd":"go","item":i,"slide":s}`.
  - Buttons send `{"cmd":"prev"|"next"|"clear"|"blackout"}`. Use `navigator.vibrate?.(10)` as feedback.
  - Use `textContent` for every piece of text. Never `innerHTML` with state data, because lyrics are user content.
- **GOTCHA**: After a successful connect, remove the `pin` query parameter from the address bar (`history.replaceState`) so the PIN isn't left in history or screenshots.
- **VALIDATE**: Manual, on a phone (see Manual Validation). Open the page in a desktop browser against the running app.

### Task 5: `src/shared/remote.ts`, the state builder
- **IMPLEMENT**:
  ```ts
  export interface RemoteSlide { label: string; line: string }
  export type RemoteEntry = { header: string } | { title: string; slides: RemoteSlide[] };
  export interface RemoteState { title: string; label: string; now: string; next: string; blackout: boolean; clear: boolean;
    live: { item: number; slide: number }; playlist: RemoteEntry[] }
  export type RemoteCommand = { cmd: "next" | "prev" | "clear" | "blackout" } | { cmd: "go"; item: number; slide: number };
  export function buildRemoteState(lib: Pick<Library, "songs" | "playlist">, live: { item: number; slide: number; blackout: boolean; clearText: boolean }, nextText: string): RemoteState
  ```
  - `line` is the slide's first non-empty line, at most 60 characters.
  - Playlist indexes in `RemoteEntry[]` are 1:1 with `lib.playlist`, so `item` in a `go` command is a playlist index. Headers keep their slot.
- **VALIDATE**: `remote.test.ts`: a header then a song maps 1:1; `line` is truncated; with nothing live, `title`, `now` and `next` are empty; scripture and media items still appear.

### Task 6: Operator window wiring (`main.ts`)
- **IMPLEMENT**:
  1. **Next line:** in `renderNow()`, set `$("live-next").textContent` to "Next: " plus the first line of the frame's `nextText`. Hide it when empty.
  2. **Safe boot push:** change `push()` to `push(toOutputs = true)`. The boot call becomes `push(false)` so a reloaded operator window doesn't overwrite the outputs' last frame. The existing `listen("output-ready", () => push())` still updates newly opened outputs.
  3. **Remote publish:** at the end of `push()`, call `void invoke("remote_publish", { state: JSON.stringify(buildRemoteState(lib, live, frame.nextText)) }).catch(() => {})`.
  4. **Remote commands:** `listen<string>("remote", (e) => { const c = JSON.parse(e.payload) as RemoteCommand; … })` handles `next()`, `prev()`, `clearSlide()`, `toggleBlackout()`, and `go` → `goLive(c.item, c.slide)`. Ignore all of them while `editMode` (the editor owns the screen) and show the toast "Remote ignored while editing".
  5. **Remote auto-start:** in `boot()`, if `localStorage["stagecast.remote.on"] === "1"`, call `invoke("remote_start", { pin: localStorage["stagecast.remote.pin"] ?? null })`. Preferences owns toggling, but the main window starts it on launch so the remote survives restarts. Catch and toast failures.
  6. **Shortcut card:** add `#keys-dlg` (a `.dlg` dialog with a two-column list): Space/→/PageDown next · ←/PageUp previous · B blackout · C hide text · Esc close dialogs · Cmd/Ctrl+E edit · Cmd/Ctrl+N new · Cmd/Ctrl+Shift+V paste lyrics · Cmd/Ctrl+, preferences. Open it from the `?` key (in the non-edit keyboard branch, with `e.key === "?"`), from the toolbar button `#btn-keys`, and from `MENU.shortcuts`.
  7. **Confirm remove while live:** make `removeItem` async. When `live.item >= 0`, `await ask(\`Remove “${title}” from the playlist?\`, { title: "Remove from playlist", kind: "warning" })` first. Callers use `void removeItem(i)`.
  8. **Error safety net:** `window.addEventListener("error", …)` and `("unhandledrejection", …)` call `console.error` plus a toast "Something went wrong. The show is still running." throttled to once every 30 s. Don't `preventDefault` (keep devtools output).
  9. **Resume:**
     - On every `goLive`, `clearSlide` and `clearAll`, save `localStorage["stagecast.live"] = JSON.stringify({ itemId: lib.playlist[live.item]?.id ?? null, slide: live.slide, at: Date.now() })`.
     - In `boot()`, after loading: if it's under 3 hours old, the `itemId` still exists and the slide index is valid, `await ask(\`Go back to “${title}”, slide ${slide + 1}?\`, { title: "Resume the show", kind: "info" })`. Yes calls `goLive`.
     - Never resume automatically.
  10. **MENU:** add `remote: () => openPrefs("remote")` and `shortcuts: () => openKeys()`. Widen `openPrefs`'s type to `"general" | "displays" | "remote"`.
- **MIRROR**: ERROR_HANDLING (throttled toast), CONFIRMATION, DIALOG.
- **GOTCHA**: `removeItem` is also called from the menu (`remove_item`) and from the playlist `×`. Update both to `void removeItem(...)`. The `?` key needs Shift on most layouts, so check `e.key === "?"` before the `if (mod) return;` line, and don't block on `shiftKey`.
- **VALIDATE**: `npx tsc --noEmit`. Manual: reload the operator window (Cmd+R in dev) with an output open; the output keeps its slide.

### Task 7: Preferences ▸ Remote
- **IMPLEMENT**:
  - `prefs.html`: a nav button `data-pane="remote"` (an existing icon from `icons.ts`, or add `smartphone`) and `<section id="pane-remote" class="pane" hidden>` containing:
    - `<h1>Phone Remote</h1>`
    - a hint: "Control slides from a phone on the same Wi-Fi. The first time, your computer may ask to allow incoming connections."
    - `<label class="check"><input id="rm-on" type="checkbox"> Allow phone remote</label>`
    - a `#rm-box` (hidden when off) with `<div id="rm-qr" class="rm-qr"></div>`, the URL (`#rm-url`, selectable), `PIN <b id="rm-pin">`, `<button id="rm-new-pin" class="btn">New PIN</button>`, and `<span id="rm-clients" class="hint">`
  - `prefs.ts`:
    - On load, show `remote_status`.
    - Toggling on calls `invoke("remote_start", { pin: saved })`, saves `stagecast.remote.on = "1"` and `stagecast.remote.pin`, then renders.
    - Toggling off calls `remote_stop` and saves `"0"`.
    - New PIN calls `remote_start({ pin: null })` and saves the new PIN; connected phones are dropped and must re-scan.
    - Set the QR with `rmQr.innerHTML = info.qrSvg` only after checking it starts with `<svg` or `<?xml` (it's produced by our own Rust code, not user data).
    - Update the client count via `listen<number>("remote-clients", …)`.
  - `prefs.css`: `.rm-qr svg { width: 160px; height: 160px; background: #fff; padding: 8px; border-radius: 6px }`, plus a grid layout for `#rm-box`.
- **GOTCHA**: The QR code needs a white quiet zone to scan in the dark theme, hence the white background and padding. `showPane` must accept "remote". Check how `showPane` validates names.
- **VALIDATE**: Manual: tick the box; the QR code appears; the phone camera opens the page and controls the slides.

---

## Testing Strategy

### Unit Tests

| Test | Input | Expected Output | Edge Case? |
|---|---|---|---|
| `valid_pin` | "4821", "482", "48a1", "48210" | true, false, false, false | ✓ |
| `new_pin` | 100 calls | all pass `valid_pin` | |
| `Attempts` lockout | 10 fails | 11th check refused until 60 s pass; success resets | ✓ |
| `Command` parse | next / go{2,0} / "rm -rf" / go without fields | Ok / Ok / Err / Err | ✓ |
| `qr_svg` | URL | SVG string | |
| `buildRemoteState` mapping | header + song | entries 1:1 with playlist | |
| `buildRemoteState` nothing live | live.item = -1 | empty now/next/title | ✓ |
| `buildRemoteState` long line | 100-char first line | 60 chars + "…" | ✓ |

### Edge Cases Checklist
- [x] Empty input: empty playlist → remote shows "Nothing in the playlist"
- [x] Maximum size: state payload capped at 256 KB in Rust; frames from the phone capped at 256 B
- [x] Invalid types: commands parsed into a closed enum; `goLive` already bounds-checks item and slide
- [x] Concurrent access: several phones get the same `watch` state; commands are applied in arrival order on the main thread
- [x] Network failure: the phone reconnects with backoff; the operator keeps working without the remote
- [x] Permission denied: the OS firewall blocks → the phone can't connect; the pane hint explains it
- [x] Port in use: fallback to a random port; the QR code always shows the real URL

---

## Validation Commands

### Static Analysis
```bash
npx tsc --noEmit
```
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

### Manual Validation
- [ ] `?` opens the shortcut card; Esc closes it; Help ▸ Keyboard Shortcuts opens it too
- [ ] The Now panel shows "Next: …", and it changes as you press Space
- [ ] Removing a playlist item with nothing live: no prompt. While something is live: a prompt, and Cancel keeps the item
- [ ] With an Audience output open, reload the operator window (dev: Cmd+R); the output keeps showing its slide
- [ ] Quit while a slide is live, relaunch → "Go back to “…”, slide N?" → Yes restores it on the outputs
- [ ] Preferences ▸ Remote → tick Allow; accept the OS firewall prompt; the QR code shows the URL with the PIN
- [ ] Phone on the same Wi-Fi scans the QR code → the remote opens, shows NOW and NEXT, and Next/Prev/Clear/Blackout work; tapping a playlist slide goes live
- [ ] Typing the URL without a PIN asks for it; a wrong PIN shows "Wrong PIN"; 10 wrong PINs lock for a minute
- [ ] New PIN disconnects old phones; they're asked for the PIN again
- [ ] Untick Allow → the phone shows "Reconnecting…" and can't control anything
- [ ] Relaunch with Allow ticked → the remote is back on the same PIN

---

## Acceptance Criteria
- [ ] All tasks completed
- [ ] All validation commands pass
- [ ] Tests written and passing
- [ ] No type errors
- [ ] No lint errors
- [ ] Matches the UX design

## Completion Checklist
- [ ] Code follows the discovered patterns
- [ ] Errors use `reportError`/`toast` in TS and `Result<_, String>` in Rust
- [ ] No hardcoded values outside named constants (`REMOTE_PORT = 5175`, `PIN_LOCK_SECS = 60`, `MAX_FAILS = 10`, `MAX_FRAME = 256`, `RESUME_MAX_AGE_MS`)
- [ ] UI stays compact: one `?` icon button; the remote lives in Preferences and the Display menu (CLAUDE.md rule)
- [ ] No user text inserted with `innerHTML` on the phone page
- [ ] Self-contained; no questions needed during implementation

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| OS firewall blocks the server silently (Windows "Public network" profile) | M | M | Pane hint; the Manual Validation step; mention Private network in the hint |
| `local_ip()` picks the wrong interface (VPN, Docker) | M | M | Show the URL as text so it can be typed; list other IPv4 addresses if more than one exists |
| Church Wi-Fi isolates clients (AP isolation) | M | H | Out of the app's control; say in the hint that the phone must be on the same network as the computer and the network must allow devices to see each other |
| Remote and operator fight (both pressing Next) | L | L | Commands apply in order on one thread; every state change is broadcast so the phone stays in sync |
| `push()` called often → many `remote_publish` IPC calls | L | L | Rust ignores them when the remote is off; the payload is small; `watch` keeps only the latest |
| 4-digit PIN guessed | L | M | Rate limit (10 fails → 60 s lock); New PIN button |

## Notes
- Keeping one view was the user's choice. The shortcut card and the Next line give most of the guidance a separate live mode would, at a fraction of the work.
- `push(false)` at boot is the core of "safe outputs". Outputs are separate windows, so they survive an operator-window reload, and the only thing that blanked them was the startup push.
- The remote page is embedded in the binary with `include_str!`, so it works offline and needs no extra bundling config.
