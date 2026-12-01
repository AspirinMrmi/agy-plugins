# agy-plugins

[English](README.md) | [简体中文](README.zh-CN.md)

面向 **Google Antigravity**（App、IDE 与 CLI）的个人插件与 [MCP Apps](https://antigravity.google/docs/mcp-apps) 集合仓库。

仓库中的每个一级子目录都是一个独立、开箱即用的 Antigravity 插件，均已包含预构建的运行产物（`dist/`）——**安装使用时无需额外执行 `npm install` 或编译构建**。

---

## 插件列表

| 插件 | 包含组件 | 适用平台 | 简介 | 文档 |
| --- | --- | --- | --- | --- |
| [`mac-books`](mac-books/) | MCP App（侧边栏 + 全局导航）、Skill | macOS | 连接本地 macOS **图书（Apple Books）** 书库，在 Antigravity 侧边栏沉浸阅读与听书（**Google AI TTS 有声书**），内置 **Git Diff / Code Review 摸鱼伪装视图**、英文工程文件树目录意译、`Esc×2` 老板键与一键 AI 划词解读。 | [English](mac-books/README.md) / [简体中文](mac-books/README.zh-CN.md) |

---

## 环境要求

- **Google Antigravity**（Antigravity App、IDE 扩展或 `agy` CLI）
- **Node.js 20+**（用于运行本地 stdio MCP Server）
- 各插件的特定系统要求请查看对应子目录说明（例如 `mac-books` 仅支持 macOS）。

---

## 安装方式

由于本仓库为多插件集合仓库，请先克隆仓库，再通过以下任一方式安装所需插件子目录：

### 方式一：使用 Antigravity CLI（`agy`）安装

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git
cd agy-plugins

# 校验并安装指定插件（以 mac-books 为例）
agy plugin validate --strict ./mac-books
agy plugin install ./mac-books
```

或在 `agy` 交互式命令行中执行 `/plugin` → **Discover** → **Install from local directory**，输入 `./agy-plugins/mac-books` 路径（也可直接使用 `/plugin install ./agy-plugins/mac-books`）。

### 方式二：手动全局安装（适用于 Antigravity App / IDE / CLI，免构建）

将插件目录复制或软链接到 `~/.gemini/config/plugins/` 下，Antigravity 会自动发现并加载，无需重启。

**选项 A — 直接复制：**

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git
mkdir -p ~/.gemini/config/plugins
cp -R ./agy-plugins/mac-books ~/.gemini/config/plugins/mac-books
```

**选项 B — 软链接（推荐，后续只需 `git pull` 即可同步更新）：**

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git ~/Workspace/agy-plugins
mkdir -p ~/.gemini/config/plugins
ln -s ~/Workspace/agy-plugins/mac-books ~/.gemini/config/plugins/mac-books
```

### 方式三：仅在单个工作区（项目）中安装

如果只希望某个项目启用插件，将其放入该项目根目录的 `.agents/plugins/` 下即可：

```bash
mkdir -p /path/to/your-project/.agents/plugins
cp -R ./agy-plugins/mac-books /path/to/your-project/.agents/plugins/mac-books
```

---

## 管理与卸载插件

- **Antigravity App**：在左侧边栏打开 **Customizations > Installed**，即可对插件进行启用、禁用或卸载。
- **Antigravity CLI**：
  ```bash
  agy plugin list
  agy plugin disable mac-books
  agy plugin enable mac-books
  agy plugin uninstall mac-books
  ```

---

## 仓库结构

```text
agy-plugins/
├── README.md                 # 英文总览文档
├── README.zh-CN.md           # 中文总览文档
├── LICENSE
└── mac-books/
    ├── plugin.json           # Antigravity 插件清单
    ├── mcp_config.json       # MCP Server 配置（使用 ${PLUGIN_ROOT} 与 ${PLUGIN_DATA}）
    ├── package.json          # 源码构建与类型检查脚本（仅二次开发需要）
    ├── tsconfig.json
    ├── README.md             # 插件英文文档
    ├── README.zh-CN.md       # 插件中文文档
    ├── assets/
    │   └── logo.svg
    ├── skills/
    │   └── mac-books/
    │       └── SKILL.md
    ├── src/                  # TypeScript 源码（MCP Server + EPUB 解析引擎 + 侧边栏阅读器 UI）
    └── dist/                 # 预打包的单文件运行产物（随仓库提交，开箱即用）
        ├── server.mjs
        └── ui.html
```

---

## 二次开发与贡献指南

如需修改源码并重新打包插件：

```bash
cd mac-books
npm install
npm run typecheck
npm run build
```

向本集合新增插件时建议遵循：
1. 在仓库根目录新建 `<plugin-name>/` 目录，并按 [Antigravity Plugin Schema](https://antigravity.google/schemas/v1/plugin.json) 编写 `plugin.json`。
2. `mcp_config.json` 中使用 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` 变量，避免硬编码绝对路径。
3. 提交自包含的 `dist/` 编译产物（`node_modules/` 保持忽略），确保用户安装即可用。
4. 提供中英文 `README.md` 与 `README.zh-CN.md`，并在上方插件列表中添加索引。

---

## 开源协议

[MIT](LICENSE) © Aspirin
