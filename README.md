# mobi-reader

<a id="zh"></a>
[中文](#zh) | [English](#en)

一台悬浮在桌面上的 Kindle PaperWhite 质感 MOBI 电子书阅读器：透明画布上放着一台可拖动、可调大小的"设备"，打开书就能读，读完自动帮你记住位置。

## 特性

- **中英双语界面**：自动跟随系统语言，也可在设置中手动切换
- **书架续读**：我的图书馆管理本地书籍，点卡片开书并恢复到上次读到的位置
- **双阅读模式**：分页（Kindle 式）⇄ 连续滚动，一键切换且保持阅读位置
- **三种主题**：暖纸色 / E-Ink 灰阶 / 夜间，循环切换
- **显示调节**：字号、字重、宋/楷/黑字体、背光灯亮度，随手调
- **目录导航**：TOC 抽屉快速跳转章节
- **Zen 全屏**：F11 一键铺满屏幕并隐藏任务栏
- **多种开书方式**：按钮 / 拖拽 / 命令行参数

## 获取免安装版

前往 [GitHub Releases](https://github.com/yuc8939/mobi-reader/releases/latest) 下载对应系统的文件：

- **Windows**：下载 `.exe` 文件并直接运行，无需安装。
- **macOS**：下载 `.dmg` 文件（通用二进制），打开后把应用拖入「应用程序」。应用目前未签名或公证，macOS 可能会显示安全提示。

## 开始使用

需要 **Node.js 22 LTS 或更高版本**（Windows / macOS 均可）。

三步获取运行（在终端中依次执行）：

```sh
git clone https://github.com/yuc8939/mobi-reader.git
cd mobi-reader
npm install
npm start
```

> Windows 用户：如果 PowerShell 提示"无法加载文件 …npm.ps1，因为在此系统上禁止运行脚本"，请改用 cmd 打开本目录再执行上述命令，或先调整执行策略（如 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`）。

也可以在启动时直接打开一本书：

```sh
npm start -- <书籍文件>
```

## 打开书籍

支持格式：**`.mobi` / `.azw` / `.azw3` / `.prc`**（扩展名不区分大小写），共四种方式：

1. **书架按钮**：在「我的图书馆」中点击「＋ 打开书籍」，选择本地文件。
2. **拖拽**：把书直接拖进窗口即可打开。
3. **命令行参数**：如上面的 `npm start -- <书籍文件>`，应用启动后自动打开该书。
4. **批量导入**：点击「打开目录」选择一个文件夹，将其顶层所有支持格式的书籍一次加入书架（已在书架上的不会重复）。

## 阅读操作

### 鼠标点按与滚轮

- **上 1/3 区域**：唤出顶栏（约 5 秒无操作后自动隐藏）
- **下 2/3 区域**：左半 = 上一页，右半 = 下一页
- **滚轮**：翻页
- 正在选中文本时不触发点按翻页

### 键盘快捷键

| 按键 | 作用 |
| --- | --- |
| `F11` | Zen 全屏切换（铺满屏幕 + 隐藏任务栏），任何视图可用 |
| `Esc` | 面板开着 → 先关面板；无面板且非 Zen → 执行「按下 Esc 时」设置：默认**最小化到托盘**（左键托盘图标恢复窗口），可选**退出程序** / 🍜 **盖泡面**；Zen 态下 Esc = 退出程序 |
| `Enter` | 没开书时弹出「打开书籍」对话框；焦点在某张书架卡片上时，`Enter`/空格直接打开该书 |
| `→` / `PgDn` / `空格` / `Enter` | 下一页（有书打开时） |
| `←` / `PgUp` / `Backspace` | 上一页（有书打开时） |
| `Home` / `End` | 跳到第一章顶部 / 末章底部（有书打开时） |
| `M` / `m` | 分页 ⇄ 滚动模式切换，保持阅读位置 |
| `T` / `t` | 目录抽屉开关 |

### 顶栏与面板

正文页顶栏从左到右依次为：☰ 目录、书名 + 页码、分页/滚动切换、字体（宋）、Aa 字号、主题、✦ 背光灯、⚙ 设置、「我的图书馆」图标。所有调节项都会自动保存，下次启动照旧：

- **字号**：14 档滑条，默认第 5 档 = 100%
- **字重**：5 档滑条
- **字体**：宋 / 楷 / 黑三种循环切换
- **背光灯**：0–100%，步进 5，默认 80%
- **主题**：暖纸色 / E-Ink 灰阶 / 夜间三选
- **设置**：⚙ 打开设置面板——「按下 Esc 时」三个横排选项：**退出程序** / **最小化到托盘**（默认）/ 🍜 **盖泡面**；另有界面语言切换。你的选择会被记住，重启后依然有效。

### 设备画布与 Zen

- 平时屏幕上只有一台"设备"：拖动它的边框可以移动位置，右下角手柄可缩放阅读区大小；点击设备以外的空白处会穿透到桌面。
- `F11` 进入 Zen 模式：书页铺满整个屏幕并隐藏任务栏，再按一次退出。

## 书架管理（我的图书馆）

- **开书续读**：点卡片打开书籍，自动恢复到上次阅读位置
- **✕ 移除**：从书架移除该书记录（有确认提示），**不会删除磁盘上的原文件**
- **右键菜单**：「另存为…」「打开所在目录」，均针对原始文件
- 书架顶部可按书名 / 作者实时搜索
- 书架头部四个控件：主题、背光灯、「＋ 打开书籍」、「打开目录」

## 🍜 彩蛋：Kindle 盖泡面

把设置「按下 Esc 时」选成 **盖泡面**，然后在没有面板打开的状态下按一次 `Esc`——设备会缩小着飞到右下角，"盖住一碗冒热气的泡面"。

- **恢复显示**（三选一）：再按一次 `Esc` / 直接点击角落里的设备 / 右键设备菜单选「恢复显示」。恢复后设备精确还原到之前的位置与大小。
- **退出程序**：本选项下，500ms 内连按两次 `Esc` = 退出程序（窗口没有标题栏，这是纯键盘的退出入口）。

## 数据存放位置

应用数据存放在：

- **Windows**：`%APPDATA%\mobi-reader\mobi-reader\`
- **macOS**：`~/Library/Application Support/mobi-reader/mobi-reader/`

```
├── library.json   # 书架记录（含续读进度）
├── covers/        # 封面缓存
└── res/           # 书籍资源提取产物
```

删除该目录即可重置书架与全部缓存，**不会动你磁盘上的原书籍文件**。

## 开发与构建

```sh
npm test        # 运行测试套件
npm run dist    # 用 electron-builder 打包到 dist/（Windows portable / macOS dmg）
```

推送 `v*` 标签会触发 GitHub Actions 自动构建双平台安装包并发布 Release。

---

<a id="en"></a>
[中文](#zh) | [English](#en)

A Kindle PaperWhite–flavored MOBI ebook reader that floats on your desktop: a draggable, resizable "device" sits on a transparent canvas — open a book, read, and it remembers your place automatically.

## Features

- **Bilingual interface**: English / Chinese, follows your OS language by default and can be switched in Settings
- **Library with resume**: "My Library" manages local books; click a card to open and jump back to your last position
- **Two reading modes**: paged (Kindle style) ⇄ continuous scroll, switch anytime without losing your place
- **Three themes**: warm paper / E-Ink grayscale / night
- **Display tuning**: font size, weight, Song / Kai / Hei typefaces, backlight brightness — all adjustable on the fly
- **Table of contents**: a TOC drawer for quick chapter jumps
- **Zen fullscreen**: `F11` fills the screen and hides the taskbar
- **Multiple ways to open books**: button / drag & drop / command-line argument

## Download (portable build)

Grab the file for your platform from [GitHub Releases](https://github.com/yuc8939/mobi-reader/releases/latest):

- **Windows**: download the `.exe` and run it — no installation needed.
- **macOS**: download the `.dmg` (universal binary) and drag the app into Applications. The app is not signed or notarized, so macOS may show a security warning.

## Getting Started

Requires **Node.js 22 LTS or later** (works on Windows / macOS).

Clone and run in three steps:

```sh
git clone https://github.com/yuc8939/mobi-reader.git
cd mobi-reader
npm install
npm start
```

> Windows users: if PowerShell complains about "npm.ps1 … running scripts is disabled on this system", use cmd for this directory instead, or adjust the execution policy (e.g. `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`).

You can also open a book right at launch:

```sh
npm start -- <book-file>
```

## Opening Books

Supported formats: **`.mobi` / `.azw` / `.azw3` / `.prc`** (case-insensitive), four ways in:

1. **Library button**: click "+ Open Book" in "My Library" and pick a local file.
2. **Drag & drop**: drop a book file straight onto the window.
3. **Command line**: as above — `npm start -- <book-file>` opens the book automatically.
4. **Bulk import**: click "Open Folder" and pick a directory; every supported book at its top level is added to the shelf at once (duplicates are skipped).

## Reading Controls

### Mouse clicks & wheel

- **Top 1/3 of the page**: summon the top bar (auto-hides after ~5 s of inactivity)
- **Bottom 2/3**: left half = previous page, right half = next page
- **Wheel**: turn pages
- Click-to-turn is suppressed while you are selecting text

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `F11` | Toggle Zen fullscreen (fill screen + hide taskbar), works in any view |
| `Esc` | Panel open → close it first; no panel and not Zen → run the "What the Esc key does" setting: default **minimize to tray** (left-click the tray icon to restore), or **Quit** / 🍜 **Noodle mode**; in Zen, Esc = quit |
| `Enter` | Opens the "Open Book" dialog when no book is loaded; when a shelf card has focus, `Enter`/Space opens that book |
| `→` / `PgDn` / `Space` / `Enter` | Next page (when a book is open) |
| `←` / `PgUp` / `Backspace` | Previous page (when a book is open) |
| `Home` / `End` | Jump to the first chapter / the end of the last chapter |
| `M` / `m` | Toggle paged ⇄ scroll mode, keeping your place |
| `T` / `t` | Toggle the contents drawer |

### Top bar & panels

From left to right on the reading page: ☰ Contents, title + page number, paged/scroll toggle, font (Song), Aa size, theme, ✦ backlight, ⚙ Settings, and the "My Library" icon. Every setting is saved automatically and survives restarts:

- **Font size**: 14-step slider, default step 5 = 100%
- **Weight**: 5-step slider
- **Font**: Song / Kai / Hei, cycled
- **Backlight**: 0–100%, step 5, default 80%
- **Theme**: warm paper / E-Ink grayscale / night
- **Settings**: ⚙ opens the settings panel — "What the Esc key does" with three options: **Quit** / **Minimize to tray** (default) / 🍜 **Noodle mode**; plus the interface language switch. Your choices are remembered.

### Device canvas & Zen

- Normally only the "device" is on screen: drag its border to move it, use the bottom-right handle to resize the reading area; clicks outside the device pass through to the desktop.
- `F11` enters Zen mode: the page fills the screen and the taskbar hides; press again to exit.

## Library Management (My Library)

- **Resume reading**: click a card to open a book at your last position
- **✕ Remove**: removes the book's record from the shelf (with confirmation) — the **original file on disk is never deleted**
- **Right-click menu**: "Save As…" and "Open in Folder", both acting on the original file
- Live search by title / author at the top of the shelf
- Four controls in the shelf header: theme, backlight, "+ Open Book", "Open Folder"

## 🍜 Easter Egg: Kindle Noodle Mode

Set "What the Esc key does" to **Noodle mode**, then press `Esc` once with no panel open — the device shrinks and flies to the bottom-right corner, "covering a steaming bowl of instant noodles".

- **Restore** (any of three): press `Esc` again / click the device in the corner / right-click it and choose "Restore". The device returns to its exact previous position and size.
- **Quit**: under this option, press `Esc` twice within 500 ms = quit (the window has no title bar; this is the keyboard-only exit).

## Where Data Lives

App data is stored in:

- **Windows**: `%APPDATA%\mobi-reader\mobi-reader\`
- **macOS**: `~/Library/Application Support/mobi-reader/mobi-reader/`

```
├── library.json   # shelf records (including resume progress)
├── covers/        # cover cache
└── res/           # extracted book resources
```

Delete this directory to reset the shelf and all caches — it **never touches your original book files**.

## Development & Build

```sh
npm test        # run the test suite
npm run dist    # package with electron-builder into dist/ (Windows portable / macOS dmg)
```

Pushing a `v*` tag triggers GitHub Actions to build installers for both platforms and publish a Release automatically.