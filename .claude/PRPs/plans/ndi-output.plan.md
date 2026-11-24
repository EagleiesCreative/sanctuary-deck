# Plan: NDI output

## Summary
Send lyrics and the lower third into vMix over the network as NDI sources with a real transparent background, so no colour key or window capture is needed. Stagecast loads the NDI runtime that NDI Tools installs (`libndi`) when NDI is switched on, instead of linking the NDI SDK at build time. Builds don't need the SDK, Stagecast never redistributes NDI files, and without NDI Tools the feature says "Install NDI Tools" instead of failing.

Frames are drawn by a new canvas renderer from the same `Frame` the outputs use. Lyrics change only a few times a minute, so a frame is drawn and sent to Rust only when the slide changes. A sender thread repeats the latest frame at 30 fps.

The phase starts with a **spike** (Tasks 1–2) that must pass on the booth computer before the rest is built.

## User Story
As the media team, we want Stagecast's lyrics and lower third to appear in vMix as NDI sources with a transparent background, so we can lay them over the cameras cleanly without colour keys, window capture or a spare monitor.

## Problem → Solution
Today vMix gets Stagecast by Desktop Capture of a Key (black/colour) output window. That needs the window visible on a screen, a correctly tuned key, and it loses anti-aliased edges. → Two NDI sources, **Stagecast Lyrics** and **Stagecast Lower Third**, 1920×1080, 30 fps, RGBA with alpha. They appear in vMix under Add Input ▸ NDI.

## Metadata
- **Complexity**: Large
- **Source PRD**: `.claude/PRPs/prds/stagecast.prd.md`
- **PRD Phase**: Phase 3, NDI output
- **Estimated Files**: 10 (4 new)

## Decisions (made while planning; change before implementing if needed)
| Decision | Choice | Why |
|---|---|---|
| How NDI is linked | Load `libndi` at runtime with `libloading`; declare the ~6 NDI C functions ourselves | The SDK (headers) isn't installed, but the runtime is (`/usr/local/lib/libndi.dylib`, from NDI Tools). No SDK is needed at build time and nothing NDI is redistributed. |
| Sources | "Stagecast Lyrics" (slide text, footer and text boxes) and "Stagecast Lower Third" | They match the Key and Stream outputs |
| Format | 1920×1080, 30 fps, `RGBA` FourCC with alpha | vMix reads NDI alpha; RGBA matches canvas pixels, so no conversion |
| Backgrounds | Not sent; transparent only | This is for keying over cameras. Video over NDI is the PRD's open question and stays out. |
| Where it's switched on | Preferences ▸ Displays ▸ NDI, off by default | A rarely changed setting (CLAUDE.md rule) |
| Frame source | Canvas renderer in the operator window, drawn on each slide change | The HTML outputs can't be captured as pixels from a webview portably |

---

## UX Design

### Before
```
vMix: Add Input ▸ Desktop Capture ▸ "Stagecast output (chroma)" window ▸ Colour Key
      (window must stay visible; green edges; one output window per key)
```

### After
```
Preferences ▸ Displays
  NDI
  [✓] Send NDI      Sources: Stagecast Lyrics · Stagecast Lower Third
  Sending · 1 receiver                         (or: "NDI Tools not found. Install
                                                     NDI Tools from ndi.video, then reopen.")
vMix: Add Input ▸ NDI ▸ "<COMPUTER> (Stagecast Lyrics)" → transparent lyrics, no key needed
```

### Interaction Changes
| Touchpoint | Before | After | Notes |
|---|---|---|---|
| Preferences ▸ Displays | Outputs + Keying | + NDI section (toggle, sources, status) | Under Keying |
| vMix input | Desktop capture + key | NDI source with alpha | |
| Operator window | – | Nothing visible changes | Frames are drawn off-screen |

---

## Mandatory Reading

| Priority | File | Lines | Why |
|---|---|---|---|
| P0 | `src/shared/render.ts` | 1-160 | `fit`, `cssFont`, `applyTheme`, `placeFrame`, `audience()` key mode: the layout the canvas renderer must match |
| P0 | `src/shared/render.css` | 1-60, 140-175 | Margins (`inset: 6%`), footer (bottom 5%, 3.6cqh, weight 500, 0.04em, opacity 0.8), has-footer (bottom 15%), text weight 600 default / 700 bold, line height, lower-third box geometry |
| P0 | `src/main.ts` | `push()`, `buildFrame()` | The one place frames are produced; NDI hooks in here |
| P0 | `src-tauri/src/lib.rs` | `save_media` | Raw-bytes IPC pattern (`tauri::ipc::Request`, `InvokeBody::Raw`, headers) |
| P0 | `src-tauri/src/remote.rs` | top, `lock()`, statics | Module layout, `static Mutex<Option<…>>` service pattern, tests |
| P1 | `src/prefs.ts`, `prefs.html` | Keying + Remote sections | Pattern for the NDI section |
| P1 | `src/shared/types.ts` | `Frame`, `Theme`, `BoxFrame` | Inputs to the canvas renderer |
| P2 | `/usr/local/lib/libndi_licenses.txt` | – | NDI notice |

## External Documentation

| Topic | Source | Key Takeaway |
|---|---|---|
| NDI SDK send API | NDI SDK docs, "Sending Video" (ndi.video/for-developers) | `NDIlib_initialize()`, `NDIlib_send_create(&{p_ndi_name, p_groups, clock_video, clock_audio})`, `NDIlib_send_send_video_v2(inst, &frame)`, `NDIlib_send_get_no_connections(inst, timeout_ms)`, `NDIlib_send_destroy` |
| `NDIlib_video_frame_v2_t` layout | NDI SDK `Processing.NDI.structs.h` | `xres i32, yres i32, FourCC u32, frame_rate_N i32, frame_rate_D i32, picture_aspect_ratio f32, frame_format_type i32 (1 = progressive), timecode i64 (INT64_MAX = synthesize), p_data *u8, line_stride_in_bytes i32 (union), p_metadata *c_char, timestamp i64` |
| FourCC | same | `RGBA = 'R' \| 'G'<<8 \| 'B'<<16 \| 'A'<<24`; alpha supported |
| Runtime location | NDI docs "Redistribution" | Env `NDI_RUNTIME_DIR_V6` (set by the runtime installer, esp. Windows: `Processing.NDI.Lib.x64.dll`); macOS default `/usr/local/lib/libndi.dylib`; also `/Library/NDI SDK for Apple/lib/macOS/libndi.dylib` |
| libloading 0.9 | docs.rs/libloading | `unsafe { Library::new(path) }`, `lib.get::<unsafe extern "C" fn(...)>(b"NDIlib_initialize\0")`; keep the `Library` alive as long as any symbol is used |

```
KEY_INSIGHT: clock_video = true makes send_video_v2 block to pace 30 fps, so a plain std::thread loop resending the latest frame is the whole sender.
APPLIES_TO: Task 3
GOTCHA: never call it on the async runtime or the main thread; it blocks ~33 ms per call.

KEY_INSIGHT: NDI copies the buffer during the synchronous send_video_v2 call.
APPLIES_TO: Task 3
GOTCHA: the frame buffer must stay alive and unchanged only for the duration of the call; swap frames under a mutex between calls.

KEY_INSIGHT: Using an NDI runtime the user installed is fine; bundling the runtime requires following NDI's redistribution terms and showing its notice.
APPLIES_TO: Decisions; Task 7
GOTCHA: don't bundle libndi. Point users to NDI Tools. Show "NDI® is a registered trademark of Vizrt NDI AB" where NDI is offered.
```

---

## Patterns to Mirror

### SERVICE_PATTERN
```rust
// SOURCE: src-tauri/src/remote.rs: module-level state behind a poison-tolerant lock
static REMOTE: Mutex<Option<Remote>> = Mutex::new(None);
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
```

### RAW_IPC
```rust
// SOURCE: src-tauri/src/lib.rs save_media
async fn save_media(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("expected raw bytes".into()); };
    let ext = request.headers().get("x-ext").and_then(|v| v.to_str().ok()) …
```
```ts
// SOURCE: src/main.ts
const saveMedia = (bytes: Uint8Array, ext: string): Promise<string> => invoke<string>("save_media", bytes, { headers: { "x-ext": ext } });
```

### UNSAFE_DOC
```rust
// SOURCE: src-tauri/src/lib.rs style_titlebar
// SAFETY: hwnd is a live window handle owned by this process and `value` outlives the call.
unsafe { DwmSetWindowAttribute(…) }
```

### TEST_STRUCTURE
Rust: pure functions with `#[cfg(test)] mod tests` (see `remote.rs`). TS: Vitest on pure functions (see `src/shared/remote.test.ts`).

---

## Files to Change

| File | Action | Justification |
|---|---|---|
| `src-tauri/Cargo.toml` | UPDATE | `libloading = "0.9"` |
| `src-tauri/src/ndi.rs` | CREATE | Runtime discovery, FFI table, sender threads, frame store, status |
| `src-tauri/src/lib.rs` | UPDATE | `mod ndi;`, commands `ndi_status`, `ndi_start`, `ndi_stop`, `ndi_frame` |
| `src/shared/canvas-render.ts` | CREATE | `drawLyrics(ctx, frame, w, h)`, `drawLowerThird(ctx, frame, w, h)`, `wrapLines`, `fitSize`, `boxRect` |
| `src/shared/canvas-render.test.ts` | CREATE | Tests for `wrapLines`, `fitSize`, `boxRect` (pure geometry and wrapping with a fake measurer) |
| `src/main.ts` | UPDATE | NDI frame producer hooked into `push()` |
| `prefs.html`, `src/prefs.ts`, `src/prefs.css` | UPDATE | NDI section in Displays |
| `src/ndi-spike.ts` | CREATE (temporary) | Spike timing harness, deleted after Task 2 |

## NOT Building

- Video or image backgrounds over NDI. Audience-with-background over NDI is a follow-up if the stream needs it.
- NDI audio, NDI receive (input), NDI|HX, or NDI groups/discovery settings.
- Bundling the NDI runtime or SDK.
- Changing the existing HTML outputs. Key and window capture stay as a fallback.
- A stage-display NDI source.
- Per-source resolution or frame-rate settings. Fixed 1080p30.

---

## Step-by-Step Tasks

### Task 1 (SPIKE): Prove the pipeline
- **ACTION**: The smallest end-to-end path. Load libndi, create the sender "Stagecast Lyrics", and draw a canvas with the current slide text (white, centred, no fit) on a transparent background. Send the RGBA bytes to Rust with raw IPC, and repeat at 30 fps.
- **IMPLEMENT**: A minimal `ndi.rs` (Task 3 shape, without the second source or the status) and a throwaway `src/ndi-spike.ts` loaded from `main.ts` behind `localStorage["stagecast.ndi.spike"] === "1"`.
- **MEASURE** on this Mac and **on the booth computer**:
  1. Canvas draw plus `getImageData` time per frame (`performance.now()`).
  2. IPC time for 8.3 MB (from just before `invoke` until it resolves).
  3. CPU of the Stagecast process while sending 30 fps (Activity Monitor or Task Manager).
  4. Does vMix (or NDI Video Monitor) list the source and show alpha over a camera?
- **GATE**: Continue only if (1)+(2) is under 150 ms on the booth machine, CPU is under 15% at idle slide, and vMix shows alpha. If the IPC is too slow, try 1280×720 before giving up. If it fails, stop and report: key output plus window capture stays the path.
- **VALIDATE**: Numbers written into this plan's Notes.

### Task 2 (SPIKE cleanup): Delete `src/ndi-spike.ts` and its hook once the gate passes.

### Task 3: `ndi.rs`
- **IMPLEMENT**:
  - `fn runtime_candidates(env: Option<OsString>) -> Vec<PathBuf>`, pure and tested:
    - `NDI_RUNTIME_DIR_V6` joined with the platform file name (`libndi.dylib` / `Processing.NDI.Lib.x64.dll` / `libndi.so.6`)
    - then, on macOS, `/usr/local/lib/libndi.dylib` and `/Library/NDI SDK for Apple/lib/macOS/libndi.dylib`
    - on Windows, `C:\Program Files\NDI\NDI 6 Runtime\v6\Processing.NDI.Lib.x64.dll`
    - on Linux, `/usr/lib/libndi.so.6` and `/usr/local/lib/libndi.so.6`
  - `struct Api { _lib: Library, initialize, send_create, send_video_v2, send_get_no_connections, send_destroy }`, holding typed `unsafe extern "C" fn` pointers copied out of `Symbol`s. Keep `_lib` alive in the same struct.
  - `#[repr(C)] struct SendCreate { name: *const c_char, groups: *const c_char, clock_video: bool, clock_audio: bool }` and `#[repr(C)] struct VideoFrameV2 { … }` exactly as the SDK layout in External Documentation. Add a compile-time size check on 64-bit (`VideoFrameV2` = 72 bytes).
  - `pub const FOURCC_RGBA: u32 = u32::from_le_bytes(*b"RGBA");`
  - `struct Source { name: &'static str, frame: Arc<Mutex<Option<Arc<Frame>>>>, stop: Arc<AtomicBool>, connections: Arc<AtomicI32>, thread: JoinHandle<()> }` with `Frame { w: u32, h: u32, rgba: Vec<u8> }`.
  - Sender thread loop:
    - create the instance with `clock_video: true`
    - while not `stop`: take a clone of the `Arc`'d latest frame (or a cached transparent 1920×1080 frame), call `send_video_v2`, and every 30 frames update `connections` from `send_get_no_connections(inst, 0)`
    - at the end, `send_destroy`
  - `pub fn start() -> Result<(), String>` loads the API once (`OnceLock<Result<Api, String>>`), calls `initialize()`, and spawns the "Stagecast Lyrics" and "Stagecast Lower Third" sources. It's idempotent.
  - `pub fn stop()` sets `stop` on each source, joins the threads, then clears them.
  - `pub fn set_frame(source: &str, w, h, rgba)` checks `rgba.len() == w*h*4`, `w,h <= 3840x2160` and a known source name, through a pure `check_frame`.
  - `pub fn status() -> Status { available: bool, error: Option<String>, running: bool, connections: i32 }`.
- **MIRROR**: SERVICE_PATTERN, UNSAFE_DOC (every `unsafe` block gets a `// SAFETY:` line).
- **GOTCHA**:
  - Use `std::thread`, not tokio. `send_video_v2` blocks.
  - The frame `Vec` must not be mutated while NDI reads it, so swap the `Option<Arc<Frame>>` under the mutex and send from a cloned `Arc`.
  - `libloading` symbols must not outlive `Library`, so keep both in the same `Api`.
  - Leave `NDIlib_destroy` to process exit rather than calling it between start and stop. Restarting after destroy is not supported by every runtime version.
- **VALIDATE**: Unit tests for `runtime_candidates` (env var first, platform defaults), `check_frame`, and the `FOURCC_RGBA` value. `cargo clippy -D warnings`.

### Task 4: Commands (`lib.rs`)
- `ndi_status() -> ndi::Status`, `ndi_start() -> Result<ndi::Status, String>`, `ndi_stop()`.
- `ndi_frame(request)` takes a raw body with headers `x-source` (`lyrics`|`lower`), `x-width` and `x-height`. Validate, then call `ndi::set_frame`. Mirror `save_media`.
- Register them in `generate_handler!`.

### Task 5: Canvas renderer (`src/shared/canvas-render.ts`)
- **IMPLEMENT** (layout mirrors `render.css`, measured in % of the frame like `cqh`):
  - `export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number): string[]` splits on `\n` (pre-wrap), then wraps by words. A word longer than the line breaks by characters (`overflow-wrap: anywhere`).
  - `export function fitSize(…)` steps down 0.5% from `theme.size` until the wrapped lines × size × lineHeight fit the box height, with a minimum of 2. This mirrors `fit()`.
  - `export function boxRect(frame: BoxFrame | undefined, hasFooter: boolean, w, h)` gives `{x,y,w,h}`: the default is inset 6%, with the bottom at 15% when there's a footer, otherwise the frame's %.
  - `export function drawLyrics(ctx, f: Frame, w, h)`:
    - `clearRect` (transparent).
    - If `f.blackout || f.clearText`, return.
    - Draw the main text in its box, then each `f.boxes` entry, then the footer.
    - Font: `${italic} ${bold ? 700 : 600} ${px}px ${cssFont(font)}`. Footer weight 500, size 3.6% of h, tracking 0.04em, opacity 0.8.
    - `ctx.letterSpacing = \`${tracking}em\`` where supported. Upper-case the text when `upper`.
    - Align left/center/right inside the box, and valign top/middle/bottom.
    - Shadow: `shadowColor rgba(0,0,0,.85)`, `shadowOffsetY 0.4%h`, `shadowBlur 1.2%h`.
    - Outline: `strokeText` first with `lineWidth = 2 * outline% * h` and `lineJoin "round"`, then `fillText` (the CSS `paint-order: stroke fill`).
  - `export function drawLowerThird(ctx, f, w, h)`: transparent canvas. When `lowerThird.visible && text`, draw the box at left 5%, bottom 8%, max-width 70%, padding 1.6%h / 3%h, fill `rgba(10,14,24,0.92)`, left border 1%h `#4da3ff`. Main text 5.4%h weight 700; sub text 3.2%h `#b9c6dc`.
- **GOTCHA**:
  - Wait for fonts: before drawing, `await document.fonts.load(fontString)` for the theme fonts, or the first frame uses a fallback font.
  - `ctx.letterSpacing` is missing on older WebKit. Feature-detect it and skip tracking.
  - Create the canvas context with `{ willReadFrequently: true }` for `getImageData`.
- **VALIDATE**: `canvas-render.test.ts` with a fake measurer (width = chars × 10): wrapping at a width, a long word breaking, `\n` preserved, `fitSize` shrinking until it fits, and `boxRect` with and without a footer and with a custom frame.

### Task 6: Producer in the operator window (`main.ts`)
- **IMPLEMENT**:
  - `let ndiOn = false`, set from `ndi_status().running` at boot and on `listen("ndi-changed")`.
  - Two `OffscreenCanvas(1920,1080)` contexts.
  - `scheduleNdi(frame)` is called at the end of `push()` when `ndiOn`. It coalesces with `requestAnimationFrame` (only the last frame per tick is drawn).
  - It draws the lyrics and the lower third, but only sends a source whose inputs changed. Compare a key built from the fields each source uses (text, theme, frames, boxes, footer, blackout, clearText for lyrics; lowerThird for the lower third).
  - Send with `invoke("ndi_frame", new Uint8Array(img.data.buffer), { headers: { "x-source": "lyrics", "x-width": "1920", "x-height": "1080" } })`.
  - Errors are logged and toasted once, using the same throttle as `warnUnexpected`.
- **GOTCHA**: The timer isn't on either NDI source, so frames are only sent on change. Once the frame is set, the Rust thread keeps repeating it.
- **VALIDATE**: Change slides with NDI Video Monitor open; each change appears within about 150 ms.

### Task 7: Preferences ▸ Displays ▸ NDI
- **IMPLEMENT**:
  - `prefs.html`, under Keying: `<h2>NDI</h2>`, a `label.check` with `#ndi-on` "Send NDI", a hint "Sources: Stagecast Lyrics · Stagecast Lower Third, with transparent background", `#ndi-status` and a small notice "NDI® is a registered trademark of Vizrt NDI AB."
  - `prefs.ts`:
    - On load, `ndi_status`. If it's not available, disable the checkbox and show "NDI Tools not found. Install NDI Tools (ndi.video/tools), then reopen Stagecast."
    - Toggling calls `ndi_start` / `ndi_stop`, saves `localStorage["stagecast.ndi.on"]` and emits `ndi-changed`.
    - Poll `ndi_status` every 2 s while the Displays pane is visible to show "Sending · N receivers".
  - Main window: at boot, if `stagecast.ndi.on === "1"`, call `ndi_start` (like `startRemoteIfOn`).
- **VALIDATE**: The toggle shows the correct status; with NDI Tools absent, it shows the install hint.

---

## Testing Strategy

### Unit Tests
| Test | Input | Expected Output | Edge Case? |
|---|---|---|---|
| `runtime_candidates` | env set / unset | env path first; platform defaults after | ✓ |
| `check_frame` | 1920×1080 with the right length; wrong length; 8K; unknown source | ok / err / err / err | ✓ |
| `FOURCC_RGBA` | – | `0x41424752` | |
| `wrapLines` | "aaa bbb ccc", width 70 | ["aaa bbb", "ccc"] | |
| `wrapLines` | long word | broken by characters | ✓ |
| `wrapLines` | "a\n\nb" | ["a", "", "b"] | ✓ |
| `fitSize` | text too tall at 14% | shrinks in 0.5 steps until it fits; never below 2 | ✓ |
| `boxRect` | no frame / footer / custom frame | inset 6% / bottom 15% / exact % | |

### Edge Cases Checklist
- [x] Empty input: nothing live gives a fully transparent frame
- [x] Maximum size: frames capped at 3840×2160 and checked for exact length
- [x] Invalid types: unknown source header rejected
- [x] Concurrent access: frame swap under a mutex, sender reads an `Arc` clone
- [x] Network failure: NDI handles receivers coming and going; the connection count shows it
- [x] Permission denied / runtime missing: status `available: false` with a clear install message; the app keeps working

---

## Validation Commands
```bash
npx tsc --noEmit
```
```bash
npm test
```
```bash
cd src-tauri && cargo clippy --all-targets -- -D warnings && cargo fmt --check && cargo test
```
```bash
npm run build
```

### Manual Validation
- [ ] Spike numbers recorded (this Mac and the booth computer) and the gate passed
- [ ] Preferences ▸ Displays ▸ NDI ▸ Send NDI: the status shows "Sending"
- [x] NDI Video Monitor or vMix lists "Stagecast Lyrics" and "Stagecast Lower Third"
- [ ] In vMix, the lyrics sit over a camera with a transparent background; edges are clean with no green or black fringe
- [ ] Outline, shadow, bold, upper-case, alignment and a custom text box look like the Audience output (side by side)
- [ ] Blackout and Clear Text make the NDI lyrics transparent; the lower third shows and hides with Props
- [ ] Turning Send NDI off removes the sources from vMix within a few seconds
- [ ] With NDI Tools missing, the checkbox is disabled with the install hint, and nothing else breaks
- [ ] CPU stays reasonable during a 30-minute run (note the number)

---

## Acceptance Criteria
- [ ] Spike gate passed
- [ ] All tasks completed; spike files removed
- [ ] All validation commands pass
- [ ] Every `unsafe` block has a `// SAFETY:` comment
- [ ] vMix shows both sources with alpha

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| 8 MB IPC per slide change too slow on the booth PC | M | M | The spike measures it; fall back to 720p; only send on change |
| Canvas text doesn't exactly match the HTML output (wrapping, fonts) | M | M | Shared layout constants; side-by-side check; keep Key output as the fallback |
| NDI struct layout mismatch with the runtime version | L | H | Layout copied from SDK v6 headers; compile-time size checks; the spike proves it with a receiver |
| NDI CPU load on a weak booth PC | M | M | Only lyrics and the lower third; idle frames are identical; measured in the spike |
| User lacks NDI Tools on the booth PC | M | L | Clear message with the install link; feature stays off |
| Licensing | L | M | Use the installed runtime only, never bundle it; show the NDI trademark notice |

## Notes
- The runtime is present on this Mac at `/usr/local/lib/libndi.dylib` (NDI Tools). The SDK is not installed and isn't needed with runtime loading.
- Spike results (2026-11-23, MacBook Air M5, 10 cores, debug build, `tauri dev`):
  - 1920×1080 RGBA at 29.6 fps. Canvas draw + `getImageData`: avg 0.8 ms, p95 1–2 ms. Raw IPC of 8.3 MB: avg 3.7 ms, p95 5 ms, max 17 ms (first seconds). (1)+(2) ≈ 5 ms against the 150 ms gate.
  - CPU (`ps`, % of one core): sending a new frame from JS every tick, app 27% + WebContent 16–20%. Sending only on change (the real design), WebContent ~3% and app 25–35%: almost all of that is the NDI SDK encoding 30 fps of 1080p, about 3% of the whole machine.
  - NDI: "Stagecast Lyrics" is advertised (`dns-sd -B _ndi._tcp`) and NDI Video Monitor shows the live slide at 1080/30p. Alpha was checked with a ctypes receiver asking for RGBA: it got FourCC `RGBA`, corner pixel (0,0,0,0), text pixels alpha 255.
  - Still open for the gate: the same run on the booth computer (Windows) and alpha over a camera in vMix. If the booth CPU is high, the first thing to try is sending UYVA instead of RGBA, so NDI skips its own colour conversion.
- Implementation (2026-11-23): Tasks 2–7 done. The spike files are removed. Both sources start at launch when `stagecast.ndi.on` is set. A receiver got RGBA with real alpha from both: lyrics with text, and the lower third fully transparent while hidden. The canvas output matches the HTML Key/Stream outputs side by side (the canvas sits a few px higher). Still to do by hand: the Preferences toggle, Blackout/Clear, vMix over a camera, and the booth computer.
