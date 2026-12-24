<div align="center">

<img src="docs/screenshots/cover.jpg" alt="Plume Cover" width="100%" />

# Plume

**A lightweight, native Typora-style WYSIWYG Markdown editor for Windows**

Built with **Tauri 2 + Rust + Vue 3 + Pinia + TailwindCSS + Lucide + CodeMirror 6**

[![CI](https://img.shields.io/github/actions/workflow/status/LeftAndBlue/plume/ci.yml?branch=main&logo=github&label=CI)](https://github.com/LeftAndBlue/plume/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/LeftAndBlue/plume?label=release&color=e6672b)](https://github.com/LeftAndBlue/plume/releases)
[![source](https://img.shields.io/github/package-json/v/LeftAndBlue/plume?label=source&color=4c5fd5)](https://github.com/LeftAndBlue/plume/blob/main/package.json)
[![platform](https://img.shields.io/badge/platform-Windows%20x64-0078d4)](https://github.com/LeftAndBlue/plume/releases)
[![license](https://img.shields.io/badge/license-Non--Commercial-2ea44f)](LICENSE)

[简体中文](README.md) · **English** &nbsp;|&nbsp; [Download Latest](https://github.com/LeftAndBlue/plume/releases) · [Features](#features--screenshots) · [Usage Guide](USAGE.md) · [Changelog](CHANGELOG.md) · [Development](#development) · [Star History](#star-history) · [License](#license)

</div>

---

Plume is built exclusively for Windows (WebView2), refactored from the original Electron-based Markline editor. It preserves the seamless single-pane live-preview writing experience while leveraging Rust native capabilities for a tiny installer, instant startup, and high-fidelity multi-format exports.

## Features & Screenshots

![Plume Showcase](docs/screenshots/showcase.png)

### 1. WYSIWYG Writing & Rich Markdown Ecosystem

![Plume Light Workbench](docs/screenshots/overview-light.png)

- **Instant Live Preview & Source Mode**: Renders automatically when the cursor leaves a block and reveals source syntax on focus, with instant source-mode toggling (`Ctrl+/`) and **independent background colors for View Mode and Source Mode**.
- **Rich Extended Syntax**: Syntax highlighting for 118+ programming languages (with **word-wrap / synchronized horizontal scroll** and **one-click code block folding**), **theme-aware Mermaid diagrams**, KaTeX math formulas, GitHub-style Callouts (with quick switching and text/highlight color palette on the floating selection toolbar), inline-editable YAML Front Matter, table of contents `[TOC]`, and Emoji autocomplete.
- **Automatic Heading Numbering & Ergonomic Editing**: Multi-level section numbering (persisting accurately across virtual scrolling and syncing to exports), `Ctrl+Enter` task toggling, and `Alt+↑` / `Alt+↓` safe line/block reordering (automatically leaping cleanly over closed code fences).
- **Merged Single-Row Title Bar & Modern Workbench**: Document tabs are merged into the `36px` title bar (overflow arrow scrolling, left-click Pointer drag reordering, right-click pinning, per-tab scroll position persistence); a collapsible **floating quick-action capsule** sits at the top-right for file & theme shortcuts; the file tree supports **compact tree / Bear-style two-line summary cards**, sorting by name or modified time, hover auto-expand, `Ctrl+Shift+O` open-folder shortcut, and drag-and-drop organization.

### 2. Dual-Mode Task Management (Task Focus View + Sidebar Task Panel)

![Plume Task Focus View & Workspace Task Panel](docs/screenshots/task-focus.png)

- **Markdown-First**: Standard GFM `- [ ]` / `- [x]` checkboxes remain the single source of truth, supporting heading groups, nested subtasks, indented notes, and `#tags` (skipping code fences and YAML Front Matter).
- **Main-Area Task Focus View**: Launch from the status bar button, `☑ done/total` progress badge, or View menu to hide prose and focus on action items; includes overall/group progress bars, persistent All / Open / Done filters, keyword & `#tag` filtering, inline toggling with a 1.5s delayed fade-out (click again to cancel), double-click inline editing, quick task/group creation, deletion with `Ctrl+Z` / `Ctrl+Y` undo/redo, and one-click jump back to source.
- **Sidebar Tasks Panel**: Lives alongside Files / Outline / Links with instant switching between **Current Document** and **Workspace** scopes; a background Rust scanner indexes tasks across the workspace and supports atomic cross-file toggling while preserving original file encoding and CRLF/LF line endings.

### 3. Rich-Text Paste, Floating Find & Replace, Visual Tables & Knowledge Links

![Plume Floating Search, Table Editing & Knowledge Panel](docs/screenshots/search-and-table.png)

- **Smart Rich-Text & TSV Paste**: Copy from web pages, Feishu/Lark, Word, or Notion and press `Ctrl+V` to convert directly into clean Markdown (`Ctrl+Shift+V` pastes plain text); pasting multi-line tab-separated data (Excel / terminal tables) automatically builds a GFM table.
- **Floating Find & Replace**: `Ctrl+F` / `Ctrl+H` opens a frosted-glass floating card in the top-right corner with live match counts, case sensitivity, whole-word, and regex options, plus `Ctrl+Shift+F` cross-file search and replace.
- **WYSIWYG Tables**: `Ctrl+Shift+T` opens a visual row/column grid picker with seamless inline cell editing, `Ctrl+B/I/E/K` cell formatting shortcuts, content-aware auto column widths & draggable column resizers, alignment switching, right-click row/column insertion & deletion, and protection against accidental source-mode fallback.
- **Cross-Linking & Links/Tags Panel**: Type `](#` for heading anchor completion, or `[[` / `](./` for workspace `.md` file completion; `Ctrl+Click` to jump directly and `Alt+←` to navigate back. The sidebar **Links** panel aggregates **backlinks** and workspace **`#tag` / YAML `tags:`** filters in real time; recursive directory watching **automatically updates relative `.md` links across the workspace** when renaming or moving files/folders.

### 4. Quick Image Toolbar, Zoomable Lightbox, Image Hosting & Orphan Cleanup

![Plume Image Toolbar, Collapsible Details & Mermaid Diagram](docs/screenshots/image-toolbar.png)

- **Floating Image Quick Toolbar & HTML `<img>` Support**: Hover over block images or standalone `<img ...>` lines to switch left/center/right alignment, resize to `50% / 75% / 100%`, drag corner handles freely, edit raw markup, or delete; supports **automatic block-image captions** (upgraded to `<figure><figcaption>` on export).
- **Interactive Image Lightbox**: Double-click any image for a full-screen interactive canvas with 5%–800% cursor-anchored wheel zoom, click-and-drag panning, double-click fit / 1:1 / 200% toggling, and keyboard navigation.
- **Local & Image Host Management**: Supports clipboard paste and drag-and-drop local saving (with `${filename}.assets`, `assets`, `images`, `${root}/assets`, `../assets` path presets), image host uploads (PicGo / EasyImage / custom endpoints), and **unreferenced local image cleanup** (cross-checks the workspace and safely moves orphan images to the system Recycle Bin).
- **Collapsible Details & Bidirectional Footnotes**: Renders `<details>` blocks with full rich Markdown inside and scroll-jump prevention; footnote cards provide a `↩ Back` button to jump straight back to the inline reference.

### 5. Dual-Track Theme Ecosystem, Online Theme Gallery & Declarative Styling

![Plume Theme & Typography Menu](docs/screenshots/menu-theme.png)

![Plume Online Theme Gallery](docs/screenshots/theme-gallery.png)

- **Obsidian-Style Command Sidebar & 14 Built-in Themes**: Press `F10` (or `Alt+F/V/I/T/H`) to access a grouped dropdown with color swatches covering 8 light + 6 dark themes (White, Sepia, Vue, Night, GitHub, Newsprint, Pixyll, Gothic, Lapis, Orange Heart, Solarized, Drake, Nord, One Dark) with dedicated tokens for code fences, chrome text, Callouts, and metadata blocks.
- **In-App Online Theme Gallery (`plume-themes`)**: Browse, search, and filter community/ported themes by light/dark/installed status with **non-blocking bottom-dock live preview** (preview directly on your real document, then install/update/apply or exit in one click), semantic version update detection, and multi-mirror fallback (GitHub Pages primary + jsDelivr fallback + Windows system proxy support).
- **Visual Theme Editor & External CSS Hot Reload**: Clone any theme to customize UI/prose/code-fence/syntax colors, View vs. Source background colors, and extra CSS, preview live without closing the editor, and **submit themes directly to GitHub**; standalone `.css` files in `themes/` are auto-discovered and hot-reloaded.
- **Declarative Element Styles & Responsive Content Width**: Choose from 5 heading decoration presets (Minimal / Underline / Left Bar / Badge / Centered Newspaper), macOS three-dot code window headers & font ligatures, centered paper-card mode, 3 table styles (Card / Minimal Horizontal / Academic Three-Line), 3 divider styles, and **viewport-relative percentage content width (`40%–100%`)** alongside live font, size, line-height, and spacing controls.

### 6. Pandoc Reverse Import, Custom Export Presets & Multi-Format Export

- **High-Fidelity Multi-Format Export**: One-click export to **PDF** (with optional page numbers and `/pagebreak`), **Long PNG**, **Self-Contained HTML** (embedded images & KaTeX fonts), **Word (`.docx`)** (native `Heading 1–6` outline levels for Word/WPS Navigation Pane plus real embedded local/Base64 images), **LaTeX**, **EPUB**, and **WeChat Official Account rich text** — all synced with 118+ language static syntax highlighting, custom themes, and Document / Book / Paper export templates.
- **Pandoc Reverse Import**: Import `.docx`, `.epub`, `.tex`, `.rst`, `.odt`, `.rtf`, and `.html` files into Markdown via menu or native drag-and-drop, automatically extracting embedded media and rewriting relative paths.
- **Custom Export Presets & Script Hooks**: Define reusable presets with custom arguments, templates, and output path patterns for both built-in engines and Pandoc, plus opt-in pre-/post-export script hooks with trust confirmation and timeout protection.

### 7. Dark Mode, Local Version History & Frosted Focus Experience

![Plume Dark Theme & Frosted Focus Mode](docs/screenshots/focus-dark.png)

- **Vertical Frosted Focus Mode (`F8`), Typewriter Mode (`F9`) & Reading Mode**: Keeps the active paragraph crisp while gently blurring surrounding content, locks the active line vertically centered, toggles read-only reading mode, and pairs with a floating mini outline ruler for long documents.
- **Local Version History (Time Machine)**: Automatically retains up to 25 throttled, deduplicated local snapshots on save; press `Ctrl+Alt+H` to create manual checkpoints, inspect line-level diffs or full snapshots, and restore safely after automatic backup.
- **Polished Motion, Diagnostic Logs & GitHub Feedback**: Unified motion tokens, frosted-glass overlays, and `prefers-reduced-motion` accessibility fallbacks; runtime anomalies are sanitized and logged daily with an in-app **GitHub Issues feedback dialog** that bundles environment details and optional redacted logs.

> For full syntax examples, slash commands, and the complete shortcut reference, see [USAGE.md](USAGE.md) (in Chinese).

---

## Architecture

```
src/                        Frontend (Vite + Vue 3)
├─ platform/studio.js       Tauri platform adapter preserving window.studio API surface;
│                           bridges system capabilities via invoke and serves local files via asset protocol
├─ stores/shell.js          Pinia shell state (documents / sidebar / tabs / outline / tasks / toasts)
├─ components/              Vue shell: TitleBar (merged 36px bar & window controls), DocumentTabs,
│                           Sidebar, FileTree (tree / summary cards), OutlinePanel,
│                           KnowledgePanel (backlinks & tags), TaskPanel, TaskFocusView,
│                           ReadingOverlay, StatusBar
├─ editor/
│  ├─ runtime.js            Editor runtime: command registry, doc/export/image workflows, imperative overlays
│  ├─ live-preview.js …     CM6 editor core (WYSIWYG decorations, details blocks, tables, images, code fences)
│  ├─ task-model.js …       Markdown-First task parsing, filtering, writeback & cross-file sync
│  ├─ knowledge-graph.js    Backlinks & workspace #tag aggregation logic
│  ├─ version-history-ui.js Local snapshot history & line-level diff/restore dialog
│  ├─ theme-customizer.js … Visual theme editor, online theme gallery, floating preview dock & GitHub upload
│  ├─ mermaid-theme.js      Theme-aware dynamic Mermaid color palette engine
│  ├─ pandoc-import.js …    Pandoc reverse import & custom export presets/hooks UI
│  ├─ html-to-markdown.js   Rich-text clipboard HTML → Markdown converter
│  ├─ search-panel.js       Top-right floating frosted-glass find/replace panel
│  ├─ link-complete.js      Heading anchor & local workspace document autocomplete
│  ├─ image-cleanup.js      Workspace unreferenced local image scanner & cleanup dialog
│  ├─ export-style.js …     Export style assembly, native DOCX builder, static code highlighting & WeChat HTML
│  ├─ logger.js / feedback  Global frontend error capture, redacted local logs & GitHub Issues guide
│  └─ styles/               Editor & shell themes: 14 built-in themes, advanced tokens, motion & task/export CSS
└─ App.vue / main.js        Composition root; boot order: installPlatform → Pinia → mount → initRuntime

src-tauri/                  Rust System Service Layer
├─ src/fs_ops.rs            Atomic file read/write, directory listing, cross-file search, link auto-rewrite
│                           on rename/move, backlink/tag scanning & workspace task index/atomic toggle
├─ src/watch.rs             Recursive notify directory watcher: doc-external-change / fs-changed (debounced)
├─ src/history.rs           Local version snapshots (Time Machine): throttled archiving, diff & restore
├─ src/images.rs            Image saving / collection / moving / orphan scanning / Recycle Bin cleanup
├─ src/uploader.rs          Image host uploads (PicGo / EasyImage / custom endpoints)
├─ src/exports.rs           Self-contained HTML (embedded images + KaTeX fonts), DOCX/LaTeX/EPUB
├─ src/pandoc.rs            Pandoc detection, reverse import (media extraction & path rewrite) & preset export
├─ src/export_hooks.rs      Pre-/post-export script hooks (trust confirmation, timeout & env allowlist)
├─ src/theme_registry.rs    Online theme gallery multi-mirror fetch, version check & install/hot-reload
├─ src/webview_print.rs     Windows print pipeline: hidden WebView2 → PrintToPdf / CapturePreview
├─ src/logger.rs            Daily-rotating local log writer & folder opener
└─ src/lib.rs               Tauri commands, export:// protocol, window & system dialogs
```

Key invariant: **CodeMirror `EditorState` never enters Pinia**. Per-tab editor states are held as raw references inside the runtime, while Pinia only stores lightweight metadata (paths, pinned flags, etc.) to avoid Vue reactivity overhead.

Styling split: Tailwind CSS handles shell layout and spacing utilities (`preflight` disabled), while editor and shell visuals are driven by CSS variables and theme stylesheets (14 built-in themes + online theme gallery + user theme folder). Icons are unified on Lucide (`lucide-vue-next`).

## Development

```bash
npm install
npm run dev:app        # = tauri dev (starts Vite, compiles Rust, opens window)
```

You can also double-click `dev.bat` in the project root (includes `vcvars` setup and cargo `PATH`).

Frontend-only debugging: `npm run dev` (opens `http://localhost:1420` in browser with desktop capabilities gracefully degraded).

## Running as a Standalone `.exe`

**Direct launch (recommended)**: A release build embeds frontend `dist/` into the executable—no dev server required.

```bash
npm run tauri build    # or npm run dist (NSIS bundle only)
```

Build artifacts:
- Portable single binary: `src-tauri/target/release/plume.exe`
- NSIS installer: `src-tauri/target/release/bundle/nsis/Plume_<version>_x64-setup.exe` (per-user installation with Start Menu / Desktop shortcuts)

**Note**: `src-tauri/target/debug/plume.exe` is a debug binary pointing to `http://localhost:1420`. Launching it standalone shows a connection refused error; use it with `npm run dev` or run `npm run dev:app` directly.

Ensure the MSVC environment (`vcvars64.bat`) is initialized before running the npm build commands locally.

## Packaging (Windows / NSIS)

```bash
npm run dist           # vite build + tauri build --bundles nsis
```

Or double-click `build.bat` in the repository root. Installers are generated under `src-tauri/target/release/bundle/nsis/`, and the portable executable is `src-tauri/target/release/plume.exe`.

On the first bundle run, the Tauri CLI downloads NSIS 3.13 into `%LOCALAPPDATA%\tauri`. If network timeouts occur (`failed to bundle project: timeout: global`), retry through a proxy or manually place `nsis-3.13.zip` from `tauri-apps/binary-releases` into the cache; building the `.exe` itself is unaffected.

App Icon: Vector sources live in `design/logo/app-icon.svg` (along with `app-icon-dark.svg`, `mark.svg`, and `design/logo/proposal.html`). After exporting `src-tauri/icons/icon.png` (1024px) and `public/plume-icon.png` (64px), run `npx tauri icon src-tauri/icons/icon.png` to regenerate all platform icons.

## Releases & In-App Auto-Update

Installed clients check `latest.json` from GitHub Releases via the Tauri updater plugin. When a newer version is found, an in-app prompt downloads, verifies the signature, installs silently, and restarts. A silent check runs 8 seconds after launch (staying quiet offline or before any release exists) and can also be triggered manually via **Help → Check for Updates…**.

**One-time setup**:

1. Generate the signing key pair: keep the private key (`C:\Users\<you>\.tauri\plume-updater.key`) strictly secret and never commit it; the public key is configured under `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`.
2. Add GitHub Actions secrets in **Settings → Secrets and variables → Actions**:
   - `TAURI_SIGNING_PRIVATE_KEY`: Full contents of the private key file.
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: Private key password (omit this secret if your key has no password, since GitHub disallows empty secrets).

**Per-release steps**:

1. Bump the version in all three files: `src-tauri/tauri.conf.json`, `package.json`, and `src-tauri/Cargo.toml`.
2. Commit, tag, and push:

   ```bash
   git add -A && git commit -m "release: v0.4.0"
   git tag v0.4.0
   git push && git push origin v0.4.0
   ```

3. `.github/workflows/release.yml` automatically builds the NSIS installer and updater signature artifacts, publishes the GitHub Release, and uploads `latest.json`.

**Optional local signed build**:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE\.tauri\plume-updater.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
npm run dist
```

## Environment Requirements

- Node.js 22+, Rust stable (MSVC toolchain), Visual Studio C++ Build Tools, WebView2 Runtime (Pandoc is optional, for reverse import and Pandoc export presets).
- `.cargo/config.toml` only stores shared network settings; configure any local Cargo registry mirror in user-level `~/.cargo/config.toml`.
- **Workaround when `vcvars64.bat` omits Windows SDK paths** (e.g. `windows.h: No such file or directory`):

  ```powershell
  $sdk = "C:\Program Files (x86)\Windows Kits\10"
  $env:INCLUDE = "$env:INCLUDE;$sdk\Include\10.0.26100.0\ucrt;$sdk\Include\10.0.26100.0\shared;$sdk\Include\10.0.26100.0\um;$sdk\Include\10.0.26100.0\winrt"
  $env:LIB = "$env:LIB;$sdk\Lib\10.0.26100.0\ucrt\x64;$sdk\Lib\10.0.26100.0\um\x64"
  ```

## Export Typography (PDF / Long PNG / HTML)

Export styles are assembled in three layers via `src/editor/export-style.js`:

| Layer | File | Purpose |
|---|---|---|
| Theme | `src/editor/styles/themes/*.css` + user themes / override CSS | Inlined verbatim with `data-theme`, syncing editor palette, static code highlighting, and element presets |
| Base | `src/editor/styles/export/base.css` | Element styles, CJK punctuation/line-breaking rules (`palt`), and pagination rules |
| Template | `src/editor/styles/export/template-{doc,book,paper}.css` | Page proportions & layout: Document (36em sans) / Book (34em serif + first-line indent + h1 page breaks) / Paper (31em justified) |

Switch export templates, automatic heading numbering, PDF page numbers, and custom export presets/hooks under **Menu → File / Theme**. Conventions:

- PDF uses `print` mode: dark built-in or custom themes automatically fall back to `white` for printing, while light custom themes, Long PNG, and HTML preserve the active theme; `/pagebreak` inserts print page breaks.
- `@page` in `@media print` specifies paper size only; margins are controlled by Rust `PrintSettings` (currently A4 with 20mm margins on all sides).
- Body width uses `em` units (`36em` ≈ 36 CJK characters per line) for readable line length on A4.
- Export pages set `window.__plumeExportReady` after `document.fonts.ready` and image decoding complete; Rust polls this flag (8s timeout) before calling `PrintToPdf` / `CapturePreview`. This helper script is injected only for PDF and Long PNG (`readyScript: true`), keeping exported HTML clean.

## Markdown Block Trigger Behavior

Block-level syntax commits only after typing the delimiter on the active line:

| Input | Behavior |
|---|---|
| `-`, `*`, `+`, `1.` | Remains plain text until a **space** is typed to create a list |
| `>` | Remains plain text until a **space** is typed to apply blockquote styling |
| `#` | Remains plain text until a **space** is typed to form a heading |
| `` ```cs `` | Stays inline source until **Enter** creates the fenced code block with closing backticks |

This prevents expressions like `-3` or `#topic` from accidentally turning into lists or headings. Existing lines outside the active cursor still render per CommonMark.

Note: In CommonMark, a single `-` underneath a paragraph forms a Setext H2 underline. Plume suppresses Setext rendering for a bare `-` while actively typing and triggers it from `--` onward. To start a bullet list directly below a paragraph, insert a blank line before `- `.

### Local Image Loading (Tauri Asset Protocol)

WebView2 blocks `file://` subresources, so local images are resolved through Tauri's asset protocol:

- Absolute paths (`C:\...`, UNC): `resolveSrc` in `widgets.js` delegates to `localFileUrl` (`convertFileSrc`) in `studio.js` instead of generating `file:///`.
- Relative paths (`assets/x.png`): Resolved against `docBaseUrl(dir)`, encoding path segments individually while preserving `/` separators.
- Special characters (`?`, `#`, spaces): Properly percent-encoded in `resolveSrc`.

### Blockquote Backspace Behavior

- Deleting all text inside a blockquote hides the bare `>` marker cleanly while keeping the cursor visible at line end.
- Pressing `Backspace` on an empty blockquote line removes the entire line and blockquote formatting cleanly without merging adjacent paragraphs.
- Pressing `Backspace` at the start of blockquote text unwraps one nesting level (`> >` → `>`, top-level `>` → normal paragraph) without losing text.
- Pressing `Backspace` mid-text behaves as normal character deletion.

## Opening Links

Use **Ctrl+Click** (`Cmd+Click` on macOS) inside the editor to open links:
- External URLs: Supports `[text](url)`, `<https://…>`, bare `https://…`, and `www.…` (auto-prefixed with `https://`) via the system browser.
- In-document anchors: `[Heading](#anchor)` jumps to the matching heading.
- Local Markdown files: `[Other Doc](./doc.md)` or `[Section](./doc.md#heading)` opens the target document directly in Plume and scrolls to the anchor; press `Alt+←` to return.
- Works even when the cursor is on the line and Markdown source is expanded.

## File Associations & Launching Files

- The NSIS installer registers `.md` and `.markdown` file associations so double-clicking opens files directly in Plume.
- Cold launch supports passing a file path via CLI (`plume.exe "C:\path\to\doc.md"`).
- When Plume is already running, the single-instance plugin forwards the file path to the existing window (prompting Save / Don't Save / Cancel if there are unsaved changes).
- Portable `plume.exe` does not modify registry associations; use "Open with…" or CLI arguments.

## Differences from the Legacy Electron Version / Known Limitations

- PDF export uses WebView2 `PrintToPdf` (`with_webview` + COM), and Long PNG uses `ExecuteScript` height measurement + `CapturePreview` (capped at 14,000px).
- Custom title bar window controls (Tauri lacks `titleBarOverlay`); window dragging uses `startDragging()` with interactive titlebar controls excluded via `composedPath`.
- Spellchecking relies on the native WebView2 system engine rather than Electron's dictionary downloader.
- Unsaved-changes confirmation uses an in-app three-way dialog (Save / Don't Save / Cancel).
- File drag-and-drop uses Tauri native drag-drop events to retrieve real filesystem paths.
- Local images use Tauri asset protocol with `**` scope for single-user desktop editing.

## Testing & Verification

```bash
npm test                                    # Frontend unit tests (node:test)
npm run build                               # Vite production build check
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests
```

In-page self-tests can be run in dev mode by starting `npm run dev` and opening `http://localhost:1420/?selftest=1`.

## Star History

<a href="https://www.star-history.com/#LeftAndBlue/plume&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=LeftAndBlue/plume&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=LeftAndBlue/plume&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=LeftAndBlue/plume&type=Date" />
  </picture>
</a>

## License

Copyright © 2026 LeftAndBlue. See [LICENSE](LICENSE) for full terms.

**Non-Commercial License**: This project is no longer licensed under MIT and is not free for commercial use.
Personal study, research, and non-profit use are permitted free of charge. Without prior written permission from the copyright holder, **any commercial use is prohibited** (including closed-source integration, bundling into commercial products, commercial SaaS hosting, internal business use within a commercial entity, or resale).
For commercial licensing inquiries, please contact the author.

Third-party libraries (Tauri, CodeMirror, Lezer, KaTeX, Mermaid, Vue, Lucide, etc.) remain under their respective original licenses.
