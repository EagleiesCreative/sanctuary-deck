# Plan: Pro feature parity, part B

## Summary
This is the second half of PRD Phase 4. It has three parts:
1. **Audio**, played by a small Rust audio engine so you can choose the **output device** on both Mac and Windows:
   - walk-in music playlists
   - audio attached to a slide
   - audio files as their own playlist items
2. **Overlays** (logo or "bug" images) you switch on over the Audience output and NDI Lyrics, independent of slides.
3. **Macros**: one button that does several things. A playlist item can run a macro when it goes live.

## User Story
- As an operator, I want walk-in music that plays and fades by itself, through the sound output the desk is plugged into, so the room is ready without another app.
- As a worship leader, I want a backing track or a sound to start with the slide it belongs to.
- As a media volunteer, I want the church logo on screen with one click, and a "Pre-service" button that starts the music, the announcement loop and the countdown together.

## Problem → Solution
- **Audio:** Stagecast plays no audio of its own, and only a video's sound comes out (through the default device). → A Rust engine (rodio/cpal) on a chosen output device with two channels: **Music** (walk-in playlists) and **Cue** (slide and playlist audio).
- **Overlays:** the only prop is the lower third. → Image overlays with a position, size and opacity, shown on Audience and NDI Lyrics.
- **Macros:** every action is a separate click. → Named macros (a list of actions) as compact buttons, and an optional macro on a playlist item.

## Metadata
- **Complexity**: Large
- **Source PRD**: `.claude/PRPs/prds/stagecast.prd.md`
- **PRD Phase**: Phase 4, Pro feature parity (part B)
- **Estimated Files**: about 20, 6 of them new

## Decisions (from the user, 2026-11-24)
| Question | Choice |
|---|---|
| Audio output | "this app is not only vMix-oriented, so it must be able to choose audio": pick the output device |
| Audio features | Walk-in playlist, audio on a slide, audio in the playlist |
| Props and macros | Logo/bug overlay, macros, macro on a playlist item |

**Why Rust plays the audio:**
- `HTMLMediaElement.setSinkId` (device choice in the webview) arrived in desktop Safari 18.4, but nothing confirms it works inside WKWebView.
- rodio on cpal lists and opens any output device on macOS (CoreAudio) and Windows (WASAPI) the same way, so one code path covers the Mac and the booth computer.
- The cost is a new dependency and a little IPC.
- A slide *video's* sound still plays in the webview, on the default device. See NOT Building.

---

## UX Design

### Before
```
Inspector: [Timers] [Messages] [Props]          Props = lower third only
Media bin: All · Images · Videos
No audio, no overlays, no macros.
```

### After
```
Inspector: [Timers] [Messages] [Props] [Audio]
  Audio tab (compact):
    ♪ Walk-in ▾          ⏮  ▶/❚❚  ⏭  ■   ──●──── vol
    Now: Hillsong – So Will I     1:42 / 4:05
    1. So Will I   2. Way Maker   3. …     [Shuffle] [Loop]  Fade 3 s
    + Playlist · + Tracks…
  Cue: 🔊 Backing track – Verse 1   ■           (shown while slide/playlist audio plays)
  Props tab: Lower third (as now) + Overlays:
    [◻ Logo]  top-right · 12% · 100%   [Show]
    [◻ Live]  bottom-left · 8%         [Show]     + Overlay…

Above the inspector tabs, under Clear:
  Macros  [Pre-service] [Worship] [Sermon]          (small quiet buttons; none = row hidden)

Show menu ▸ Macros…   → dialog: name, colour, list of actions (add/remove/reorder)
Preferences ▸ Audio   → Output device [ MacBook Speakers ▾ ]  (Default follows the system)

Editor (slide scope):  Audio: [Choose…] backing.mp3  ×   [✓] Fade out music
Playlist row hover:     ⚡ macro picker ("Run when this goes live")
Media bin:              All · Images · Videos · Audio
Playlist item "audio":  ♪ tile; Space plays it, and the screens go blank (Clear) like an empty slide
```

### Interaction Changes
| Touchpoint | Before | After | Notes |
|---|---|---|---|
| Preferences | Text, Displays, Remote | **+ Audio**: output device | A device that disappears falls back to the system default, with a toast |
| Media bin | Images, Videos | + Audio (mp3, m4a/aac, wav, flac, ogg) | Import, drop and paste paths work like images |
| Inspector | 3 tabs | + Audio tab | Music transport and playlists; the Cue line |
| Slide goes live | Visuals only | Plays the slide's audio on Cue; optionally fades the Music channel | Leaving the slide doesn't stop the audio; the next slide audio or ■ does |
| Playlist | Presentations and headers | + Audio items | Going live plays it on Cue and shows nothing (like Clear) |
| Props tab | Lower third | + Overlays | Overlays sit under Blackout; "Clear ▸ Props" hides them |
| Macros | — | A button strip and a menu dialog | A playlist item can run one when it goes live from another item |

---

## Mandatory Reading

| Priority | File | Lines | Why |
|---|---|---|---|
| P0 | `src-tauri/src/ndi.rs` | all | Pattern for a native subsystem: a `static` state with a `Mutex`, a worker thread, `start`/`stop`/`status`, `// SAFETY:` comments, tests of pure helpers |
| P0 | `src-tauri/src/lib.rs` | 300–360, 590–620 | `blocking()` helper, raw-IPC `save_media`, `generate_handler!` registration |
| P0 | `src/operator/navigation.ts` | all | `goLive` (and its `play` flag), `stopAdvance`; slide audio and item macros hook in here |
| P0 | `src/operator/media.ts` | 1–120 | Media bin, `addMediaPaths`, media playlist items (`kind: "media"`) to mirror for audio |
| P0 | `src/shared/types.ts` | all | `Slide`, `Song.kind`, `MediaItem`, `PlaylistItem`, `Frame` |
| P1 | `src/operator/countdowns.ts` | all | Compact inspector list pattern: string rows, `delegate`, `hydrateIcons`, `update()` → `persist`/`push` |
| P1 | `src/shared/render.ts` | `audience()` | Where the overlay layer goes (under `.sc-blackout`, not on key or chroma) |
| P1 | `src/shared/canvas-render.ts` | `drawLyrics`, `drawBackground` | The NDI overlay drawing, which reuses the image cache in `ndi-out.ts` |
| P1 | `src/prefs.ts`, `prefs.html` | panes | Adding the Audio pane |
| P2 | `src/shared/store.ts` | `normalizeLibrary` | Defaults for the new library fields |

## External Documentation
| Topic | Source | Key Takeaway |
|---|---|---|
| Device choice in WebKit | [caniuse: setSinkId](https://caniuse.com/mdn-api_htmlmediaelement_setsinkid), [WebKit bug 216696](https://bugs.webkit.org/show_bug.cgi?id=216696) | Safari 18.4+, but unverified in WKWebView, so it isn't used |
| rodio output device | [rodio 0.22 `speakers` builder](https://docs.rs/crate/rodio/latest/source/src/speakers/builder.rs), [stream.rs](https://docs.rs/crate/rodio/0.22.2/source/src/stream.rs), [UPGRADE.md](https://docs.rs/crate/rodio/0.22.2/source/UPGRADE.md) | Open a sink from any `cpal::Device` (`DeviceSinkBuilder::from_device` or `speakers().device(..)`); list devices through cpal's host |

- **GOTCHA**: rodio renamed its stream and sink types between 0.20, 0.21 and 0.22. Pin the version in Task 1 and read *that* version's docs and UPGRADE.md. Don't mix API names from blog posts.
- **GOTCHA**: The default features decode mp3, wav, flac and vorbis. AAC/m4a needs the `symphonia-aac` and `symphonia-isomp4` features. Turn them on and test an `.m4a`.
- **GOTCHA**: The device stream handle must live as long as playback. Keep it inside the engine thread; on macOS it isn't `Send` everywhere.

---

## Patterns to Mirror

### NATIVE_SUBSYSTEM
```rust
// SOURCE: src-tauri/src/ndi.rs: module-level state, a worker thread, a small public API
static SOURCES_RUNNING: Mutex<Vec<Source>> = Mutex::new(Vec::new());
pub fn start() -> Result<Status, String> { … }   // idempotent
pub fn stop() { … }                               // sets stop flags, joins threads
pub fn status() -> Status { … }
```
The audio engine copies this shape. One `std::thread` owns the device stream and sinks, and receives `AudioCmd` messages over an `mpsc::Sender` kept in a `static Mutex<Option<Sender<AudioCmd>>>`.

### ASYNC_COMMAND
```rust
// SOURCE: src-tauri/src/lib.rs: async commands wrap blocking work
#[tauri::command]
async fn ndi_start() -> Result<ndi::Status, String> { blocking(ndi::start).await }
```

### INSPECTOR_LIST
```ts
// SOURCE: src/operator/countdowns.ts
function update(i: number, c: Countdown, rerender = true): void {
  lib.countdowns[i] = c;
  persist();
  push();
  if (rerender) renderCountdowns();
}
```

### PLAYLIST_KIND
```ts
// SOURCE: src/operator/media.ts: generated playlist items hidden from the song library
const song: Song = { id: uid(), kind: "media", title: item.name, author: "", slides: [{ id: uid(), label: …, text: "" }], bg, mediaId: item.id };
```

### LIVE_SETTING_EVENT
```ts
// SOURCE: src/prefs.ts (stage layout): localStorage + emit; listeners apply it at once
localStorage.setItem(STAGE_LAYOUT_STORAGE, layout);
void emit("stage-layout", layout);
```

### TEST_STRUCTURE
- TS: vitest, pure helpers only (`src/shared/*.test.ts`).
- Rust: `#[cfg(test)] mod tests` with pure helpers (`ndi.rs`: `runtime_candidates`, `check_frame`).

---

## Files to Change

| File | Action | Justification |
|---|---|---|
| `src-tauri/Cargo.toml` | UPDATE | `rodio` (pinned, with AAC/MP4 features); `cpal` comes with it |
| `src-tauri/src/audio.rs` | CREATE | Engine thread with Music and Cue channels: device list and choice, play/pause/stop, fades, volume, position, end events |
| `src-tauri/src/lib.rs` | UPDATE | `mod audio;` plus the commands `audio_devices`, `audio_set_device`, `audio_play`, `audio_control`, `audio_status`; emit `audio-ended` |
| `src/shared/types.ts` | UPDATE | `MediaItem.kind` adds `"audio"`; `SlideAudio`; `Song.kind` adds `"audio"`; `MusicPlaylist`; `Overlay`; `Macro`, `MacroAction`; `PlaylistItem.macroId`; `Frame.overlays` |
| `src/shared/store.ts` (+ test) | UPDATE | Defaults: `musicPlaylists`, `overlays`, `macros`; drop dangling ids |
| `src/shared/macros.ts` (+ test) | CREATE | Pure: describe an action in words, validate and clean actions against the library |
| `src/shared/music.ts` (+ test) | CREATE | Pure: next or previous track with shuffle and loop; a shuffle order that never repeats the current track first |
| `src/operator/audio.ts` | CREATE | Audio tab, music transport, Cue line, slide and playlist audio, device at boot, `audio-ended` handling |
| `src/operator/overlays.ts` | CREATE | Overlays section in the Props tab |
| `src/operator/macros.ts` | CREATE | Macro strip, runner, dialog editor, playlist-item macro picker |
| `src/operator/navigation.ts` | UPDATE | On go-live: slide/item audio, item macro (only when entering a different item) |
| `src/operator/media.ts`, `dom.ts`, `import-dialog.ts`, `wiring.ts` | UPDATE | `AUDIO_EXT`, the Audio category, import and drop |
| `src/operator/editor/*` | UPDATE | Slide audio row (slide scope) |
| `src/operator/show-view.ts`, `playlist.ts` | UPDATE | ♪ tile for audio items; ⚡ macro picker on playlist rows |
| `src/shared/render.ts`, `render.css` | UPDATE | Overlay layer in `audience()` |
| `src/shared/canvas-render.ts`, `src/operator/ndi-out.ts` | UPDATE | Draw overlays on NDI Lyrics; overlay paths go in the image cache and the key |
| `index.html`, `src/styles.css` | UPDATE | Audio tab, overlays section, macro strip, macro dialog, slide-audio row |
| `prefs.html`, `src/prefs.ts` | UPDATE | Audio pane: output device select |
| `src-tauri/src/lib.rs` (menu) | UPDATE | Show ▸ Macros… item |

## NOT Building
- Audio over NDI.
- Sending a slide *video's* sound to the chosen device. The webview plays it on the system default; this is noted in Preferences ▸ Audio.
- Mixing audio across several devices at once (one output device for all Stagecast audio).
- Crossfading between music tracks. A track change uses the fade-out then the next track; a crossfade can come later.
- Waveforms, trimming, or editing audio start and end points.
- Timed macro steps ("wait 5 s") and macros on the phone remote. A macro runs its actions immediately and in order.
- Animated overlays, or video as an overlay.

---

## Step-by-Step Tasks

### Task 1: Rust audio engine (spike first, half a day)
- **ACTION**:
  1. Add `rodio`, pinned to the latest 0.22.x, with the AAC and MP4 features.
  2. Run a throwaway test binary or `#[ignore]` test that:
     - lists the devices
     - plays an mp3 and an m4a on a *named* device
     - fades the volume
     - detects the end
  3. Only then write `audio.rs`.
- **IMPLEMENT**:
  - `enum Channel { Music, Cue }`.
  - `AudioCmd` variants:
    - `SetDevice(Option<String>)`
    - `Play { ch, path, volume, looped, fade_in_ms }`
    - `Stop { ch, fade_ms }`
    - `Pause(ch)`, `Resume(ch)`
    - `Volume(ch, f32)`
    - `Status(oneshot::Sender<Status>)`
  - One engine thread owns the stream and one player per channel. Fades step the volume every 20 ms on the engine thread with a pure `fade_volume(start, end, elapsed, total) -> f32`, which is tested.
  - Every 250 ms the thread checks for finished players and calls an `on_end: Box<dyn Fn(Channel, String) + Send>` set at init. `lib.rs` passes a closure that emits `audio-ended { channel, path }`.
  - `devices() -> Vec<Device { name, default }>`.
  - `pick_device(names, wanted) -> Option<usize>` is pure and tested. A missing name falls back to the default, and `Status.device_note` says so.
  - Commands use `blocking()`. Validate paths: the file must exist and have an allowed extension; return `Err(String)` otherwise.
- **MIRROR**: NATIVE_SUBSYSTEM, ASYNC_COMMAND.
- **GOTCHA**:
  - Changing device while something plays: reopen the stream and restart each playing channel at its current position. If seeking isn't supported for a format, restart that track from the start and say so in Status.
  - A device stream error (device unplugged) must not panic. Log it, switch to the default, and emit `audio-device-lost`.
- **VALIDATE**:
  - `cargo test` passes `fade_volume` and `pick_device`.
  - Manually, play on two different devices: the MacBook speakers and the NDI Virtual Input or any USB device.
  - `cargo clippy -D warnings` is clean.

### Task 2: Preferences ▸ Audio
- **ACTION**: Add a new pane `pane-audio` with a "music" icon:
  - an "Output device" select listing "System default" first, then each device
  - a hint that slide videos play on the system default
- **IMPLEMENT**:
  - Store `stagecast.audio.device` (the name, or empty for default).
  - On change, call `audio_set_device` and emit `audio-device`.
  - Operator boot: read the saved name and call `audio_set_device` (like `startNdiIfOn`).
  - On `audio-device-lost`, show the toast "Audio device not found, using the system default".
- **MIRROR**: LIVE_SETTING_EVENT, STORAGE_GUARD (try/catch).
- **VALIDATE**: Switch devices while music plays; the sound moves.

### Task 3: Audio files in the media library
- **ACTION**:
  - Add `AUDIO_EXT = ["mp3", "m4a", "aac", "wav", "flac", "ogg"]` to `dom.ts`.
  - `MediaItem.kind` adds `"audio"`.
  - `addMediaPaths`, the import picker, file drop and `pickAndImport` accept audio.
  - The media bin gets an "Audio" category with a ♪ tile, the file name, and a duration once known (from `audio_status` after the first play is fine; no pre-scan).
- **GOTCHA**: Clicking an audio tile plays it on **Cue**; it doesn't go live as a slide. "+" adds it to the playlist as an audio item (Task 5).
- **VALIDATE**: Import an mp3 and drop an m4a. Both appear under Audio, and a click plays it.

### Task 4: Walk-in music (Audio tab)
- **ACTION**: Add an inspector tab `audio` (an `itab-audio` card and a toolbar icon `tb-audio`, "music").
  - Add `lib.musicPlaylists: MusicPlaylist[]`:
    ```ts
    { id; name; trackIds: string[] /* MediaItem ids */; shuffle: boolean; loop: boolean; fadeMs: number }
    ```
  - Add `ui.music = { playlistId, index, order: number[], playing, paused }`.
- **IMPLEMENT**:
  - **Compact layout**: playlist select, transport (⏮ ▶/❚❚ ⏭ ■), volume slider, a now-playing line with position/duration (polled from `audio_status` every 500 ms while the tab is open or music plays), and a track list with remove buttons and drag to reorder (reuse playlist drag if simple, else ↑/↓).
  - Below that: Shuffle and Loop chips, "Fade N s", "+ Playlist", "+ Tracks…" (a picker from the Audio media).
  - **On `audio-ended` (Music)**: play the next track from `nextTrack(order, index, loop)`, defined in `src/shared/music.ts`. At the end with loop off, stop.
  - **■ fades out** over `fadeMs`.
  - **The Cue line** shows only while Cue plays: name plus ■.
- **MIRROR**: INSPECTOR_LIST.
- **GOTCHA**:
  - Shuffle builds `order` once, when play starts, with the current track first. Reorder or remove while playing: rebuild `order` while keeping the current track.
  - A track whose file was deleted makes `audio_play` return Err. Toast once and skip to the next; stop after one full lap of failures.
- **VALIDATE**:
  - `music.test.ts`: next and previous with and without loop; shuffle keeps every track once; removing the current track keeps playback valid.
  - Manually, a three-track playlist plays through, shuffles, and fades out.

### Task 5: Slide audio and audio playlist items
- **ACTION**:
  - Add `Slide.audio?: { path: string; name: string; volume?: number; loop?: boolean; fadeMusic?: boolean }`.
  - Editor (slide scope): an "Audio" row with Choose…, the name, a ×, and a "Fade out music" checkbox.
  - `Song.kind` adds `"audio"`: a generated item like `"media"`, one slide with `text: ""`, `audio` set, `bg: { kind: "transparent" }`, and `mediaId`.
- **IMPLEMENT**:
  - In `goLive`, after `push()`: if the new slide has `audio`, call `audio_play(Cue, …)`. If `fadeMusic` is set, call `audio_control(Stop Music, fadeMs)`.
  - Moving to a slide with no audio leaves Cue playing. A new slide audio replaces it.
  - Clear ▸ All also stops Cue with a short 500 ms fade.
  - **Audio items**: the playlist tile shows ♪ and the name. Going live sends a blank frame (same as an empty slide) and plays it. `pruneHidden` treats `"audio"` like `"media"`.
  - Phone remote: an audio item appears as one entry named after the file. No change to the protocol.
- **GOTCHA**: Auto-advance loops (part A) re-enter slides with audio every lap. Play only when `(item, slide)` changes *or* the slide audio isn't currently playing, so a looping deck doesn't restart its own backing track each step.
- **VALIDATE**: A slide with audio plays when it goes live, and "Fade out music" fades the walk-in music. An audio playlist item plays with Space.

### Task 6: Overlays (logo/bug)
- **ACTION**:
  - Add `Overlay` to `types.ts`:
    ```ts
    { id; name; path; position: "tl" | "tr" | "bl" | "br" | "center" | "full"; size: number /* % of output width */; opacity: number /* 0–1 */ }
    ```
  - Store them in `lib.overlays`. Which ones are on is kept at run time in `ui.overlaysOn: string[]`.
  - `Frame.overlays` holds the visible ones, with path, position, size and opacity.
- **IMPLEMENT**:
  - `render.ts` `audience()`, not key or chroma: a `.sc-overlays` layer above the footer and below `.sc-blackout`. Rebuild its `<img>` children only when the overlay key changes.
  - Margins: 3% from the edges. `full` covers the frame (`object-fit: contain`).
  - NDI: `drawOverlays(ctx, overlays, w, h, images)` after the text in `drawLyrics`, using the `ndi-out.ts` image cache, with `JSON.stringify(f.overlays)` in the lyrics key. Use a pure `overlayRect(position, size, imgW, imgH, w, h)`, which is tested.
  - Props tab: an "Overlays" list with a thumbnail, name, position select, size %, opacity %, a Show toggle (soft pressed style, never bright), × to remove, and "+ Overlay…" (image picker; the image is also added to Media).
  - `clearProps()` and Clear ▸ All hide every overlay. Blackout covers them.
- **VALIDATE**:
  - `overlayRect` tests: each corner and full.
  - Manually: a logo top-right on Audience and on NDI (`ndi_alpha.py` shows opaque pixels in that corner only); it is hidden on Key and Chroma.

### Task 7: Macros
- **ACTION**: Add `Macro` to `types.ts`:
  ```ts
  { id; name; color: string; actions: MacroAction[] }
  ```
  `MacroAction` is one of:
  ```ts
  | { do: "music"; op: "play" | "stop" | "fade"; playlistId?: string }
  | { do: "countdown"; id: string; op: "start" | "pause" | "reset" }
  | { do: "overlay"; id: string; on: boolean }
  | { do: "lowerThird"; on: boolean }
  | { do: "message"; text: string }        // "" clears it
  | { do: "clear"; what: "slide" | "props" | "all" }
  | { do: "blackout"; on: boolean }
  | { do: "goLive"; itemId: string }        // a playlist item id; starts at slide 1
  | { do: "stopCue" }
  ```
- **IMPLEMENT**:
  - **`src/shared/macros.ts`** (pure):
    - `describeAction(a, lib)` gives the readable line, e.g. "Start countdown “Service start”".
    - `cleanMacros(macros, lib)` drops actions whose countdown, overlay, playlist or item is gone. Use it in `normalizeLibrary`, and when an item is removed.
  - **`src/operator/macros.ts`**: `runMacro(m)` runs each action in order through the existing functions (`goLive`, `clearSlide`, `startCountdown`+`update`, and so on). Each action has its own try/catch so one failure doesn't stop the rest, then `push()` once at the end and a toast "Ran Pre-service".
  - **Strip**: a row of small `.btn.quiet` buttons with a 3px colour dot, under the Clear row. It's hidden when there are no macros, and buttons overflow by wrapping. Number keys stay free (no shortcuts in this plan).
  - **Editor**: a native menu item Show ▸ Macros…, added to the Rust menu builder; it sends `macros` to the operator. It opens a `<dialog>`:
    - left: a list of macros with + and −
    - right: name, colour (`SECTION_COLORS` swatches), and the action list, each row with a type select, its fields, ↑ ↓ ×
    - "+ Action"
    - It edits a draft and saves on Done; Escape cancels.
- **MIRROR**: The keyboard-shortcut dialog (`keys-dlg`) for the `<dialog>` pattern; ERROR_HANDLING (`warnUnexpected`).
- **GOTCHA**: A `goLive` action inside a macro that is attached to a playlist item (Task 8) must not re-trigger item macros. Pass `fromMacro` and skip item macros while one is running, using a depth guard.
- **VALIDATE**:
  - `macros.test.ts`: `cleanMacros` drops an action for a deleted countdown; `describeAction` covers each action type.
  - Manually, a "Pre-service" macro (play walk-in, show logo, start countdown, go live on announcements) does all four in one click.

### Task 8: Macro on a playlist item
- **ACTION**:
  - Add `PlaylistItem.macroId?: string`.
  - The playlist row shows a small ⚡ (with the macro's colour) when one is set. The row's hover tools get a ⚡ button that opens a compact picker: "None" plus each macro.
- **IMPLEMENT**: In `goLive`, when `item !== previous live.item` and the item has a `macroId`, run that macro *after* the slide goes live, once per entry. Stepping slides within the item doesn't re-run it. Resuming after a crash doesn't run it.
- **GOTCHA**:
  - A macro whose actions include `goLive` on the *same* item would loop. The depth guard (Task 7) prevents re-entry.
  - Removing a macro clears every `macroId` that points to it.
- **VALIDATE**: Attach "Worship" (music fade, hide logo) to the first song. Pressing Space into it fades the music and hides the logo; stepping its slides doesn't re-run it.

### Task 9: Docs and PRD
- **ACTION**: Mark Phase 4 complete in the PRD once both parts pass, and link this plan next to plan A. Add a status section here.

---

## Testing Strategy

### Unit Tests
| Test | Input | Expected Output | Edge Case? |
|---|---|---|---|
| `fade_volume` (Rust) | start 1, end 0, halfway | 0.5; clamps past the end | yes |
| `pick_device` (Rust) | names, a missing name | default index + note | yes |
| `nextTrack` | last track, loop on/off | first / null | yes |
| shuffle order | 5 tracks, current 3 | starts at 3, each once | |
| `overlayRect` | tr, 12%, 400×200 logo, 1920×1080 | right/top 3% margin, width 230.4 | |
| `cleanMacros` | a countdown action whose countdown was deleted | action removed | yes |
| `describeAction` | each type | non-empty plain text | |
| `normalizeLibrary` | old library | empty `musicPlaylists`, `overlays`, `macros` | yes |

### Edge Cases Checklist
- [ ] The output device is unplugged mid-song (falls back to the default, with a toast)
- [ ] An audio file is deleted from disk (skipped, one toast)
- [ ] An m4a/AAC file decodes
- [ ] Changing the device while Music and Cue both play
- [ ] A looping announcement deck with slide audio doesn't restart the track each step
- [ ] A macro that goes live on its own item (no infinite loop)
- [ ] Blackout covers overlays; Key and Chroma never show them
- [ ] Closing the operator window: the Rust engine keeps playing (like NDI), and reopening shows the current status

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
EXPECT: All pass (44 today, plus the new ones)

### Rust
```bash
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test
```
EXPECT: Clean; the new audio tests pass

### Build
```bash
npm run build
```
EXPECT: Succeeds

### Manual Validation
- [ ] Preferences ▸ Audio lists the devices; switching moves the sound
- [ ] Walk-in playlist: play, next, shuffle, loop, fade out
- [ ] A slide with audio plays when it goes live; "Fade out music" works
- [ ] An audio playlist item plays with Space
- [ ] Logo overlay on Audience and NDI; not on Key or Chroma; hidden by Clear ▸ Props
- [ ] A "Pre-service" macro does everything in one click; an item macro runs once on entry
- [ ] Windows booth computer: the device list shows the desk interface (needs a Windows build)

---

## Acceptance Criteria
- [ ] All tasks completed
- [ ] All validation commands pass
- [ ] Tests written and passing
- [ ] UI stays compact (CLAUDE.md): quiet buttons, soft pressed states, device choice in Preferences, macro editing in the menu

## Completion Checklist
- [ ] Native code follows the `ndi.rs` shape and has no panics on device errors
- [ ] Every new library field has a default in `normalizeLibrary`
- [ ] Errors never stop the show (`warnUnexpected`, per-action try/catch in macros)
- [ ] No scope beyond NOT Building

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| rodio API churn between versions | M | M | Spike first, pin the version, read that version's docs |
| AAC/m4a doesn't decode | M | M | Enable the symphonia AAC/MP4 features; test in the spike; tell the user to convert if one fails |
| Device-change edge cases (unplug, sample-rate mismatch) | M | H | The engine thread owns the stream; errors fall back to the default; no panics; tested by hand on two devices |
| Windows WASAPI behaves differently | M | M | Test on the booth computer before Sunday use; the default device always works |
| Macro surprises during a live service | L | H | Item macros run only on entry; a depth guard; a toast says what ran |

## Notes
- The engine is global and outlives the operator window, like NDI. The operator reads `audio_status` at boot to rebuild the Audio tab.
- This plan uses the Rust engine instead of webview audio because device choice must work on the Mac webview too (see Decisions).
- Phase 3 is still waiting on the vMix and booth checks. Part A also left two checks: an image background on NDI, and live stage-layout switching.

## Implementation status (2026-11-24)
All tasks are built. Validation: tsc clean, vitest 56/56, `npm run build` OK, cargo fmt and clippy (`--all-targets -D warnings`) clean, cargo test 29 passed plus 1 ignored real-device test.

**Changes from the plan:**
- **rodio** is pinned to 0.22.2 with `default-features = false` and `playback, mp3, mp4, flac, vorbis, wav`. The `mp4` feature includes AAC.
- **Track order:** reordering tracks isn't built; tracks can be added, removed, and played from any position. The Music channel has no fade-in.
- **Overlays** are on/off at run time only (`ui.overlaysOn`, not saved). A restart starts with none showing.
- **Menus:** Show ▸ Macros… and Display ▸ Audio Output…, which opens Preferences ▸ Audio.
- **Item macros** run when `goLive` enters a different item with `play` set, so not on a resume or when stepping within the item. They never run while another macro is running.

**Checked:**
- Real-device spike (`cargo test -- --ignored audio_spike`) on the silent "NDI Audio" output:
  - mp3, m4a, wav, ogg and flac all decode, with durations, and the end events arrive
  - choosing a device by name works
  - a missing device falls back to the default with a note
- Test page with a fake back end:
  - Music: play, track end moves to the next track, loop wraps, stop fades out
  - Slide audio plays on Cue, and "Fade out music" stops Music
  - An audio playlist item plays with its ♪ tile
  - Overlays show on the preview at the right size, and Clear ▸ Props hides them
  - A macro runs music, an overlay, a countdown and go-live
  - An item macro runs once on entry and not on Next within the item
  - The Macros dialog edits and saves

**Not checked yet:**
- Hearing audio through a real device chosen in Preferences in the app, including switching mid-song
- Unplugging a USB device mid-song
- The overlay on NDI and its absence on Key and Chroma in the real app
- The Windows booth computer
