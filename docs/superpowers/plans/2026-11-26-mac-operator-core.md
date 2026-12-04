# Stagecast for Mac: Operator Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A runnable native Mac app that opens a Stagecast library folder, lets an operator build a playlist from songs, run it live (next, previous, go live, blackout, clear), and shows it on Audience and Stage output windows on the connected displays.

**Architecture:** The show-control rules (live item and slide, navigation, playlist edits, the frame an output draws) are pure Swift added to `StagecastCore`, ported from `src/operator/navigation.ts`, `frame.ts`, `playlist.ts` and `state.ts` and tested there. A `LibraryStore` in `StagecastCore` owns the songs, services and look, and keeps them in step with the shared folder. The Mac app (`apple/StagecastMac`, SwiftUI, AppKit only for output windows) is a thin layer over those: an `AppModel`, a compact main window, an output window manager, menus and Preferences.

**Tech Stack:** Swift 6.4, SwiftUI, AppKit (windows and displays), the `Observation` framework, XCTest/Swift Testing, XcodeGen (a dev tool that writes the Xcode project; not an app dependency).

**Spec:** `docs/superpowers/specs/2026-11-26-native-apple-app-design.md` (this is plan 1 of the Mac app; later plans: content, audio and timers, slide editor, extras).

## Global Constraints

- macOS 14 minimum; Swift 6 language mode with strict concurrency; no third-party dependencies in the app or `StagecastCore`.
- App Sandbox on, with the user-selected-folder read/write entitlement. The library folder is remembered with a security-scoped bookmark.
- UI stays compact: no large or bright buttons; rarely used settings (Preferences) live in the menu bar (`Cmd+,`). (`CLAUDE.md` rule.)
- The Mac app works on one library folder in the format-1 layout (`apple/StagecastCore` contract). It has no separate local store. On first run it offers "Choose folder…" or "Create new library".
- Everything on screen follows the live state only when the operator moves. A change that arrives from another computer never changes what the outputs show until the operator moves (`ShowState.held`).
- Plan 1 does **not** include: scripture, media, overlays, lower thirds, messages, audio, countdowns, macros, the slide editor, PowerPoint import, Stream/Key/Chroma outputs, the phone remote, NDI. `Frame` and `AppModel` leave room for them.
- Commits use the owner's identity only and carry no co-author lines (`CLAUDE.md`).

## Review Focus

- Moving, inserting or removing playlist items above or at the live item keeps the same slide live (index remapping), and removing the live item clears the screen without a crash.
- A song changed on another computer while it is live does not change the screen; the next move picks up the new version.
- Empty cases do nothing and never crash: no library, a song with zero slides, a playlist of only section headers, Next/Previous with nothing live.
- Display changes mid-show (a monitor unplugged or added): the output window for that display closes or moves without a crash, and the operator window is never covered by an output on the primary display.
- The library folder disappearing (drive unmounted, stale bookmark, permission lost) shows a status message and keeps the show running with what is already loaded.

---

### Task 1: Frame model and `buildFrame` in StagecastCore

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/Frame.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/FrameTests.swift`

**Interfaces:**
- Consumes: `Song`, `Slide`, `Theme`, `BoxFrame`, `Background`, `TransitionKind`, `themeFor` (Layout.swift), `ShowState`/`ShowContext` (Task 2).
- Produces: `struct FrameBox: Sendable, Equatable { text: String; frame: BoxFrame; theme: Theme }`; `struct Frame: Sendable, Equatable { songTitle, label, text, footer, nextText: String; bg: Background; blackout, clearText: Bool; message: String; theme: Theme; textFrame: BoxFrame?; boxes: [FrameBox]; transition: TransitionKind; transitionMs: Int }` with `static let empty: Frame` (all empty, `bg: .transparent`, `theme: .default`, `transition: .fade`, `transitionMs: 500`); `func buildFrame(show: ShowState, ctx: ShowContext, look: LibraryLook, message: String, transition: TransitionKind, transitionMs: Int) -> Frame`.

- [ ] **Step 1: Write failing tests** in `FrameTests.swift`, ported from `buildFrame` in `src/operator/frame.ts`: `emptyWhenNothingIsLive` (equals `Frame.empty` apart from the passed message and transition), `textLabelFooterAndTitleComeFromTheLiveSlide`, `nextTextIsTheFollowingSlide`, `nextTextAfterTheLastSlideIsTheNextSongsFirstSlide` (skips section headers), `nextTextAfterTheLastSongIsEmpty`, `backgroundFallsBackSlideThenSongThenTransparent`, `mediaSongsHaveATransparentOwnBackground` (a song with `kind == "media"`), `themeUsesPresetsAndOverrides` (uses `themeFor`; a slide `style` of `{"size": 9}` gives size 9), `boxesGetTheSlideThemeLayeredWithTheirOwnStyle`, `blackoutAndClearTextAreCopiedThrough`.
- [ ] **Step 2: Run** `cd apple/StagecastCore && swift test --filter FrameTests` — expect FAIL (types missing).
- [ ] **Step 3: Implement** `Frame`, `FrameBox`, `buildFrame` as a port of `buildFrame` (frame.ts lines 20–60). Leave out media, overlays, timers and the lower third; later plans add those fields with defaults.
- [ ] **Step 4: Run** the same filter — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): frame model for outputs`.

### Task 2: ShowState — going live, Next, Previous, Clear, Blackout

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/Show.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/ShowTests.swift`

**Interfaces:**
- Produces: `struct ShowContext: Sendable { var playlist: [PlaylistItem]; var services: [Service]; var songs: [Song]; var shownServiceID: String }` with `func song(_ id: String?) -> Song?`, `func itemSong(_ index: Int) -> Song?` (in the shown playlist), `func stepItem(from: Int, dir: Int) -> Int` (next/previous entry that is a presentation, else -1), `var firstSong: Int`, `func liveItems(_ show: ShowState) -> [PlaylistItem]`, `func liveOnShown(_ show: ShowState) -> Bool`, `func liveSong(_ show: ShowState) -> Song?`.
- Produces: `struct ShowState: Sendable, Equatable { var item = -1; var slide = -1; var blackout = false; var clearText = false; var serviceID = ""; var held: Song? = nil; var selected = -1 }` with mutating `goLive(item: Int, slide: Int, in ctx: ShowContext)`, `next(in:)`, `prev(in:)`, `clearSlide()`, `toggleBlackout()`, `toggleClear()`, `clearAll()`. Each manual move clears `held`, `blackout` and `clearText` exactly as `goLive` / `stepLiveSlide` in `navigation.ts` do.

- [ ] **Step 1: Write failing tests** by porting `navigation.ts` behaviour (lines 77–165): `goLiveSetsItemSlideAndSelectionAndClearsBlackout`, `goLiveIgnoresAMissingSongOrSlide`, `nextStepsThroughSlidesThenOnToTheNextSongSkippingHeaders`, `nextAtTheEndOfTheServiceStaysOnTheLastSlide`, `nextWithNothingLiveStartsAtTheSelectedSongElseTheFirst`, `prevStepsBackAndAcrossSongsToTheLastSlide`, `prevWithNothingLiveDoesNothing`, `nextWhenLiveItemIsInAnotherServiceFinishesItsSlidesThenGoesToTheShownService`, `clearSlideClearsLiveButKeepsBlackoutFlagFalse`, `toggleBlackoutAndClearTextFlip`, `emptyPlaylistAndEmptySongsDoNothing` (Review Focus 3).
- [ ] **Step 2: Run** `swift test --filter ShowTests` — expect FAIL.
- [ ] **Step 3: Implement** `ShowContext` and `ShowState` as a port of `state.ts` (`liveItems`, `liveOnShown`, `liveSong`, `stepItem`, `firstSong`) and `navigation.ts` (`goLive`, `next`, `prev`, `stepLiveSlide`, `clearSlide`, `clearAll`, `toggleBlackout`, `toggleClear`). Leave out audio, media, macros, the announcement-loop timer and resume memory (hooks come in later plans; the loop timer is Task 11).
- [ ] **Step 4: Run** `swift test --filter ShowTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): show state and navigation`.

### Task 3: Playlist edits that keep the live slide in place

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/PlaylistOps.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/PlaylistOpsTests.swift`

**Interfaces:**
- Consumes: `ShowState`, `PlaylistItem`, `SectionHeader`.
- Produces, on `struct ShowPlaylist { var items: [PlaylistItem]; var show: ShowState }` (a value that edits both together): `mutating func add(songID: String, at: Int? = nil, makeID: () -> String) -> Int`; `mutating func move(_ i: Int, to j: Int)`; `mutating func remove(_ i: Int)`; `mutating func addSection(makeID: () -> String) -> Int` (colours cycle through `SECTION_COLORS`: `#6b6a2f, #2f6b45, #2b5ea8, #7b3f35, #5d4682, #555560`); `mutating func rename(section i: Int, to: String)`. All remap `show.item` and `show.selected` as `playlist.ts` does.

- [ ] **Step 1: Write failing tests** from `playlist.ts`: `addAtTheEndSelectsIt`, `addAboveTheLiveItemKeepsTheSameSlideLive` (live index +1), `moveSwapsAndRemapsLiveAndSelected` (the plan keeps `moveItem`'s swap-by-one behaviour: `move(i, to: j)` swaps `i` and `j`), `moveOutOfRangeDoesNothing`, `removeTheLiveItemClearsLive`, `removeAboveLiveShiftsLiveDown`, `removeClampsSelection`, `sectionColoursCycle`, `renameSection`.
- [ ] **Step 2: Run** `swift test --filter PlaylistOpsTests` — expect FAIL.
- [ ] **Step 3: Implement** as a port of `addToPlaylist`, `moveItem`, `removeItem` (without the confirm dialog, which is the app's job), `addSection` in `playlist.ts`. Live remapping applies only when the live item is in the shown service (`show.serviceID` empty or equal to the shown one).
- [ ] **Step 4: Run** `swift test --filter PlaylistOpsTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): playlist edits that keep the live slide`.

### Task 4: LibraryStore — songs, services and look kept in step with the folder

**Files:**
- Create: `apple/StagecastCore/Sources/StagecastCore/LibraryStore.swift`
- Create: `apple/StagecastCore/Sources/StagecastCore/SyncDiff.swift` (applyIncoming, a port of `src/shared/sync-diff.ts`)
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/LibraryStoreTests.swift`

**Interfaces:**
- Consumes: `LibraryFolder`, `FolderWatcher`, `Change`, `ConflictFile`, `WriteResult`, models.
- Produces: `@MainActor @Observable final class LibraryStore` with `var songs: [Song]`, `var services: [Service]`, `var look: LibraryLook`, `var conflicts: [ConflictFile]`, `var status: Status` (`enum Status: Equatable { case closed, ok(lastIncoming: Date?), saving, offline, error(String) }`), `var onIncoming: (@MainActor (Set<String>) -> Void)?` (ids of items changed from elsewhere); `init(machine: String)`; `func open(folder: URL) async throws`; `func save(song: Song)`, `func save(service: Service)`, `func saveLook()`, `func delete(songID: String)`, `func delete(serviceID: String)`; `func resolve(_ c: ConflictFile, _ choice: Resolve)`; `func close()`. Writes are queued: one write in flight per file, each carrying the hash the edit started from (`hashes[key]`), and a conflict result stores theirs and refreshes `conflicts`.

- [ ] **Step 1: Write failing tests** (temp copy of the Windows fixture folder): `openLoadsSongsServicesAndLook`, `saveWritesAndKeepsTheHash` (save a song, re-open a second store, see the edit), `incomingChangeFromAnotherStoreReplacesTheItemAndReports` (a second `LibraryFolder.write` shows up through the watcher within 8 s and fires `onIncoming` with the song id), `ownSaveIsNotReportedBack`, `staleSaveBecomesAConflictAndIsListed`, `resolveUseCopyReplacesTheItem`, `deletedElsewhereRemovesTheItem`, `unreadableIncomingFileIsLeftAlone` (`applyIncoming` returns false and keeps the old item), `folderGoingAwayShowsOfflineAndKeepsData` (rename the folder; `status == .offline`, songs still present), `newerFormatFolderSetsErrorStatus` (Review Focus 5).
- [ ] **Step 2: Run** `swift test --filter LibraryStoreTests` — expect FAIL.
- [ ] **Step 3: Implement** `applyIncoming(into:kind:id:json:)` as a port of `applyIncoming`, `asSong`, `asService`, `asLook` (sync-diff.ts; the models already read leniently), then `LibraryStore` as a port of the write queue, hash table, conflict list and arrival handling in `src/operator/sync.ts` (lines 1–260). Leave out the first-join merge: the Mac store always follows the folder.
- [ ] **Step 4: Run** `swift test --filter LibraryStoreTests` — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): library store synced with the shared folder`.

### Task 5: Mac app skeleton that builds and launches

**Files:**
- Create: `apple/StagecastMac/project.yml` (XcodeGen), `apple/StagecastMac/StagecastMac.xcodeproj` (generated, committed)
- Create: `apple/StagecastMac/Sources/StagecastApp.swift`, `apple/StagecastMac/Sources/StagecastMac.entitlements`, `apple/StagecastMac/Tests/SmokeTests.swift`
- Modify: `apple/.gitignore`

**Interfaces:**
- Produces: a macOS app target `StagecastMac` (bundle id `app.stagecast.mac`, deployment macOS 14, sandbox with `com.apple.security.files.user-selected.read-write` and `com.apple.security.files.bookmarks.app-scope`) depending on the local package `../StagecastCore`; a test target `StagecastMacTests`; `@main struct StagecastApp: App` with one empty `WindowGroup`.

- [ ] **Step 1: Write the failing test** `SmokeTests.bundleIdentifierIsTheApps`: `#expect(Bundle.main.bundleIdentifier == "app.stagecast.mac")`, run with the app as test host.
- [ ] **Step 2: Run** `cd apple/StagecastMac && xcodegen generate && xcodebuild -scheme StagecastMac -destination 'platform=macOS' test` — expect FAIL (no project yet).
- [ ] **Step 3: Write** `project.yml` (one app target, one test target hosted by the app, local package dependency, entitlements, `SWIFT_VERSION: 6`, `MACOSX_DEPLOYMENT_TARGET: 14.0`) and the minimal `StagecastApp.swift`; run `xcodegen generate` and commit the generated project. Document in `apple/StagecastMac/README.md` how to regenerate it (`brew install xcodegen`, then `xcodegen generate`).
- [ ] **Step 4: Run** the same `xcodebuild … test` — expect PASS, and `xcodebuild -scheme StagecastMac -configuration Release build` succeeds.
- [ ] **Step 5: Commit** `feat(apple): Mac app project skeleton`.

### Task 6: AppModel and library folder access

**Files:**
- Create: `apple/StagecastMac/Sources/AppModel.swift`, `FolderAccess.swift`, `Preferences.swift`
- Test: `apple/StagecastMac/Tests/AppModelTests.swift`

**Interfaces:**
- Consumes: `LibraryStore`, `ShowState`, `ShowContext`, `ShowPlaylist`, `buildFrame`, `Frame`.
- Produces: `struct FolderAccess` with `static func remember(_ url: URL) throws` (security-scoped bookmark in `UserDefaults` key `libraryBookmark`), `static func restore() -> URL?` (starts access; returns nil and clears a stale bookmark), `static func createNew(in parent: URL, named: String) throws -> URL`.
- Produces: `@MainActor @Observable final class AppModel` with `let library: LibraryStore`, `var show: ShowState`, `var shownServiceID: String`, `var message: String`, `private(set) var frame: Frame`, `var onFrame: ((Frame) -> Void)?`; actions `openLibrary(_ url: URL) async`, `goLive(item:slide:)`, `next()`, `prev()`, `clearSlide()`, `toggleBlackout()`, `toggleClear()`, `addToPlaylist(songID:at:)`, `moveItem(_:to:)`, `removeItem(_:)`, `addSection()`, `selectService(_:)`, `newService(name:date:)`; every action that changes what is live rebuilds `frame` and calls `onFrame`. `LibraryStore.onIncoming` for the live song sets `show.held = <the song as it was>` before the library replaces it (Review Focus 2). `AppModel.init(folderArgument: URL? = nil)` opens `-StagecastLibrary <path>` from the launch arguments for testing.
- The service shown at start follows `src/operator/services.ts` (read it; port its "which service to show first" rule), and the shown playlist is that service's items.

- [ ] **Step 1: Write failing tests**: `opensTheWindowsFixtureAndShowsItsFirstService`, `goLiveBuildsAFrameAndCallsOnFrame`, `nextAtTheEndOfTheListDoesNothingAndDoesNotCrash`, `liveSongEditedElsewhereKeepsTheScreenUntilTheNextMove` (edit the live song through a second store; `frame.text` unchanged; after `next()` the new text shows), `removingTheLiveItemClearsTheFrame`, `emptyLibraryHasNoServiceAndEveryActionIsSafe`, `newServiceIsSavedToTheFolder`, `bookmarkRoundTrip` (remember then restore a temp folder URL).
- [ ] **Step 2: Run** `xcodebuild -scheme StagecastMac -destination 'platform=macOS' test -only-testing:StagecastMacTests/AppModelTests` — expect FAIL.
- [ ] **Step 3: Implement** `AppModel`, `FolderAccess`, `Preferences` (typed `UserDefaults` wrapper: `transitionKind`, `transitionMs` default 500, `stageLayout`, `outputAssignment`, `windowedOutputs`).
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): app model and library folder access`.

### Task 7: Slide renderer view

**Files:**
- Create: `apple/StagecastMac/Sources/Views/SlideView.swift`, `StageView.swift`
- Test: `apple/StagecastMac/Tests/SlideViewTests.swift`

**Interfaces:**
- Consumes: `Frame`, `boxRect`, `fitSize`, `coverRect`, `Theme`, `Background`.
- Produces: `struct SlideView: View { let frame: Frame }` (audience look: background colour or image covering the view, black when blackout, text hidden when `clearText`, the footer, extra boxes, text fitted with `fitSize` using a `Measure` built on `NSFont`/`CTLine` so wrapping and size follow the layout rules, outline and shadow as in `Theme`); `struct StageView: View { let frame: Frame; let layout: StageLayout; let now: Date }` (song title and clock on top, current text, a "NEXT" block, message line; layouts `lyrics-next`, `lyrics`, `next-large`, `clock-timer` with the same maximum sizes as `STAGE_MAX` in `render.ts`: 12, 16, 6, 12 % of height); `enum StageLayout: String, CaseIterable { case lyricsNext = "lyrics-next", lyrics, nextLarge = "next-large", clockTimer = "clock-timer" }`; `func fontMeasure(name: String, px: Double, bold: Bool, italic: Bool, tracking: Double) -> Measure`. Image backgrounds load with `NSImage(contentsOfFile:)`; a missing file shows the background colour black.

- [ ] **Step 1: Write failing tests**: `fontMeasureGrowsWithTextAndSize`, `slideViewRendersNonBlankForTextOnAColour` (render `SlideView` with `ImageRenderer` at 1280×720 and assert some pixel differs from the background), `blackoutRendersAllBlack`, `clearTextHidesTheText` (same colour as no text), `missingImageFallsBackToBlack`, `stageViewShowsNextBlock` (the rendered `StageView` accessibility tree contains "NEXT" when `nextText` is set; use `.accessibilityLabel`).
- [ ] **Step 2: Run** `xcodebuild … test -only-testing:StagecastMacTests/SlideViewTests` — expect FAIL.
- [ ] **Step 3: Implement** both views. Sizes are % of the view height (`GeometryReader`), as in `canvas-render.ts`. The fonts the Windows app names (`Segoe UI`, `Georgia`, `Helvetica Neue`) fall back through the CSS-style list to the first installed family, then the system font.
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): slide and stage views`.

### Task 8: Main window — library, playlist and Show view

**Files:**
- Create: `apple/StagecastMac/Sources/Views/MainView.swift`, `SongListView.swift`, `PlaylistView.swift`, `ShowView.swift`, `StatusLine.swift`, `FirstRunView.swift`
- Test: `apple/StagecastMac/Tests/MainViewTests.swift`

**Interfaces:**
- Consumes: `AppModel`, `SlideView`.
- Produces: a three-column compact layout: left, the song list (search field; typing filters by title, author and lyrics text using the rule in `src/operator/library.ts`; double-click or "Add" puts the song at the end of the playlist) over the playlist (entries and coloured section headers; drag to reorder; context menu Remove with a confirmation while something is live; "New section"; a menu above it to switch or create a service); centre, the Show view (the selected presentation's slides as small cards with label and text, live card highlighted, click to go live, a live preview with the Next text under it, and a thin button row: Previous, Next, Blackout, Clear text, Clear slide); right, nothing yet (later plans). `StatusLine` at the bottom shows `library.status` ("Shared · up to date", "Shared · folder offline", errors) and a "N conflicts ›" button that opens a sheet listing `library.conflicts` with Use copy / Keep mine / Keep both. `FirstRunView` (no folder yet): "Choose folder…" and "Create new library…" using `NSOpenPanel` / `NSSavePanel`.

- [ ] **Step 1: Write failing tests** (view-model level, no UI driving): `songListFiltersByTitleAuthorAndLyrics`, `addingASongAppendsToThePlaylistAndSelectsIt`, `liveCardIsTheOneAtShowItemAndSlide`, `conflictSheetListsLibraryConflicts`, `firstRunShownWhenNoFolderIsRemembered`. Put the filtering and card state in small `struct`s (`SongFilter`, `ShowCards`) so they are testable.
- [ ] **Step 2: Run** `xcodebuild … test -only-testing:StagecastMacTests/MainViewTests` — expect FAIL.
- [ ] **Step 3: Implement** the views. Controls are small (`controlSize(.small)`, plain or bordered-prominent only for the live card), no large coloured buttons.
- [ ] **Step 4: Run** the same command — expect PASS; then launch the app with `-StagecastLibrary <fixture folder>` and confirm the window shows the fixture's two songs (manual check, noted in the ledger).
- [ ] **Step 5: Commit** `feat(apple): main window with library, playlist and show view`.

### Task 9: Output windows on the displays

**Files:**
- Create: `apple/StagecastMac/Sources/Outputs/OutputManager.swift`, `OutputWindow.swift`
- Test: `apple/StagecastMac/Tests/OutputManagerTests.swift`

**Interfaces:**
- Consumes: `AppModel.onFrame`, `SlideView`, `StageView`, `Preferences`.
- Produces: `enum OutputRole: String, CaseIterable { case audience, stage }`; `struct DisplayInfo: Equatable { index: Int; name: String; width: Int; height: Int; isPrimary: Bool }`; `struct OutputPlan { static func plan(assignment: [OutputRole: Int], windowed: Bool, displays: [DisplayInfo]) -> [OutputRole: PlannedWindow] }` (pure: which role goes to which display, borderless fullscreen versus a normal window; **an output assigned to the primary display is always windowed** so it can't cover the operator window; an assignment to a display that no longer exists is dropped); `@MainActor final class OutputManager` with `func apply(displays: [NSScreen])`, `func update(frame: Frame)` (also remembers the last frame so a newly opened output shows it at once), `func setLayout(_ l: StageLayout)`, `func closeAll()`; it listens for `NSApplication.didChangeScreenParametersNotification` and re-plans. Esc in an output window closes it.

- [ ] **Step 1: Write failing tests** on the pure planner: `primaryDisplayOutputIsAlwaysWindowed`, `secondaryDisplayIsFullscreenWhenNotWindowed`, `missingDisplayAssignmentIsDropped`, `twoRolesOnOneDisplayAreBothPlannedButStageIsWindowed` (ruling: two roles cannot share a fullscreen display), `noAssignmentPlansNothing`, `unpluggingADisplayReplansWithoutTheRole` (Review Focus 4).
- [ ] **Step 2: Run** `xcodebuild … test -only-testing:StagecastMacTests/OutputManagerTests` — expect FAIL.
- [ ] **Step 3: Implement** the planner and the window manager (`NSWindow` with `NSHostingView`, borderless and above-menu-bar level for fullscreen outputs, `canBecomeKey` true so Esc works). `AppModel.onFrame` is wired to `OutputManager.update`.
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): audience and stage output windows`.

### Task 10: Menus, keyboard and Preferences

**Files:**
- Create: `apple/StagecastMac/Sources/Commands.swift`, `Views/PreferencesView.swift`
- Modify: `StagecastApp.swift`
- Test: `apple/StagecastMac/Tests/CommandsTests.swift`

**Interfaces:**
- Produces: a `Commands` set with Show menu items and shortcuts: Next (`→`, `Space`, `Page Down`), Previous (`←`, `Page Up`), Blackout (`B`), Clear text (`C`), Clear slide (`Esc` in the operator window), Show Outputs / Hide Outputs; a keyboard help sheet listing them; the standard Settings item (`Cmd+,`) opening `PreferencesView` with tabs **Displays** (assign Audience and Stage to a display each, "Windowed" per output, Stage layout picker), **Transitions** (kind picker from `TransitionKind.allCases`, length in seconds 0–10), **Library** (the folder path, "Change folder…"). Shortcuts are inactive while a text field has focus (search box, renaming a section).

- [ ] **Step 1: Write failing tests**: `shortcutTableMapsKeysToActions` (a pure `KeyAction.from(key:modifiers:)` returns `.next` for Right, Space and Page Down; `.prev` for Left and Page Up; `.blackout` for B; `.clearText` for C; nil for other keys), `typingFieldSuppressesShortcuts`, `transitionLengthIsClampedToTenSeconds`, `stageLayoutPersists` (Preferences round trip).
- [ ] **Step 2: Run** `xcodebuild … test -only-testing:StagecastMacTests/CommandsTests` — expect FAIL.
- [ ] **Step 3: Implement** commands, `KeyAction`, and `PreferencesView`. Preferences changes apply to open outputs at once (`OutputManager.apply`, `setLayout`).
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): menus, keyboard shortcuts and Preferences`.

### Task 11: Announcement loops and resume after a restart

**Files:**
- Modify: `apple/StagecastMac/Sources/AppModel.swift`
- Create: `apple/StagecastCore/Sources/StagecastCore/LiveMemory.swift`
- Test: `apple/StagecastCore/Tests/StagecastCoreTests/LiveMemoryTests.swift`, `apple/StagecastMac/Tests/AutoAdvanceTests.swift`

**Interfaces:**
- Produces: `struct LiveMemory: Codable, Equatable { var itemID: String?; var slide: Int; var at: Double }` with `static let maxAgeMs = 3 * 60 * 60 * 1000` and `func resumable(items: [PlaylistItem], slideCount: (String) -> Int, now: Double) -> (item: Int, slide: Int)?` (the remembered item still exists, has that slide, and is under 3 hours old); `AppModel` saves it on every move (`UserDefaults` key `liveMemory`) and offers "Resume where you left off?" at start, which goes live without playing the announcement loop; `AppModel.scheduleAdvance()` uses `nextAuto` and a cancellable `Task` so a song with `advance` steps on its own, and any manual move (Next, Previous within it, Clear, Blackout) stops the loop; going live on it again starts it again.

- [ ] **Step 1: Write failing tests**: `rememberedItemResumes`, `staleMemoryDoesNotResume` (older than 3 h), `deletedItemDoesNotResume`, `slidePastTheEndDoesNotResume`, and in the app `autoAdvanceStepsAndStopsOnManualMove` (a 2 s loop with an injectable sleep; a song with no slides never schedules).
- [ ] **Step 2: Run** `swift test --filter LiveMemoryTests` and `xcodebuild … test -only-testing:StagecastMacTests/AutoAdvanceTests` — expect FAIL.
- [ ] **Step 3: Implement** `LiveMemory` and the loop in `AppModel` (port `scheduleAdvance`, `stopAdvance`, resume prompt rules from `navigation.ts` lines 15–45 and `main.ts`).
- [ ] **Step 4: Run** both commands — expect PASS.
- [ ] **Step 5: Commit** `feat(apple): announcement loops and resume after restart`.

### Task 12: End-to-end check and README

**Files:**
- Create: `apple/StagecastMac/README.md` (how to open, run, regenerate the project, what is not in yet)
- Test: `apple/StagecastMac/Tests/EndToEndTests.swift`

- [ ] **Step 1: Write the failing test** `runAFixtureServiceEndToEnd`: copy the Windows fixture folder; `AppModel` opens it; add both songs to a new service; go live on the first song; Next through every slide into the second song; Blackout then Clear; assert each `frame` along the way (text, `nextText`, `blackout`), that the service file in the folder lists both items, and that a second `LibraryStore` on the same folder sees the new service.
- [ ] **Step 2: Run** `xcodebuild … test -only-testing:StagecastMacTests/EndToEndTests` — expect PASS or fix the cause in Tasks 1–11 code.
- [ ] **Step 3: Run the whole suites:** `cd apple/StagecastCore && swift test`, `cd apple/StagecastMac && xcodebuild -scheme StagecastMac -destination 'platform=macOS' test`, and `xcodebuild -scheme StagecastMac -configuration Release build` — expect all PASS and the release build to succeed.
- [ ] **Step 4: Manual check** (recorded in the ledger): `open` the built app with `-StagecastLibrary <fixture>`; the window lists the songs; adding to the playlist and pressing `→` shows text in the preview; with a second display attached (or the Windowed toggle on), the Audience output follows. Note what was and was not checked.
- [ ] **Step 5: Commit** `docs(apple): Mac app readme and end-to-end test`.
