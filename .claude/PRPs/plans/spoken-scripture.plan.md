# Plan: Spoken Scripture (Whisper)

## Summary
While the pastor preaches, Sanctuary listens to the sound desk's feed and turns speech into text on this computer with Whisper. When a Bible reference is spoken, it appears as a suggestion in the operator window: **Yohanes 3:16 · Show · Go Live**. It works in Bahasa Indonesia first and English second. Nothing is put on screen without the operator clicking, and no audio leaves the computer or is saved.

The phase starts with a **spike** (Tasks 1–2) that must pass on the church's own computer, with a real Indonesian sermon recording, before the rest is built.

## User Story
As the operator during the sermon, I want verses the pastor mentions to be ready with one click, so I can show them on time without typing references while also following the slides.

## Problem → Solution
Today the operator hears "buka Yohanes pasal tiga ayat enam belas", types `Yoh 3:16` in Scripture and presses Go Live. That takes 5–15 seconds and is easy to miss. → Sanctuary hears the reference, parses it, and shows a suggestion chip within about 3 seconds of it being said. One click shows it.

## Metadata
- **Complexity**: Large
- **Source PRD**: `.claude/PRPs/prds/stagecast.prd.md` (new feature; not in the PRD's phases yet)
- **Estimated Files**: about 12 (6 new)
- **Language**: Bahasa Indonesia (main), English (second)

## Is Bahasa Indonesia fine?
Yes. Whisper is trained on many languages and Indonesian is one of its stronger ones. In practice the accuracy depends far more on **the audio feed** (a clean line from the sound desk beats a room microphone) and **the model size** than on the language. Two Indonesian-specific parts are handled in this plan:
- **Spoken numbers and words:** "pasal tiga ayat enam belas", "ayat 16 sampai 18", "1 Korintus" / "Korintus pertama".
- **Book names:** Whisper is given a hint list ("Kejadian, Keluaran, … Yohanes, Roma, pasal, ayat") so it spells them correctly. The matcher also forgives small spelling slips (Yohanis → Yohanes).

## Decisions (made while planning; change before implementing if needed)
| Decision | Choice | Why |
|---|---|---|
| Speech engine | whisper.cpp through the `whisper-rs` crate (0.16), compiled into the app | Free, works offline, private, good Indonesian. Mac uses Metal (GPU); Windows uses the CPU. |
| Model | Downloaded on first use, not shipped. **Accurate**: `ggml-small-q5_1` (~190 MB). **Fast**: `ggml-base-q5_1` (~60 MB). Default: Accurate on Apple Silicon, Fast elsewhere. | Keeps the installer small; the person picks speed or accuracy. Medium/large models are too heavy for a show computer. |
| Where models live | The app's data folder (`…/models/`), with a size and checksum check. "Use a model file I already have…" for churches with blocked downloads. | Download links can be blocked on church networks. |
| Audio in | A cpal input stream (rodio's cpal is already a dependency) from the device chosen in Preferences ▸ Audio ▸ Listening. Mono, resampled to 16 kHz. | `audio::input_devices()` already lists the devices (audio.rs:210). |
| How it listens | Every ~2 s, transcribe the last ~10 s; skip quiet stretches (a simple loudness check); language fixed to `id` (or `en`), with the book-name hint list | Whisper isn't a streaming model. A sliding window gives ~2–4 s delay at an acceptable load. |
| CPU limit | 2–4 threads, lower priority; listening stops when switched off or when the app quits | The same computer is running the outputs and NDI. |
| Finding references | In TypeScript (`src/shared/spoken-ref.ts`), on the text Rust sends | It reuses `parseRef`/`resolveBook` and the installed Bible's book names (bible.ts:185-210). It's easy to unit test. |
| What the operator sees | A thin strip in the Scripture panel: the last 5 suggestions, newest first, each with Show / Go Live / ×. A small **Listening** toggle with a level meter in the Scripture header. | It's compact (CLAUDE.md rule), and the operator stays in control. |
| Never automatic | A detected reference never goes live by itself | "Seperti kata Yohanes…" must not put a verse on screen. |
| Privacy | No audio and no transcript is written to disk; the transcript lives only in memory | Sermons and prayers stay private. |
| Setup | The first press of Listening walks through the steps: choose input → download model (with progress) → test ("Say 'Yohanes tiga enam belas'") | CLAUDE.md rule: walk through setup, no vague errors. |

## UX

### Before
```
Scripture  [ Yoh 3:16 ............ ] [TB] [1 verse ▾]      [Add] [Go Live]
```

### After
```
Scripture  [ Yoh 3:16 ............ ] [TB] [1 verse ▾]  🎙 Listening ▮▮▯  [Add] [Go Live]
 Heard: Yohanes 3:16  [Show] [Go Live] ×   ·   Roma 8:28  [Show] [Go Live] ×
```
- **Show** fills the Scripture box, the same as typing it. **Go Live** adds it and shows it.
- A suggestion that's already live is marked "Live". Repeats within 30 s merge into one chip.
- Hovering a chip shows the words it was heard in ("…mari kita buka Yohanes pasal tiga…").

### Interaction Changes
| Touchpoint | Before | After |
|---|---|---|
| Scripture header | Search box, Bible, verses per slide | + Listening toggle with a level meter |
| Scripture panel | Results only | + a strip of heard references |
| Preferences ▸ Audio | Output device, delay | + **Listening**: input device, language (Indonesia / English), model (Fast / Accurate), download / remove model |
| Menu | none | Show ▸ Listen for Scripture (Cmd/Ctrl+Shift+J) |

## Mandatory Reading
| Priority | File | Lines | Why |
|---|---|---|---|
| P0 | `src/shared/bible.ts` | 185–260 | `resolveBook`, `parseRef`, `refLabel`, `buildScriptureSong`: reused for matching and showing |
| P0 | `src/operator/scripture.ts` | all | `addPassage(ref, goLiveNow)` and how the panel renders; the chips call these |
| P0 | `src-tauri/src/audio.rs` | 1–60, 185–230 | cpal host and device lookup; the capture follows the same patterns |
| P1 | `src-tauri/src/ndi.rs` / `feeds.rs` | thread + stop flag patterns | Background worker that stops cleanly |
| P1 | `src/prefs-audio.ts` | all | Where the Listening settings go |
| P2 | `.github/workflows/*` | Windows build | whisper.cpp needs CMake + a C++ compiler on CI |

## Files to Change
| File | Action | Why |
|---|---|---|
| `src-tauri/Cargo.toml` | UPDATE | `whisper-rs` (feature `metal` on macOS), a small resampler |
| `src-tauri/src/listen.rs` | CREATE | Capture → 16 kHz buffer → sliding-window transcription → `speech-text` events; start/stop/status |
| `src-tauri/src/models.rs` | CREATE | Model list, download with progress, checksum, "use this file", remove |
| `src-tauri/src/lib.rs` | UPDATE | Commands `listen_start`, `listen_stop`, `listen_status`, `model_list`, `model_download`, `model_import`, `model_remove`; menu item |
| `src/shared/spoken-ref.ts` | CREATE | Indonesian/English number words + reference patterns → `Ref` candidates |
| `src/shared/spoken-ref.test.ts` | CREATE | Unit tests from real sermon phrases |
| `src/shared/bible.ts` | UPDATE | Export `resolveBook`; add a forgiving match (edit distance ≤ 1–2) for heard names |
| `src/operator/listen.ts` | CREATE | Toggle, level meter, chips, setup walk-through, dedupe |
| `index.html`, `src/styles.css` | UPDATE | Listening toggle and the heard strip in the Scripture header |
| `src/prefs-audio.ts`, `prefs.html` | UPDATE | Listening section |
| `src-tauri/capabilities/default.json` | UPDATE if needed | Event permissions |
| `src-tauri/Info.plist` | UPDATE | `NSMicrophoneUsageDescription` (macOS asks before listening) |

## NOT Building (this phase)
- Live captions or translation on screen (the next phase, on the same engine).
- Automatically putting verses live.
- Recognising which verse is being *read aloud* without a reference ("for God so loved the world…" → John 3:16). That's possible later with Bible text search.
- Cloud speech services.
- Saving recordings or transcripts.

## Step-by-Step Tasks

### Task 1: Spike: whisper-rs builds and transcribes Indonesian
- **ACTION**: Add `whisper-rs`, and write a hidden test command that transcribes a WAV file with `ggml-small-q5_1` and `ggml-base-q5_1`, language `id`, with the book-name hint.
- **VALIDATE**: On the church computer, with a 2-minute recording of your own pastor:
  - **References:** at least 8 of 10 spoken references come out readable (book + chapter + verse).
  - **Speed:** 10 s of audio transcribes in under 3 s with Accurate on Apple Silicon, and with Fast on the Windows machine.
  - **Builds:** `npx tauri build --debug` works on macOS, and the Windows CI build still passes.
- **GOTCHA**: whisper.cpp needs CMake. Install it on the Mac (`brew install cmake`); GitHub's Windows runners have it. If Metal fails to build, try CPU-only first.

### Task 2: Spike decision
- **ACTION**: Record the timings and accuracy here. Pick the default models per platform. If Windows CPU is too slow even with Fast, Windows ships "Fast only" and a note.
- **VALIDATE**: The user agrees to continue.

### Spike results, round 1 (2026-11-26, synthetic voice)
**Setup**
- **Machine:** Apple M5, 16 GB, Metal. `whisper-rs` 0.16 built in about 20 s after `brew install cmake`.
- **Program:** a separate scratch program, not the app.
- **Audio:** 62 s of Indonesian sermon text read by macOS's Indonesian voice (Damayanti), with 6 references and 2 "must not match" sentences.
- **Models** (from `huggingface.co/ggerganov/whisper.cpp`), with SHA-256:
  - `ggml-small-q5_1.bin` 192 MB: `ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb`
  - `ggml-base-q5_1.bin` 57 MB: `422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898`

| | Accurate (small-q5_1) | Fast (base-q5_1) |
|---|---|---|
| Time per 10 s of audio | 0.5 s average, 1.4 s worst (about 20× faster than speech) | 0.15 s |
| First model load | 5.5 s (graphics setup, once); 0.3 s after | 0.2 s |
| References readable | **6 of 6** with overlapping windows: Yohanes 3:16, Roma 8:28-30, 1 Korintus 13:4, Mazmur 23, Efesus 2:8-9 | About 3 of 6. Garbled numbers ("Roma Pasal de-8 ayat 20 de-8"), "Manzmur" |

**Findings that change the build**
1. **Overlapping windows are needed.** With back-to-back 10 s windows, "Yohanes Pasal" / "Pasal 3 ayat 16" was cut in two. Windows of 10 s every 5 s heard it whole.
2. **Confirm by agreement.** One window heard "Mazmur 25" and the next "Mazmur 23". A chip should show at once, then be corrected when the next overlapping window disagrees on the numbers for the same book within ~10 s. Alternatively, mark it "unsure" until two windows agree.
3. **Whisper writes numbers both ways.** Digits ("Pasal 13 ayat 4", "ayat 28-30") are common, and words ("delapan", "dua") also appear, so the parser needs both.
4. **Skip silence.** On the quiet end Whisper invented "Terima kasih." and repeated a phrase, so the loudness check / VAD before transcribing is required, not optional.
5. **Accurate is the right default.** Fast is too weak in Indonesian for verse numbers. On Windows, measure Accurate on the CPU before falling back to Fast.

### Spike results, round 2 (2026-11-26, real sermon)
**Recording:** "Keluarga yang berjerih payah dalam bekerja", Sahabat Menyapa, GKI Sutopo (8 Oct 2021). 4 min 5 s, podcast quality, with intro and outro music and a closing prayer. One reference: "saya akan bacakan **Mazmur 128 ayat yang kedua**" (Psalm 128:2, then read aloud).

| | Accurate (small-q5_1) | Fast (base-q5_1) |
|---|---|---|
| Time per 10 s of audio | 0.49 s average, 2.4 s worst (still inside the 5 s step) | 0.21 s average, 1.0 s worst |
| The reference | **Right in both windows**: "Mazmur 128." then "Mazmur 128 ayat yang kedua" | One window **wrong** ("mas muro 170-18"), the next nearly right ("masmur 128 ayat yang kedua") |
| Whole transcript | Very readable Indonesian; small slips ("berjeripaya", "kehandak") | Noticeably worse |
| False book names | "Daniel yang benar" (a misheard phrase) with no numbers after it | none |
| Made-up text on music/silence | "[Music]", "Selamat tinggal.", "(Selamat Selamat)", "Terima kasih." | similar |

**Findings that change the build**
1. **Ordinal verse numbers.** Pastors say "ayat yang **kedua**". The parser needs ordinals: pertama, kedua, ketiga … kesepuluh, ke-N, with or without "yang".
2. **A chapter-only hit, upgraded.** The first window heard "Mazmur 128" and the next "Mazmur 128 ayat yang kedua". When a later window adds a verse to the same book and chapter, the chip updates in place rather than adding a second "whole chapter" chip.
3. **Numbers are required.** A book name with no chapter number after it ("Daniel yang benar") must never make a chip. This was the only false candidate in 4 minutes, and the rule removes it.
4. **Ignore music and silence.** The made-up phrases appeared only on music and silence. A loudness check plus dropping "[Music]"/"(…)" lines handles them, and none of them contained numbers anyway.
5. **Accurate is confirmed as the only usable model for references in Bahasa.** Fast produced a wrong chapter (170) in one window. If a computer is too slow for Accurate, it's better not to offer listening than to show wrong verses.

**Verdict:** go. On this Mac, Accurate handles real Indonesian preaching comfortably and caught the one reference correctly. Still open, but not blocking: Accurate's speed on the Windows show PC (Task 1's Windows check), and a longer sermon with several references to tune the patterns (it can be gathered during Task 5).

### Task 3: Models (download, check, import, remove)
- **IMPLEMENT**: `models.rs`, a fixed list of {id, name, size, sha256, url}. Download to a `.part` file with progress events, verify the size and checksum, then rename. "Use a model file I already have…" copies a picked `.bin` after the same check.
- **GOTCHA**: Confirm the URLs and checksums at implementation time; never run a file that fails the check.
- **VALIDATE**: Unit tests for the checksum and a failed partial download; a manual download on a slow network.

### Task 4: Audio capture and sliding window
- **IMPLEMENT**: Open the chosen input with cpal, mix down to mono, resample to 16 kHz, and keep a 30 s ring buffer. A worker thread transcribes the last ~10 s every ~2 s when it isn't quiet. It emits `speech-text {text, at}` (only new words, compared with the last window) and `listen-level` (~10/s).
- **GOTCHA**: The input sample rate may be 44.1/48 kHz and the device may disappear; stop and report "The audio input was disconnected" instead of failing silently.
- **VALIDATE**: Unit tests for the resampler and for de-duplicating overlapping windows; manually, the level meter moves and words appear in the dev console.

### Task 5: Spoken references → `Ref`
- **IMPLEMENT** `spoken-ref.ts`:
  - **Indonesian numbers:** satu … sembilan, sepuluh, sebelas, dua belas … sembilan belas, dua puluh …, seratus, "se-" forms.
  - **English numbers:** one … ninety-nine, hundred.
  - **Patterns:**
    - `<kitab> pasal N ayat M (sampai|hingga|-) K`
    - `<kitab> N ayat M`
    - `<kitab> N:M`
    - `<kitab> N titik dua M`
    - `<book> chapter N verse M (to K)`
    - `<book> N M` (only with a known book and in-range numbers)
  - **Numbered books:** "1 Korintus", "satu Korintus", "Korintus pertama", "I Korintus".
  - **Book names:** resolved with the installed Bible's names plus a forgiving match.
- **VALIDATE**: At least 40 test phrases, Indonesian and English, including ones that must NOT match ("Yohanes Pembaptis berkata", "tiga orang", "ayat-ayat ini").

### Task 6: The heard strip and Listening toggle
- **IMPLEMENT**: `listen.ts`:
  - **Toggle:** starts and stops listening.
  - **Level meter.**
  - **Chips:** they call `addPassage(ref, false|true)` (scripture.ts). Merge duplicates within 30 s, keep at most 5, and Esc clears them.
- **VALIDATE**: Browser test with fake `speech-text` events: chips appear, Show fills the box, Go Live adds the passage and shows it, duplicates merge.

### Task 7: Setup walk-through and Preferences
- **IMPLEMENT**: On the first press of Listening, with no model or input set, show a small three-step sheet: input device → model (download with progress, or use a file) → a test line. The settings are also in Preferences ▸ Audio ▸ Listening.
- **VALIDATE**: The flow works with no internet (the "use a file" path), with a denied microphone (clear steps to System Settings), and with no input devices.

### Task 8: Real-service check
- **ACTION**: Play a recorded sermon through the sound card's input while running the outputs, NDI and the stream.
- **VALIDATE**:
  - **Load:** CPU stays reasonable and the outputs don't stutter.
  - **Speed:** suggestions arrive within ~4 s.
  - **Accuracy:** no false chips in 10 minutes of preaching without references.

## Testing Strategy
| Test | Input | Expected |
|---|---|---|
| Indonesian full form | "buka Yohanes pasal tiga ayat enam belas" | Yohanes 3:16 |
| Range | "Roma delapan ayat dua puluh delapan sampai tiga puluh" | Roma 8:28-30 |
| Numbered book | "satu Korintus tiga belas ayat empat" | 1 Korintus 13:4 |
| Chapter only | "Mazmur dua puluh tiga" | Mazmur 23 (whole chapter) |
| English | "John chapter three verse sixteen" | Yohanes/John 3:16 (per installed Bible) |
| Misheard name | "Yohanis 3 16" | Yohanes 3:16 |
| Not a reference | "Yohanes Pembaptis datang" | nothing |
| Out of range | "Yudas pasal lima" | nothing (Jude has 1 chapter) |

## Validation Commands
```bash
npx tsc --noEmit
```
```bash
npx vitest run
```
```bash
cd src-tauri && cargo clippy --all-targets && cargo test
```
```bash
npx tauri build --debug --bundles app
```

## Acceptance Criteria
- [ ] Spike passed on the church computer with a real Indonesian sermon
- [ ] A spoken reference shows as a chip within ~4 s; Show / Go Live work
- [ ] Nothing goes live without a click
- [ ] Works offline once the model is downloaded; the model can be imported from a file
- [ ] No audio or transcript is saved
- [ ] Setup walks through each step; no vague errors
- [ ] Outputs, NDI and the stream keep running smoothly while listening
- [ ] Windows CI build passes

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| whisper.cpp won't build on Windows CI | Medium | High | The spike checks it first; CPU-only build; pin the crate version |
| Too slow on the Windows show PC | Medium | Medium | Fast model, 2-thread cap; recommend a sound-desk feed; show "listening is behind" when it falls back |
| Room mic is too noisy | High (with a room mic) | High | The setup recommends an aux/recording feed via a USB audio interface; the level meter shows clipping and silence |
| False suggestions | Medium | Low | The operator must click; strict patterns; a range check against the Bible |
| Model download blocked | Medium | Medium | "Use a model file I already have…", plus a link to get it on another computer |
| Mac microphone permission (bundle only) | High in dev | Low | Test with the debug bundle, as with the camera (see memory note); add `NSMicrophoneUsageDescription` |

## Hardware guidance (for the church)
- **Apple Silicon Mac (M1 or later), 8 GB:** Accurate model, comfortable.
- **Windows, recent i5/Ryzen 5, 8–16 GB, no graphics card:** Fast model. Accurate may lag 4–8 s.
- **Older dual-core laptops:** not recommended for listening while running the show.
- **Audio:** an aux or recording send from the mixer into a USB audio interface (~$30–100) gives the biggest accuracy gain.

## Next phase (same engine)
Live captions for the lower third or a phone page, then translation (Indonesian ↔ English).
