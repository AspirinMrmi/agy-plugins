# Mac Books

[English](README.md) | [简体中文](README.zh-CN.md)

在 **Google Antigravity** 侧边栏（Side Panel / `aux_pane`）或左侧全屏栏直接连接本地 macOS **图书（Apple Books）** 书库，随时沉浸阅读 EPUB / PDF 图书，并与 AI 联动伴读。

---

## 核心功能

- **自动连接 Apple Books 书库**：
  - 自动扫描 macOS Apple Books iCloud 云盘书库（`~/Library/Mobile Documents/iCloud~com~apple~iBooks/Documents`）与本地图书目录。
  - 原生兼容解包 `.epub` 包目录（Apple Books 标准存储形态）、标准压缩 `.epub` 文件、`.pdf` 文档以及未下载的 `.icloud` 云端占位文件（支持一键触发 `brctl download` 拉取）。
  - 支持在书架页面手动添加/移除自定义本地图书文件夹。
- **侧边栏沉浸式阅读器**：
  - **书架视图**：封面展示（自动读取内嵌封面或生成精致书脊封面）、书名/作者实时检索、「继续阅读」快捷卡片与阅读进度条。
  - **多级目录与书签摘录**：兼容 EPUB 2 NCX 与 EPUB 3 Nav 多级嵌套目录树（支持千章级长篇流畅筛选）、书签标记与划线摘录收藏。
  - **全书正文搜索**：支持跨章节全文检索，展示匹配片段预览并在跳转后高亮关键词。
  - **摸鱼伪装模式（`Git Diff` / `Code Review`）**：
    - **双伪装编辑器视图**：支持一键在 **Git Diff 变更审查视图**、**Code 源码注释视图** 与 **标准阅读视图** 之间无缝切换；自动按章节后缀穿插 TypeScript / Go / Rust / Python / SQL 真实感代码块、双列行号与 Diff Hunk 头。
    - **英文工程文件树目录 + 后缀图标**：通过本地规则引擎 + Gemini 一次性语义意译缓存，将中文书籍目录自动转换为结构化英文仓库文件树（`src/`、`internal/`、`migrations/`、`tests/e2e/`），匹配 `TS` / `GO` / `RS` / `PY` / `SQL` / `SPEC` 彩色图标与 Git 状态标（`M` / `U` / `A`）；按住 **`Option (⌥)`** 键可临时偷看原中文标题。
    - **外层 Tab 标题与图标动态联动**：面板入口与图标随当前模式自动切换为 **`Git Diff`** 或 **`Code Review`**，书内插图默认折叠为附件芯片防露馅，听书栏伪装为 `vitest --watch` 终端状态栏。
    - **0 毫秒老板键（双击 `Esc`）**：连按两下 `Esc`（或点击底栏分支名 `⎇ main*`），瞬间将屏幕内所有中文正文替换为纯英文业务源码，再按两下原地恢复阅读行。
  - **排版与护眼主题（`Aa`）**：内置 12 款 macOS 原生中英精选字体与本机自定义字体输入，支持字号、行距调节、四种阅读纸张（跟随系统 / 纯净纸白 / 暖色羊皮纸 / 夜间深色），以及 **上下滚动** / **左右翻页**（支持键盘 `←` / `→` 翻页）双模式。
  - **沉浸听书模式（`🎧` Google AI TTS）**：接入 **Google AI Ultra / Gemini Studio TTS**（支持 `gemini-3.8-flash-tts`、`gemini-3.8-flash-lite-tts`、`gemini-2.5-flash-preview-tts`、`gemini-2.5-pro-preview-tts` 及 Google Cloud `Chirp 3 HD`，内置 `429` 配额自动多模型无缝降级切换），提供 8 款中英双语 Studio 主播音色与语气导演提示，支持句段级无边框同步高亮与精准跨页自动翻页、后台预合成零停顿连播、跨章自动续播、倍速调节（`0.8x`–`2.0x`）、定时关闭及本地音频缓存。
  - **章节插图与看图灯箱**：自动内联展示 EPUB 章节配图，点击图片可放大预览。
  - **进度与偏好持久化**：阅读章节、滚动位置、书签摘录和排版设置实时保存至 `${PLUGIN_DATA}`。
- **AI 伴读联动**：
  - **正文划词浮动栏**：在阅读中选中任意段落，可一键 **「📌 引用到对话」**（作为上下文附加到下一条消息）或 **「✨ 问 AI」**（直接附上书名与章节向当前会话提问）。
  - **对话智能联动**：可直接让 Antigravity 帮你查看书架、打开某本书的指定章节、搜索书中片段或总结当前正在读的章节。

---

## 环境要求

- **macOS** 与 **Apple Books（图书）**（或任意存放本地 `.epub` / `.pdf` 的文件夹）
- **Google Antigravity**（App、IDE 或 CLI）
- **Node.js 20+**

> **关于 iCloud 同步与 DRM 版权保护**：
> - 若你的图书保存在 Apple Books 中，建议确认 **系统设置 → Apple 账户 → iCloud → iCloud 云盘 → 图书** 已开启，书库即会自动出现在 `~/Library/Mobile Documents/iCloud~com~apple~iBooks/Documents`。
> - 从 Apple Books 商店购买且带有 FairPlay DRM 加密的图书无法在第三方阅读器中解密；插件会自动识别加密图书并提供一键跳转系统「图书」App 打开的按钮。

---

## 安装方式

### 方式一：通过 Antigravity CLI 安装

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git
agy plugin install ./agy-plugins/mac-books
```

### 方式二：全局手动安装（适用于 Antigravity App / IDE，免构建）

```bash
git clone https://github.com/AspirinMrmi/agy-plugins.git
mkdir -p ~/.gemini/config/plugins
cp -R ./agy-plugins/mac-books ~/.gemini/config/plugins/mac-books
```

或使用软链接（后续通过 `git pull` 即可更新插件）：

```bash
ln -s "$(pwd)/agy-plugins/mac-books" ~/.gemini/config/plugins/mac-books
```

### 方式三：仅在当前工作区（项目）启用

```bash
mkdir -p /path/to/your-workspace/.agents/plugins
cp -R ./agy-plugins/mac-books /path/to/your-workspace/.agents/plugins/mac-books
```

---

## 使用方法

### 打开阅读器
- **从右侧边栏打开**：点击 Antigravity 右侧边栏顶部的 **`+`** 按钮，选择 **Mac Books**（右键标签页可选择 **Pin Tab** 固定常驻，边写代码/对话边看书）。
- **从左侧全局栏打开**：点击左侧栏 **Mac Books** 入口，可全屏沉浸阅读。
- **通过对话唤起**：直接在聊天框中输入：
  - `打开 Mac Books 侧边栏看书`
  - `看看我的 Mac Books 书架里有哪些书`
  - `在 Mac Books 中打开《图解HTTP》`

### 划词伴读
在阅读正文时，使用鼠标拖选任意句子或段落，即可通过弹出的浮动工具栏：
- **🎧 朗读**：直接从当前选中的段落开始有声朗读。
- **📌 引用到对话**：将所选段落连同书名、章节信息附加到你的下一条对话输入。
- **✨ 问 AI**：立即将该段内容发送至当前对话请求 AI 解读或分析。
- **🔖 摘录**：将划线金句保存到本书的「书签/摘录」面板中。

### 听书模式（`🎧` Google AI TTS）
1. **配置 API Key**：
   - 在阅读器顶部工具栏点击 **`🎧`** 耳机图标（若本机已设置 `GEMINI_API_KEY` 或 `GOOGLE_API_KEY` 环境变量会自动识别）。
   - 首次使用时可在弹出的听书设置中点击 **获取 Key** 前往 [Google AI Studio](https://aistudio.google.com/apikey) 创建 API Key（支持绑定 **Google AI Ultra** 附带的 Google Cloud 抵扣金账户），粘贴后点击 **保存**。密钥仅以 `0600` 权限存储在本地 `${PLUGIN_DATA}/tts_config.json`，绝不进入对话上下文或代码仓库。
2. **播放与快捷控制**：
   - 点击顶部 **`🎧`** 自动定位当前屏幕可见段落开始朗读，同步高亮当前句段并自动滚屏/翻页，章节结束后自动跨章续播。
   - 听书栏开启期间，**双击正文任意段落**即可直接跳到该段朗读，按 **空格键（`Space`）** 可随时播放/暂停。
   - 底栏支持上一段/下一段（`⏮` / `⏭`）、倍速切换（`0.8x` / `1.0x` / `1.25x` / `1.5x` / `2.0x`）、定时关闭（`15m` / `30m` / `本章读完停止`），点击设置图标可切换模型（默认推荐 `gemini-3.8-flash-tts`，支持 `gemini-3.8-flash-lite-tts`、`gemini-2.5-flash-preview-tts`、`gemini-2.5-pro-preview-tts`、`cloud-chirp3-hd` 及遇到单模型 `429` 日限额时自动切换备用模型）、8 款双语 Studio 主播音色、自定义语气提示及一键清理本地音频缓存。

### 排版与翻页设置（`Aa`）
- 点击顶部 **`Aa`** 按钮可调节字号、行距、12 款 macOS 原生精选字体（宋体、楷体、仿宋、苹方、兰亭黑、圆体、冬青黑、New York、Charter、Palatino、Georgia 等，也支持输入任意本机已安装字体如 `LXGW WenKai`）、4 种纸张主题（跟随系统 / 白昼 / 暖色羊皮纸 / 夜间）以及 **上下滚动 / 左右翻页**（支持键盘 `←` / `→` 方向键翻页）。

---

## 暴露的 MCP 工具

插件注册了本地 MCP Server（`mac-books_books`），向模型暴露以下工具（另有一组仅供侧边栏 UI 调用的 `app_*` 内部工具）：

| 工具名 | 说明 |
| --- | --- |
| `open_books` | 在侧边栏或全屏视图打开 Mac Books 阅读器；支持按 `query` / `bookId` 自动匹配书籍并跳转至 `chapterIndex`。 |
| `list_mac_books` | 列出 Apple Books 书库及自定义目录中扫描到的图书列表和当前阅读进度。 |
| `read_book_chapter` | 读取指定图书的目录、跨章节全文检索，或提取某一章的纯文本供 AI 总结与答疑。 |

---

## 隐私与本地运行

- **本地优先运行**：作为本地 `stdio` MCP Server（`node dist/server.mjs`）运行。日常看书不发起任何外部网络请求；仅在你主动开启 **听书模式（`🎧`）** 时由本地服务端使用你配置的 API Key（以 `0600` 权限保存在本机 `${PLUGIN_DATA}/tts_config.json`）请求 Google 官方 TTS 接口，并将合成音频缓存在本地。
- **严格 CSP 隔离**：前端界面（`dist/ui.html`）为完全自包含的单文件 HTML，无任何外部脚本或远程资源加载。
- **本地存储**：阅读进度、书签摘录、自定义书库目录与阅读排版偏好均仅保存在 Antigravity 为插件分配的本地目录 `${PLUGIN_DATA}/reader_state.json` 中。

---

## 二次开发与构建

仓库中已提交编译好的 `dist/server.mjs` 和 `dist/ui.html`。如需修改 TypeScript 源码并重新打包：

```bash
cd mac-books
npm install
npm run typecheck
npm run build
```

---

## 开源协议

[MIT](../LICENSE) © Aspirin
