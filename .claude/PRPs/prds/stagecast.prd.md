# Stagecast: Free Church Presentation Suite

## Problem Statement

Church media teams, starting with volunteer lyrics operators at small churches, spend hours setting up before every service. They struggle with confusing software, and the professional tool (ProPresenter) costs a subscription they can't justify. Our church currently works around this by putting raw PowerPoint inside vMix, which is slow to prepare, error-prone live, and doesn't scale to a team. The cost is late or wrong lyrics on screen, burned-out volunteers, and a media team that can't share work.

## Evidence

- Our church runs lyrics as raw PPT inside vMix today; setup takes hours before every service (operator observation).
- Volunteers get confused by current tools, and the UX is poor (operator observation).
- ProPresenter is subscription-only for new users (third-party listings show roughly $29/mo or $289/yr Standard, $59/mo or $649/yr Campus, but figures conflict). Reviewers repeatedly cite price, paid add-ons, and how hard it is to teach volunteers the advanced features ([Capterra reviews](https://www.capterra.com/p/170172/ProPresenter/reviews/)).
- Assumption, not validated: other small churches in our network have the same cost and UX problem. Validate by giving Stagecast to 2–3 other churches after Phase 2.

## Proposed Solution

Grow Stagecast, the existing Tauri desktop app for Mac and Windows, into a free presentation suite with ProPresenter-class features. It will focus on three things the alternatives don't combine: it is **free**, a volunteer can learn it **in 10 minutes**, and its output **works with vMix out of the box** (key output, window capture, NDI with alpha). Teamwork comes from a shared library, first through a shared Google Drive folder and later through real-time sync. We extend the existing app rather than starting over because songs, playlists, themes, presets, the Bible module, PPTX import and multi-monitor outputs already work.

## Key Hypothesis

We believe a free, simpler Stagecast with vMix-ready output will replace PPT-in-vMix for volunteer operators at our church.
We'll know we're right when a new volunteer runs a full Sunday service after 10 minutes of training, with no fallback and no crashes.

## What We're NOT Building

- Concert production features (timecode, MIDI or DMX show control, lighting): not our users.
- Theatre cueing (cue stacks, GO-button workflows): not our users.
- A translated interface: English is enough. Content such as Indonesian TB scripture is supported.
- A paid tier or licence server: the product is free.
- Internet or cloud phone remote: the remote is local network only.
- Real-time cloud sync in v1: a shared Google Drive folder comes first, real-time later (Phase 5).

## Success Metrics

| Metric | Target | How Measured |
|--------|--------|--------------|
| Full service run without fallback | 4 consecutive Sundays | Media team log after each service |
| Crashes during a live service | 0 | Crash log and team log |
| New volunteer training time | ≤ 10 minutes to run a service alone | Time a new volunteer's first session |
| Pre-service setup time | Baseline TBD, needs measurement; target < 15 minutes | Time the setup before and after adoption |
| Adoption beyond our church (later) | 2–3 churches | Count of churches using it after Phase 2 |

## Open Questions

- [ ] **Indonesian TB licence:** the team understands the text is openly licensed. However, Terjemahan Baru is normally © Lembaga Alkitab Indonesia (LAI). Confirm the exact source and licence before bundling it in the app. Otherwise ship without it and let users import it.
- [ ] Will NDI with alpha perform acceptably on the church's booth computer? Needs the Phase 3 spike.
- [ ] NDI runtime: bundle it, or require NDI Tools to be installed? Check NDI SDK redistribution terms.
- [x] Real-time sync backend for Phase 5: self-hosted, a free service tier, or peer-to-peer? Cost has to stay near zero. **On hold (24 Nov 2026):** the team's goal is one church where a volunteer edits slides from home and the church PC picks them up. The shared Drive folder (step 1) does that for free with no setup beyond choosing the folder; a delay of seconds to a minute is fine for preparing a service. Real-time is only worth building for live multi-campus control. If it comes back, the leading option is a small relay we run (Cloudflare Workers) with the Drive folder kept as the saved copy.
- [x] Shared-folder conflicts: what happens when two volunteers edit the same song at once? **Decided (24 Nov 2026):** a save never overwrites a file someone else changed since it was loaded; the second version is kept as a conflict copy and the operator picks Keep mine, Keep theirs or Keep both. See the step 1 plan.
- [ ] Video backgrounds over NDI: is this needed, or are still backgrounds enough?

---

## Users & Context

**Primary User**
- **Who**: A volunteer lyrics operator at a small church. They may be non-technical, may serve only every few weeks, and may be trained minutes before the service.
- **Current behavior**: Clicks through a PowerPoint that someone else prepared, shown inside vMix.
- **Trigger**: Sunday service. Songs change mid-service, the pastor calls an unplanned verse, an announcement needs to go up.
- **Success state**: The right lyrics and verses appear on time without help, and they never fall back to PPT.

**Secondary users** (served by later phases, without compromising the primary user):
- A media director at a large, multi-campus church: shared library, consistent looks across campuses.
- Event-hall and large church production teams: technical users who need NDI, alpha/key output, multi-screen routing and a stage display.

**Job to Be Done**
When I'm running lyrics during a live service, I want to put the right slide on every screen and into vMix with one click, so the congregation can sing without distraction and the media team can share prep work easily.

**Non-Users**
Concert productions and theatre cueing. Their show-control needs would complicate the volunteer experience.

---

## Solution Detail

### Core Capabilities (MoSCoW)

| Priority | Capability | Rationale |
|----------|------------|-----------|
| Must | Library stored in real files on disk, with autosave and rolling backups | `localStorage` is size-limited and fragile, and sync builds on this |
| Must | Lyric import from clipboard and `.txt`, with automatic section labels | Fastest way to set up, like ProPresenter's import |
| Must | Key output (text on pure black or green) and clean window capture for vMix | Fits the church's existing vMix workflow |
| Must | Indonesian TB scripture (licence permitting) | Needed for Indonesian services |
| Must | Crash safety: autosave, recovery on restart, output stays up if the editor errors | Needed for the zero-crash target |
| Must | Simple operator mode a volunteer can learn in 10 minutes | Needed for the training-time target |
| Should | NDI output with alpha | Best-quality path into vMix |
| Should | Phone remote over the local network (next/previous, clear, blackout, playlist) | Expected feature; EasyWorship has one |
| Should | Team library through a shared Google Drive folder | Lets the media team work together |
| Should | Stage display layouts (current/next slide, clock, timer, messages) | ProPresenter parity for worship teams |
| Could | Countdown timers, props/overlays, announcement loops, macros | ProPresenter parity |
| Could | Audio playback and walk-in playlists | ProPresenter parity |
| Could | Multi-campus themes and real-time sync | Multi-campus media director; Phase 5 |
| Won't | Timecode, MIDI or DMX, theatre cue stacks | Out of scope (concert and theatre) |
| Won't | Interface translation, paid tier, internet remote | Explicitly excluded |

### MVP Scope (Phase 1, this Sunday)

A volunteer can run the whole service from one playlist:
- songs pasted from the clipboard or imported from `.txt`
- Indonesian TB scripture, if licensing is confirmed; otherwise imported by the user
- images and announcements

Output goes to vMix by window capture or key output. The library is saved to disk with autosave and backup.

### User Flow (critical path)

1. Open Stagecast. The last playlist reopens automatically.
2. Paste or import tonight's songs, and add the scripture reading.
3. Choose **Display → Outputs**, then select the audience, key and stage outputs.
4. In vMix, add the key output by window capture (later by NDI).
5. During the service, click a slide or press Space/arrow keys. Use Clear or Blackout when needed.

---

## Technical Approach

**Feasibility**: MEDIUM. The core is high; NDI and real-time sync are the hard parts.

**Architecture Notes**
- **Stack**: Tauri 2 (Rust backend) with a vanilla TypeScript frontend. Outputs are separate webview windows that receive `Frame` events from the operator window (`src/main.ts` emits `frame`; `src/output.ts` renders it).
- **Storage**: the library currently lives in one `localStorage` key, `stagecast.v1` (`src/shared/store.ts`). Move it to a library folder on disk (one file per song plus a library index) through Rust commands. This makes Google Drive sync, backups and large libraries possible.
- **Key output**: add a `key` role next to `audience`, `stage` and `stream` that renders text only on a solid background. Window-capture output already works.
- **NDI**: use the NDI 6 SDK through a Rust binding such as `grafton-ndi`. Rasterize a frame only when the slide changes, and resend the cached frame at the NDI frame rate, which keeps per-frame IPC cost low. Video backgrounds are a separate, harder problem.
- **Phone remote**: an HTTP and WebSocket server embedded in the Rust backend serves a remote page on the local network. Pair it with a PIN or QR code.
- **Code health**: `src/main.ts` is about 2,300 lines. Split it into modules (library, playlist, editor, outputs, scripture) before Phase 4.

**Technical Risks**

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| NDI capture or alpha too slow, or too hard in a webview app | M | Time-boxed spike in Phase 3. Fall back to key output and window capture. |
| Data loss moving off `localStorage` | M | Keep a one-time migration plus a `localStorage` backup. Write via a temporary file, then rename. |
| Google Drive sync conflicts corrupt the library | M | One file per item, conflict copies detected and shown, never merged silently |
| Crash during a live service | M | Outputs keep the last frame if the operator window errors; autosave; crash-recovery prompt |
| TB text licence not actually open | M | Confirm with LAI. Ship without it and support user import if unconfirmed. |
| Scope creep toward full ProPresenter parity with 1–5 volunteers | H | Strict phase gates; every phase must pass the volunteer 10-minute test |

---

## Implementation Phases

<!--
  STATUS: pending | in-progress | complete
  PARALLEL: phases that can run concurrently (e.g., "with 3" or "-")
  DEPENDS: phases that must complete first (e.g., "1, 2" or "-")
  PRP: link to generated plan file once created
-->

| # | Phase | Description | Status | Parallel | Depends | PRP Plan |
|---|-------|-------------|--------|----------|---------|----------|
| 1 | Sunday-ready core | Library on disk with autosave and backup, `.txt` and clipboard lyric import, TB scripture, key output for vMix | complete | - | - | [plan](../plans/sunday-ready-core.plan.md) |
| 2 | Volunteer operation | 10-minute operator mode, crash recovery, safe outputs, phone remote on the local network | complete | with 3 | 1 | [plan](../plans/volunteer-operation.plan.md) |
| 3 | NDI output | Spike, then NDI with alpha into vMix | in-progress | with 2 | 1 | [plan](../plans/ndi-output.plan.md) |
| 4 | Pro feature parity | Stage display layouts, timers, props, announcement loops, macros, audio | in-progress | with 5 | 2 | [plan A](../plans/pro-features-a.plan.md), [plan B](../plans/pro-features-b.plan.md) |
| 5 | Team sync | Shared Google Drive library first, then real-time sync and multi-campus themes | in-progress | with 4 | 1 | [step 1 plan](../plans/team-sync-shared-folder.plan.md) |

### Phase Details

**Phase 1: Sunday-ready core**
- **Goal**: Run this Sunday's service on Stagecast instead of PPT in vMix.
- **Scope**: library folder on disk with migration from `localStorage`; autosave and rolling backups; `.txt` and clipboard import with `[Verse]` labels; TB scripture if licensed, otherwise import; `key` output role on black or green.
- **Success signal**: One full service runs with no fallback to PPT.

**Phase 2: Volunteer operation**
- **Goal**: A new volunteer runs a service after 10 minutes of training, from the booth or a phone.
- **Scope**: simplified live operator view; clear live and next indicators; keyboard-first controls; crash recovery; outputs keep the last frame if the operator window errors; embedded web server with a phone remote page (playlist, next/previous, clear, blackout) and PIN or QR pairing.
- **Success signal**: Two first-time volunteers pass the 10-minute test, and a worship leader advances slides from a phone during rehearsal.

**Phase 3: NDI output**
- **Goal**: Clean alpha lyrics into vMix over the network.
- **Scope**: a 2–3 day spike to measure frame rate and CPU on the booth machine; if it passes, an NDI sender for the key and stream roles.
- **Success signal**: vMix receives Stagecast over NDI with transparent background, for a full service without dropouts.

**Phase 4: Pro feature parity**
- **Goal**: Cover what larger teams use in ProPresenter.
- **Scope**: stage display layouts, countdowns, props and overlays, announcement loops, macros, audio. Split `main.ts` into modules first.
- **Success signal**: The large-church production workflow runs without ProPresenter.

**Phase 5: Team sync**
- **Goal**: The media team prepares together, first in one church and then across campuses.
- **Scope**: step 1, a shared library folder (Google Drive) with change watching and visible conflict copies; step 2, real-time sync on a near-zero-cost backend, live library updates and shared campus themes.
- **Success signal**: Two people prepare one service from different computers with no lost edits; later, an edit on one campus appears on another within seconds.
- **Step 2 status**: on hold (see Open Questions). The church's need (remote editing, church PC picks it up) is met by step 1.

### Parallelism Notes

Phases 2 and 3 depend only on Phase 1 and touch different areas (operator UI and web remote vs. the Rust NDI sender), so separate volunteers can build them at the same time. Phase 4 waits for Phase 2 so new features follow the volunteer-proof UX. Phase 5 only needs Phase 1's on-disk library, so it can run alongside Phase 4 once the file format has settled.

---

## Decisions Log

| Decision | Choice | Alternatives | Rationale |
|----------|--------|--------------|-----------|
| Platform | Extend existing Tauri app (Mac and Windows) | Rewrite; Electron | Core features already exist; small binaries; both OSes needed |
| Pricing | Free | Freemium, subscription | Price is the main pain; matches FreeShow; no licence server |
| Primary user | Volunteer operator at a small church | Multi-campus director, production team | Where the success test is measured |
| vMix path | Window capture and key output first, NDI with alpha next | NDI only | Works this week; NDI needs a spike |
| Team sync | Shared Google Drive folder, then real-time | Cloud backend now | Zero cost, fast to ship; real-time later |
| Shared folder access | Any synced folder (Drive for Desktop, Dropbox, OneDrive, NAS) | Google Drive API with sign-in | Works offline in a service, no Google Cloud project or OAuth review; media files stay on each computer |
| Remote | Local network only | Internet relay | Enough for the church; no server needed |
| Interface language | English | Bilingual | The team confirmed English is enough |
| Out of scope | Concert and theatre cueing | Full ProPresenter scope | Keeps the volunteer UX simple |

---

## Research Summary

**Market Context**
- ProPresenter is subscription-only for new users. It's praised for stability and power, but criticised for price, paid add-ons, and how hard it is to train volunteers ([Renewed Vision](https://www.renewedvision.com/propresenter/subscription-learn-more), [GetApp pricing](https://www.getapp.com/nonprofit-software/a/propresenter/pricing/), [Capterra reviews](https://www.capterra.com/p/170172/ProPresenter/reviews/)).
- FreeShow is a free Mac and Windows competitor rated about 4.7, so being free alone isn't enough. Ease of use, reliability and vMix fit have to set Stagecast apart ([Capterra comparison](https://www.capterra.com/compare/170172-251606/ProPresenter-vs-FreeShow)).
- EasyWorship (from about $18/month) already ships a phone remote, so a remote is expected rather than new ([Capterra](https://www.capterra.com/compare/101489-170172/EasyWorship-vs-ProPresenter)).

**Technical Context**
- Existing: songs, playlist, media, themes and text presets, lyric parsing with `[Section]` labels (`src/shared/store.ts`), PPTX import (`src/shared/pptx.ts`), Bible module (`src/shared/bible.ts`), lower thirds and timer (`src/shared/types.ts`), and audience, stage and stream outputs on any monitor (`src-tauri/src/lib.rs`).
- Gaps: storage in `localStorage`; no transparency, alpha or key output; no network layer for a remote or sync; a large `src/main.ts`.
- NDI: Rust bindings exist for the NDI 6 SDK ([grafton-ndi](https://docs.rs/grafton-ndi)). SDK redistribution terms are unverified.

---

*Generated: 2026-11-22*
*Status: DRAFT - needs validation*
