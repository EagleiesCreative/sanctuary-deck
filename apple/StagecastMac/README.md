# Stagecast for Mac

The native Mac operator app (SwiftUI), built on the shared `../StagecastCore` package.

## Open and run

```bash
cd apple/StagecastMac
xcodegen generate          # only needed after changing project.yml (brew install xcodegen)
open StagecastMac.xcodeproj
```

In Xcode choose the **StagecastMac** scheme and **My Mac**, then Cmd+R to run and Cmd+U to test.
To open a library folder straight away, add the launch argument `-StagecastLibrary /path/to/folder`
(Product ▸ Scheme ▸ Edit Scheme ▸ Run ▸ Arguments). The app is sandboxed, so that folder must be inside the
app's own container (`~/Library/Containers/app.stagecast.mac/Data/Documents/…`); a folder chosen with the
"Choose folder…" button works anywhere and is remembered.

Command line: `xcodebuild -scheme StagecastMac -destination 'platform=macOS' test`

## What you can do now

- Choose or create a library folder (the same folder format the Windows app shares).
- Search songs, double-click to add them to the playlist, add coloured sections, drag to reorder, switch or create services.
- Run the show: click a slide card, or use the keys: → Space Page Down (next), ← Page Up (previous), B (blackout), C (hide text), Shift+Esc (clear the slide; a plain Esc does nothing).
- Outputs: an Audience window opens on the main display (a normal window). In Settings ▸ Displays pick a display for Audience and Stage; an output on another display fills it. Esc in an output window closes it (Show ▸ Show Outputs brings it back).
- Edits from another computer arrive live; a song that is on air does not change until you move on. Conflicts are listed at the bottom.
- Announcement loops step on their own; after a restart you are offered to resume where the show was.

## Status

Plan 1 (operator core) in `docs/superpowers/plans/2026-11-26-mac-operator-core.md`. Not in yet:
scripture, media, overlays, lower thirds, audio, countdowns, macros, the slide editor, PowerPoint
import, Stream/Key/Chroma outputs, the phone remote, NDI.
