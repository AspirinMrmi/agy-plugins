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
  - **Typography & Paper Themes (`Aa`)**: Customize font size, line height, font family (Serif / Sans / System), 4 themes (Auto / Light / Warm Paper / Night), and **Scroll** or **Paginated** (`←` / `→` keyboard navigation) reading modes.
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
  - **`📌 引用到对话` (Quote to Chat)**: Attaches the passage to your next chat prompt.
  - **`✨ 问 AI` (Ask AI)**: Sends the passage with book and chapter context directly to the current conversation.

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

- **100% Local**: Runs as a local `stdio` MCP server (`node dist/server.mjs`) with zero external network requests.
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
