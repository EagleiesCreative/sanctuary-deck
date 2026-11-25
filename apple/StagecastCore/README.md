# StagecastCore

The shared Swift package behind the native Stagecast apps for Mac and iPad. No UI: models, the shared
library folder, scripture, lyrics, countdowns, macros, transitions and slide layout rules. Most modules
are ports of `src/shared/*.ts` and `src-tauri/src/shared.rs`, and their tests mirror the TypeScript tests.

```bash
cd apple/StagecastCore
swift test
```

## The shared folder (format 1)

```
stagecast-library.json   {"format": 1}
songs/<id>.json          services/<id>.json          look.json          trash/
```

- `<id>.json` is the real file; `<id>.conflict-<machine>-<secs>.json` next to it is a conflict copy.
- Every write carries the hash of the version the edit started from; a stale write becomes a conflict copy.
- Unknown JSON fields survive a read and write (`extra` on every model), so a newer Windows build's fields are kept.
- Files are written sorted, 2-space pretty-printed, atomically, as the Windows app does.

`apple/tools/make-fixtures.ts` regenerates the sample folder in `Tests/StagecastCoreTests/Fixtures/`
from the TypeScript code (`npx vite-node apple/tools/make-fixtures.ts`, from the repo root).
