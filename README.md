# agy-plugins

[English](README.md) | [简体中文](README.zh-CN.md)

A curated collection of plugins and [MCP Apps](https://antigravity.google/docs/mcp-apps) for **Google Antigravity** (App, IDE, and CLI).

Each top-level subdirectory is a self-contained, ready-to-use Antigravity plugin with pre-built runtime bundles (`dist/`) included — **no extra `npm install` or build step required** to install and run.

---

## Plugins

| Plugin | Components | Platform | Description | Docs |
| --- | --- | --- | --- | --- |
| [`mac-books`](mac-books/) | MCP App (Side Panel + Global Sidebar), Skill | macOS | Connect to your macOS **Apple Books** library and read or listen to EPUB/PDF books inside Antigravity's side panel — featuring **Git Diff / Code Review stealth camouflage views**, English file-tree TOC translation, `Esc×2` Boss Key, **Google AI TTS audiobook mode**, and AI quote Q&A. | [English](mac-books/README.md) / [中文](mac-books/README.zh-CN.md) |

---

## Prerequisites

- **Google Antigravity** (Antigravity App, IDE extension, or `agy` CLI)
- **Node.js 20+** (required for local stdio MCP servers)
- Check individual plugin READMEs for OS-specific requirements (e.g., `mac-books` requires macOS).

---

## Installation

Because this repository hosts multiple plugins in subdirectories, clone the repository first and install the plugin subdirectory you want using any of the methods below.

### Method 1: Install via Antigravity CLI (`agy`)

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git
cd agy-plugins

# Validate and install a plugin (e.g. mac-books)
agy plugin validate --strict ./mac-books
agy plugin install ./mac-books
```

Or inside an interactive `agy` CLI session, run `/plugin` → **Discover** → **Install from local directory**, and enter the path to `./agy-plugins/mac-books` (or use `/plugin install ./agy-plugins/mac-books`).

### Method 2: Manual Global Installation (Antigravity App / IDE / CLI)

Copy (or symlink) the plugin directory into `~/.gemini/config/plugins/`. Antigravity discovers it automatically without restarting.

**Option A — Copy:**

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git
mkdir -p ~/.gemini/config/plugins
cp -R ./agy-plugins/mac-books ~/.gemini/config/plugins/mac-books
```

**Option B — Symlink (recommended if you want `git pull` updates to apply immediately):**

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git ~/Workspace/agy-plugins
mkdir -p ~/.gemini/config/plugins
ln -s ~/Workspace/agy-plugins/mac-books ~/.gemini/config/plugins/mac-books
```

### Method 3: Workspace-Scoped Installation

To enable a plugin only for a single project, place it under `.agents/plugins/` at the root of that workspace:

```bash
mkdir -p /path/to/your-project/.agents/plugins
cp -R ./agy-plugins/mac-books /path/to/your-project/.agents/plugins/mac-books
```

---

## Managing & Uninstalling Plugins

- **Antigravity App**: Open **Customizations > Installed** in the left sidebar to enable, disable, or uninstall any plugin.
- **Antigravity CLI**:
  ```bash
  agy plugin list
  agy plugin disable mac-books
  agy plugin enable mac-books
  agy plugin uninstall mac-books
  ```

---

## Repository Structure

```text
agy-plugins/
├── README.md
├── README.zh-CN.md
├── LICENSE
└── mac-books/
    ├── plugin.json           # Antigravity plugin manifest
    ├── mcp_config.json       # MCP server definition (${PLUGIN_ROOT}, ${PLUGIN_DATA})
    ├── package.json          # Dev dependencies & build scripts for contributors
    ├── tsconfig.json
    ├── README.md
    ├── README.zh-CN.md
    ├── assets/
    │   └── logo.svg
    ├── skills/
    │   └── mac-books/
    │       └── SKILL.md
    ├── src/                  # TypeScript source (MCP server + EPUB engine + side-panel UI)
    └── dist/                 # Pre-bundled self-contained runtime artifacts (committed for zero-build install)
        ├── server.mjs
        └── ui.html
```

---

## Development & Contributing

To modify or rebuild a plugin from source:

```bash
cd mac-books
npm install
npm run typecheck
npm run build
```

When adding a new plugin to this collection:
1. Create a top-level `<plugin-name>/` directory with `plugin.json` following the [Antigravity Plugin Schema](https://antigravity.google/schemas/v1/plugin.json).
2. Use `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` in `mcp_config.json` instead of hardcoded paths.
3. Commit any self-contained runtime `dist/` artifacts (keep `node_modules/` gitignored) so users can install directly with zero build steps.
4. Provide bilingual `README.md` / `README.zh-CN.md` docs and register the plugin in the table above.

---

## License

[MIT](LICENSE) © Aspirin
