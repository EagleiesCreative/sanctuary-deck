# Plan: Pro feature parity, part A

## Summary
This is the first half of PRD Phase 4. It has five parts, in this order:
1. Split the 2,812-line `src/main.ts` into feature modules, with no change in behaviour.
2. Add a **transparent (alpha) background**. It becomes the default for lyrics, and the operator UI shows it as a grey checkerboard. NDI Lyrics carries the slide's background, and is transparent only where the background is transparent.
3. **Stage display layouts** you can choose from.
4. **Several named countdowns**, with an optional countdown on the audience screen (for example "Service starts in 04:59").
5. **Announcement loops**: a presentation that advances on its own every N seconds.

Part B (`pro-features-b.plan.md`, written later) covers audio and walk-in music, props and overlays, and macros.

## User Story
- As a media volunteer, I want lyrics on a transparent background by default, so vMix keys them over the camera with no setup.
- As a worship leader, I want the stage screen to show what my team needs (big lyrics, next line, clock or timer).
- As an operator, I want a pre-service countdown and a looping announcement deck that run themselves.

## Problem → Solution
- **main.ts:** at 2,812 lines, every feature edit touches one huge file. → Split it into `src/operator/*` modules with an explicit init order.
- **Backgrounds:** only colour, image and video exist, and the default is solid black, so lyrics on NDI always need the "key" path. → A `transparent` background kind. Lyrics default to it, the operator UI shows a checkerboard, and NDI sends real alpha.
- **Stage display:** there is one fixed layout. → Four built-in layouts, picked in Preferences ▸ Displays.
- **Countdowns:** there is one 5-minute countdown, stage screen only. → A list of named countdowns, each "for N minutes" or "until a time of day". Any of them can go on the stage screen, the audience screen, or both.
- **Announcements:** advancing them is manual only. → A per-presentation setting, "Advance every N s", with an optional loop.

## Metadata
- **Complexity**: XL. Scope is limited to these five parts, and part B is split off.
- **Source PRD**: `.claude/PRPs/prds/stagecast.prd.md`
- **PRD Phase**: Phase 4, Pro feature parity (part A)
- **Estimated Files**: about 22, of which 14 are new modules from the split

## Decisions (from the user, 2026-11-24)
| Question | Choice |
|---|---|
| How to scope Phase 4 | Split `main.ts` first, then the top features; the rest goes in a second plan |
| Features used on Sunday | Stage display layouts, countdowns, announcement loops, audio/walk-in music (audio moves to part B to keep this plan buildable) |
| Extra request | "add alpha out and alpha background as lyrics default background use grayes checker board indicating transparant bg" |

**How the extra request is read** (check with the user before Task 3):
- **Alpha background:** a new `{ kind: "transparent" }` background, used by default for new lyric presentations. In operator previews, thumbnails, the editor canvas and preset tiles it shows as a grey checkerboard.
- **Alpha out:**
  - The NDI "Stagecast Lyrics" source becomes the *alpha output*. It draws the slide's background, so a colour or image fills the frame and a transparent background stays transparent.
  - The Audience, Key and Chroma windows can't carry alpha. Window capture has no alpha channel, so they draw transparent as black: Audience shows black, and Key and Chroma keep their solid key colour.

---

## UX Design

### Before
```
Editor ▸ Background:  [■ colour] [Image…] [Video…]     new song = black
Stage screen:         fixed — title/clock, current, next, timer + message
Timers tab:           05:00  Minutes [5]  ⟲ ❙❙ ▶        (stage only)
Announcements:        advanced by hand
```

### After
```
Editor ▸ Background:  [▦ None] [■ colour] [Image…] [Video…]   new song = ▦ None (transparent)
                      previews/thumbnails show ▦ grey checkerboard where it's transparent
Preferences ▸ Displays ▸ Stage layout: [ Lyrics + Next ▾ ]
                      Lyrics + Next · Lyrics only · Next line large · Clock & timer
Timers tab (compact list, one row each):
   Service start  until 10:00   04:59  [Stage][Audience]  ▶ ⟲ ×
   Sermon         25 min        25:00  [Stage]            ▶ ⟲ ×
   [+ Countdown]
Editor ▸ Presentation:  Advance every [8] s   [✓] Loop
Live, looping deck:     a thin progress line under the live slide; any manual Next/Prev/Clear stops it
```

### Interaction Changes
| Touchpoint | Before | After | Notes |
|---|---|---|---|
| New/imported lyrics | Black background | Transparent | Songs already saved keep their background |
| Editor background row | Colour, Image, Video | **None** (checkerboard swatch), Colour, Image, Video | "None" = transparent |
| Preview, thumbnails, preset tiles | Black for black | Checkerboard for transparent | Operator UI only, never on outputs |
| NDI Lyrics | Text only, always alpha | Slide background drawn; alpha where transparent | Video backgrounds stay transparent on NDI (see NOT Building) |
| Stage screen | One layout | Four layouts, picked in Preferences ▸ Displays | Applies to every stage output and changes live |
| Timers tab | One countdown | A list: name, mode (minutes / until time), stage and audience switches | The audience countdown is a small corner badge |
| Presentation settings | — | "Advance every N s" and "Loop" | Manual navigation stops the auto-advance |

---

## Mandatory Reading

| Priority | File | Lines | Why |
|---|---|---|---|
| P0 | `src/main.ts` | 1–330 | Imports, helpers, state, `buildFrame`, `push`, NDI; the split starts here |
| P0 | `src/main.ts` | 2104–2812 | Top-level wiring and `boot()`. Evaluation order matters for the split |
| P0 | `src/shared/types.ts` | 1–186 | `Background`, `Song`, `Frame`, `TimerState` |
| P0 | `src/shared/render.ts` | all | `mountBackground`, `stage()`, `audience()`, `EMPTY_FRAME`, `fmtTimer`, `timerRemaining` |
| P0 | `src/shared/canvas-render.ts` | all | NDI drawing; gains background drawing |
| P1 | `src/shared/store.ts` | 80–140 | `seed()`, `normalizeLibrary()` (migration of old timer and library fields) |
| P1 | `src/prefs.ts` | 190–225 | The key-colour pattern (localStorage plus an `emit` event) that the stage layout copies |
| P1 | `src/output.ts` | all | How an output window gets its role and listens for events |
| P1 | `index.html` | 230–250, 360–400 | Editor background row, inspector Timers, Messages and Props |
| P2 | `src/shared/render.css` | 60–140 | Stage CSS |
| P2 | `.claude/PRPs/plans/ndi-output.plan.md` | Notes | NDI frame keying and re-send rules |

## External Documentation
No external research needed. Everything uses established internal patterns.
- One gotcha to verify in Task 4: drawing a Tauri `asset:` image into the NDI canvas. `getImageData` throws on a cross-origin (tainted) canvas, so set `img.crossOrigin = "anonymous"`. Tauri 2's asset protocol sends `Access-Control-Allow-Origin: *`. If the canvas still taints, fall back to sending a transparent background for image slides on NDI and log once.

---

## Patterns to Mirror

### NAMING_CONVENTION
```ts
// SOURCE: src/main.ts:326-345: section banners, verb-first functions, short comments explaining why
// ---------------------------------------------------------------- navigation
function goLive(item: number, slide: number): void {
```

### STATE (module-level `let` cannot be reassigned by importers)
```ts
// SOURCE: src/main.ts:103-114
const lib: Library = { songs: [], playlist: [], media: [], theme: { ...DEFAULT_THEME }, presets: [] };
const live = { item: -1, slide: -1, blackout: false, clearText: false };
let selected = -1;
let lowerThird: LowerThird = { text: "", sub: "", visible: false };
let timer: TimerState = { running: false, endsAt: 0, remainingMs: 5 * 60_000 };
```
After the split, every `let` that other modules write moves into one exported object: `export const ui = { selected, query, plFilter, … }` and `export const show = { lowerThird, timers, message, loop }`. The `const` objects (`lib`, `live`) stay as they are.

### LIVE_SETTING_EVENT (Preferences → every output)
```ts
// SOURCE: src/prefs.ts:197-220 and src/output.ts:5-7
void emit("key-color", color);                                   // prefs.ts
void listen<string>("key-color", (e) => applyKeyColor(e.payload)); // output.ts
```

### ERROR_HANDLING
```ts
// SOURCE: src/main.ts:136-146: never stop the show; toast at most once per 30 s
function warnUnexpected(err: unknown): void {
  console.error("unexpected error", err);
  if (Date.now() - lastCrashWarning < 30_000) return;
```

### STORAGE_GUARD
```ts
// SOURCE: src/main.ts:2761-2766: every localStorage access in try/catch
try {
  const saved = localStorage.getItem("stagecast.theme");
  …
} catch { /* use the theme from the library */ }
```

### TEST_STRUCTURE
```ts
// SOURCE: src/shared/canvas-render.test.ts: vitest, pure functions only, describe/it, plain-language names
describe("boxRect", () => {
  it("uses 6% margins by default", () => {
    expect(boxRect(undefined, false, 1000, 1000)).toEqual({ x: 60, y: 60, w: 880, h: 880 });
```

---

## Files to Change

| File | Action | Justification |
|---|---|---|
| `src/operator/state.ts` | CREATE | `lib`, `live`, the `ui` and `show` state objects, `songOf`, `itemSong`, `themeFor`, `stepItem`, `persist` |
| `src/operator/dom.ts` | CREATE | `$`, `esc`, `toast`, `setPressed`, `baseName`: the helpers section |
| `src/operator/frame.ts` | CREATE | `buildFrame`, `push`, the preview renderer |
| `src/operator/ndi-out.ts` | CREATE | The NDI section (lines 217–325) |
| `src/operator/navigation.ts` | CREATE | `goLive`, `next`, `prev`, `clear*`, blackout, resume |
| `src/operator/show-view.ts` | CREATE | Rendering of now/next, playlist, stack, thumbnails, outputs status |
| `src/operator/playlist.ts` | CREATE | Playlist operations |
| `src/operator/editor/*.ts` | CREATE | Editor, font picker, presets, undo, split/merge (4–5 files) |
| `src/operator/library.ts` | CREATE | Songs, scripture and media bins |
| `src/operator/import.ts` | CREATE | File and lyrics-import dialog |
| `src/operator/inspector.ts` | CREATE | Timers, messages and lower-third panels (rewritten for countdowns in Task 6) |
| `src/operator/menu.ts` | CREATE | Menu bar, drop and paste, keyboard |
| `src/main.ts` | UPDATE | Becomes about 80 lines: imports, then `boot()` calling each module's `init()` in the original order |
| `src/shared/types.ts` | UPDATE | `Background` gets `transparent`; `Countdown` and `Frame.timers`; `Song.advance`; `StageLayout` |
| `src/shared/render.ts` | UPDATE | Transparent background, stage layouts, audience countdown badge, `countdownRemaining` |
| `src/shared/render.css` | UPDATE | Checkerboard class, stage layout variants, countdown badge |
| `src/shared/canvas-render.ts` | UPDATE | `drawBackground` (colour, image, transparent) before the text |
| `src/shared/countdown.ts` | CREATE | Pure countdown maths: until-time-of-day, start, pause, reset |
| `src/shared/countdown.test.ts` | CREATE | Unit tests |
| `src/shared/store.ts` (+ test) | UPDATE | New songs default to transparent; migrate the old single `timer` |
| `src/styles.css` | UPDATE | `.checker` for the operator UI; countdown rows |
| `index.html` | UPDATE | "None" background button, Timers list, presentation "Advance every" row |
| `prefs.html`, `src/prefs.ts` | UPDATE | Stage layout select |
| `src/output.ts` | UPDATE | Listen for `stage-layout` |

## NOT Building
- Audio, walk-in music, props/overlays and macros. These go in part B.
- Video backgrounds on NDI. They stay transparent on the NDI frame, because drawing video into the canvas each frame breaks the "redraw only on change" design.
- A custom stage-layout designer (drag-and-drop boxes). Only the four built-in layouts.
- Per-output stage layouts. One layout applies to all stage outputs.
- Transparent Tauri windows. Window capture can't carry alpha; NDI is the alpha path.
- Changing the background of songs already in the library. Only new songs default to transparent.

---

## Step-by-Step Tasks

### Task 1: Split main.ts into modules (no behaviour change)
- **ACTION**: Move each section banner of `src/main.ts` into `src/operator/*.ts`, as listed in Files to Change.
- **IMPLEMENT**:
  - Each module exports its functions. Top-level wiring (`addEventListener`, `setInterval`, `listen`) moves into an `export function init…(): void` in that module.
  - `main.ts` imports the modules and calls the `init…` functions in the **same order** the wiring ran before, then runs the current `boot()` body.
  - Shared mutable `let`s become fields of the exported `ui` and `show` objects (see Patterns to Mirror ▸ STATE). Replace reads and writes with `ui.selected`, `show.message`, and so on.
- **MIRROR**: STATE, NAMING_CONVENTION.
- **GOTCHA**:
  - Cyclic imports, such as `push` ↔ `renderPlaylist`, are fine *only* for calls made at run time. No module may call another module's function at top level.
  - Keep `window.addEventListener("error")` and `"unhandledrejection"` registered first.
  - The `#id` lookups (`$("…")`) at module top level only work because the script loads after the DOM. That's still true, but prefer lookups inside `init`.
- **VALIDATE**:
  - `npx tsc --noEmit` and `npx vitest run` pass, and `npm run build` succeeds.
  - Run the app and step through: Show mode, a slide going live, Edit, Reflow, import, Preferences, NDI, phone remote, resume. Everything behaves as before.
  - `wc -l src/main.ts` is under 150.

### Task 2: Add the transparent background kind
- **ACTION**:
  - `types.ts`: add `| { kind: "transparent" }` to `Background`.
  - `render.ts` `mountBackground`: for transparent, set `host.style.background = "transparent"`, with no child.
  - The audience window root (`.sc-root`) already has a black body, so transparent shows as black. Verify this in `render.css` and `output.html`.
- **IMPLEMENT**:
  - Add `export function isTransparent(bg?: Background): boolean`.
  - In `thumbStyle()` (main.ts ~513), add a case for transparent returning the checkerboard CSS. Put it in `styles.css` as a custom property `--checker`:
    ```css
    --checker: repeating-conic-gradient(#5a5a5e 0 25%, #46464a 0 50%) 0 0 / 12px 12px;
    ```
  - Operator preview, editor canvas and preset tiles: add the class `checker` to the preview host when the background is transparent. Add an `opts.checker` flag to `createRenderer`, or toggle a class on `#preview` in `push()`. Outputs never get it.
- **MIRROR**: `mountBackground` style.
- **GOTCHA**: The key and chroma outputs already ignore `f.bg`, so leave them alone. The editor's "Reset" button and `sameStyle` must handle a background with no `value`.
- **VALIDATE**: A `render.test.ts` check that `isTransparent` works; manually, the preview shows a checkerboard and the Audience output shows black.

### Task 3: Make transparent the default for lyrics, and add the editor "None" button
- **ACTION**:
  - In `index.html`, add a background button "None" before `#ed-bg-color`: a small checkerboard swatch, `id="ed-bg-none"`, the same size as the colour input.
  - Wire it like the colour input, setting `{ kind: "transparent" }` at the current scope.
  - `ed-bg-label` shows "Transparent" when it's set.
- **IMPLEMENT**:
  - Add `export const LYRICS_BG: Background = { kind: "transparent" }` in `types.ts`.
  - Use it wherever a new song or lyrics presentation is created: clipboard import, `.txt` import, the lyrics dialog, and "New song". Find them with `grep -n "slides: parseLyrics\|title: titleFromText" src`.
  - Scripture keeps its `#0b1d3a`, the seed "Welcome" keeps `#1b1b1b`, and media keeps its own background.
  - `DEFAULT_BG` stays black for slides with no background at all, so old songs are unchanged.
- **GOTCHA**: Imported PPTX slides set their own `slide.bg` image. Don't override it.
- **VALIDATE**: A store test that `seed()` is unchanged. Manually, pasting lyrics gives a transparent song with a checkerboard thumbnail.

### Task 4: NDI Lyrics draws the slide background (the alpha output)
- **ACTION**: In `canvas-render.ts`, add `drawBackground(ctx, bg, w, h, images)`:
  - colour: `fillRect`
  - image: cover-fit `drawImage` from a cache `Map<string, HTMLImageElement>`
  - transparent or video: nothing
  - `drawLyrics` calls it after `clearRect` and before the text.
- **IMPLEMENT**:
  - On Blackout, draw nothing at all: a fully transparent frame, the same as today.
  - On Clear, keep the background and hide the text, like the Audience output.
  - In `ndi-out.ts`, add `JSON.stringify(f.bg)` to the lyrics key, and before drawing `await` the image load (`img.decode()`) together with `document.fonts.load`.
  - Add an image `cover` helper as a pure function: `coverRect(imgW, imgH, w, h): Rect`.
- **MIRROR**: `boxRect` (a pure function plus a test).
- **GOTCHA**:
  - Use `img.crossOrigin = "anonymous"` with the asset URL from `convertFileSrc`.
  - If `getImageData` throws a `SecurityError`, clear the image from the cache, draw the frame without it, and log once (see External Documentation).
  - Large images: draw once per change. The NDI thread re-sends the frame.
- **VALIDATE**:
  - `coverRect` tests: a wide image in a 16:9 frame, and a tall image.
  - Manually, run `ndi_alpha.py "Stagecast Lyrics"` against three slides:
    - transparent: corner alpha 0
    - colour: corner alpha 255 in that colour
    - image: corner alpha 255

### Task 5: Stage display layouts
- **ACTION**:
  - Add to `types.ts`: `export type StageLayout = "lyrics-next" | "lyrics" | "next-large" | "clock-timer"` and `STAGE_LAYOUTS: { id, name }[]`.
  - `render.ts` `stage()` takes a layout. It shows and hides parts with a class on `.sc-stage` (`layout-lyrics-next` and so on) and changes the CSS grid. No DOM rebuild.
  - Add `export function setStageLayout(r: Renderer, l: StageLayout)`, or have `createRenderer` return a renderer with an optional `setLayout`.
- **IMPLEMENT**:
  - **Lyrics + Next** is today's layout.
  - **Lyrics only**: current at full height, with a small clock in the header.
  - **Next line large**: current small on top; the next slide's first line large.
  - **Clock & timer**: a large clock, the stage countdown and the message.
  - Prefs: a `<select id="stage-layout">` in Displays, after the key colour. It stores `stagecast.stageLayout` and emits `stage-layout`.
  - `output.ts` reads the saved layout at start and listens for `stage-layout`.
- **MIRROR**: LIVE_SETTING_EVENT, STORAGE_GUARD.
- **GOTCHA**: Text fitting with `fit()` needs a resize pass after the layout class changes. Call `onResize()`.
- **VALIDATE**: Open a Stage output, change the layout in Preferences, and it switches live. All four layouts at 1920×1080 with long lyrics: nothing overflows.

### Task 6: Several named countdowns
- **ACTION**: Replace the single timer.
  - Add `Countdown` to `types.ts`:
    ```ts
    { id: string; name: string; mode: "duration" | "until";
      durationMs: number; untilTime: string /* "HH:MM" */;
      running: boolean; endsAt: number; remainingMs: number;
      onStage: boolean; onAudience: boolean }
    ```
  - `Frame.timer` becomes `Frame.timers: Countdown[]`, with only those shown on some screen, to keep IPC small.
  - Pure maths goes in `src/shared/countdown.ts`: `start(c, now)`, `pause(c, now)`, `reset(c, now)`, `remaining(c, now)`. `until` means the next occurrence of HH:MM today, or tomorrow if that time has already passed when it starts.
- **IMPLEMENT**:
  - Keep the countdowns in the library (`lib.countdowns`) so they persist. In `normalizeLibrary`, default to `[{ name: "Countdown", mode: "duration", 5 min, onStage: true }]`.
  - `inspector.ts` renders compact rows: name (inline edit), mode/value, readout, `Stage` and `Audience` toggle chips, ▶/❚❚, ⟲, ×. There's a small "+ Countdown" link-style button. Per CLAUDE.md: compact and no bright buttons.
  - Stage renderer: show the first countdown with `onStage` (layouts "Lyrics + Next" and "Clock & timer").
  - Audience renderer (not key/chroma): a small corner badge `name · mm:ss` for the first countdown with `onAudience`, ticking with its own 250 ms interval like `stage()`.
  - NDI lyrics: not drawn, to keep the frame static.
- **MIRROR**: `fmtTimer` and `timerRemaining` (keep `timerRemaining` as a thin wrapper, or replace its callers), and the stage `tick()` pattern.
- **GOTCHA**:
  - Old saved frames and the phone remote state don't read `timer`. Check `src/shared/remote.ts` with `grep -n timer src/shared/remote.ts`.
  - Old libraries have no `countdowns`, so the migration is needed.
- **VALIDATE**:
  - `countdown.test.ts` covers:
    - a duration start/pause/reset round trip
    - "until 10:00" at 09:55 gives 5 min
    - "until 10:00" at 10:05 gives tomorrow's 10:00
    - remaining after the end goes negative
  - Manually, run two countdowns at once, one on the stage and one on the audience.

### Task 7: Announcement loops (auto-advance)
- **ACTION**:
  - Add `advance?: { seconds: number; loop: boolean }` to `Song` in `types.ts`.
  - Editor, presentation scope only: a row "Advance every [N] s [✓] Loop" with an empty value meaning off. It saves with the draft.
- **IMPLEMENT**:
  - In `navigation.ts`, keep a single `advanceTimer: number | undefined`.
  - `goLive(item, slide, { auto })`: clear any pending timer. If the live song has `advance` and the call isn't a manual change *to a different item*, schedule the next step:
    - on the last slide with loop on, go back to slide 0
    - on the last slide with loop off, stop and stay on the last slide; never move to the next playlist item
  - Manual `next`, `prev`, `clearSlide`, `clearAll` or Blackout from the operator or the phone remote: stop the loop. Clicking the same deck again restarts it.
  - Show a 2px progress line under the live slide thumbnail, a CSS animation with `animation-duration: Ns`. Respect `prefers-reduced-motion` by showing a static dot.
- **MIRROR**: The `goLive` flow and the Clear functions.
- **GOTCHA**:
  - Minimum 2 s. Store whole seconds.
  - The NDI and remote pushes run on every step. That's fine: `push()` is already cheap and NDI only redraws when the key changes.
  - Resuming after a crash must *not* restart a loop by itself. `offerResume` goes live with `auto: false`.
- **VALIDATE**:
  - A pure helper `nextAuto(slideIdx, count, loop): number | null` with tests.
  - Manually, a three-slide deck at 2 s with loop on cycles, and pressing → stops it.

### Task 8: Docs and PRD
- **ACTION**: Mark Phase 4 `in-progress` in the PRD and link this plan. Add a short Notes section here with what shipped.
- **VALIDATE**: The PRD table renders.

---

## Testing Strategy

### Unit Tests
| Test | Input | Expected Output | Edge Case? |
|---|---|---|---|
| `isTransparent` | `{kind:"transparent"}`, colour, undefined | true, false, false | yes |
| `coverRect` | 4000×1000 image into 1920×1080 | height 1080, centred x | yes (tall image too) |
| countdown duration | start, pause after 30 s, resume | remaining drops by exactly the time it ran | |
| countdown until | 09:55 → "10:00" | 300 000 ms | |
| countdown until (passed) | 10:05 → "10:00" | about 23 h 55 m | yes |
| `nextAuto` | (2, 3, true) / (2, 3, false) / (0, 1, true) | 0 / null / 0 | yes |
| `normalizeLibrary` | old library without `countdowns` | one default countdown | yes |
| `seed()` | — | Welcome and Grace keep their colours | |

### Edge Cases Checklist
- [ ] A transparent background on Audience (black), Key and Chroma (key colour), and NDI (alpha)
- [ ] An image background whose file was deleted: NDI draws transparent, no crash
- [ ] A countdown "until" a time already passed
- [ ] An auto-advance deck with one slide and loop on (stays put, no busy loop)
- [ ] Closing the operator window with a loop running (the timer dies with it; outputs keep the last frame)
- [ ] The phone remote pressing Next during a loop stops the loop

---

## Validation Commands

### Static Analysis
```bash
npx tsc --noEmit
```
EXPECT: Zero type errors

### Unit Tests
```bash
npx vitest run
```
EXPECT: All pass (29 today, plus the new ones)

### Rust
```bash
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test
```
EXPECT: Clean. This plan changes no Rust, but run it anyway.

### Build
```bash
npm run build
```
EXPECT: Succeeds

### Manual Validation
- [ ] Before and after the split, the same service run-through behaves identically
- [ ] Pasted lyrics show a checkerboard in the thumbnail, preview and editor; the Audience output shows black
- [ ] NDI Lyrics: transparent slide gives alpha 0, colour slide fills, image slide fills (`ndi_alpha.py`)
- [ ] Each of the four stage layouts changes live from Preferences
- [ ] Two countdowns run together; the audience badge shows; stage shows the stage one
- [ ] An announcement deck loops by itself; any manual action stops it

---

## Acceptance Criteria
- [ ] All tasks completed
- [ ] All validation commands pass
- [ ] Tests written and passing
- [ ] No type errors
- [ ] No lint errors
- [ ] UI stays compact (CLAUDE.md): no large or bright buttons; the stage layout lives in Preferences

## Completion Checklist
- [ ] Code follows the discovered patterns (section banners, `init` order, try/catch around storage)
- [ ] Errors never stop the show (`warnUnexpected`)
- [ ] Old libraries load unchanged (migration tested)
- [ ] No scope from part B crept in

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The split changes behaviour through init-order or cyclic-import mistakes | M | H | Mechanical moves only; one module at a time with tsc between; a full run-through before Task 2 |
| Image backgrounds taint the NDI canvas | M | M | `crossOrigin`; fall back to transparent and log once |
| Users expect old songs to become transparent too | L | L | Say so in the release note; the editor's "None" is one click |
| Auto-advance fires during a manual action | L | M | A single timer cleared in every navigation path; unit-tested `nextAuto` |

## Notes
- Part B (`pro-features-b.plan.md`) will cover audio and walk-in playlists (HTML `<audio>` with `convertFileSrc`, played in the operator window), props/overlays, and macros.
- Phase 3 is still in progress, waiting for the vMix and booth checks. This plan doesn't depend on them, but Task 4 changes what NDI Lyrics carries, so do the vMix check after Task 4 if it hasn't happened by then.

## Implementation status (2026-11-24)
All seven build tasks are done. Validation: tsc clean, vitest 44/44, `npm run build` OK, cargo fmt/clippy/test clean (25).

**Changes from the plan:**
- **The split** was done with the TypeScript compiler, not by hand:
  - The 27 `let`s written from other modules moved into state objects: `ui` (state.ts), `ed` (editor), `fp` (fonts), `pst` (presets) and `hist` (undo).
  - Top-level wiring moved into `init…()` functions, which `main.ts` calls in the original order.
  - `main.ts` is now 100 lines. There are 20 modules under `src/operator/`; `wiring.ts` (~650 lines) can be split further later.
  - An A/B run of the old and new code against a fake Tauri back end behaved the same.
- **`DEFAULT_BG` is transparent, not black.** Black and transparent look the same on window outputs. "Nothing live" must be see-through on NDI.
- **Saved backgrounds migrate.** Plain `#000000` backgrounds, on songs and on slides, become transparent in `normalizeLibrary`. Old songs look the same on Audience and stay see-through on NDI, as before.
- **Countdowns** live in `lib.countdowns`. `Frame.timer` was replaced by `stageTimer` and `audienceTimer`: the first countdown switched on for each screen.
- **Auto-advance** starts on a click, a phone "go", or Next from the item before. Next or Prev within the deck, Clear, Blackout, and resuming after a crash don't start it, and the first three stop it.

**Checked:**
- Test page with a fake back end: countdowns, the audience badge, auto-advance looping and stopping, the checkerboard in the preview and editor, and all four stage layouts.
- Real app, NDI read back through the phone remote:
  - A colour slide (`#0b1d3a`) comes out opaque. The read-back is (8,28,54), which is WebKit colour management.
  - An old black song comes out see-through.
  - Blackout comes out fully see-through.

**Not checked yet:**
- An image background on NDI in the real app (the tainted-canvas fallback)
- Stage layout switching live in a real Stage window
- The Preferences ▸ Displays stage-layout select in the app
