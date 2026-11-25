# StagecastCore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `StagecastCore`, a Swift package that reads and writes Stagecast's shared library folder (format 1) and holds the logic the Mac and iPad apps share.

**Architecture:** A pure Swift package with no UI. Models are `Codable` and keep unknown JSON fields, so files from a newer Windows build survive a Swift save. Folder access, scripture, slide advancing, countdowns, macros, transitions and slide geometry are separate files, each a port of a TypeScript module in `src/shared/`, with the TypeScript tests ported as the Swift tests.

**Tech Stack:** Swift 6.4, Swift Package Manager, Swift Testing, Foundation, CryptoKit. No third-party dependencies.

**Spec:** `docs/superpowers/specs/2026-11-26-native-apple-app-design.md`

## Global Constraints

- Package lives at `apple/StagecastCore`; Swift 6 language mode with strict concurrency; public API is `Sendable`.
- No third-party dependencies.
- Deployment targets: the oldest macOS and iOS/iPadOS that compile; record the choice in `Package.swift` with a comment.
- Shared folder is **format 1**: `stagecast-library.json` (`{"format": 1}`), `songs/<id>.json`, `services/<id>.json`, `look.json` (`{"theme","presets"}`), `trash/<kind>-<id>-<secs>.json`, conflict copies `<id>.conflict-<machine>-<secs>.json` (`look.conflict-...` for the look).
- Valid item id: 1–64 characters, ASCII letters, digits or `-` only.
- Written files are pretty-printed JSON with sorted keys and 2-space indent, `"key": value` (what `serde_json::to_string_pretty` writes), and are written atomically.
- Conflict detection uses a SHA-256 hex hash of the file bytes (kept per computer; it need not match the Rust hash).
- Unknown JSON fields must survive decode then encode, at every level (song, slide, text box, theme, background, service, item).
- The Swift tests of a ported module mirror the matching `src/shared/*.test.ts`, with the same expected values.
- Existing TypeScript and Rust code is not modified.

## Review Focus

- A file a sync app is still downloading (empty or half-written JSON) is skipped when opening a folder, never a crash or an error.
- An id that is a path trick (`../x`, `a/b`, 65 characters, empty) is refused when writing, and a file whose inner `id` differs from its name is not loaded as that item.
- A folder whose marker says `format` 2 refuses to open, with a message to update, and nothing in it is written.
- A background with an unknown `kind` (or a newer field) loads, round-trips unchanged and does not fail the whole song.
- A read-only folder (iPad without write access) fails a write with a clear error and leaves reading working.

---

### Task 1: Package, JSON value, and models that keep unknown fields

**Files:**
- Create: `apple/StagecastCore/Package.swift`
- Create: `apple/StagecastCore/Sources/StagecastCore/JSONValue.swift`
- Create: `apple/StagecastCore/Sources/StagecastCore/Models.swift`
- Create: `apple/StagecastCore/Tests/StagecastCoreTests/ModelsTests.swift`
- Create: `apple/StagecastCore/Tests/StagecastCoreTests/Fixtures/` (generated, see Step 1)
- Create: `apple/tools/make-fixtures.mjs`

**Interfaces:**
- Produces: `enum JSONValue: Codable, Sendable, Equatable` (cases `null, bool(Bool), number(Double), string(String), array([JSONValue]), object([String: JSONValue])`) with `func pretty() -> String` (sorted keys, 2-space indent, integral numbers without `.0`, no escaping of non-ASCII) and `static func parse(_ text: String) throws -> JSONValue`.
- Produces: `Theme`, `TextPreset`, `BoxFrame`, `TextBox`, `Background` (enum: `.color(String)`, `.image(path: String)`, `.video(path: String)`, `.transparent`, `.unknown(JSONValue)`), `SlideMedia`, `SlideAudio`, `Slide`, `Song`, `PlaylistItem`, `Service`, `Look` — all `Codable, Sendable, Equatable`, field names and optionality exactly as in `src/shared/types.ts` (`Slide.text`, `Slide.footer?`, `Song.slides`, `Service.updatedAt` as `Double` epoch ms, and so on). Each struct has `var extra: [String: JSONValue]` holding every key the type does not know.
- Produces: `Theme.default` equal to `DEFAULT_THEME` in `types.ts`; `TextPreset.defaults` equal to `DEFAULT_PRESETS`.

- [ ] **Step 1: Write `apple/tools/make-fixtures.mjs`**, a Node script that imports `sharedFiles` from `src/shared/sync-diff.ts` (run with `npx tsx` or via vitest's loader) and writes a sample folder (`stagecast-library.json`, two songs including one with a slide `frame`, `boxes`, an image `bg`, an `audio` cue and an extra unknown field `"futureThing": {"a": [1, 2.5]}`; one service; `look.json`) into `Tests/StagecastCoreTests/Fixtures/windows-folder/`. Run it and commit the output.
- [ ] **Step 2: Write failing tests** in `ModelsTests.swift`: `decodesWindowsSong` (fixture song decodes; `slides.count`, a `frame` of `{x:6,y:6,w:88,h:88}`), `keepsUnknownFieldsAtEveryLevel` (decode then encode the fixture song; `futureThing` still present at song level, and an unknown key added to a slide, a text box and a theme in a fixture variant also survives), `unknownBackgroundKindRoundTrips` (`{"kind":"gradient","stops":[1]}` decodes to `.unknown` and encodes back equal), `prettyMatchesSerdeStyle` (`JSONValue.parse(#"{"b":[],"a":{"n":14,"f":1.18}}"#).pretty()` equals the exact string `{\n  "a": {\n    "f": 1.18,\n    "n": 14\n  },\n  "b": []\n}`), `defaultThemeMatchesTypes` (every `DEFAULT_THEME` field, `lineHeight` 1.18, font `"Segoe UI, Arial, sans-serif"`).
- [ ] **Step 3: Run** `cd apple/StagecastCore && swift test` — expect failures because the types do not exist.
- [ ] **Step 4: Implement** `Package.swift` (library target `StagecastCore`, test target with `resources: [.copy("Fixtures")]`), `JSONValue`, and the models. Approach: one small helper that decodes known keys via a typed container and collects the rest into `extra`, reused by every model, so the "keep unknown fields" rule lives in one place.
- [ ] **Step 5: Run** `swift test` — expect all `ModelsTests` pass.
- [ ] **Step 6: Commit** `feat(apple): StagecastCore models that keep unknown JSON fields`.

### Task 2: Open a shared folder (read)

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/LibraryFolder.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/FolderReadTests.swift`

**Interfaces:**
- Consumes: Task 1 models, `JSONValue`.
- Produces: `enum ItemKind: String, Sendable { case song, service, look }`; `func isValidID(_ id: String) -> Bool`; `func machineName(from raw: String) -> String` (non-alphanumerics become `-`, first 24 characters, empty or all-`-` becomes `"computer"`); `struct ItemFile { kind: ItemKind; id: String; json: String; hash: String }`; `struct ConflictFile { kind: ItemKind; id: String; file: String; json: String; modifiedSecs: Int }`; `struct Snapshot { items: [ItemFile]; conflicts: [ConflictFile] }`; `final class LibraryFolder: @unchecked Sendable` with `init(root: URL)` and `func open() throws -> Snapshot`; `func sha256Hex(_ data: Data) -> String`. `LibraryFolder` keeps `known: [String: String]` (relative path → hash).

- [ ] **Step 1: Write failing tests** (copy the fixture folder into a temp dir per test): `emptyFolderIsSetUp` (opening an empty directory creates the marker with `{"format": 1}`, `songs/`, `services/`, `trash/`), `readsItemsAndConflictCopies` (a `songs/a1.conflict-mac-100.json` file with `"id":"a1"` appears in `conflicts`, not `items`; items sorted by kind then id), `ignoresSyncLitter` (`.DS_Store`, `~$x.json`, `x.tmp`, `desktop.ini`, non-json), `newerFormatIsRefused` (marker `{"format": 2}` throws an error whose message contains `newer Stagecast`, and creates nothing), `halfDownloadedFileIsSkipped` (a `songs/b2.json` containing `{"id":"b` is skipped, the rest still load), `mismatchedIdIsACopy` (`songs/x.json` whose inner id is `y` is read as a conflict copy of `y`, as in the Rust code), `machineNameSanitises` (`"Dan's MacBook Pro"` → `"Dan-s-MacBook-Pro"`, `""` → `"computer"`, 40 letters → 24).
- [ ] **Step 2: Run** `swift test --filter FolderReadTests` — expect FAIL (types missing).
- [ ] **Step 3: Implement** as a port of `prepare`, `scan_kind`, `ignored`, `id_in`, `open` in `src-tauri/src/shared.rs` (lines 208–340). Throw a typed `LibraryError` with Rust's messages for a missing folder and a newer format.
- [ ] **Step 4: Run** `swift test --filter FolderReadTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): read a shared library folder`.

### Task 3: Write, delete and resolve conflicts

**Files:**
- Modify: `apple/StagecastCore/Sources/StagecastCore/LibraryFolder.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/FolderWriteTests.swift`

**Interfaces:**
- Consumes: Task 2.
- Produces: `enum WriteResult: Sendable, Equatable { case written(hash: String); case conflict(theirsJSON: String?, theirsHash: String?, copyFile: String) }`; `enum Resolve { case useCopy, keepItem, keepBoth }`; on `LibraryFolder`: `func write(kind: ItemKind, id: String, json: String, base: String?, machine: String) throws -> WriteResult`, `func delete(kind: ItemKind, id: String, base: String?) throws -> WriteResult`, `func resolve(kind: ItemKind, file: String, choice: Resolve, newID: String?) throws`, `func conflicts() -> [ConflictFile]`.

- [ ] **Step 1: Write failing tests** mirroring the Rust tests in `shared.rs` (lines 760–990): `writesNewThenMatchingBaseThenRefusesStaleBase` (second write with the first hash succeeds; a write with a stale base returns `.conflict`, `copyFile` starts with `a1.conflict-test-`, the real file is unchanged), `unknownExistingFileIsNotOverwrittenWithoutBase`, `rejectsUnsafeIDs` (`"../x"`, `"a/b"`, `""`, 65 characters throw; an inner id differing from `id` throws), `deleteMovesToTrashUnlessChanged` (trash file named `song-<id>-<secs>.json`; stale base leaves the file and returns `.conflict` with empty `copyFile`), `eachResolveChoice` (`useCopy` replaces the item and removes the copy; `keepItem` removes only the copy; `keepBoth` creates a new item with the given id and `"<title> (copy)"`, and throws for the look), `writtenFileIsPrettySortedAndAtomic` (file text equals `JSONValue.pretty()` of the input; no `.tmp` is left), `readOnlyFolderFailsWriteButStillReads` (chmod the folder to `0o555`; `write` throws a `LibraryError`; `open` still returns items).
- [ ] **Step 2: Run** `swift test --filter FolderWriteTests` — expect FAIL.
- [ ] **Step 3: Implement** as a port of `write`, `delete`, `save_copy`, `resolve` in `shared.rs` (lines 354–497). Atomic write: write to a temp file in the same directory, then `FileManager.replaceItemAt` or rename.
- [ ] **Step 4: Run** `swift test --filter FolderWriteTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): write, delete and resolve conflicts in the shared folder`.

### Task 4: Folder watcher

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/FolderWatcher.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/FolderWatcherTests.swift`

**Interfaces:**
- Consumes: Task 3 (`known` hashes).
- Produces: `enum Change: Sendable, Equatable { case item(kind: ItemKind, id: String, json: String?, hash: String?); case conflictsChanged; case online; case offline }`; `final class FolderWatcher` with `init(folder: LibraryFolder)`, `func start() -> AsyncStream<Change>` and `func stop()`. Our own writes (hash equal to `known`) emit nothing; a conflict copy emits `.conflictsChanged`.

- [ ] **Step 1: Write failing tests**: `reportsAFileWrittenBySomeoneElse` (write a song file directly with `FileManager`; within 5 s the stream yields `.item(.song, id, json, hash)`), `ignoresOurOwnWrite` (a `write` through `LibraryFolder` yields no `.item` within 1 s), `conflictCopyReportsConflictsChanged`, `deletedFileReportsNilJSON`.
- [ ] **Step 2: Run** `swift test --filter FolderWatcherTests` — expect FAIL.
- [ ] **Step 3: Implement** with a port of `change_at` (`shared.rs` lines 499–547). Use a `DispatchSource` file-system watcher on the folder and its subfolders, debounced about 300 ms, plus a 5 s poll fallback for sync-app folders that do not deliver events (the Rust watcher also polls every 5 s).
- [ ] **Step 4: Run** `swift test --filter FolderWatcherTests` — expect PASS (allow the tests up to 10 s).
- [ ] **Step 5: Commit** `feat(apple): watch the shared folder for changes`.

### Task 5: Lyrics text and slides

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/Lyrics.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/LyricsTests.swift`

**Interfaces:**
- Consumes: `Slide`.
- Produces: `func parseLyrics(_ raw: String, makeID: () -> String = { UUID().uuidString.lowercased() }) -> [Slide]`; `func reflowLyrics(_ raw: String, perSlide: Int) -> String`; `func titleFromText(_ raw: String, fallback: String = "Untitled") -> String`; `func slidesToLyrics(_ slides: [Slide]) -> String`; `func mediaCueAt(slides: [Slide], index: Int) -> (cue: SlideMedia, from: Int)?`.

- [ ] **Step 1: Write failing tests** by porting every case in `src/shared/store.test.ts` for these five functions (same inputs and expected values; use a counter for `makeID`). Include CRLF input and a leading byte-order mark.
- [ ] **Step 2: Run** `swift test --filter LyricsTests` — expect FAIL.
- [ ] **Step 3: Implement** as a port of `parseLyrics`, `reflowLyrics`, `titleFromText`, `slidesToLyrics`, `mediaCueAt` in `src/shared/store.ts` (lines 31–100 and 260–end).
- [ ] **Step 4: Run** `swift test --filter LyricsTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): lyrics parsing and slide text`.

### Task 6: Scripture

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/Bible.swift`
- Create: `apple/StagecastCore/Sources/StagecastCore/Resources/kjv.json` (copy of `public/bibles/kjv.json`, 4.2 MB)
- Modify: `apple/StagecastCore/Package.swift` (declare the resource)
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/BibleTests.swift`

**Interfaces:**
- Consumes: `Song`, `Slide`.
- Produces: `struct Bible { name: String; abbr: String; books: [Book] }`; `struct Book { name: String; chapters: [[String]] }`; `struct Ref { bookIndex: Int; book: Book; chapter: Int; from: Int; to: Int; wholeChapter: Bool }`; `struct SearchHit`; `static func Bible.bundled() throws -> Bible`; `Bible.validate(json: Data) throws -> Bible` (explains the first problem in plain words); `func parseRef(_ bible: Bible, _ input: String) -> Ref?`; `func refLabel(_ r: Ref) -> String`; `func refVerses(_ r: Ref) -> [(n: Int, text: String)]`; `func searchBible(_ bible: Bible, _ query: String, limit: Int = 40) -> [SearchHit]`; `func buildScriptureSong(_ bible: Bible, _ ref: Ref, perSlide: Int) -> Song`.

- [ ] **Step 1: Write failing tests** by porting every case in `src/shared/bible.test.ts` (reference spellings such as `John 3:16`, `Ps 23`, `1 Cor 13:4-7`, a non-existent chapter returns nil, a range past the end is clamped, all-words search, `buildScriptureSong` slide counts). Add `bundledBibleHas66Books` and `john316Text` (`"For God so loved the world..."`).
- [ ] **Step 2: Run** `swift test --filter BibleTests` — expect FAIL.
- [ ] **Step 3: Implement** as a port of `src/shared/bible.ts`, including the book-name table and `resolveBook`. Load the resource with `Bundle.module`; imported translations are the app's job, not this package's.
- [ ] **Step 4: Run** `swift test --filter BibleTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): offline scripture lookup`.

### Task 7: Auto-advance and countdowns

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/Advance.swift`
- Create: `apple/StagecastCore/Sources/StagecastCore/Countdown.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/AdvanceTests.swift`, `CountdownTests.swift`

**Interfaces:**
- Produces: `let minAdvanceSeconds = 2`; `func nextAuto(slide: Int, count: Int, loop: Bool) -> Int?`; `func advanceSeconds(_ raw: String) -> Int?`; `struct Countdown: Codable, Sendable, Equatable` (fields as in `types.ts`, times in epoch ms as `Double`); `func untilEndsAt(_ hhmm: String, now: Double, calendar: Calendar = .current) -> Double`; `func countdownRemaining(_ c: Countdown, now: Double) -> Double`; `func startCountdown`, `pauseCountdown`, `resetCountdown(_ c: Countdown, now: Double) -> Countdown`; `func newCountdown(id: String, name: String = "Countdown") -> Countdown`.

- [ ] **Step 1: Write failing tests** by porting `src/shared/advance.test.ts` and `src/shared/countdown.test.ts` case by case (use a fixed `Calendar` with `TimeZone(identifier: "UTC")` for `untilEndsAt`; include the rolls-to-tomorrow case and a negative `countdownRemaining`).
- [ ] **Step 2: Run** `swift test --filter "AdvanceTests|CountdownTests"` — expect FAIL.
- [ ] **Step 3: Implement** as a port of `advance.ts` and `countdown.ts`.
- [ ] **Step 4: Run** the same filter — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): auto-advance and countdown logic`.

### Task 8: Macros

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/Macros.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/MacrosTests.swift`

**Interfaces:**
- Consumes: `Countdown`, `PlaylistItem`, `Song`.
- Produces: `enum MacroAction: Codable, Sendable, Equatable` (one case per `do` value in `types.ts`: `music, countdown, overlay, lowerThird, message, clear, blackout, goLive, stopCue`, decoded from the `"do"` key; unknown `do` values decode to `.unknown(JSONValue)`); `struct Macro { id, name, color, actions }`; `struct MacroRefs { countdowns: [Countdown]; overlays: [(id: String, name: String)]; musicPlaylists: [(id: String, name: String)]; playlist: [PlaylistItem]; songs: [Song] }`; `func describeAction(_ a: MacroAction, _ refs: MacroRefs) -> String`; `func cleanMacros(_ macros: [Macro], _ refs: MacroRefs) -> [Macro]`.

- [ ] **Step 1: Write failing tests** by porting `src/shared/macros.test.ts`. Add `unknownActionRoundTrips`.
- [ ] **Step 2: Run** `swift test --filter MacrosTests` — expect FAIL.
- [ ] **Step 3: Implement** as a port of `macros.ts`.
- [ ] **Step 4: Run** `swift test --filter MacrosTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): macros`.

### Task 9: Transitions

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/Transitions.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/TransitionsTests.swift`

**Interfaces:**
- Produces: `enum TransitionKind: String, Codable, CaseIterable, Sendable` (21 cases, raw values exactly as the TypeScript union, for example `"push-left"`); `enum Clip { case rect(top: Double, right: Double, bottom: Double, left: Double); case circle(Double) }`; `struct Look { alpha, x, y, scale, blur: Double; clip: Clip? }`; `func easeInOut(_ t: Double) -> Double`; `func lookAt(_ kind: TransitionKind, _ t: Double, solid: Bool) -> (prev: Look, next: Look)`.

- [ ] **Step 1: Write failing tests** by porting `src/shared/transitions.test.ts`; assert every kind returns a finite `Look` at `t = 0`, `0.5`, `1`, with `next` fully shown at 1.
- [ ] **Step 2: Run** `swift test --filter TransitionsTests` — expect FAIL.
- [ ] **Step 3: Implement** as a port of `lookAt` and `easeInOut` in `src/shared/transitions.ts`. Skip the CSS and canvas helpers (`lookCss`, `keyframes`, `drawLook`); the apps draw `Look` values themselves.
- [ ] **Step 4: Run** `swift test --filter TransitionsTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): output transitions`.

### Task 10: Slide layout geometry

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/Layout.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/LayoutTests.swift`

**Interfaces:**
- Consumes: `BoxFrame`, `Theme`.
- Produces: `enum OverlayPosition: String, Codable, Sendable { case tl, tr, bl, br, center, full }`; `struct Rect { x, y, w, h: Double }`; `typealias Measure = (String) -> Double`; `func wrapLines(_ text: String, maxWidth: Double, measure: Measure) -> [String]`; `func fitSize(...)` with the same parameters and result as `fitSize` in `src/shared/canvas-render.ts` (line 60); `func boxRect(_ frame: BoxFrame?, hasFooter: Bool, w: Double, h: Double) -> Rect`; `func coverRect(iw:ih:w:h:) -> Rect`; `func overlayRect(position:size:iw:ih:w:h:) -> Rect`; `func resolveTheme(base: Theme, preset: Theme?, presentation: [String: JSONValue], slide: [String: JSONValue]) -> Theme` (later layers override earlier ones, as the Windows app layers slide style over preset over presentation over the global theme).

- [ ] **Step 1: Write failing tests** by porting `src/shared/canvas-render.test.ts` (use a fixed-width `measure`, for example 10 per character). Add `themeLayersOverride`: a slide `{"size": 9}` over a presentation `{"size": 14, "bold": true}` over the default gives size 9, bold true.
- [ ] **Step 2: Run** `swift test --filter LayoutTests` — expect FAIL.
- [ ] **Step 3: Implement** as a port of `wrapLines`, `fitSize`, `boxRect`, `coverRect`, `overlayRect` (`src/shared/canvas-render.ts` lines 8–115). Read how `src/shared/render.ts` and `src/operator` combine slide, preset, presentation and global styles, and port that merge as `resolveTheme`.
- [ ] **Step 4: Run** `swift test --filter LayoutTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): slide layout geometry`.

### Task 11: Whole-package check

**Files:**
- Create: `apple/StagecastCore/README.md` (what the package is, how to run tests, the folder contract in five lines)
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/RoundTripTests.swift`

- [ ] **Step 1: Write the failing test** `openEditSaveKeepsFolderCompatible`: copy the Windows fixture folder; `open()`; decode each song; change one slide's text; encode; `write` with the item's hash as `base`; re-open; assert the edited song has the new text, the `futureThing` field and every other file are byte-identical to the fixture, and `conflicts` is empty.
- [ ] **Step 2: Run** `swift test` — expect all tests across the package PASS (the new one may already pass; if it fails, fix the cause in Tasks 1–3 code).
- [ ] **Step 3: Run** `swift build -c release` and `swift build --triple arm64-apple-ios17.0-simulator` (or the platform flags that compile) — expect both succeed, proving the package builds for Mac and iPad.
- [ ] **Step 4: Commit** `docs(apple): StagecastCore readme and round-trip test`.
