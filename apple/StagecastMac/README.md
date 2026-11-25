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
(Product ▸ Scheme ▸ Edit Scheme ▸ Run ▸ Arguments).

Command line: `xcodebuild -scheme StagecastMac -destination 'platform=macOS' test`

## Status

Plan 1 (operator core) in `docs/superpowers/plans/2026-11-26-mac-operator-core.md`. Not in yet:
scripture, media, overlays, lower thirds, audio, countdowns, macros, the slide editor, PowerPoint
import, Stream/Key/Chroma outputs, the phone remote, NDI.
