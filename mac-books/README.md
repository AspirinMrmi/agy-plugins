# Mac Books

[English](README.md) | [简体中文](README.zh-CN.md)

Connect your local macOS **Apple Books** library directly to **Google Antigravity** and read EPUB/PDF books inside Antigravity's side panel (`aux_pane`) or full-page sidebar view — complete with table of contents, full-text search, bookmarks, reading progress persistence, and one-click AI quote Q&A.

---

## Features

- **Automatic Apple Books Discovery**:
  - Automatically scans your macOS Apple Books iCloud Drive library (`~/Library/Mobile Documents/iCloud~com~apple~iBooks/Documents`) and local Books directories.
  - Supports unpacked `.epub` directory bundles (standard Apple Books format), compressed `.epub` archives, `.pdf` files, and `.icloud` evicted placeholders (with one-click `brctl download`).
  - Allows adding/removing custom local book folders directly from the bookshelf UI.
- **Immersive Side-Panel Reader**:
  - **Bookshelf Grid**: Cover thumbnails (or generated spine covers), search by title/author, "Continue Reading" card, and reading progress indicators.
  - **Nested TOC & Bookmarks**: Supports EPUB 2 NCX and EPUB 3 Nav nested tables of contents, chapter filtering, bookmarks, and text-selection excerpts.
  - **Full-Text Search**: Search across all chapters of a book with contextual snippets and in-chapter keyword highlighting.
  - **Stealth Camouflage Mode (`Git Diff` / `Code Review`)**:
    - **Dual Code Views**: Seamlessly switch between **Git Diff view**, **Code IDE view**, and **Standard Reader view** — wrapping prose inside authentic JSDoc/doc-comment hunks interleaved with language-matched TypeScript, Go, Rust, Python, and SQL code changes.
    - **English Repository File-Tree TOC**: Automatically converts book chapters into a nested English file tree (`src/`, `internal/`, `migrations/`, `tests/e2e/`) via instant local mapping + cached Gemini semantic translation, complete with extension badges (`TS`, `GO`, `RS`, `PY`, `SQL`, `SPEC`) and Git status markers (`M` / `U` / `A`). Hold **`Option (⌥)`** anytime to peek at original chapter titles.
    - **Dynamic Tab Title, Icon & Boss Key (`Esc×2`)**: Dynamically synchronizes the outer panel tab title and icon between **`Git Diff`** and **`Code Review`**, disguises the audiobook bar as a `vitest --watch` status line, collapses inline illustrations into attachment chips, and swaps all non-English prose to pure source code in 0ms on double-`Esc`.
  - **Typography & Paper Themes (`Aa`)**: Customize font size, line height, 12 macOS font presets + custom local font input, 4 themes (Auto / Light / Warm Paper / Night), and **Scroll** or **Paginated** (`←` / `→` keyboard navigation) reading modes.
  - **Audiobook Mode (`🎧` Google AI TTS)**: Listen to books with **Google AI Ultra / Gemini Studio TTS** (`gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-2.5-flash-preview-tts`, `gemini-2.5-pro-preview-tts`, or Google Cloud `Chirp 3 HD`, with automatic multi-model failover on `429` daily rate limits), featuring 8 bilingual Studio voices, borderless sentence-level synchronized highlighting with accurate cross-page auto-flipping, gapless prefetching, auto-advance across chapters, playback speed (`0.8x`–`2.0x`), sleep timer, and local disk audio caching.
  - **Inline Images & Lightbox**: Renders embedded EPUB illustrations with click-to-zoom lightbox support.
  - **Persistent State**: Eagerly saves reading progress (chapter + scroll/page ratio), bookmarks, and preferences under `${PLUGIN_DATA}`.
- **AI Companion Integration**:
  - **Select Text in Reader**: Highlight any passage to **Pin to Chat Context** (`updateModelContext`) or **Ask AI** (`sendMessage`) directly from the floating selection bar.
  - **Agent Tools**: Ask Antigravity in chat to list your books, jump to a chapter in the side panel, search inside a book, or summarize/explain what you're reading.

---

## Requirements

- **macOS** with **Apple Books** (or any local directory containing `.epub` / `.pdf` files)
- **Google Antigravity** (App, IDE, or CLI)
- **Node.js 20+**

> **Note on iCloud & DRM**:
> - For Apple Books syncing via iCloud Drive, ensure **System Settings → Apple Account → iCloud → iCloud Drive → Books** is enabled so your library appears under `~/Library/Mobile Documents/iCloud~com~apple~iBooks/Documents`.
> - FairPlay DRM-protected books purchased from the Apple Books Store cannot be decrypted outside Apple Books; the reader automatically detects DRM and offers a button to open them directly in the native **Books** app.

---

## Installation

### Option 1: Install via Antigravity CLI

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git
agy plugin install ./agy-plugins/mac-books
```

### Option 2: Global Install (Antigravity App / IDE — No Build Needed)

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git
mkdir -p ~/.gemini/config/plugins
cp -R ./agy-plugins/mac-books ~/.gemini/config/plugins/mac-books
```

Or symlink for easy `git pull` updates:

```bash
ln -s "$(pwd)/agy-plugins/mac-books" ~/.gemini/config/plugins/mac-books
```

### Option 3: Workspace-Only Install

```bash
mkdir -p /path/to/your-workspace/.agents/plugins
cp -R ./agy-plugins/mac-books /path/to/your-workspace/.agents/plugins/mac-books
```

---

## Usage

### Open the Reader
- **Side Panel (`+` menu)**: Click the **`+`** button in Antigravity's right-hand Side Panel and select **Mac Books** (right-click the tab and choose **Pin Tab** to keep it docked while chatting/coding).
- **Global Sidebar**: Open **Mac Books** from the left sidebar for a full-page reading view.
- **Natural Language / Skill**: Ask in chat:
  - *"Open Mac Books in the side panel"*
  - *"List the books in my Mac Books library"*
  - *"Open Designing Data-Intensive Applications in Mac Books"*

### Read with AI
- Select any sentence or paragraph in the reader and click:
  - **`🎧 朗读` (Listen)**: Starts audiobook narration right from the selected paragraph.
  - **`📌 引用到对话` (Quote to Chat)**: Attaches the passage to your next chat prompt.
  - **`✨ 问 AI` (Ask AI)**: Sends the passage with book and chapter context directly to the current conversation.
  - **`🔖 摘录` (Save Excerpt)**: Saves the highlighted quote to your book's bookmarks & excerpts drawer.

### Audiobook Mode (`🎧` Google AI TTS)
1. **Configure API Key**:
   - Click the **`🎧`** headphones icon in the reader top bar (if `GEMINI_API_KEY` or `GOOGLE_API_KEY` is already set in your environment, it is detected automatically).
   - Otherwise, click **获取 Key (Get Key)** in the TTS settings popover to create an API key in [Google AI Studio](https://aistudio.google.com/apikey) (supports billing accounts backed by **Google AI Ultra** / Google Cloud credits), paste it, and click **保存 (Save)**. Your key is stored locally at `${PLUGIN_DATA}/tts_config.json` (`0600` permissions) and never sent into agent conversations.
2. **Start & Control Playback**:
   - Click **`🎧`** to begin narrating from the paragraph currently visible on screen.
   - While the player bar is open, **double-click any paragraph** to jump narration directly to it, or press **`Space`** to play/pause.
   - Use the player bar to skip segments (`⏮` / `⏭`), cycle playback speed (`0.8x` / `1.0x` / `1.25x` / `1.5x` / `2.0x`), set a sleep timer (`15m` / `30m` / `End of chapter`), or switch models (`gemini-3.8-flash-tts` recommended default, `gemini-3.8-flash-lite-tts`, `gemini-2.5-flash-preview-tts`, `gemini-2.5-pro-preview-tts`, `cloud-chirp3-hd` — with automatic model failover when a single Gemini preview model hits its daily quota), Studio voices (`Kore`, `Charon`, `Aoede`, `Puck`, `Leda`, `Orus`, `Zephyr`, `Fenrir`), and optional style prompts.

### Typography & Reading Modes (`Aa`)
- Click **`Aa`** in the reader top bar to adjust font size, line spacing, 12 native macOS CJK/Latin font presets (or enter any custom locally installed font family such as `LXGW WenKai`), paper theme (`Auto` / `Light` / `Warm Paper` / `Night`), and layout (`Scroll` vs. `Paginated` with `←` / `→` arrow keys).

---

## Bundled MCP Tools

The MCP server (`mac-books_books`) exposes these model-facing tools (plus `app_*` UI-only tools hidden from the model):

| Tool | Description |
| --- | --- |
| `open_books` | Opens the Mac Books MCP App in the side panel or global view; optionally matches a book by `query`/`bookId` and jumps to `chapterIndex`. |
| `list_mac_books` | Lists discovered books from Apple Books and custom directories with reading progress. |
| `read_book_chapter` | Reads a book's TOC, searches full text across chapters, or extracts plain text of a chapter for AI summarization and Q&A. |

---

## Privacy & Local Execution

- **Local-First**: Runs as a local `stdio` MCP server (`node dist/server.mjs`). Reading books makes zero external network requests; only when you actively enable **Audiobook Mode (`🎧`)** does the server call Google's official TTS endpoint using your configured API key (stored locally with `0600` permissions in `${PLUGIN_DATA}/tts_config.json`).
- **Strict CSP**: The bundled UI (`dist/ui.html`) is a single self-contained HTML file with no external scripts or network calls (`default-src 'none'`).
- **Local Persistence**: Reading progress, bookmarks, custom directory paths, and typography preferences are stored locally in Antigravity's `${PLUGIN_DATA}` directory (`reader_state.json`).

---

## Development & Build

Pre-built `dist/server.mjs` and `dist/ui.html` files are committed in this repository. To modify and rebuild from TypeScript source:

```bash
cd mac-books
npm install
npm run typecheck
npm run build
```

---

## License

[MIT](../LICENSE) © Aspirin
