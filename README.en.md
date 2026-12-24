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

- **Instant Live Preview**: Renders automatically when the cursor leaves a block and reveals source syntax on focus, with instant source-mode toggling (`Ctrl+/`).
- **Rich Extended Syntax**: Syntax highlighting for 118+ programming languages, Mermaid flowcharts/sequence diagrams, KaTeX math formulas, GitHub-style Callouts, task lists, YAML Front Matter, table of contents `[TOC]`, and Emoji autocomplete.
- **Automatic Heading Numbering**: Generates multi-level section numbers (persisting accurately across virtual scrolling in long documents) and keeps numbering consistent when exporting to HTML, PDF, or WeChat Official Account rich text.
- **Workspace & Multi-Tab Management**: File tree supports sorting by name or modified time, filtering, hover auto-expand, and drag-and-drop organization; document tabs support drag reordering and right-click pinning.

### 2. Rich-Text Paste, Floating Find & Replace, Visual Tables

![Plume Floating Search & Table Editing](docs/screenshots/search-and-table.png)

- **Smart Rich-Text Paste to Markdown**: Copy from web pages, Feishu/Lark, Word, or Notion and press `Ctrl+V` to automatically convert into clean Markdown (`Ctrl+Shift+V` pastes plain text).
- **Floating Find & Replace**: `Ctrl+F` / `Ctrl+H` opens a frosted-glass floating card in the top-right corner with live match counts, case sensitivity, whole-word, and regex options, plus `Ctrl+Shift+F` cross-file search and replace.
- **WYSIWYG Tables**: `Ctrl+Shift+T` opens a visual row/column grid picker with inline cell editing, alignment switching, right-click row/column insertion & deletion, draggable column widths, and protection against accidental source-mode fallback when selecting near the left edge.
- **Anchor & Local Document Cross-Linking**: Type `](#` for in-document heading anchor completion, or `[[` / `](./` for workspace `.md` file completion; `Ctrl+Click` to jump directly and `Alt+←` to navigate back.

### 3. Quick Image Toolbar, Image Hosting & Orphan Cleanup

![Plume Image Toolbar & Collapsible Details](docs/screenshots/image-toolbar.png)

- **Floating Image Quick Toolbar**: Hover over any block image to switch left/center/right alignment, resize to `50% / 75% / 100%`, open lightbox preview, edit raw Markdown, delete, or drag corner handles to resize freely.
- **Local & Image Host Management**: Supports clipboard paste and drag-and-drop local saving, image host uploads (PicGo / custom endpoints), and **unreferenced local image cleanup** (cross-checks the entire workspace and safely moves orphan images to the system Recycle Bin).
- **Collapsible Details & Bidirectional Footnotes**: Natively renders `<details>` blocks without scroll jumping; footnote cards provide a `↩ Back` button to return straight to the inline reference.

### 4. 14 Built-in Themes, Typography Controls & Multi-Format Export

![Plume Theme & Typography Menu](docs/screenshots/menu-theme.png)

- **Obsidian-Style Command Sidebar**: Press `F10` (or `Alt+F/V/I/T/H`) to manage files, views, image hosts, themes, and help centrally with full keyboard navigation.
- **14 Built-in Themes & Fine Typography**: Includes 8 light + 6 dark themes (White, Sepia, Vue, Night, GitHub, Newsprint, Pixyll, Gothic, Lapis, Orange Heart, Solarized, Drake, Nord, One Dark), custom user CSS themes, and live controls for presets, fonts, font size, content width, line height, and paragraph spacing.
- **One-Click Multi-Format Export**: Export to **PDF**, **Long PNG**, **Self-Contained HTML** (embedded images & KaTeX fonts), **DOCX**, **LaTeX**, **EPUB**, and **WeChat Official Account rich text**, with three built-in export layouts: Document, Book, and Paper.

### 5. Dark Mode, Reading Mode & Frosted Focus Mode

![Plume Dark Theme & Frosted Focus Mode](docs/screenshots/focus-dark.png)

- **Vertical Frosted Focus Mode (`F8`)**: Keeps the active paragraph crisp while gently blurring surrounding content to minimize distractions.
- **Typewriter Mode (`F9`) & Reading Mode**: Locks the active line to the vertical center, switches cleanly to read-only mode, and pairs with a mini outline ruler on the right for navigating long documents.
- **Diagnostic Logs**: Automatically records runtime anomalies to daily rotating local log files, with one-click log directory access from the menu.

> For full syntax examples, slash commands, and the complete shortcut reference, see [USAGE.md](USAGE.md) (in Chinese).

---

## Architecture

```
src/                        Frontend (Vite + Vue 3)
├─ platform/studio.js       Tauri platform adapter preserving window.studio API surface;
│                           bridges system capabilities via invoke and serves local files via asset protocol
├─ stores/shell.js          Pinia shell state (documents / sidebar / tabs / outline / toasts)
├─ components/              Vue shell: TitleBar (custom window controls), Sidebar, FileTree,
│                           OutlinePanel, DocumentTabs, StatusBar
├─ editor/
│  ├─ runtime.js            Editor runtime: command registry, doc/export/image workflows, imperative overlays
│  ├─ live-preview.js …     CM6 editor core (WYSIWYG decorations, details blocks, tables, images, etc.)
│  ├─ html-to-markdown.js   Rich-text clipboard HTML → Markdown converter
│  ├─ search-panel.js       Top-right floating frosted-glass find/replace panel
│  ├─ link-complete.js      Heading anchor & local workspace document autocomplete
│  ├─ image-cleanup.js      Workspace unreferenced local image scanner & cleanup dialog
│  ├─ logger.js             Global frontend error capture & local log bridge
│  ├─ export-style.js       Export style assembly: theme CSS vars + base layer + layout templates
│  └─ styles/               Editor & shell themes: CSS vars + 14 built-in themes + data-theme switching;
│                           export styles in styles/export/ (base + doc/book/paper templates)
└─ App.vue / main.js        Composition root; boot order: installPlatform → Pinia → mount → initRuntime

src-tauri/                  Rust System Service Layer
├─ src/fs_ops.rs            Atomic file read/write, directory listing, cross-file search, file tree ops
├─ src/watch.rs             notify directory watcher: doc-external-change / fs-changed (debounced)
├─ src/images.rs            Image saving / collection / moving / orphan scanning / Recycle Bin cleanup
├─ src/exports.rs           Self-contained HTML (embedded images + KaTeX fonts), DOCX/LaTeX/EPUB
├─ src/webview_print.rs     Windows print pipeline: hidden WebView2 → PrintToPdf / CapturePreview
├─ src/logger.rs            Daily-rotating local log writer & folder opener
└─ src/lib.rs               Tauri commands, export:// protocol, window & system dialogs
```

Key invariant: **CodeMirror `EditorState` never enters Pinia**. Per-tab editor states are held as raw references inside the runtime, while Pinia only stores lightweight metadata (paths, pinned flags, etc.) to avoid Vue reactivity overhead.

Styling split: Tailwind CSS handles shell layout and spacing utilities (`preflight` disabled), while editor and shell visuals are driven by CSS variables and theme stylesheets (14 built-in themes + user theme folder). Icons are unified on Lucide (`lucide-vue-next`).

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

- Node.js 22+, Rust stable (MSVC toolchain), Visual Studio C++ Build Tools, WebView2 Runtime.
- Local Cargo mirror settings live in `.cargo/config.toml`.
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
| Theme | `src/editor/styles/themes/*.css` | Inlined verbatim with `data-theme`, matching editor palette and typography |
| Base | `src/editor/styles/export/base.css` | Element styles, CJK punctuation/line-breaking rules (`palt`), and pagination rules |
| Template | `src/editor/styles/export/template-{doc,book,paper}.css` | Page proportions & layout: Document (36em sans) / Book (34em serif + first-line indent + h1 page breaks) / Paper (31em justified) |

Switch export templates and automatic heading numbering under **Menu → File / Theme**. Conventions:

- PDF uses `print` mode: dark themes such as `night` or `gothic` automatically fall back to `white` for printing; Long PNG and HTML preserve the active theme.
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
