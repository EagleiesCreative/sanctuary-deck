# Stagecast for Apple: native Mac and iPad apps

Status: draft for approval. Nothing is built yet.

## Intent and why

Stagecast today is a Tauri app (TypeScript UI, Rust backend) that is tested on Windows. The owner wants
native Apple apps written in Swift:

- **Mac:** a fully operable Stagecast, same job as today (run a service: songs, scripture, media,
  playlist, multi-display output, audio, countdowns, macros).
- **iPad:** not a live-show device. It joins the shared library folder and is used to **edit slides**.

Both apps must work in the **same shared folder** as the existing Windows app, so a church can run Windows
and Mac machines side by side and edit from an iPad at home.

## Goals

1. A Swift package, `StagecastCore`, shared by both apps. It holds everything that is not UI or hardware:
   the data model, the shared-folder format with conflict handling, scripture lookup, slide advancing,
   macros and the slide renderer's layout rules.
2. `StagecastCore` reads and writes the existing **format 1** shared folder so that the Windows app and the
   Swift apps can edit the same folder (see "Shared folder contract").
3. Mac app: operator UI, output windows per display, media and audio, then the rest.
4. iPad app: folder picker (Files app), library browser, full slide editor. A small shell over `StagecastCore`.
5. Tests for `StagecastCore` run against real folders written by the Windows app, so compatibility is checked,
   not assumed.

## Non-goals

- Replacing the Tauri app. It keeps working and stays the Windows build.
- Running a live service from the iPad (no operator UI there).
- iPhone and Apple TV.
- Porting NDI output, the phone remote server and PowerPoint import in the first releases. They come last and
  are optional (NDI needs the NDI SDK; PowerPoint import needs a pptx reader).

## Anti-goals (a failure even if it compiles)

- Writing files the Windows app then rejects or "repairs", or silently overwriting someone's edit.
- Losing a slide edit when two machines change the same song. The conflict-copy behaviour must match.
- A Mac UI that is bigger or brighter than the current app. The project rule is a compact UI, with rarely
  used settings in the menu bar (Preferences in the app menu).

## Constraints

- Swift 6.4 / Xcode 27 are installed. Use Swift concurrency and strict concurrency checking.
- Deployment targets: pick the oldest macOS and iPadOS that the needed APIs allow; the builder decides and
  records it.
- Media is referenced by file path (as today). On iPad, paths on another computer will not resolve; media
  that is missing shows a placeholder, never an error.
- iPad file access goes through security-scoped bookmarks to the folder the user picks.
- No new third-party dependencies unless a step cannot be done with Apple frameworks. Each one is justified
  in the plan.

## Shared folder contract (format 1, from `src-tauri/src/shared.rs` and `src/shared/sync-diff.ts`)

```
stagecast-library.json     {"format": 1}
songs/<id>.json            one presentation (Song)
services/<id>.json         one running order (Service)
look.json                  {"theme": Theme, "presets": [TextPreset]}
trash/<kind>-<id>-<secs>.json
```

- `<id>.json` is the item's real file. Any other JSON file naming the same id (for example
  `<id>.conflict-<machine>-<secs>.json`) is a conflict copy.
- Writes carry the hash of the version the edit started from. If the file on disk changed since, the write is
  refused and the edit is saved as a conflict copy. The hash is only used on the computer that made it, so
  Swift may use its own hash function (for example SHA-256) rather than Rust's `DefaultHasher`.
- Deleting an item moves it to `trash/`.
- Models must preserve unknown JSON fields on a round trip, so a newer Windows build's fields are not lost
  when the Swift app saves a song.
- Reading is forgiving, as in `asSong` / `asService` / `asLook`: skip unusable slides and items, fill defaults.
- Data model source of truth: `src/shared/types.ts` (Song, Slide, TextBox, BoxFrame, Background, Theme,
  TextPreset, Service, PlaylistItem, Macro, Countdown, and so on). The Swift types mirror it.

## Approaches considered

1. **Shared Swift package plus a Mac app and an iPad app. (Chosen.)** Most logic is shared; the iPad costs
   little extra. Trade-off: the Mac operator UI is built from scratch in SwiftUI.
2. **Mac first, iPad later.** Smaller first step, but risks a Mac-only structure that the iPad later needs
   refactored. Not chosen: the package-first order below already gives the same early Mac milestone.
3. **A Swift shell around the existing web UI (WKWebView).** Fastest, but not truly native, a poor slide
   editor on iPad, and awkward multi-display output. Rejected because native was the request.

## Decided

- Approach 1. Start with the shared package.
- Mac: fully operable app. iPad: shared folder and slide editing.
- Same shared-folder format as Windows, so all machines can share one folder.

## Build order (the plan will break this down)

1. `StagecastCore`: Codable models mirroring `types.ts`, with unknown-field preservation.
2. `StagecastCore`: folder reader/writer, hashing, conflict copies, trash, and a folder watcher. Tested
   against a folder produced by the Windows app.
3. `StagecastCore`: scripture (KJV from `public/bibles/kjv.json`), slide advancing, macros, countdowns,
   transitions, and the slide-layout rules shared by the preview and the outputs.
4. Mac app: library and playlist, operator view, output windows per display (Audience, Stage, Stream).
5. Slide editor (shared SwiftUI view used by Mac and iPad).
6. Mac: audio and media layer, countdowns, macros, lower-third, overlays.
7. iPad app: folder picker, library, slide editor, conflict list.
8. Optional, last: PowerPoint import, phone remote, NDI.

## My calls (the owner can change them)

- Package name `StagecastCore`; repo layout `apple/StagecastCore`, `apple/StagecastMac`, `apple/StagecastPad`
  inside this repo, so the format source of truth sits next to the Swift code.
- UI in SwiftUI; AppKit only where SwiftUI cannot do it (output windows on specific displays).
- Own hash (SHA-256) for conflict detection, as described above.
- Tests use Swift Testing. No Windows-made folder is in the repo, so fixtures are generated with the existing
  TypeScript helpers (`sharedFiles` in `src/shared/sync-diff.ts`) and committed; the owner can add a real folder
  later.
- Media paths from Windows (`C:\...`) will not exist on a Mac. Like the Windows app's media-folder lookup
  (`src/operator/media-folder.ts`), the Mac app finds media by file name inside a media folder the user picks;
  anything still missing shows a placeholder.

## Left to the builder

- Exact deployment targets and the Xcode project versus Swift Package layout for the two apps.
- How the slide renderer draws text (SwiftUI `Canvas`/`Text` versus Core Text), as long as it matches the
  Theme fields (size as % of output height, outline, tracking, valign, and so on).
- The folder watcher mechanism (`NSFilePresenter`, `DispatchSource`, or polling on iCloud-style folders).
