<!--
Sync Impact Report:
- Version change: uninitialized template -> 1.0.0 (initial ratification)
- Modified principles:
  - [PRINCIPLE_1_NAME] -> I. Offline-First & Zero-Transcoding Playback
  - [PRINCIPLE_2_NAME] -> II. Native Offloading for Heavy I/O & Decoding
  - [PRINCIPLE_3_NAME] -> III. Clean State Separation & Race-Condition Safety
  - [PRINCIPLE_4_NAME] -> IV. Resilient Media Playback & YouTube-Style UX
  - [PRINCIPLE_5_NAME] -> V. Simplicity, Pragmatic Verification & Maintainability
- Added sections:
  - Technical & Security Constraints
  - Development Workflow & Quality Gates
- Removed sections: None
- Follow-up TODOs: None
-->

# playFlim Constitution

## Core Principles

### I. Offline-First & Zero-Transcoding Playback
Offline video features MUST store MPEG-TS segments and local HLS playlists
(`master.m3u8`, `video.m3u8`, `audio.m3u8`, `sub_vi.vtt`) for direct playback in
`react-native-video` (ExoPlayer on Android; AVPlayer via local static server on
iOS) without client-side FFmpeg transcoding. Every segment write MUST be atomic
(write `.tmp`/`.part` → flush/close → validate integrity such as `size % 188 == 0`
→ rename). Each download domain MUST isolate its own directory under
`DocumentDir/downloads/` (`.nomedia` included) and MUST NOT delete directories
owned by other stores during startup garbage collection. Persisted stores MUST
reconstruct absolute paths from runtime `DocumentDir` during rehydration so
offline playback survives app updates and iOS container UUID changes.

### II. Native Offloading for Heavy I/O & Decoding
High-throughput downloads, binary steganography decoding (`PNG -> zlib -> TTRG ->
MPEG-TS`), PES 33-bit PTS extraction, disk space inspection, screen orientation
locking, and foreground background execution MUST execute in native modules
(Kotlin `Dispatchers.IO` + `OkHttp` + `TtrgForegroundService` on Android; Swift
equivalent on iOS). Raw segment bytes MUST NOT cross the React Native JS bridge.
All native download tasks MUST support cooperative cancellation (`call.cancel()`
and `ensureActive()` checks prior to disk writes) and respectful server throttling
(default concurrency 4, `Retry-After` handling on 429/503, exponential backoff +
jitter on 5xx, immediate URL refresh on 403/404/410).

### III. Clean State Separation & Race-Condition Safety
Remote catalog and movie metadata MUST be fetched and cached through
`@tanstack/react-query` configured with `networkMode: 'offlineFirst'`. Local
domain state (movie downloads, Tutienhoi downloads, Facebook downloads, watch
history, favorites, global dialogs) MUST live in dedicated Zustand stores
persisted via `AsyncStorage`. Async download workers MUST re-check item existence
and active status before every async boundary, disk write, and state mutation so
user Pause or Delete actions NEVER get overridden or resurrect deleted entries.
Playback hooks MUST guard asynchronous callbacks with synchronous refs to prevent
progress overwrites and infinite re-render loops.

### IV. Resilient Media Playback & YouTube-Style UX
All video players (`VideoPlayer`, `TutienhoiPlayerScreen`,
`LocalVideoPlayerScreen`) MUST support smooth portrait and landscape playback,
including manual landscape rotation even when device Auto-Rotate is disabled,
immersive system bars in fullscreen, and hardware Back exiting fullscreen before
leaving the screen. Resuming previously watched content (saved position >= 5s and
not within 5s of end) MUST pause playback and prompt the user via `AppDialogModal`
("Xem tiếp" vs "Bắt đầu lại"). Long collections (movie grids, download lists,
episode/part pickers) MUST use virtualized `FlatList` and `StyleSheet.create`
instead of static inline style objects.

### V. Simplicity, Pragmatic Verification & Maintainability
`playFlim` is an internal-distribution Bare React Native 0.84 application
(Android sideload APK first; iOS personal Xcode build second) using Hermes and
the New Architecture (`newArchEnabled=true`). Implementations MUST favor the
simplest, directly testable design (YAGNI) without speculative abstractions.
Volatile external scraping constants (allowed hosts, chunk sizes, concurrency,
magic headers) MUST stay centralized in configuration files (e.g.
`src/services/tutienhoiConfig.ts`) rather than scattered across components.

## Technical & Security Constraints

- **Platform & Runtime**: Bare React Native `0.84.0`, React `19.2.3`, TypeScript
  `5.8+`, Hermes enabled, Android `arm64-v8a` target, `hermes-compiler` pinned
  via `package.json` `overrides` (`250829098.0.19`) for Windows release builds.
- **WebView Isolation**: Embedded WebViews MUST disable multi-window popups
  (`setSupportMultipleWindows={false}`), restrict navigation to allowlisted hosts
  (`tutienhoi.com`, `about:blank`, `data:`), pause HTML5 `<video>` tags before
  scanning, and enforce timeouts on injected scan scripts.
- **Filesystem & Path Safety**: Local players and downloaders MUST reject path
  traversal (`..`) and restrict file access to approved download directories under
  `DocumentDir/downloads/`.
- **Subtitle Synchronization**: HLS offline subtitles MUST be converted to WebVTT
  with normalized `HH:MM:SS.mmm` timestamps and MUST include
  `X-TIMESTAMP-MAP=MPEGTS:<firstPtsVideo>,LOCAL:<partVideoStartSec>`.
- **Disk Space Protection**: Batch downloads MUST check available storage and
  enforce a minimum 500 MB free-space safety buffer before enqueueing.

## Development Workflow & Quality Gates

- **Mandatory Static & Unit Checks**: Before finalizing any JS/TS change,
  developers and agents MUST run and pass:
  1. `npx tsc --noEmit` (0 errors)
  2. `npm run lint` (0 errors; avoid adding new warnings)
  3. `npm test -- --watchAll=false` (100% passing suites)
- **Native Verification Gate**: Any modification under `android/` (Kotlin,
  Gradle, `AndroidManifest.xml`, icons, or native dependencies) MUST pass
  `cd android && gradlew.bat assembleDebug` (and `npm run build:apk` before
  distributing a release APK).
- **Single-Responsibility UI**: Shared dialogs MUST go through `showAppAlert`
  (`useDialogStore` / `AppDialogModal`); repeated list cards MUST be extracted
  into reusable components rather than duplicated across screens.

## Governance

This constitution supersedes ad-hoc coding conventions across `playFlim`. All
feature specifications, implementation plans, and code reviews MUST verify
compliance with the Core Principles and Quality Gates above. Any exception (such
as temporarily bypassing a constraint for a Phase 0 PoC) MUST be explicitly
documented with rationale and a follow-up cleanup task.

- **Amendment Procedure**: Updates to this constitution MUST be proposed via
  `/speckit-constitution`, clearly stating the rationale and impact on existing
  workflows or specs.
- **Versioning Policy**: Semantic versioning (`MAJOR.MINOR.PATCH`):
  - `MAJOR`: Backward-incompatible principle removals or redefinitions.
  - `MINOR`: New principle/section additions or materially expanded guidance.
  - `PATCH`: Clarifications, wording improvements, or non-semantic refinements.
- **Compliance Review**: Constitution compliance is checked during planning
  (`/speckit-plan`), cross-artifact analysis (`/speckit-analyze`), and PR/code
  reviews.

**Version**: 1.0.0 | **Ratified**: 2026-11-27 | **Last Amended**: 2026-11-27
