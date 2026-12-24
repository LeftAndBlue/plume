<div align="center">

<img src="docs/screenshots/cover.jpg" alt="Plume 封面图" width="100%" />

# Plume

**轻量、原生的 Windows Typora 式所见即所得 Markdown 编辑器**

基于 **Tauri 2 + Rust + Vue 3 + Pinia + TailwindCSS + Lucide + CodeMirror 6** 构建

[![CI](https://img.shields.io/github/actions/workflow/status/LeftAndBlue/plume/ci.yml?branch=main&logo=github&label=CI)](https://github.com/LeftAndBlue/plume/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/LeftAndBlue/plume?label=release&color=e6672b)](https://github.com/LeftAndBlue/plume/releases)
[![source](https://img.shields.io/github/package-json/v/LeftAndBlue/plume?label=source&color=4c5fd5)](https://github.com/LeftAndBlue/plume/blob/main/package.json)
[![platform](https://img.shields.io/badge/platform-Windows%20x64-0078d4)](https://github.com/LeftAndBlue/plume/releases)
[![license](https://img.shields.io/badge/license-Non--Commercial-2ea44f)](LICENSE)

**简体中文** · [English](README.en.md) &nbsp;|&nbsp; [下载最新版本](https://github.com/LeftAndBlue/plume/releases) · [功能亮点](#功能亮点与界面预览) · [使用指南](USAGE.md) · [更新日志](CHANGELOG.md) · [开发](#开发) · [Star History](#star-history) · [许可证](#许可证)

</div>

---

Plume 仅面向 Windows（WebView2），由原 Electron 版「墨行 Markline」重构而来。它保留了单栏即写即预览的流畅写作体验，同时依托 Rust 原生能力实现轻量安装包、极速启动与多格式高保真导出。

## 功能亮点与界面预览

![Plume 界面展示](docs/screenshots/showcase.png)

### 1. 所见即所得写作与完整 Markdown 生态

![Plume 浅色工作台主界面](docs/screenshots/overview-light.png)

- **即时渲染编辑**：光标离开即渲染、移入即展开源码，并支持源码模式（`Ctrl+/`）随时切换。
- **丰富扩展语法**：覆盖 118+ 编程语言代码高亮、Mermaid 流程图/时序图、KaTeX 数学公式、GitHub 风格 Callout 提示框、任务清单、YAML Front Matter、目录 `[TOC]` 与 Emoji 补全。
- **标题自动编号**：支持为章节标题自动生成多级编号（兼容长文档虚拟滚动不重置），并在导出 HTML / PDF / 微信公众号时保持一致。
- **工作区与多标签管理**：文件树支持按名称/修改时间排序、筛选、悬停自动展开与拖拽整理；顶部标签页支持拖拽重排与右键置顶。

### 2. 富文本粘贴、悬浮查找替换与可视化表格

![Plume 悬浮查找替换与表格编辑](docs/screenshots/search-and-table.png)

- **富文本粘贴自动转 Markdown**：从网页、飞书、Word、Notion 复制内容后直接 `Ctrl+V`，自动转换为整洁的 Markdown 语法（`Ctrl+Shift+V` 可粘贴为纯文本）。
- **悬浮查找与替换**：`Ctrl+F` / `Ctrl+H` 在右上角弹出毛玻璃浮动卡片，实时显示匹配计数，支持大小写敏感、整词与正则匹配，并支持 `Ctrl+Shift+F` 跨文件搜索替换。
- **所见即所得表格**：`Ctrl+Shift+T` 可视化框选行列，支持单元格内直接编辑、对齐方式切换、右键增删行列以及列宽拖拽，且避免左侧选区误触退回源码。
- **锚点与本地文档互链**：输入 `](#` 自动联想本文标题锚点，输入 `[[` 或 `](./` 联想工作区内其他 `.md` 文档，`Ctrl+点击` 直达，支持 `Alt+←` 返回。

### 3. 图片快捷操作、图床与孤儿图片清理

![Plume 图片悬浮工具条与折叠详情块](docs/screenshots/image-toolbar.png)

- **图片悬浮快捷工具条**：悬停块级图片即可一键切换左/中/右对齐、`50% / 75% / 100%` 缩放、灯箱大图预览、源码编辑与删除，也支持拖拽角标自由调宽。
- **本地与图床管理**：支持剪贴板粘贴/拖入图片自动落盘、图床上传（PicGo / 自定义等）与**未引用本地图片扫描清理**（交叉比对整个工作区后将孤儿图片安全移入系统回收站）。
- **折叠详情与双向脚注**：原生渲染 `<details>` 折叠块并防止滚动跳动；脚注卡片提供 `↩ 返回` 按钮，一键跳回正文引用位置。

### 4. 14 套内置主题、排版微调与多格式导出

![Plume 主题与排版配置菜单](docs/screenshots/menu-theme.png)

- **黑曜石侧栏功能菜单**：按 `F10`（或 `Alt+F/V/I/T/H`）呼出，集中管理文件、视图、图床、主题与帮助，支持键盘上下/回车快速操作。
- **14 套内置主题与精细排版**：内置 8 套浅色 + 6 套深色主题（White、Sepia、Vue、Night、GitHub、Newsprint、Pixyll、Gothic、Lapis、Orange Heart、Solarized、Drake、Nord、One Dark），支持自定义用户主题 CSS，以及排版预设、字体、字号、版心宽度、行距与段间距实时调节。
- **多格式一键导出**：支持导出 **PDF**、**PNG 长图**、**自包含 HTML**（内嵌图片与 KaTeX 字体）、**DOCX**、**LaTeX**、**EPUB** 以及**微信公众号富文本**，内置文档 / 书籍 / 论文三套导出排版模板。

### 5. 深色模式、阅读模式与毛玻璃专注模式

![Plume 深色主题与纵向毛玻璃专注模式](docs/screenshots/focus-dark.png)

- **纵向毛玻璃专注模式（`F8`）**：当前段落保持清晰锐利，上下区域自然渐隐虚化，减少视觉干扰。
- **打字机模式（`F9`）与阅读模式**：支持居中锁定当前输入行、一键切换只读阅读模式，配合右侧迷你大纲刻度尺快速浏览长文。
- **运行诊断日志**：遇到异常自动落盘至本地日志文件，可在菜单中一键打开日志目录便于排错。

> 完整的语法示例、斜杠命令与全部快捷键列表请参阅 [USAGE.md（Plume 使用指南）](USAGE.md)。

---

## 架构分层

```
src/                        前端（Vite + Vue 3）
├─ platform/studio.js       Tauri 平台适配层：保持原 window.studio API 表面，
│                           所有系统能力经 invoke 落到 Rust；本地资源走 asset protocol
├─ stores/shell.js          Pinia 外壳状态（文档/侧栏/标签/大纲/提示）
├─ components/              Vue 外壳：TitleBar（自绘三键）、Sidebar、FileTree、
│                           OutlinePanel、DocumentTabs、StatusBar
├─ editor/
│  ├─ runtime.js            编辑器运行时：命令表、文档/导出/图片、菜单页等命令式弹层
│  ├─ live-preview.js …     CM6 编辑器内核（所见即所得装饰、折叠块、表格、图片等）
│  ├─ html-to-markdown.js   富文本剪贴板 HTML → Markdown 转换器
│  ├─ search-panel.js       右上角悬浮毛玻璃查找/替换面板
│  ├─ link-complete.js      标题锚点与工作区本地文档互链补全
│  ├─ image-cleanup.js      工作区未引用本地图片扫描与清理弹窗
│  ├─ logger.js             前端全局异常捕获与本地日志落盘桥接
│  ├─ export-style.js       导出样式装配：主题 CSS 变量 + 公共层 + 版式模板
│  └─ styles/               编辑器与外壳主题：CSS 变量 + 14 套内置主题 + data-theme 切换；
│                           导出排版在 styles/export/（公共层 + doc/book/paper 三套模板）
└─ App.vue / main.js        组合根；启动顺序：installPlatform → Pinia → mount → initRuntime

src-tauri/                  Rust 系统服务层
├─ src/fs_ops.rs            文档读写（原子保存）、目录列举、跨文件搜索、文件树操作
├─ src/watch.rs             notify 目录监听：doc-external-change / fs-changed（去抖）
├─ src/images.rs            图片落盘 / 归集 / 移动 / 未引用扫描 / 回收站清理
├─ src/exports.rs           HTML 自包含（内嵌图片 + KaTeX 字体）、DOCX/LaTeX/EPUB
├─ src/webview_print.rs     Windows 打印链路：隐藏 WebView2 → PrintToPdf / CapturePreview
├─ src/logger.rs            按日滚动的本地日志文件写入与目录打开
└─ src/lib.rs               commands、export:// 协议、窗口与系统对话框
```

关键纪律：**CodeMirror 的 EditorState 不进 Pinia**。文档标签的编辑器状态由运行时以原始引用持有，Pinia 里只放路径、置顶状态等元数据，避免响应式包装拖垮编辑器。

样式分工：Tailwind 提供外壳组件的布局/间距工具类（关闭 preflight），编辑器与外壳主题视觉由 CSS 变量 + 主题文件驱动（14 套内置主题 + 用户主题目录）。图标统一 Lucide（`lucide-vue-next`）。

## 开发

```bash
npm install
npm run dev:app        # = tauri dev（先起 Vite，再编译 Rust 并打开窗口）
```

也可以直接双击项目根目录的 `dev.bat`（内置 vcvars 初始化 + cargo PATH）。

纯前端调试：`npm run dev`（浏览器打开 `http://localhost:1420`，桌面能力自动降级）。

## 以 exe 应用形式运行

**直接双击运行（推荐）**：release 构建会把前端 `dist/` 内嵌进 exe，无需启动任何开发服务器。

```bash
npm run tauri build    # 或 npm run dist（只打 NSIS）
```

产物：
- 绿色单文件：`src-tauri/target/release/plume.exe`，双击即用。
- NSIS 安装包：`src-tauri/target/release/bundle/nsis/Plume_<版本>_x64-setup.exe`，按当前用户安装，安装后可从开始菜单 / 桌面快捷方式启动。

**注意**：`src-tauri/target/debug/plume.exe` 是开发构建，页面地址指向 `http://localhost:1420`，单独双击会显示「localhost 拒绝连接」。调试构建必须配合 `npm run dev`（或直接用 `npm run dev:app` 一条命令）才能显示界面。

构建本机需先初始化 MSVC 环境（`vcvars64.bat`）再执行上述 npm 命令。

## 打包（Windows / NSIS）

```bash
npm run dist           # vite build + tauri build --bundles nsis
```

或双击项目根目录的 `build.bat`。产物在 `src-tauri/target/release/bundle/nsis/`，可直接分发的单文件是 `src-tauri/target/release/plume.exe`（前端已内嵌）。

首次打包时 tauri CLI 会从 GitHub 下载 NSIS 3.13 到本地缓存（`%LOCALAPPDATA%\tauri`）。网络不通会报 `failed to bundle project: timeout: global`——此时先挂代理再重试，或手动下载 `nsis-3.13.zip`（`tauri-apps/binary-releases`）后重试；exe 本身不受影响。

图标：矢量源文件为 `design/logo/app-icon.svg`（**墨锋流金**）——宣纸瓷白圆角方章之上，以五笔宽厚焦墨与墨青流线弧面勾勒飞羽与斜切笔锋，内弧点染一笔古铜暗金，负空间自然流露飞白与首字母 **P** 意象。同目录另有 `app-icon-dark.svg`（曜石深底版）、`mark.svg`（透明底标记）与 `design/logo/proposal.html`（完整品牌规范预览）。导出 `src-tauri/icons/icon.png`（1024px）与网页 favicon `public/plume-icon.png`（64px）后，执行 `npx tauri icon src-tauri/icons/icon.png` 可重新生成全套平台图标。

## 发布更新（应用内自动更新）

已安装的客户端通过 Tauri updater 插件检查 GitHub Releases 上的 `latest.json`，发现新版本后弹面板提示，下载并校验签名后静默安装、重启生效。启动 8 秒后静默检查一次（离线或尚未发版时不打扰），也可从「帮助 → 检查更新…」手动触发。

**一次性配置**（只需做一次）：

1. 签名密钥已生成：私钥 `C:\Users\<你>\.tauri\plume-updater.key`（**绝密，勿提交、勿外传；丢失后无法再向已安装用户推送更新**），公钥已写入 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`。当前私钥密码为空；如需加密码，重新生成密钥对并同步更新公钥与下面的 Secret。
2. 在 GitHub 仓库 **Settings → Secrets and variables → Actions** 添加 Secret：
   - `TAURI_SIGNING_PRIVATE_KEY`：私钥文件的**完整内容**（用记事本打开 key 文件复制）。
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：私钥密码。**GitHub 不允许空值 Secret：当前密钥无密码，直接不创建这一项即可**（工作流取到空串，等价于无密码）。若日后重新生成带密码的密钥对，再创建它并填入密码。

**每次发版**：

1. 同步改三处版本号：`src-tauri/tauri.conf.json`、`package.json`、`src-tauri/Cargo.toml`（updater 以 `tauri.conf.json` 的 `version` 为准，必须大于用户已装版本）。
2. 提交并打标签推送：

   ```bash
   git add -A && git commit -m "release: v0.4.0"
   git tag v0.4.0
   git push && git push origin v0.4.0
   ```

3. `.github/workflows/release.yml` 自动构建 NSIS 安装包与 updater 签名产物，创建 Release 并上传 `latest.json`。已安装用户随即可在应用内收到更新。

**本地验证签名打包**（可选）：

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE\.tauri\plume-updater.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
npm run dist
```

产物除安装包外还有同名的 `Plume_<版本>_x64-setup.exe.sig`（updater 签名，`latest.json` 里引用的是安装包本体 + 该签名内容）。

## 环境依赖

- Node 22+、Rust stable（MSVC toolchain）、Visual Studio C++ 生成工具、WebView2 Runtime。
- 本机 crates 走 rsproxy 镜像（`.cargo/config.toml`）。
- **vcvars 不挂 Windows SDK 时的补救**：本机 `vcvars64.bat` 之后 `INCLUDE` 里可能只有 MSVC 头（编译 C/C++ 依赖时报 `windows.h: No such file or directory`）。手工补上：

  ```powershell
  $sdk = "C:\Program Files (x86)\Windows Kits\10"
  $env:INCLUDE = "$env:INCLUDE;$sdk\Include\10.0.26100.0\ucrt;$sdk\Include\10.0.26100.0\shared;$sdk\Include\10.0.26100.0\um;$sdk\Include\10.0.26100.0\winrt"
  $env:LIB = "$env:LIB;$sdk\Lib\10.0.26100.0\ucrt\x64;$sdk\Lib\10.0.26100.0\um\x64"
  ```

## 导出排版（PDF / 长图 / HTML）

导出样式分三层装配，入口是 `src/editor/export-style.js`：

| 层 | 文件 | 作用 |
|---|---|---|
| 主题 | `src/editor/styles/themes/*.css` | 原样内联，导出页带 `data-theme`，配色与字体和编辑器一致 |
| 公共层 | `src/editor/styles/export/base.css` | 元素样式、中文排版（`palt` 标点挤压、严格避头尾）与分页规则 |
| 模板 | `src/editor/styles/export/template-{doc,book,paper}.css` | 尺寸与版式：文档 36em 无衬线 / 书籍 34em 衬线 + 首行缩进 + h1 另起页 / 论文 31em 两端对齐 |

在「菜单 → 文件 / 主题」中可切换导出模板与标题自动编号开关。屏幕与纸张尺寸用 `@media screen` / `@media print` 分别声明，模板文件排在公共层之后，靠层叠压住默认值（顺序不能反）。

约定：

- PDF 走 `print` 模式：`night` / `gothic` 等深色主题自动换成 `white` 配色（纸上印黑底没有意义）；长图与 HTML 保留原主题。
- `@media print` 里的 `@page` 只声明纸张大小，四边边距由 Rust 的 `PrintSettings` 决定（WebView2 不采纳 CSS 边距），当前 A4 + 四边 20mm。
- 正文宽度一律用 `em`（36em ≈ 一行 36 个汉字）。原来的 `max-width:760px` 在 A4 + 0.4in 边距下等于没生效，会按纸宽铺满到 46 字一行。
- 导出页在 `document.fonts.ready` 与图片解码完成后置 `window.__plumeExportReady`，Rust 侧轮询该标记（8 秒兜底）后才 `PrintToPdf` / `CapturePreview`。只有 PDF 与长图会带上这段脚本，交给用户的 HTML 交付物保持纯净（`readyScript: true` 才注入）。

## Markdown 标记的触发时机

块级标记不是「敲出来就立刻套样式」，而是提交后才生效（只约束正在输入的那一行）：

| 输入 | 行为 |
|---|---|
| `-`、`*`、`+`、`1.` | 先显示原字符，**补一个空格**才变成列表 |
| `>` | 先显示原字符，**补一个空格**才套用引用样式 |
| `#` | 先显示原字符，**补一个空格**才变成标题 |
| `` ```cs `` | 行内保持源码，**按回车**才生成代码块并补出结尾围栏 |

这样写「-3」「#话题」这类内容时不会被误判成列表或标题。已有文档里的裸标记行（光标不在该行）仍按 CommonMark 原样渲染。

补充：CommonMark 里段落下方的 `-` 哪怕只有一个字符也构成 **Setext 下划线**（二级标题），所以在正文下一行敲 `-` 会让上一行突然变成标题。现在同样受上面的门槛约束：正在输入的裸 `-` 不触发标题样式，`--` 及以上才按 Setext 标题渲染。注意 `-` 加空格紧跟在段落后时，CommonMark 仍优先判为 Setext 下划线而不是列表；想在段落后开始列表，请先空一行再输入 `- `。

### 本地图片加载（Tauri asset protocol）

WebView2 **不允许页面加载 `file://` 子资源**，所以本地图片必须走 asset protocol：

- 绝对路径（`C:\...`、UNC）：`widgets.js` 的 `resolveSrc` 通过 `setLocalUrlConverter` 交给 `studio.js` 的 `localFileUrl`（`convertFileSrc`），不再生成 `file:///`。浏览器 dev / 自检环境仍用 `file://`，行为不变。
- 相对路径（`assets/x.png`）：文档基址由 `docBaseUrl(dir)` 给出。不能直接 `convertFileSrc(dir + '/')`——它会把分隔符也编码成 `%2F`，导致 `new URL(relative, base)` 拼成根目录而加载失败；现在按路径段分别编码并保留 `/`，相对解析正确。
- 空格等字符：`resolveSrc` 先编码 `?`/`#`，文件名空格用 `%20` 即可。

### 引用行的 Backspace

- 引用行正文删空后，行内不会再留下一个光秃秃的 `>`（空内容时标记收起，光标仍在行尾可见）；
- 在空引用行按 Backspace：**整行一次删掉**，引用样式随之消失。后面还有内容时只移除这一行，不会把前后两行正文并成一行；已经是最后一行时退掉上一行的换行，光标回到上一行末尾；
- 光标贴在引用正文开头时按 Backspace：退一级引用，嵌套引用（`> >`）只退最内一层，顶层引用退回普通段落，正文不动；
- 光标在正文中间时不拦截，按普通字符删除。

## 链接打开

编辑区内 **Ctrl（macOS 为 Cmd）+ 鼠标左键** 可直接打开链接：
- 外部网址：支持 `[文字](地址)`、`<https://…>`、裸写 `https://…` 与 `www.…`（自动补 `https://`），由系统默认浏览器打开。
- 页内锚点：`[标题](#锚点)` 跳转到当前文档对应标题。
- 本地文档：`[另一篇](./doc.md)` 或 `[某章节](./doc.md#节标题)` 直接在编辑器中打开目标 Markdown 文件并定位到锚点，按 `Alt+←` 可返回原文档。
- 光标所在行展开成 Markdown 源码时，Ctrl+点击同样有效（按语法树取地址）；打开失败会在编辑器内提示。

## 文件关联与打开方式

- 安装包（NSIS）会注册 `.md` / `.markdown` 文件关联，安装后**双击文档**即可用 Plume 打开；也可以右键文档选择「打开方式 → Plume」。
- 冷启动时，命令行传入的文档路径会在启动后自动打开（`plume.exe "C:\path\to\doc.md"`）。
- 应用**已运行**时再次打开文档，不会新开窗口：单实例插件把路径转发给已运行的实例，在同一窗口中打开（有未保存修改时先走三态询问）。
- 免安装版 `plume.exe` 不带注册表关联，可手动通过「打开方式」选择该 exe，或用上面的命令行方式打开。

## 与原 Electron 版的差异 / 已知限制

- PDF 导出用 WebView2 `PrintToPdf`（`with_webview` + COM），PNG 长图用 `ExecuteScript` 量高 + `CapturePreview`（上限 14000px），不再依赖 Electron 打印管线。
- 自绘窗口三键（Tauri 无 `titleBarOverlay`）；外壳背景色由前端 CSS 变量负责。拖动由 `startDragging()` 实现（WebView2 不认 `-webkit-app-region`）：标题栏空白与文件名区域可拖，三键、汉堡菜单、菜单栏经 `composedPath` 明确排除。
- 拼写检查使用 WebView2 系统引擎，没有 Electron 的词典下载链路。
- 未保存询问是应用内三态面板（保存 / 不保存 / 取消），系统对话框无法区分后两者。
- 文件拖入走 Tauri 原生 drag-drop 事件拿真实路径（HTML5 drop 被宿主接管）。
- 本地图片经 asset protocol（scope `**`，与 Electron 的 `file://` 直读等价，适合单机编辑器）。

## 测试与验证

```bash
npm test                                    # 前端单元测试（node:test）
npm run build                               # Vite 生产构建校验
cargo test --manifest-path src-tauri/Cargo.toml   # Rust 侧单元测试
```

页面内置自检可在开发模式下运行：`npm run dev` 后访问 `http://localhost:1420/?selftest=1`。

## Star History

<a href="https://www.star-history.com/#LeftAndBlue/plume&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=LeftAndBlue/plume&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=LeftAndBlue/plume&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=LeftAndBlue/plume&type=Date" />
  </picture>
</a>

## 许可证

Copyright © 2026 LeftAndBlue，全文见 [LICENSE](LICENSE)。

**非商业使用许可**：本项目已取消免费商用开源协议，不再采用 MIT 许可证。
个人学习、研究与非营利性使用可免费使用；未经版权方事先书面授权，**禁止用于任何商业用途**
（包括但不限于闭源集成、打包进商业产品、作为 SaaS 对外提供服务、企业内部商业使用或转售）。
如需商业使用，请联系作者另行获取商业授权。

第三方组件（Tauri、CodeMirror、Lezer、KaTeX、Mermaid、Vue、Lucide 等）各自保留原许可证，
使用时请一并遵守其条款。
