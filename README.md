# Stagecast

Presentation software for services and events: songs, scripture (offline KJV), media,
a playlist with sections, and multi-display output (Audience, Stage and Stream/lower-third).
Built with Tauri 2 (Rust) and TypeScript. Windows is the tested platform.

## Build on a new Windows PC

Install these once:

1. **Node.js LTS** — `winget install OpenJS.NodeJS.LTS`
2. **Rust** — `winget install Rustlang.Rustup` (then open a new terminal)
3. **Visual Studio Build Tools** with the *Desktop development with C++* workload —
   `winget install Microsoft.VisualStudio.2022.BuildTools`
4. **WebView2 runtime** — already present on Windows 11.

Then, in this folder:

```powershell
npm install
npm run tauri dev       # run the app in development mode
npm run tauri build     # make an installer (src-tauri/target/release/bundle)
```

The first Rust build takes a few minutes.

## Using it

- **Songs:** Songs tab, + to add. Separate slides with a blank line; start a slide with
  `[Verse 1]` to name a section, and following slides continue that section.
- **Scripture:** type `John 3:16`, `Psalm 23` or `1 Cor 13:4-7`, or search words. Enter goes live.
- **Media:** Import images and videos; click a tile to show it full screen.
- **Displays:** Displays tab. Choose Audience / Stage / Stream for each monitor.
  Tick **Windowed** to test on one screen. The primary display defaults to Windowed so an
  output can't cover the operator window.
- **Keys:** Right / Space = next, Left = previous, B = blackout, C = clear text.

## Notes

- Songs, playlist and media links are stored in the app's local storage on each PC. They are
  **not** part of this source folder, so a new PC starts with the two sample songs.
- Media is referenced by file path, so keep media at the same location on the service PC.
- Bible text: King James Version (public domain), in `public/bibles/kjv.json`.
- Layout: `src/main.ts` (operator UI), `src/output.ts` (display windows),
  `src/shared/` (types, store, renderer, scripture), `src-tauri/src/lib.rs` (displays and windows).
