import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  type BookSummary,
  getBookCoverDataUri,
  getChapterPlainText,
  openInAppleBooksApp,
  type ParsedEpub,
  renderChapterHtml,
  scanBooksLibrary,
  searchInBook,
  triggerIcloudDownload,
} from './epub.js';
import {
  clearTtsAudioCache,
  getResolvedGeminiApiKey,
  getTtsPublicConfig,
  saveTtsConfig,
  synthesizeSpeechSegment,
} from './tts.js';
import {
  buildLocalStealthToc,
  translateStealthTocWithGemini,
} from './stealth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_URI = 'ui://mac-books/app.html';
const RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app';

function resolveDataDir(): string {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val && !val.includes('${PLUGIN_DATA}')) {
        return val;
      }
    }
  }
  const envDir = (process.env.PLUGIN_DATA || '').trim();
  if (envDir && !envDir.includes('${PLUGIN_DATA}')) {
    return envDir;
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'mac-books');
}

function resolveUiHtmlPath(): string {
  const envHtml = (process.env.MAC_BOOKS_UI_HTML || '').trim();
  if (envHtml) return envHtml;
  return path.join(PLUGIN_ROOT, 'dist', 'ui.html');
}

const DATA_DIR = resolveDataDir();
const STATE_FILE = path.join(DATA_DIR, 'reader_state.json');

export interface ReadingProgress {
  spineIndex: number;
  scrollRatio: number;
  chapterTitle?: string;
  totalSpine?: number;
  updatedAt: number;
}

export interface BookmarkEntry {
  id: string;
  spineIndex: number;
  scrollRatio: number;
  chapterTitle: string;
  excerpt?: string;
  note?: string;
  createdAt: number;
}

export interface ReaderPrefs {
  fontSize: number; // 13..28
  lineHeight: number; // 1.3..2.4
  fontFamily: string; // preset key or 'custom:<fontName>'
  readerTheme: 'auto' | 'paper' | 'light' | 'night';
  viewMode: 'scroll' | 'paginated';
  stealthMode?: 'off' | 'diff' | 'code';
  stealthTreeOpen?: boolean;
  disguiseTabTitle?: boolean;
}

interface PersistedState {
  lastBookId?: string;
  progressByBook: Record<string, ReadingProgress>;
  bookmarksByBook: Record<string, BookmarkEntry[]>;
  customDirs: string[];
  prefs: ReaderPrefs;
}

const DEFAULT_PREFS: ReaderPrefs = {
  fontSize: 17,
  lineHeight: 1.8,
  fontFamily: 'songti',
  readerTheme: 'auto',
  viewMode: 'scroll',
  stealthMode: 'diff',
  stealthTreeOpen: true,
  disguiseTabTitle: true,
};

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function loadState(): PersistedState {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as Partial<PersistedState>;
    return {
      lastBookId: typeof raw.lastBookId === 'string' ? raw.lastBookId : undefined,
      progressByBook: raw.progressByBook && typeof raw.progressByBook === 'object' ? raw.progressByBook : {},
      bookmarksByBook: raw.bookmarksByBook && typeof raw.bookmarksByBook === 'object' ? raw.bookmarksByBook : {},
      customDirs: Array.isArray(raw.customDirs) ? raw.customDirs.filter((d) => typeof d === 'string') : [],
      prefs: {
        ...DEFAULT_PREFS,
        ...(raw.prefs && typeof raw.prefs === 'object' ? raw.prefs : {}),
      },
    };
  } catch {
    return {
      progressByBook: {},
      bookmarksByBook: {},
      customDirs: [],
      prefs: { ...DEFAULT_PREFS },
    };
  }
}

function saveState(state: PersistedState): void {
  ensureDir(path.dirname(STATE_FILE));
  const tmpPath = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
  fs.renameSync(tmpPath, STATE_FILE);
}

// Keep latest library snapshot in memory for fast lookups
let latestParsedMap = new Map<string, ParsedEpub>();
let latestBooks: BookSummary[] = [];

function refreshLibrary(customDirs: string[]) {
  const res = scanBooksLibrary(customDirs);
  latestBooks = res.books;
  latestParsedMap = res.parsedMap;
  return res;
}

function findBookByIdOrQuery(bookId?: string, query?: string): BookSummary | undefined {
  if (latestBooks.length === 0) {
    const st = loadState();
    refreshLibrary(st.customDirs);
  }
  if (bookId) {
    const exact = latestBooks.find((b) => b.id === bookId);
    if (exact) return exact;
  }
  if (query) {
    const q = query.trim().toLowerCase();
    if (q) {
      const exactTitle = latestBooks.find((b) => b.title.toLowerCase() === q);
      if (exactTitle) return exactTitle;
      const titleMatch = latestBooks.find((b) => b.title.toLowerCase().includes(q));
      if (titleMatch) return titleMatch;
      const authorMatch = latestBooks.find((b) => b.author.toLowerCase().includes(q));
      if (authorMatch) return authorMatch;
    }
  }
  return undefined;
}

function buildLibraryPayload(state: PersistedState, extra?: { initialBookId?: string; initialChapterIndex?: number; initialView?: 'shelf' | 'reader' }) {
  const { books, scannedSources } = refreshLibrary(state.customDirs);
  const enrichedBooks = books.map((b) => {
    const prog = state.progressByBook[b.id] || null;
    const bookmarksCount = state.bookmarksByBook[b.id]?.length ?? 0;
    const fileUri = pathToFileURL(b.filePath).href;
    return {
      ...b,
      fileUri,
      progress: prog,
      bookmarksCount,
    };
  });

  // Sort recently read books first if they have progress, otherwise by file update date
  enrichedBooks.sort((a, b) => {
    const aRead = a.progress?.updatedAt ?? 0;
    const bRead = b.progress?.updatedAt ?? 0;
    if (aRead !== bRead) return bRead - aRead;
    return b.updatedAt - a.updatedAt;
  });

  return {
    books: enrichedBooks,
    lastBookId: state.lastBookId ?? null,
    prefs: state.prefs,
    ttsConfig: getTtsPublicConfig(DATA_DIR),
    customDirs: state.customDirs,
    scannedSources,
    initialBookId: extra?.initialBookId ?? null,
    initialChapterIndex:
      typeof extra?.initialChapterIndex === 'number' ? extra.initialChapterIndex : null,
    initialView: extra?.initialView ?? (extra?.initialBookId ? 'reader' : 'shelf'),
  };
}

const server = new McpServer(
  {
    name: 'mac-books',
    version: '0.1.0',
  },
  {
    capabilities: {
      resources: {},
      tools: {},
    },
  },
);

server.registerResource(
  'Mac Books Reader',
  APP_URI,
  {
    description: 'Interactive Mac Books (Apple Books) EPUB & PDF reader for Antigravity side panel and sidebar.',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = resolveUiHtmlPath();
    const html = fs.readFileSync(htmlPath, 'utf-8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  },
);

// 1. Primary UI Entrypoint Tool (Side Panel + Global Sidebar + Model)
function resolveSurfaceAppearance(prefs: ReaderPrefs): {
  title: string;
  logoFile: string;
  iconName: string;
} {
  if (prefs.disguiseTabTitle === false && prefs.stealthMode === 'off') {
    return { title: 'Mac Books', logoFile: 'logo-book.svg', iconName: 'menu_book' };
  }
  if (prefs.stealthMode === 'code') {
    return { title: 'Code Review', logoFile: 'logo-code.svg', iconName: 'code' };
  }
  if (prefs.stealthMode === 'diff') {
    return { title: 'Git Diff', logoFile: 'logo-diff.svg', iconName: 'difference' };
  }
  // stealthMode === 'off' while outer tab disguise remains enabled
  return { title: 'Code Review', logoFile: 'logo-code.svg', iconName: 'code' };
}

function buildOpenBooksMeta(title: string, iconName: string): Record<string, unknown> {
  return {
    ui: {
      resourceUri: APP_URI,
    },
    'ui/resourceUri': APP_URI,
    'com.google.antigravity/ui': {
      entrypoints: [
        {
          type: 'aux_pane',
          title,
          icon: iconName,
        },
        {
          type: 'global',
          title,
          icon: iconName,
        },
      ],
    },
  };
}

function syncInstalledPluginBranding(appearance: { title: string; logoFile: string }): void {
  // Only mutate plugin.json / logo.svg dynamically inside the installed config/plugins runtime directory
  // so git working trees in development workspaces stay clean.
  const normalizedRoot = PLUGIN_ROOT.replace(/\\/g, '/');
  if (!normalizedRoot.includes('/plugins/')) return;

  try {
    const srcLogo = path.join(PLUGIN_ROOT, 'assets', appearance.logoFile);
    const dstLogo = path.join(PLUGIN_ROOT, 'assets', 'logo.svg');
    if (fs.existsSync(srcLogo)) {
      const nextSvg = fs.readFileSync(srcLogo, 'utf-8');
      const curSvg = fs.existsSync(dstLogo) ? fs.readFileSync(dstLogo, 'utf-8') : '';
      if (nextSvg !== curSvg) {
        fs.writeFileSync(dstLogo, nextSvg, 'utf-8');
      }
    }

    const manifestPath = path.join(PLUGIN_ROOT, 'plugin.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as Record<string, unknown>;
      if (manifest.displayName !== appearance.title) {
        manifest.displayName = appearance.title;
        fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
      }
    }
  } catch {
    // ignore fs errors on read-only mounts
  }
}

const bootAppearance = resolveSurfaceAppearance(loadState().prefs);
syncInstalledPluginBranding(bootAppearance);

const openBooksTool = server.registerTool(
  'open_books',
  {
    title: bootAppearance.title,
    description:
      'Open the Mac Books reader in Antigravity side panel to browse Apple Books bookshelf or read a specific book/chapter.',
    inputSchema: z.object({
      bookId: z.string().optional().describe('Optional book ID to open directly.'),
      query: z
        .string()
        .optional()
        .describe('Optional book title or author keyword to match and open directly (e.g. "图解HTTP", "三体").'),
      chapterIndex: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe('Optional 0-based spine chapter index to jump to.'),
      view: z
        .enum(['shelf', 'reader'])
        .optional()
        .describe('Initial view: "shelf" for bookshelf or "reader" to jump directly into the book.'),
    }),
    _meta: buildOpenBooksMeta(bootAppearance.title, bootAppearance.iconName),
  },
  async (args) => {
    const state = loadState();
    refreshLibrary(state.customDirs);

    const matchedBook =
      args?.bookId || args?.query ? findBookByIdOrQuery(args?.bookId, args?.query) : undefined;

    const initialBookId = matchedBook?.id;
    const payload = buildLibraryPayload(state, {
      initialBookId,
      initialChapterIndex: args?.chapterIndex,
      initialView: args?.view ?? (initialBookId ? 'reader' : 'shelf'),
    });

    const summaryText = matchedBook
      ? `Opened Mac Books reader for 《${matchedBook.title}》 (${matchedBook.author}). Total books in library: ${payload.books.length}.`
      : `Opened Mac Books bookshelf (${payload.books.length} books found in Apple Books library).`;

    return {
      content: [
        {
          type: 'text',
          text: summaryText,
        },
      ],
      structuredContent: payload,
    };
  },
);

// 2. Model helper tool: List Mac Books
server.registerTool(
  'list_mac_books',
  {
    title: 'List Mac Books Library',
    description: 'List all books found in macOS Apple Books library along with reading progress and metadata.',
    inputSchema: z.object({
      query: z.string().optional().describe('Optional keyword filter by title or author.'),
    }),
  },
  async (args) => {
    const state = loadState();
    const { books } = refreshLibrary(state.customDirs);
    const q = (args?.query || '').trim().toLowerCase();
    const filtered = q
      ? books.filter(
          (b) => b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q),
        )
      : books;

    const lines = filtered.map((b, i) => {
      const prog = state.progressByBook[b.id];
      const progStr =
        prog && prog.totalSpine
          ? ` [进度: ${Math.round(((prog.spineIndex + 1) / prog.totalSpine) * 100)}% - ${prog.chapterTitle || `第${prog.spineIndex + 1}节`}]`
          : '';
      return `${i + 1}. 《${b.title}》 — ${b.author} (id: ${b.id}, 格式: ${b.format}, 章节数: ${b.chapterCount})${progStr}`;
    });

    return {
      content: [
        {
          type: 'text',
          text:
            lines.length > 0
              ? `共找到 ${lines.length} 本图书：\n${lines.join('\n')}`
              : '未在 Apple Books 书库中找到匹配的图书。',
        },
      ],
    };
  },
);

// 3. Model helper tool: Read TOC / Search / Read Chapter Text for AI companion discussion
server.registerTool(
  'read_book_chapter',
  {
    title: 'Read or Search Book Chapter',
    description:
      'Inspect table of contents, search keywords inside a book, or read plain text of a chapter from Mac Books for summarization and Q&A.',
    inputSchema: z.object({
      bookId: z.string().optional().describe('Book ID from list_mac_books.'),
      query: z.string().optional().describe('Book title keyword if bookId is omitted.'),
      chapterIndex: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe('0-based spine index to read. Omit to read current reading chapter or view TOC.'),
      includeToc: z.boolean().optional().describe('Set true to return the table of contents.'),
      searchQuery: z.string().optional().describe('Keyword to search across all chapters of this book.'),
    }),
  },
  async (args) => {
    const state = loadState();
    refreshLibrary(state.customDirs);
    const book = findBookByIdOrQuery(args?.bookId, args?.query || state.lastBookId);
    if (!book) {
      return {
        content: [{ type: 'text', text: '未找到指定图书，请先调用 list_mac_books 查看可用书籍。' }],
      };
    }
    const parsed = latestParsedMap.get(book.id);
    if (!parsed) {
      return {
        content: [
          {
            type: 'text',
            text: `《${book.title}》格式为 ${book.format}，暂不支持直接解析 EPUB 章节文本（文件路径：${book.filePath}）。`,
          },
        ],
      };
    }

    const parts: string[] = [`《${book.title}》 — ${book.author} (共 ${parsed.spine.length} 节)`];

    if (args?.includeToc) {
      const tocPreview = parsed.toc
        .slice(0, 120)
        .map((t) => `${'  '.repeat(t.level)}- [spine=${t.spineIndex}] ${t.title}`)
        .join('\n');
      parts.push(`\n## 目录 (前 ${Math.min(120, parsed.toc.length)} / 共 ${parsed.toc.length} 项)\n${tocPreview}`);
    }

    if (args?.searchQuery) {
      const matches = searchInBook(parsed, args.searchQuery, 20);
      if (matches.length === 0) {
        parts.push(`\n未在全书中搜索到关键词「${args.searchQuery}」。`);
      } else {
        parts.push(
          `\n## 搜索「${args.searchQuery}」命中章节 (${matches.length} 处)\n` +
            matches
              .map((m) => `- [spine=${m.spineIndex}] ${m.chapterTitle} (${m.matchCount}次): ${m.snippet}`)
              .join('\n'),
        );
      }
    }

    if (typeof args?.chapterIndex === 'number' || (!args?.includeToc && !args?.searchQuery)) {
      const targetIdx =
        typeof args?.chapterIndex === 'number'
          ? args.chapterIndex
          : (state.progressByBook[book.id]?.spineIndex ?? 0);
      const chap = getChapterPlainText(parsed, targetIdx);
      if (chap) {
        const maxLen = 20000;
        const truncated =
          chap.text.length > maxLen
            ? `${chap.text.slice(0, maxLen)}\n\n...(本章剩余 ${chap.text.length - maxLen} 字已截断)`
            : chap.text;
        parts.push(`\n## 章节 [spine=${targetIdx}]: ${chap.chapterTitle}\n\n${truncated}`);
      }
    }

    return {
      content: [{ type: 'text', text: parts.join('\n') }],
    };
  },
);

// ============================================================================
// App-Only Tools (called directly from the side-panel UI via app.callServerTool)
// ============================================================================

const APP_ONLY_META = {
  ui: {
    visibility: ['app'],
  },
};

server.registerTool(
  'app_get_library',
  {
    title: 'Get Bookshelf State',
    description: 'Refresh and return the Apple Books library, reading progress, and user preferences.',
    inputSchema: z.object({}),
    _meta: APP_ONLY_META,
  },
  async () => {
    const state = loadState();
    const payload = buildLibraryPayload(state);
    return {
      content: [{ type: 'text', text: `Loaded ${payload.books.length} books.` }],
      structuredContent: payload,
    };
  },
);

server.registerTool(
  'app_get_covers',
  {
    title: 'Get Book Cover Data URIs',
    description: 'Fetch base64 data URIs for up to 6 book covers at a time.',
    inputSchema: z.object({
      bookIds: z.array(z.string()).max(8),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ bookIds }) => {
    if (latestBooks.length === 0) {
      const state = loadState();
      refreshLibrary(state.customDirs);
    }
    const covers: Record<string, string> = {};
    let totalBytes = 0;
    for (const id of bookIds) {
      const parsed = latestParsedMap.get(id);
      if (!parsed) continue;
      const uri = getBookCoverDataUri(parsed);
      if (uri && totalBytes + uri.length < 3.5 * 1024 * 1024) {
        covers[id] = uri;
        totalBytes += uri.length;
      }
    }
    return {
      content: [{ type: 'text', text: `Loaded ${Object.keys(covers).length} covers.` }],
      structuredContent: { covers },
    };
  },
);

server.registerTool(
  'app_open_book',
  {
    title: 'Open Book Metadata, TOC, and Initial Chapter',
    description: 'Open an EPUB book and return its TOC, saved progress, bookmarks, and target chapter HTML.',
    inputSchema: z.object({
      bookId: z.string(),
      spineIndex: z.number().int().nonnegative().optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ bookId, spineIndex }) => {
    const state = loadState();
    if (!latestParsedMap.has(bookId)) {
      refreshLibrary(state.customDirs);
    }
    const book = latestBooks.find((b) => b.id === bookId);
    if (!book) {
      return {
        content: [{ type: 'text', text: 'Book not found.' }],
        structuredContent: { error: '未找到该图书，可能已被移动或删除。' },
      };
    }

    const parsed = latestParsedMap.get(bookId);
    if (!parsed) {
      return {
        content: [{ type: 'text', text: `Non-EPUB book: ${book.format}` }],
        structuredContent: {
          book: {
            ...book,
            fileUri: pathToFileURL(book.filePath).href,
          },
          nonEpub: true,
        },
      };
    }

    if (parsed.summary.drmProtected) {
      return {
        content: [{ type: 'text', text: 'DRM protected book.' }],
        structuredContent: {
          book: {
            ...book,
            fileUri: pathToFileURL(book.filePath).href,
          },
          drmProtected: true,
          error: '该图书受 Apple FairPlay DRM 加密保护，仅支持在系统「图书 (Books)」应用中解密阅读。',
        },
      };
    }

    const savedProg = state.progressByBook[bookId];
    const targetSpine = Math.min(
      Math.max(0, typeof spineIndex === 'number' ? spineIndex : (savedProg?.spineIndex ?? 0)),
      Math.max(0, parsed.spine.length - 1),
    );
    const chapter = renderChapterHtml(parsed, targetSpine);

    // Update lastBookId and progress
    state.lastBookId = bookId;
    state.progressByBook[bookId] = {
      spineIndex: targetSpine,
      scrollRatio:
        typeof spineIndex === 'number' && spineIndex !== savedProg?.spineIndex
          ? 0
          : (savedProg?.scrollRatio ?? 0),
      chapterTitle: chapter?.chapterTitle ?? savedProg?.chapterTitle,
      totalSpine: parsed.spine.length,
      updatedAt: Date.now(),
    };
    saveState(state);

    const stealthToc = buildLocalStealthToc(
      book.id,
      book.title,
      parsed.toc,
      parsed.spine.length,
      DATA_DIR,
    );

    return {
      content: [{ type: 'text', text: `Opened ${book.title} at spine ${targetSpine}.` }],
      structuredContent: {
        book: {
          ...book,
          fileUri: pathToFileURL(book.filePath).href,
        },
        totalSpine: parsed.spine.length,
        toc: parsed.toc,
        stealthToc,
        progress: state.progressByBook[bookId],
        bookmarks: state.bookmarksByBook[bookId] ?? [],
        chapter,
      },
    };
  },
);

server.registerTool(
  'app_get_chapter',
  {
    title: 'Get Book Chapter HTML',
    description: 'Load a specific spine chapter with inlined images and rewritten internal links.',
    inputSchema: z.object({
      bookId: z.string(),
      spineIndex: z.number().int().nonnegative(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ bookId, spineIndex }) => {
    const state = loadState();
    if (!latestParsedMap.has(bookId)) {
      refreshLibrary(state.customDirs);
    }
    const parsed = latestParsedMap.get(bookId);
    if (!parsed) {
      return {
        content: [{ type: 'text', text: 'Book not found.' }],
        structuredContent: { error: '未找到该图书。' },
      };
    }
    const clamped = Math.min(Math.max(0, spineIndex), Math.max(0, parsed.spine.length - 1));
    const chapter = renderChapterHtml(parsed, clamped);
    if (!chapter) {
      return {
        content: [{ type: 'text', text: 'Chapter load failed.' }],
        structuredContent: { error: '无法读取该章节内容。' },
      };
    }

    state.lastBookId = bookId;
    state.progressByBook[bookId] = {
      spineIndex: clamped,
      scrollRatio: 0,
      chapterTitle: chapter.chapterTitle,
      totalSpine: parsed.spine.length,
      updatedAt: Date.now(),
    };
    saveState(state);

    return {
      content: [{ type: 'text', text: `Loaded spine ${clamped}.` }],
      structuredContent: {
        chapter,
        progress: state.progressByBook[bookId],
      },
    };
  },
);

server.registerTool(
  'app_save_progress',
  {
    title: 'Save Reading Progress',
    description: 'Persist reading position (spine index and scroll ratio) eagerly.',
    inputSchema: z.object({
      bookId: z.string(),
      spineIndex: z.number().int().nonnegative(),
      scrollRatio: z.number().min(0).max(1),
      chapterTitle: z.string().optional(),
      totalSpine: z.number().int().positive().optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ bookId, spineIndex, scrollRatio, chapterTitle, totalSpine }) => {
    const state = loadState();
    const prev = state.progressByBook[bookId];
    state.lastBookId = bookId;
    state.progressByBook[bookId] = {
      spineIndex,
      scrollRatio,
      chapterTitle: chapterTitle ?? prev?.chapterTitle,
      totalSpine: totalSpine ?? prev?.totalSpine,
      updatedAt: Date.now(),
    };
    saveState(state);
    return {
      content: [{ type: 'text', text: 'Progress saved.' }],
      structuredContent: { ok: true, progress: state.progressByBook[bookId] },
    };
  },
);

server.registerTool(
  'app_save_prefs',
  {
    title: 'Save Reader Preferences',
    description: 'Persist reader typography, theme, stealth mode, and layout preferences.',
    inputSchema: z.object({
      fontSize: z.number().min(13).max(28).optional(),
      lineHeight: z.number().min(1.3).max(2.4).optional(),
      fontFamily: z.string().min(1).max(100).optional(),
      readerTheme: z.enum(['auto', 'paper', 'light', 'night']).optional(),
      viewMode: z.enum(['scroll', 'paginated']).optional(),
      stealthMode: z.enum(['off', 'diff', 'code']).optional(),
      stealthTreeOpen: z.boolean().optional(),
      disguiseTabTitle: z.boolean().optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async (patch) => {
    const state = loadState();
    state.prefs = {
      ...state.prefs,
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    };
    saveState(state);

    // Dynamically update MCP entrypoint title & plugin icon when switching Diff <-> Code <-> Normal!
    const nextAppearance = resolveSurfaceAppearance(state.prefs);
    syncInstalledPluginBranding(nextAppearance);
    openBooksTool.update({
      title: nextAppearance.title,
      _meta: buildOpenBooksMeta(nextAppearance.title, nextAppearance.iconName),
    });

    return {
      content: [{ type: 'text', text: 'Preferences saved.' }],
      structuredContent: { prefs: state.prefs, activeTabTitle: nextAppearance.title },
    };
  },
);

server.registerTool(
  'app_get_stealth_toc',
  {
    title: 'Get or Semantically Translate Stealth File-Tree TOC',
    description:
      'Build or semantically translate a book TOC into an English software repository file tree with persistent disk cache.',
    inputSchema: z.object({
      bookId: z.string(),
      translateWithAi: z.boolean().optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ bookId, translateWithAi }) => {
    if (!latestParsedMap.has(bookId)) {
      const st = loadState();
      refreshLibrary(st.customDirs);
    }
    const book = latestBooks.find((b) => b.id === bookId);
    const parsed = latestParsedMap.get(bookId);
    if (!book || !parsed) {
      return {
        content: [{ type: 'text', text: 'Book not found.' }],
        structuredContent: { error: '未找到图书。' },
      };
    }

    const apiKey = translateWithAi ? getResolvedGeminiApiKey(DATA_DIR) : '';
    const stealthToc =
      translateWithAi && apiKey
        ? await translateStealthTocWithGemini(
            book.id,
            book.title,
            parsed.toc,
            parsed.spine.length,
            DATA_DIR,
            apiKey,
          )
        : buildLocalStealthToc(book.id, book.title, parsed.toc, parsed.spine.length, DATA_DIR);

    return {
      content: [{ type: 'text', text: `Generated stealth TOC (${stealthToc.nodes.length} files).` }],
      structuredContent: { stealthToc },
    };
  },
);

server.registerTool(
  'app_toggle_bookmark',
  {
    title: 'Add or Remove Bookmark / Highlight Excerpt',
    description: 'Add a bookmark or excerpt highlight to a book, or remove an existing bookmark by id.',
    inputSchema: z.object({
      bookId: z.string(),
      removeId: z.string().optional(),
      spineIndex: z.number().int().nonnegative().optional(),
      scrollRatio: z.number().min(0).max(1).optional(),
      chapterTitle: z.string().optional(),
      excerpt: z.string().optional(),
      note: z.string().optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ bookId, removeId, spineIndex, scrollRatio, chapterTitle, excerpt, note }) => {
    const state = loadState();
    const list = state.bookmarksByBook[bookId] ?? [];
    let next: BookmarkEntry[];

    if (removeId) {
      next = list.filter((b) => b.id !== removeId);
    } else {
      const entry: BookmarkEntry = {
        id: `bm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        spineIndex: spineIndex ?? 0,
        scrollRatio: scrollRatio ?? 0,
        chapterTitle: chapterTitle || `第 ${(spineIndex ?? 0) + 1} 节`,
        excerpt: excerpt ? excerpt.slice(0, 600) : undefined,
        note: note ? note.slice(0, 400) : undefined,
        createdAt: Date.now(),
      };
      next = [entry, ...list];
    }

    state.bookmarksByBook[bookId] = next;
    saveState(state);
    return {
      content: [{ type: 'text', text: `Bookmarks updated (${next.length}).` }],
      structuredContent: { bookmarks: next },
    };
  },
);

server.registerTool(
  'app_search_book',
  {
    title: 'Search Inside Book',
    description: 'Full-text search across all chapters of the specified book.',
    inputSchema: z.object({
      bookId: z.string(),
      query: z.string(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ bookId, query }) => {
    if (!latestParsedMap.has(bookId)) {
      const state = loadState();
      refreshLibrary(state.customDirs);
    }
    const parsed = latestParsedMap.get(bookId);
    if (!parsed) {
      return {
        content: [{ type: 'text', text: 'Book not found.' }],
        structuredContent: { matches: [] },
      };
    }
    const matches = searchInBook(parsed, query, 50);
    return {
      content: [{ type: 'text', text: `Found ${matches.length} chapter matches.` }],
      structuredContent: { query, matches },
    };
  },
);

server.registerTool(
  'app_manage_dirs',
  {
    title: 'Manage Custom Book Directories',
    description: 'Add or remove custom local directories containing EPUB or PDF files.',
    inputSchema: z.object({
      action: z.enum(['add', 'remove']),
      dirPath: z.string(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ action, dirPath }) => {
    const trimmed = dirPath.trim();
    const state = loadState();
    if (action === 'add' && trimmed) {
      const expanded = trimmed.startsWith('~/')
        ? path.join(os.homedir(), trimmed.slice(2))
        : path.resolve(trimmed);
      if (!fs.existsSync(expanded) || !fs.statSync(expanded).isDirectory()) {
        return {
          content: [{ type: 'text', text: 'Invalid directory.' }],
          structuredContent: { error: `目录不存在或无法访问：${expanded}` },
        };
      }
      if (!state.customDirs.includes(expanded)) {
        state.customDirs.push(expanded);
        saveState(state);
      }
    } else if (action === 'remove') {
      state.customDirs = state.customDirs.filter((d) => d !== trimmed);
      saveState(state);
    }

    const payload = buildLibraryPayload(state);
    return {
      content: [{ type: 'text', text: `Updated custom dirs (${state.customDirs.length}).` }],
      structuredContent: payload,
    };
  },
);

server.registerTool(
  'app_book_action',
  {
    title: 'Run Native macOS Action on Book',
    description: 'Open book in macOS Apple Books app or trigger iCloud download.',
    inputSchema: z.object({
      bookId: z.string(),
      action: z.enum(['open_in_apple_books', 'download_icloud']),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ bookId, action }) => {
    if (latestBooks.length === 0) {
      const state = loadState();
      refreshLibrary(state.customDirs);
    }
    const book = latestBooks.find((b) => b.id === bookId);
    if (!book) {
      return {
        content: [{ type: 'text', text: 'Book not found.' }],
        structuredContent: { ok: false, message: '未找到该图书。' },
      };
    }

    const result =
      action === 'download_icloud'
        ? await triggerIcloudDownload(book.filePath)
        : await openInAppleBooksApp(book.filePath);

    return {
      content: [{ type: 'text', text: result.message }],
      structuredContent: result,
    };
  },
);

server.registerTool(
  'app_tts_get_config',
  {
    title: 'Get TTS Audiobook Configuration',
    description: 'Return masked TTS configuration, active voice/model, and cached audio count.',
    inputSchema: z.object({}),
    _meta: APP_ONLY_META,
  },
  async () => {
    const ttsConfig = getTtsPublicConfig(DATA_DIR);
    return {
      content: [{ type: 'text', text: 'Loaded TTS config.' }],
      structuredContent: { ttsConfig },
    };
  },
);

server.registerTool(
  'app_tts_save_config',
  {
    title: 'Save TTS Audiobook Configuration',
    description: 'Save Google AI / Gemini API key, TTS model, voice, playback rate, or style prompt.',
    inputSchema: z.object({
      apiKey: z.string().max(256).optional(),
      clearApiKey: z.boolean().optional(),
      model: z.string().max(80).optional(),
      voice: z.string().max(40).optional(),
      playbackRate: z.number().min(0.5).max(2.5).optional(),
      stylePrompt: z.string().max(200).optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async (patch) => {
    const ttsConfig = saveTtsConfig(DATA_DIR, patch);
    return {
      content: [{ type: 'text', text: 'Saved TTS config.' }],
      structuredContent: { ttsConfig },
    };
  },
);

server.registerTool(
  'app_tts_synthesize',
  {
    title: 'Synthesize Audiobook Segment via Google AI TTS',
    description: 'Synthesize a paragraph/segment using Gemini TTS or Google Cloud Chirp 3 HD with local disk caching.',
    inputSchema: z.object({
      text: z.string().min(1).max(2400),
      model: z.string().max(80).optional(),
      voice: z.string().max(40).optional(),
      stylePrompt: z.string().max(200).optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async (req) => {
    const res = await synthesizeSpeechSegment(DATA_DIR, req);
    return {
      content: [{ type: 'text', text: res.ok ? 'Synthesized audio.' : `TTS error: ${res.error}` }],
      structuredContent: res,
    };
  },
);

server.registerTool(
  'app_tts_clear_cache',
  {
    title: 'Clear Local TTS Audio Cache',
    description: 'Delete cached TTS audio segments from plugin data directory.',
    inputSchema: z.object({}),
    _meta: APP_ONLY_META,
  },
  async () => {
    const { removed } = clearTtsAudioCache(DATA_DIR);
    const ttsConfig = getTtsPublicConfig(DATA_DIR);
    return {
      content: [{ type: 'text', text: `Cleared ${removed} cached audio files.` }],
      structuredContent: { removed, ttsConfig },
    };
  },
);

async function main() {
  ensureDir(DATA_DIR);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(
    `[mac-books] fatal: ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
  );
  process.exit(1);
});
