import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps/app-with-deps';
import DOMPurify from 'dompurify';
import { z } from 'zod';

interface ReadingProgress {
  spineIndex: number;
  scrollRatio: number;
  chapterTitle?: string;
  totalSpine?: number;
  updatedAt: number;
}

interface BookmarkEntry {
  id: string;
  spineIndex: number;
  scrollRatio: number;
  chapterTitle: string;
  excerpt?: string;
  note?: string;
  createdAt: number;
}

interface ReaderPrefs {
  fontSize: number;
  lineHeight: number;
  fontFamily: string;
  readerTheme: 'auto' | 'paper' | 'light' | 'night';
  viewMode: 'scroll' | 'paginated';
}

interface FontPreset {
  id: string;
  label: string;
  stack: string;
}

const FONT_PRESETS: FontPreset[] = [
  { id: 'songti', label: '宋体', stack: '"Songti SC", "STSong", "Noto Serif CJK SC", Georgia, serif' },
  { id: 'kaiti', label: '楷体', stack: '"Kaiti SC", "STKaiti", "BiauKaiHK", Georgia, serif' },
  { id: 'fangsong', label: '仿宋', stack: '"STFangsong", "FangSong", "Songti SC", Georgia, serif' },
  { id: 'pingfang', label: '苹方', stack: '"PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif' },
  { id: 'lantinghei', label: '兰亭黑', stack: '"Lantinghei SC", "Hiragino Sans GB", "PingFang SC", sans-serif' },
  { id: 'yuanti', label: '圆体', stack: '"Yuanti SC", "Hiragino Maru Gothic ProN", "PingFang SC", sans-serif' },
  { id: 'hiragino', label: '冬青黑', stack: '"Hiragino Sans GB", "Hiragino Sans", "PingFang SC", sans-serif' },
  { id: 'system', label: '系统', stack: 'var(--font-sans, -apple-system, BlinkMacSystemFont, sans-serif)' },
  { id: 'newyork', label: 'New York', stack: 'ui-serif, "New York", "Songti SC", Georgia, serif' },
  { id: 'charter', label: 'Charter', stack: '"Charter", "Songti SC", Georgia, serif' },
  { id: 'palatino', label: 'Palatino', stack: '"Palatino", "Songti SC", Georgia, serif' },
  { id: 'georgia', label: 'Georgia', stack: '"Georgia", "Songti SC", serif' },
];

const FONT_ALIAS: Record<string, string> = {
  serif: 'songti',
  sans: 'pingfang',
};

function normalizeFontKey(raw: string): string {
  return FONT_ALIAS[raw] ?? raw;
}

function sanitizeCustomFontName(raw: string): string {
  return raw.replace(/["'\\;{}<>]/g, '').trim().slice(0, 64);
}

function resolveFontStack(fontFamily: string): string {
  const key = normalizeFontKey(fontFamily);
  if (key.startsWith('custom:')) {
    const customName = sanitizeCustomFontName(key.slice('custom:'.length));
    if (customName) {
      return `"${customName}", "Songti SC", "PingFang SC", serif`;
    }
  }
  const preset = FONT_PRESETS.find((f) => f.id === key);
  return preset ? preset.stack : FONT_PRESETS[0].stack;
}

interface BookItem {
  id: string;
  title: string;
  author: string;
  publisher?: string;
  language?: string;
  description?: string;
  format: 'epub-dir' | 'epub-zip' | 'pdf' | 'icloud-placeholder';
  sourceLabel: string;
  filePath: string;
  fileUri: string;
  sizeBytes: number;
  updatedAt: number;
  chapterCount: number;
  hasCover: boolean;
  drmProtected: boolean;
  progress: ReadingProgress | null;
  bookmarksCount: number;
}

interface TocItem {
  title: string;
  spineIndex: number;
  anchor?: string;
  level: number;
}

interface ChapterContent {
  bookId: string;
  spineIndex: number;
  totalSpine: number;
  chapterTitle: string;
  html: string;
  plainTextLength: number;
}

interface SearchMatch {
  spineIndex: number;
  chapterTitle: string;
  snippet: string;
  matchCount: number;
}

interface ScannedSource {
  path: string;
  label: string;
  accessible: boolean;
  bookCount: number;
}

interface LibraryPayload {
  books?: BookItem[];
  lastBookId?: string | null;
  prefs?: ReaderPrefs;
  customDirs?: string[];
  scannedSources?: ScannedSource[];
  initialBookId?: string | null;
  initialChapterIndex?: number | null;
  initialView?: 'shelf' | 'reader';
}

// Strip inline hardcoded colors/font-sizes from messy EPUB XHTML so reader themes & font controls always win
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node instanceof HTMLElement && node.hasAttribute('style')) {
    const textAlign = node.style.textAlign;
    const fontWeight = node.style.fontWeight;
    const fontStyle = node.style.fontStyle;
    node.removeAttribute('style');
    if (textAlign === 'center' || textAlign === 'right') node.style.textAlign = textAlign;
    if (fontWeight === 'bold' || Number(fontWeight) >= 600) node.style.fontWeight = '600';
    if (fontStyle === 'italic') node.style.fontStyle = 'italic';
  }
});

const FALLBACK_GRADIENTS = [
  'linear-gradient(145deg, #c2410c 0%, #7c2d12 100%)',
  'linear-gradient(145deg, #1d4ed8 0%, #1e3a8a 100%)',
  'linear-gradient(145deg, #0f766e 0%, #134e4a 100%)',
  'linear-gradient(145deg, #6d28d9 0%, #4c1d95 100%)',
  'linear-gradient(145deg, #be123c 0%, #881337 100%)',
  'linear-gradient(145deg, #374151 0%, #111827 100%)',
  'linear-gradient(145deg, #b45309 0%, #78350f 100%)',
];

function gradientForId(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_GRADIENTS[hash % FALLBACK_GRADIENTS.length];
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Icons
const ICON_BOOK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>`;
const ICON_SEARCH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`;
const ICON_REFRESH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>`;
const ICON_FOLDER = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`;
const ICON_BACK = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`;
const ICON_TOC = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/></svg>`;
const ICON_BOOKMARK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>`;
const ICON_BOOKMARK_FILL = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>`;
const ICON_TRASH = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`;
const ICON_EXTERNAL = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" x2="21" y1="14" y2="3"/></svg>`;

const app = new App({ name: 'Mac Books', version: '0.1.0' }, {}, { autoResize: false });

const state = {
  connected: false,
  canMessage: false,
  canUpdateContext: false,

  view: 'shelf' as 'shelf' | 'reader',
  loadingLibrary: true,
  books: [] as BookItem[],
  covers: new Map<string, string>(),
  lastBookId: '' as string,
  shelfQuery: '',
  sourcesOpen: false,
  customDirs: [] as string[],
  scannedSources: [] as ScannedSource[],

  prefs: {
    fontSize: 17,
    lineHeight: 1.8,
    fontFamily: 'songti',
    readerTheme: 'auto',
    viewMode: 'scroll',
  } as ReaderPrefs,

  // Reader active state
  activeBook: null as BookItem | null,
  toc: [] as TocItem[],
  bookmarks: [] as BookmarkEntry[],
  chapter: null as ChapterContent | null,
  loadingChapter: false,
  readerError: '',
  scrollRatio: 0,

  // Paginated state
  pageIndex: 0,
  totalPages: 1,

  // Overlays inside reader
  overlay: null as null | 'toc' | 'search' | 'prefs',
  tocTab: 'toc' as 'toc' | 'bookmarks',
  tocFilter: '',
  bookSearchQuery: '',
  bookSearchLoading: false,
  bookSearchMatches: [] as SearchMatch[],
  highlightKeyword: '',

  // Selection toolbar
  selectionText: '',
  selectionX: 0,
  selectionY: 0,

  // Image zoom lightbox
  lightboxSrc: '',
};

let toastTimer: number | null = null;
let saveProgressTimer: number | null = null;
let coverFetchInFlight = false;
let isRestoringPosition = false;

function showToast(msg: string): void {
  let el = document.getElementById('mb-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'mb-toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el?.classList.remove('show');
  }, 1800);
}

function applyPrefsToCss(): void {
  const root = document.documentElement;
  root.style.setProperty('--reader-font-size', `${state.prefs.fontSize}px`);
  root.style.setProperty('--reader-line-height', String(state.prefs.lineHeight));
  root.style.setProperty('--reader-font-family', resolveFontStack(state.prefs.fontFamily));

  const shell = document.querySelector('.reader-shell');
  if (shell) {
    shell.classList.remove('reader-theme-paper', 'reader-theme-light', 'reader-theme-night');
    if (state.prefs.readerTheme !== 'auto') {
      shell.classList.add(`reader-theme-${state.prefs.readerTheme}`);
    }
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// ============================================================================
// Cover Batch Streaming
// ============================================================================

async function loadMissingCovers(): Promise<void> {
  if (coverFetchInFlight || !state.connected) return;
  const missing = state.books
    .filter((b) => b.hasCover && !state.covers.has(b.id))
    .map((b) => b.id);
  if (missing.length === 0) return;

  coverFetchInFlight = true;
  try {
    for (let i = 0; i < missing.length; i += 4) {
      const batch = missing.slice(i, i + 4);
      const res = await app.callServerTool({
        name: 'app_get_covers',
        arguments: { bookIds: batch },
      });
      const covers = (res.structuredContent as { covers?: Record<string, string> } | undefined)?.covers;
      if (covers) {
        for (const [id, dataUri] of Object.entries(covers)) {
          state.covers.set(id, dataUri);
          // Surgical DOM update if currently on shelf
          document.querySelectorAll<HTMLElement>(`[data-cover-slot="${id}"]`).forEach((slot) => {
            slot.innerHTML = `<img class="book-cover-img" src="${dataUri}" alt="" />`;
          });
        }
      }
    }
  } catch {
    // ignore cover load errors
  } finally {
    coverFetchInFlight = false;
  }
}

// ============================================================================
// Server Calls
// ============================================================================

function applyLibraryPayload(payload: LibraryPayload | undefined, allowAutoOpen = false): void {
  if (!payload) return;
  if (Array.isArray(payload.books)) state.books = payload.books;
  if (payload.lastBookId !== undefined) state.lastBookId = payload.lastBookId || '';
  if (payload.prefs) {
    state.prefs = { ...state.prefs, ...payload.prefs };
    applyPrefsToCss();
  }
  if (Array.isArray(payload.customDirs)) state.customDirs = payload.customDirs;
  if (Array.isArray(payload.scannedSources)) state.scannedSources = payload.scannedSources;
  state.loadingLibrary = false;

  if (allowAutoOpen && payload.initialBookId) {
    void openBook(payload.initialBookId, payload.initialChapterIndex ?? undefined);
    return;
  }

  renderRoot();
  void loadMissingCovers();
}

async function refreshLibrary(): Promise<void> {
  if (!state.connected) return;
  state.loadingLibrary = true;
  renderRoot();
  try {
    const res = await app.callServerTool({
      name: 'app_get_library',
      arguments: {},
    });
    applyLibraryPayload(res.structuredContent as LibraryPayload, false);
    showToast('已同步 Mac Books 书库');
  } catch (err) {
    state.loadingLibrary = false;
    renderRoot();
    showToast(`刷新失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function openBook(bookId: string, spineIndex?: number, anchor?: string): Promise<void> {
  const book = state.books.find((b) => b.id === bookId);
  if (!book) return;

  // Handle iCloud placeholder
  if (book.format === 'icloud-placeholder') {
    showToast('正在请求 iCloud 下载图书…');
    const res = await app.callServerTool({
      name: 'app_book_action',
      arguments: { bookId, action: 'download_icloud' },
    });
    const msg = (res.structuredContent as { message?: string } | undefined)?.message || '已触发下载';
    showToast(msg);
    return;
  }

  // Handle PDF: try opening in Antigravity fileView side tab, or offer Apple Books
  if (book.format === 'pdf') {
    try {
      const paneRes = await app.request(
        {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri: book.fileUri },
        },
        z.object({ isError: z.boolean().optional() }).passthrough(),
      );
      if (!paneRes.isError) {
        showToast('已在侧边栏文件标签页打开 PDF');
        return;
      }
    } catch {
      // Fallback to Apple Books
    }
    const res = await app.callServerTool({
      name: 'app_book_action',
      arguments: { bookId, action: 'open_in_apple_books' },
    });
    showToast((res.structuredContent as { message?: string } | undefined)?.message || '已在图书应用中打开');
    return;
  }

  if (saveProgressTimer !== null) {
    window.clearTimeout(saveProgressTimer);
    saveProgressTimer = null;
  }
  state.view = 'reader';
  state.activeBook = book;
  state.loadingChapter = true;
  state.readerError = '';
  state.overlay = null;
  state.selectionText = '';
  state.pageIndex = 0;
  state.totalPages = 1;
  renderRoot();

  try {
    const res = await app.callServerTool({
      name: 'app_open_book',
      arguments: {
        bookId,
        ...(typeof spineIndex === 'number' ? { spineIndex } : {}),
      },
    });
    const data = res.structuredContent as {
      error?: string;
      drmProtected?: boolean;
      book?: BookItem;
      toc?: TocItem[];
      progress?: ReadingProgress;
      bookmarks?: BookmarkEntry[];
      chapter?: ChapterContent;
    };

    if (data?.error) {
      state.loadingChapter = false;
      state.readerError = data.error;
      renderRoot();
      return;
    }

    state.toc = data?.toc ?? [];
    state.bookmarks = data?.bookmarks ?? [];
    state.chapter = data?.chapter ?? null;
    state.scrollRatio = data?.progress?.scrollRatio ?? 0;
    state.pageIndex = 0;
    state.lastBookId = bookId;
    state.loadingChapter = false;

    // Update book progress in local shelf cache
    if (data?.progress) {
      book.progress = data.progress;
    }

    isRestoringPosition = true;
    renderRoot();
    restorePositionAfterChapterLoad(anchor);
  } catch (err) {
    state.loadingChapter = false;
    state.readerError = `加载图书失败：${err instanceof Error ? err.message : String(err)}`;
    renderRoot();
  }
}

async function loadChapter(
  spineIndex: number,
  opts?: { anchor?: string; jumpToEndPage?: boolean; highlight?: string; targetRatio?: number },
): Promise<void> {
  if (!state.activeBook || state.loadingChapter) return;
  const total = state.chapter?.totalSpine ?? state.activeBook.chapterCount;
  if (spineIndex < 0 || (total > 0 && spineIndex >= total)) return;

  if (saveProgressTimer !== null) {
    window.clearTimeout(saveProgressTimer);
    saveProgressTimer = null;
  }
  state.loadingChapter = true;
  state.selectionText = '';
  state.highlightKeyword = opts?.highlight ?? '';
  updateReaderChrome();

  try {
    const res = await app.callServerTool({
      name: 'app_get_chapter',
      arguments: {
        bookId: state.activeBook.id,
        spineIndex,
      },
    });
    const data = res.structuredContent as {
      error?: string;
      chapter?: ChapterContent;
      progress?: ReadingProgress;
    };
    state.loadingChapter = false;
    if (data?.error || !data?.chapter) {
      showToast(data?.error || '加载章节失败');
      updateReaderChrome();
      return;
    }

    state.chapter = data.chapter;
    state.scrollRatio = opts?.targetRatio ?? 0;
    state.pageIndex = 0;
    if (data.progress && state.activeBook) {
      state.activeBook.progress = data.progress;
    }

    isRestoringPosition = true;
    renderChapterIntoDom();
    if (state.prefs.viewMode === 'scroll' && state.scrollRatio === 0 && !opts?.anchor && !state.highlightKeyword) {
      const vp = document.getElementById('reader-viewport');
      if (vp) vp.scrollTop = 0;
    }
    updateReaderChrome();
    restorePositionAfterChapterLoad(opts?.anchor, opts?.jumpToEndPage);
  } catch (err) {
    state.loadingChapter = false;
    showToast(`章节读取失败：${err instanceof Error ? err.message : String(err)}`);
    updateReaderChrome();
  }
}

function scheduleSaveProgress(): void {
  if (!state.activeBook || !state.chapter) return;
  if (saveProgressTimer !== null) window.clearTimeout(saveProgressTimer);
  const bookId = state.activeBook.id;
  const spineIndex = state.chapter.spineIndex;
  const scrollRatio = Math.min(1, Math.max(0, state.scrollRatio));
  const chapterTitle = state.chapter.chapterTitle;
  const totalSpine = state.chapter.totalSpine;

  if (state.activeBook.progress) {
    state.activeBook.progress.spineIndex = spineIndex;
    state.activeBook.progress.scrollRatio = scrollRatio;
    state.activeBook.progress.chapterTitle = chapterTitle;
    state.activeBook.progress.updatedAt = Date.now();
  } else {
    state.activeBook.progress = {
      spineIndex,
      scrollRatio,
      chapterTitle,
      totalSpine,
      updatedAt: Date.now(),
    };
  }

  saveProgressTimer = window.setTimeout(() => {
    void app.callServerTool({
      name: 'app_save_progress',
      arguments: {
        bookId,
        spineIndex,
        scrollRatio,
        chapterTitle,
        totalSpine,
      },
    });
  }, 450);
}

async function updatePrefs(patch: Partial<ReaderPrefs>): Promise<void> {
  const viewModeChanged = patch.viewMode && patch.viewMode !== state.prefs.viewMode;
  state.prefs = { ...state.prefs, ...patch };
  applyPrefsToCss();

  if (viewModeChanged) {
    renderRoot();
    restorePositionAfterChapterLoad();
  } else {
    if (state.prefs.viewMode === 'paginated') {
      recalculatePagination(true);
    }
    renderReaderOverlay();
    updateReaderChrome();
  }

  try {
    await app.callServerTool({
      name: 'app_save_prefs',
      arguments: patch,
    });
  } catch {
    // ignore
  }
}

// ============================================================================
// Pagination & Scroll Restoration
// ============================================================================

function measurePagination(): void {
  const viewport = document.getElementById('reader-viewport');
  const article = document.getElementById('reader-article');
  if (!viewport || !article || state.prefs.viewMode !== 'paginated') return;

  const vw = Math.max(240, viewport.clientWidth);
  const colWidth = vw - 40;
  const prevTransition = article.style.transition;
  article.style.transition = 'none';
  article.style.columnWidth = `${colWidth}px`;
  article.style.columnGap = '40px';
  article.style.transform = 'translateX(0px)';

  const totalWidth = article.scrollWidth;
  state.totalPages = Math.max(1, Math.round((totalWidth + 40) / vw));
  article.style.transition = prevTransition;
}

function recalculatePagination(preserveRatio = false): void {
  if (state.prefs.viewMode !== 'paginated') return;
  measurePagination();

  if (preserveRatio) {
    state.pageIndex = Math.min(
      state.totalPages - 1,
      Math.max(0, Math.round(state.scrollRatio * Math.max(0, state.totalPages - 1))),
    );
  } else {
    state.pageIndex = Math.min(state.totalPages - 1, Math.max(0, state.pageIndex));
  }

  applyPageTransform(false);
}

function applyPageTransform(shouldSave = true, instant = false): void {
  const viewport = document.getElementById('reader-viewport');
  const article = document.getElementById('reader-article');
  if (!viewport || !article || state.prefs.viewMode !== 'paginated') return;
  const vw = viewport.clientWidth;
  if (instant) {
    article.style.transition = 'none';
    article.style.transform = `translateX(${-state.pageIndex * vw}px)`;
    void article.offsetWidth;
    article.style.transition = '';
  } else {
    article.style.transform = `translateX(${-state.pageIndex * vw}px)`;
  }
  state.scrollRatio = state.totalPages > 1 ? state.pageIndex / (state.totalPages - 1) : 0;
  updateReaderChrome();
  if (shouldSave) {
    scheduleSaveProgress();
  }
}

function stepPage(delta: number): void {
  if (!state.chapter) return;
  if (state.prefs.viewMode === 'paginated') {
    const next = state.pageIndex + delta;
    if (next >= 0 && next < state.totalPages) {
      state.pageIndex = next;
      applyPageTransform(true);
      return;
    }
    if (delta > 0 && state.chapter.spineIndex + 1 < state.chapter.totalSpine) {
      void loadChapter(state.chapter.spineIndex + 1);
    } else if (delta < 0 && state.chapter.spineIndex > 0) {
      void loadChapter(state.chapter.spineIndex - 1, { jumpToEndPage: true });
    }
  } else {
    if (delta > 0 && state.chapter.spineIndex + 1 < state.chapter.totalSpine) {
      void loadChapter(state.chapter.spineIndex + 1);
    } else if (delta < 0 && state.chapter.spineIndex > 0) {
      void loadChapter(state.chapter.spineIndex - 1);
    }
  }
}

function restorePositionAfterChapterLoad(anchor?: string, jumpToEndPage?: boolean): void {
  const viewport = document.getElementById('reader-viewport');
  if (!viewport) {
    isRestoringPosition = false;
    return;
  }

  requestAnimationFrame(() => {
    try {
      if (state.prefs.viewMode === 'paginated') {
        measurePagination();
        if (jumpToEndPage) {
          state.pageIndex = Math.max(0, state.totalPages - 1);
        } else if (anchor) {
          const targetEl =
            document.getElementById(anchor) ||
            viewport.querySelector(`[name="${CSS.escape(anchor)}"]`);
          if (targetEl instanceof HTMLElement) {
            const vw = Math.max(1, viewport.clientWidth);
            state.pageIndex = Math.min(
              state.totalPages - 1,
              Math.max(0, Math.floor(targetEl.offsetLeft / vw)),
            );
          } else {
            state.pageIndex = 0;
          }
        } else if (state.highlightKeyword) {
          const firstMark = viewport.querySelector('mark.search-hit');
          if (firstMark instanceof HTMLElement) {
            const vw = Math.max(1, viewport.clientWidth);
            state.pageIndex = Math.min(
              state.totalPages - 1,
              Math.max(0, Math.floor(firstMark.offsetLeft / vw)),
            );
          } else {
            state.pageIndex = 0;
          }
        } else {
          state.pageIndex = Math.min(
            state.totalPages - 1,
            Math.max(0, Math.round(state.scrollRatio * Math.max(0, state.totalPages - 1))),
          );
        }
        applyPageTransform(Boolean(jumpToEndPage || anchor), true);
      } else {
        if (anchor) {
          const targetEl =
            document.getElementById(anchor) ||
            viewport.querySelector(`[name="${CSS.escape(anchor)}"]`);
          if (targetEl instanceof HTMLElement) {
            targetEl.scrollIntoView({ block: 'start' });
            return;
          }
        }
        if (state.highlightKeyword) {
          const firstMark = viewport.querySelector('mark.search-hit');
          if (firstMark instanceof HTMLElement) {
            firstMark.scrollIntoView({ block: 'center' });
            return;
          }
        }
        const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        viewport.scrollTop = Math.round(state.scrollRatio * maxScroll);
      }
    } finally {
      isRestoringPosition = false;
    }
  });
}

// ============================================================================
// Rendering: Bookshelf & Reader
// ============================================================================

function renderBookCoverInner(book: BookItem): string {
  const coverUri = state.covers.get(book.id);
  if (coverUri) {
    return `<img class="book-cover-img" src="${coverUri}" alt="" />`;
  }
  return `
    <div class="book-cover-fallback" style="background: ${gradientForId(book.id)}">
      <div class="book-cover-fallback-title">${escapeHtml(book.title)}</div>
      <div class="book-cover-fallback-author">${escapeHtml(book.author)}</div>
    </div>
  `;
}

function renderShelfView(): string {
  const q = state.shelfQuery.trim().toLowerCase();
  const filtered = q
    ? state.books.filter(
        (b) => b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q),
      )
    : state.books;

  const continueBook =
    (!q && state.lastBookId ? state.books.find((b) => b.id === state.lastBookId && b.progress) : null) ||
    (!q ? state.books.find((b) => b.progress) : null);

  let continueHtml = '';
  if (continueBook && continueBook.progress) {
    const total = Math.max(1, continueBook.progress.totalSpine || continueBook.chapterCount || 1);
    const pct = Math.min(100, Math.max(1, Math.round(((continueBook.progress.spineIndex + 1) / total) * 100)));
    continueHtml = `
      <div class="continue-card" data-open-book="${continueBook.id}">
        <div class="continue-cover" data-cover-slot="${continueBook.id}">
          ${renderBookCoverInner(continueBook)}
        </div>
        <div class="continue-meta">
          <div class="continue-kicker">继续阅读</div>
          <div class="continue-title">${escapeHtml(continueBook.title)}</div>
          <div class="continue-chap">${escapeHtml(continueBook.progress.chapterTitle || `第 ${continueBook.progress.spineIndex + 1} 节`)}</div>
          <div class="continue-prog-row">
            <div class="prog-track"><div class="prog-fill" style="width:${pct}%"></div></div>
            <span class="prog-pct">${pct}%</span>
          </div>
        </div>
      </div>
    `;
  }

  const sourcesDrawerHtml = state.sourcesOpen
    ? `
      <div class="sources-panel">
        <div style="font-weight:600;color:var(--text-primary)">书库来源连接状态</div>
        ${state.scannedSources
          .map(
            (s) => `
          <div class="source-row">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(s.path)}">
              ${s.accessible ? '🟢' : '⚪'} ${escapeHtml(s.label)}
            </span>
            <span style="flex-shrink:0">${s.accessible ? `${s.bookCount} 本` : '未启用'}</span>
          </div>
        `,
          )
          .join('')}
        ${state.customDirs
          .map(
            (d) => `
          <div class="source-row">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(d)}</span>
            <button class="icon-btn" data-remove-dir="${escapeHtml(d)}" title="移除目录">${ICON_TRASH}</button>
          </div>
        `,
          )
          .join('')}
        <div class="dir-add-row">
          <input id="custom-dir-input" type="text" placeholder="添加本地图书文件夹路径，如 ~/Downloads/Books" />
          <button class="primary-btn" id="add-dir-btn">添加</button>
        </div>
      </div>
    `
    : '';

  let gridHtml = '';
  if (state.loadingLibrary && state.books.length === 0) {
    gridHtml = `<div class="center-state"><p>正在扫描 Mac Books 书架…</p></div>`;
  } else if (filtered.length === 0) {
    gridHtml = `
      <div class="center-state">
        ${ICON_BOOK}
        <h3>${q ? '没有匹配的图书' : '暂未发现本地图书'}</h3>
        <p>${
          q
            ? '换个书名或作者关键词试试。'
            : '请确认 macOS「图书 (Apple Books)」已开启 iCloud 云盘同步，或点击右上角文件夹图标添加本地 EPUB/PDF 目录。'
        }</p>
      </div>
    `;
  } else {
    gridHtml = `
      <div class="section-label">
        <span>${q ? `搜索结果 (${filtered.length})` : `全部图书 (${filtered.length})`}</span>
      </div>
      <div class="book-grid">
        ${filtered
          .map((b) => {
            const total = Math.max(1, b.progress?.totalSpine || b.chapterCount || 1);
            const pct = b.progress
              ? Math.min(100, Math.max(2, Math.round(((b.progress.spineIndex + 1) / total) * 100)))
              : 0;
            const badge =
              b.format === 'pdf'
                ? `<span class="book-tag-pill">PDF</span>`
                : b.format === 'icloud-placeholder'
                  ? `<span class="book-tag-pill">iCloud</span>`
                  : '';
            return `
              <div class="book-card" data-open-book="${b.id}" title="${escapeHtml(b.title)} — ${escapeHtml(b.author)}${b.sizeBytes ? ` (${formatBytes(b.sizeBytes)})` : ''}">
                <div class="book-cover-wrap">
                  <div style="width:100%;height:100%" data-cover-slot="${b.id}">
                    ${renderBookCoverInner(b)}
                  </div>
                  ${badge}
                  ${pct > 0 ? `<div class="book-card-prog"><div style="width:${pct}%"></div></div>` : ''}
                </div>
                <div class="book-card-title">${escapeHtml(b.title)}</div>
                <div class="book-card-author">${escapeHtml(b.author)}</div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  return `
    <div class="shelf-shell">
      <div class="shelf-header">
        <div class="shelf-title-row">
          <div class="shelf-brand">
            <span style="color:var(--accent);display:inline-flex">${ICON_BOOK}</span>
            <span>Mac Books</span>
            <span class="shelf-badge">${state.books.length}</span>
          </div>
          <div class="shelf-actions">
            <button class="icon-btn ${state.sourcesOpen ? 'active' : ''}" id="toggle-sources-btn" title="书库目录源设置">
              ${ICON_FOLDER}
            </button>
            <button class="icon-btn" id="refresh-shelf-btn" title="刷新 Mac Books 书架">
              ${ICON_REFRESH}
            </button>
          </div>
        </div>
        <div class="search-input-wrap">
          ${ICON_SEARCH}
          <input
            id="shelf-search-input"
            class="search-input"
            type="text"
            placeholder="搜索书名或作者…"
            value="${escapeHtml(state.shelfQuery)}"
          />
          ${state.shelfQuery ? `<button class="search-clear" id="shelf-search-clear" title="清除">✕</button>` : ''}
        </div>
      </div>
      ${sourcesDrawerHtml}
      <div class="shelf-body">
        ${continueHtml}
        ${gridHtml}
      </div>
    </div>
  `;
}

function sanitizeAndHighlightChapterHtml(rawHtml: string, keyword: string): string {
  const clean = DOMPurify.sanitize(rawHtml, {
    ADD_TAGS: ['svg', 'image', 'path', 'g', 'rect', 'circle', 'ruby', 'rt', 'rp'],
    ADD_ATTR: [
      'xlink:href',
      'href',
      'viewBox',
      'width',
      'height',
      'preserveAspectRatio',
      'data-book-spine',
      'data-book-anchor',
      'data-external-href',
      'id',
      'name',
    ],
  });

  const kw = keyword.trim();
  if (!kw) return clean;

  // Highlight text nodes matching search keyword safely via DOM
  const container = document.createElement('div');
  container.innerHTML = clean;
  const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${escaped})`, 'gi');

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) {
    if (n.nodeValue && re.test(n.nodeValue)) {
      textNodes.push(n as Text);
    }
    re.lastIndex = 0;
  }

  for (const tn of textNodes.slice(0, 60)) {
    const val = tn.nodeValue || '';
    const frag = document.createDocumentFragment();
    let lastIdx = 0;
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(val)) !== null) {
      if (m.index > lastIdx) {
        frag.appendChild(document.createTextNode(val.slice(lastIdx, m.index)));
      }
      const mark = document.createElement('mark');
      mark.className = 'search-hit';
      mark.textContent = m[1];
      frag.appendChild(mark);
      lastIdx = m.index + m[0].length;
    }
    if (lastIdx < val.length) {
      frag.appendChild(document.createTextNode(val.slice(lastIdx)));
    }
    tn.parentNode?.replaceChild(frag, tn);
  }

  return container.innerHTML;
}

function renderChapterIntoDom(): void {
  const article = document.getElementById('reader-article');
  if (!article) return;

  if (state.readerError) {
    article.innerHTML = `
      <div class="center-state" style="padding-top:48px">
        <h3>无法直接渲染此图书</h3>
        <p>${escapeHtml(state.readerError)}</p>
        ${
          state.activeBook
            ? `<button class="primary-btn" id="open-native-books-btn" style="margin-top:8px">在 macOS「图书」中打开</button>`
            : ''
        }
      </div>
    `;
    return;
  }

  if (!state.chapter) {
    article.innerHTML = `<div class="center-state" style="padding-top:48px"><p>正在加载章节内容…</p></div>`;
    return;
  }

  const sanitized = sanitizeAndHighlightChapterHtml(state.chapter.html, state.highlightKeyword);
  const hasPrev = state.chapter.spineIndex > 0;
  const hasNext = state.chapter.spineIndex + 1 < state.chapter.totalSpine;

  const endNav =
    state.prefs.viewMode === 'scroll'
      ? `
      <div class="chapter-end-nav">
        <button class="chapter-nav-btn" data-step-chap="-1" ${hasPrev ? '' : 'disabled'}>← 上一章</button>
        <button class="chapter-nav-btn" data-step-chap="1" ${hasNext ? '' : 'disabled'}>下一章 →</button>
      </div>
    `
      : '';

  article.innerHTML = `${sanitized}${endNav}`;
}

function isCurrentSpotBookmarked(): BookmarkEntry | undefined {
  if (!state.chapter) return undefined;
  return state.bookmarks.find(
    (b) =>
      b.spineIndex === state.chapter!.spineIndex &&
      !b.excerpt &&
      Math.abs(b.scrollRatio - state.scrollRatio) < 0.08,
  );
}

function updateReaderChrome(): void {
  const chapNameEl = document.getElementById('reader-chap-title');
  if (chapNameEl) {
    chapNameEl.textContent = state.loadingChapter
      ? '加载章节中…'
      : (state.chapter?.chapterTitle ?? '');
  }

  const bmBtn = document.getElementById('quick-bookmark-btn');
  if (bmBtn) {
    const activeBm = isCurrentSpotBookmarked();
    bmBtn.innerHTML = activeBm ? ICON_BOOKMARK_FILL : ICON_BOOKMARK;
    bmBtn.classList.toggle('active', Boolean(activeBm));
  }

  const tocBtn = document.getElementById('toggle-toc-btn');
  if (tocBtn) tocBtn.classList.toggle('active', state.overlay === 'toc');
  const searchBtn = document.getElementById('toggle-search-btn');
  if (searchBtn) searchBtn.classList.toggle('active', state.overlay === 'search');
  const prefsBtn = document.getElementById('toggle-prefs-btn');
  if (prefsBtn) prefsBtn.classList.toggle('active', state.overlay === 'prefs');

  const bottomCenter = document.getElementById('reader-bottom-status');
  const prevBtn = document.getElementById('bottom-prev-btn') as HTMLButtonElement | null;
  const nextBtn = document.getElementById('bottom-next-btn') as HTMLButtonElement | null;

  if (state.chapter) {
    const total = Math.max(1, state.chapter.totalSpine);
    const overallPct = Math.min(
      100,
      Math.max(
        1,
        Math.round(((state.chapter.spineIndex + state.scrollRatio) / total) * 100),
      ),
    );
    if (bottomCenter) {
      if (state.prefs.viewMode === 'paginated') {
        bottomCenter.textContent = `第 ${state.pageIndex + 1}/${state.totalPages} 页 · 全书 ${overallPct}%`;
      } else {
        bottomCenter.textContent = `${state.chapter.spineIndex + 1} / ${total} 节 · ${overallPct}%`;
      }
    }
    if (prevBtn) {
      prevBtn.disabled =
        state.prefs.viewMode === 'paginated'
          ? state.chapter.spineIndex === 0 && state.pageIndex === 0
          : state.chapter.spineIndex === 0;
    }
    if (nextBtn) {
      nextBtn.disabled =
        state.prefs.viewMode === 'paginated'
          ? state.chapter.spineIndex + 1 >= total && state.pageIndex + 1 >= state.totalPages
          : state.chapter.spineIndex + 1 >= total;
    }
  }
}

function renderReaderOverlay(): void {
  const host = document.getElementById('reader-overlay-slot');
  if (!host) return;

  if (!state.overlay) {
    host.innerHTML = '';
    return;
  }

  if (state.overlay === 'toc') {
    const fq = state.tocFilter.trim().toLowerCase();
    const filteredToc = fq
      ? state.toc.filter((t) => t.title.toLowerCase().includes(fq))
      : state.toc;
    // Cap rendered DOM items to 600 at once if unfiltered huge novel, centered around current spineIndex
    let visibleToc = filteredToc;
    if (!fq && filteredToc.length > 600 && state.chapter) {
      const activeIdx = Math.max(
        0,
        filteredToc.findIndex((t) => t.spineIndex >= state.chapter!.spineIndex),
      );
      const start = Math.max(0, activeIdx - 250);
      visibleToc = filteredToc.slice(start, start + 600);
    }

    const listHtml =
      state.tocTab === 'toc'
        ? visibleToc
            .map((t) => {
              const isActive = state.chapter?.spineIndex === t.spineIndex;
              const padLeft = 10 + t.level * 14;
              return `
                <button
                  class="toc-item ${isActive ? 'active' : ''}"
                  style="padding-left:${padLeft}px"
                  data-jump-spine="${t.spineIndex}"
                  data-jump-anchor="${escapeHtml(t.anchor || '')}"
                >
                  ${escapeHtml(t.title)}
                </button>
              `;
            })
            .join('') || `<div class="center-state"><p>未找到匹配目录项</p></div>`
        : state.bookmarks.length === 0
          ? `<div class="center-state"><p>暂无书签或划线摘录。<br/>点击顶部书签图标，或在正文中选中文字添加摘录。</p></div>`
          : state.bookmarks
              .map(
                (bm) => `
              <div class="bookmark-card" data-jump-bm="${bm.id}">
                <div class="bookmark-card-top">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(bm.chapterTitle)}</span>
                  <button class="icon-btn" data-delete-bm="${bm.id}" title="删除">${ICON_TRASH}</button>
                </div>
                ${bm.excerpt ? `<div class="bookmark-excerpt">“${escapeHtml(bm.excerpt)}”</div>` : ''}
              </div>
            `,
              )
              .join('');

    host.innerHTML = `
      <div class="drawer-backdrop" id="overlay-backdrop">
        <div class="drawer-panel">
          <div class="drawer-tabs">
            <button class="drawer-tab ${state.tocTab === 'toc' ? 'active' : ''}" data-toc-tab="toc">
              目录 (${state.toc.length})
            </button>
            <button class="drawer-tab ${state.tocTab === 'bookmarks' ? 'active' : ''}" data-toc-tab="bookmarks">
              书签/摘录 (${state.bookmarks.length})
            </button>
          </div>
          ${
            state.tocTab === 'toc'
              ? `
            <div class="drawer-filter">
              <input id="toc-filter-input" type="text" placeholder="筛选章节标题…" value="${escapeHtml(state.tocFilter)}" />
            </div>
          `
              : ''
          }
          <div class="drawer-list" id="toc-drawer-list">
            ${listHtml}
          </div>
        </div>
      </div>
    `;

    // Scroll active TOC item into view
    requestAnimationFrame(() => {
      const activeEl = host.querySelector('.toc-item.active');
      activeEl?.scrollIntoView({ block: 'center' });
    });
    return;
  }

  if (state.overlay === 'search') {
    host.innerHTML = `
      <div class="drawer-backdrop" id="overlay-backdrop">
        <div class="drawer-panel right">
          <div class="drawer-filter" style="display:flex;gap:6px">
            <input id="book-search-input" type="text" placeholder="搜索全书内容…" value="${escapeHtml(state.bookSearchQuery)}" />
            <button class="primary-btn" id="run-book-search-btn">搜索</button>
          </div>
          <div class="drawer-list">
            ${
              state.bookSearchLoading
                ? `<div class="center-state"><p>正在检索全书章节…</p></div>`
                : state.bookSearchMatches.length === 0
                  ? `<div class="center-state"><p>${state.bookSearchQuery ? '未找到匹配内容' : '输入关键词检索全书正文'}</p></div>`
                  : state.bookSearchMatches
                      .map(
                        (m) => `
                      <div class="bookmark-card" data-search-hit-spine="${m.spineIndex}">
                        <div class="bookmark-card-top">
                          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(m.chapterTitle)}</span>
                          <span style="font-size:10.5px;color:var(--accent);flex-shrink:0">${m.matchCount} 处</span>
                        </div>
                        <div class="bookmark-excerpt">${escapeHtml(m.snippet)}</div>
                      </div>
                    `,
                      )
                      .join('')
            }
          </div>
        </div>
      </div>
    `;
    return;
  }

  if (state.overlay === 'prefs') {
    const p = state.prefs;
    const normalizedFont = normalizeFontKey(p.fontFamily);
    const customFontVal = normalizedFont.startsWith('custom:')
      ? normalizedFont.slice('custom:'.length)
      : '';
    host.innerHTML = `
      <div class="drawer-backdrop" id="overlay-backdrop" style="background:transparent">
        <div class="prefs-popover" id="prefs-popover-card">
          <div class="pref-row">
            <span class="pref-label">字号</span>
            <div class="segmented">
              <button class="seg-btn" data-font-delta="-1">A-</button>
              <span style="display:inline-flex;align-items:center;justify-content:center;min-width:44px;font-size:12px;font-weight:600">${p.fontSize}px</span>
              <button class="seg-btn" data-font-delta="1">A+</button>
            </div>
          </div>

          <div class="pref-row">
            <span class="pref-label">行距</span>
            <div class="segmented">
              <button class="seg-btn ${p.lineHeight <= 1.55 ? 'active' : ''}" data-line-height="1.5">紧凑</button>
              <button class="seg-btn ${p.lineHeight > 1.55 && p.lineHeight < 1.95 ? 'active' : ''}" data-line-height="1.8">适中</button>
              <button class="seg-btn ${p.lineHeight >= 1.95 ? 'active' : ''}" data-line-height="2.05">舒展</button>
            </div>
          </div>

          <div class="pref-block">
            <span class="pref-label">字体</span>
            <div class="font-grid">
              ${FONT_PRESETS.map(
                (f) => `
                <button
                  class="font-chip ${normalizedFont === f.id ? 'active' : ''}"
                  data-font-family="${f.id}"
                  style="font-family:${escapeHtml(f.stack)}"
                  title="${escapeHtml(f.label)}"
                >${escapeHtml(f.label)}</button>
              `,
              ).join('')}
            </div>
            <div class="custom-font-row">
              <input
                id="custom-font-input"
                type="text"
                placeholder="输入本机字体名，如 LXGW WenKai"
                value="${escapeHtml(customFontVal)}"
              />
              <button class="primary-btn" id="apply-custom-font-btn" style="height:27px;padding:0 9px;font-size:11.5px">应用</button>
            </div>
          </div>

          <div class="pref-row">
            <span class="pref-label">翻页</span>
            <div class="segmented">
              <button class="seg-btn ${p.viewMode === 'scroll' ? 'active' : ''}" data-view-mode="scroll">上下滚动</button>
              <button class="seg-btn ${p.viewMode === 'paginated' ? 'active' : ''}" data-view-mode="paginated">左右翻页</button>
            </div>
          </div>

          <div class="pref-row">
            <span class="pref-label">纸张</span>
            <div class="theme-swatches">
              <button class="theme-swatch ${p.readerTheme === 'auto' ? 'active' : ''}" data-reader-theme="auto" style="background:linear-gradient(135deg,#fff 50%,#1f2024 50%);color:#ea580c" title="跟随系统">A</button>
              <button class="theme-swatch ${p.readerTheme === 'light' ? 'active' : ''}" data-reader-theme="light" style="background:#ffffff;color:#1d1d1f" title="纯净纸白">白</button>
              <button class="theme-swatch ${p.readerTheme === 'paper' ? 'active' : ''}" data-reader-theme="paper" style="background:#fbf5e8;color:#5c4732" title="暖色羊皮纸">暖</button>
              <button class="theme-swatch ${p.readerTheme === 'night' ? 'active' : ''}" data-reader-theme="night" style="background:#15161a;color:#d6d8e0" title="夜间深色">夜</button>
            </div>
          </div>

          <div style="border-top:1px solid var(--reader-border);padding-top:8px;display:flex;justify-content:space-between;align-items:center">
            <span style="font-size:11px;color:var(--reader-muted)">系统联动</span>
            <button class="icon-btn" id="open-in-books-app-btn" style="font-size:11.5px">
              ${ICON_EXTERNAL} 在「图书」打开
            </button>
          </div>
        </div>
      </div>
    `;
  }
}

function renderSelectionToolbar(): void {
  let bar = document.getElementById('selection-toolbar');
  if (!state.selectionText || state.view !== 'reader') {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'selection-toolbar';
    bar.className = 'selection-bar';
    document.body.appendChild(bar);
  }

  const clampedX = Math.min(window.innerWidth - 110, Math.max(110, state.selectionX));
  const clampedY = Math.max(48, state.selectionY - 10);
  bar.style.left = `${clampedX}px`;
  bar.style.top = `${clampedY}px`;

  bar.innerHTML = `
    ${state.canUpdateContext ? `<button class="sel-btn" data-sel-action="context">📌 引用到对话</button>` : ''}
    ${state.canMessage ? `<button class="sel-btn" data-sel-action="ask">✨ 问 AI</button>` : ''}
    <button class="sel-btn" data-sel-action="bookmark">🔖 摘录</button>
    <button class="sel-btn" data-sel-action="copy">复制</button>
  `;
}

function renderReaderView(): string {
  const bookTitle = state.activeBook?.title ?? '阅读器';
  const themeClass =
    state.prefs.readerTheme !== 'auto' ? `reader-theme-${state.prefs.readerTheme}` : '';

  return `
    <div class="reader-shell ${themeClass}">
      <div class="reader-topbar">
        <div class="reader-top-left">
          <button class="icon-btn" id="back-to-shelf-btn" title="返回书架">
            ${ICON_BACK}
          </button>
          <div class="reader-book-heading">
            <div class="reader-book-name">${escapeHtml(bookTitle)}</div>
            <div class="reader-chap-name" id="reader-chap-title"></div>
          </div>
        </div>
        <div class="reader-top-actions">
          <button class="icon-btn" id="toggle-toc-btn" title="目录与书签">${ICON_TOC}</button>
          <button class="icon-btn" id="toggle-search-btn" title="全书搜索">${ICON_SEARCH}</button>
          <button class="icon-btn" id="quick-bookmark-btn" title="添加/移除书签">${ICON_BOOKMARK}</button>
          <button class="icon-btn" id="toggle-prefs-btn" title="字体与阅读主题" style="font-weight:700;font-size:12.5px">Aa</button>
        </div>
      </div>

      <div id="reader-overlay-slot"></div>

      <div id="reader-viewport" class="reader-viewport ${state.prefs.viewMode === 'paginated' ? 'paginated' : ''}">
        <article id="reader-article" class="reader-article"></article>
      </div>

      <div class="reader-bottombar">
        <button class="icon-btn" id="bottom-prev-btn">${state.prefs.viewMode === 'paginated' ? '‹ 上一页' : '‹ 上一章'}</button>
        <div class="reader-progress-center" id="reader-bottom-status">—</div>
        <button class="icon-btn" id="bottom-next-btn">${state.prefs.viewMode === 'paginated' ? '下一页 ›' : '下一章 ›'}</button>
      </div>
    </div>
  `;
}

function renderRoot(): void {
  const root = document.getElementById('app');
  if (!root) return;

  applyPrefsToCss();
  if (state.view === 'shelf') {
    root.innerHTML = renderShelfView();
    renderSelectionToolbar();
  } else {
    root.innerHTML = renderReaderView();
    renderChapterIntoDom();
    renderReaderOverlay();
    updateReaderChrome();
    renderSelectionToolbar();
    bindViewportScrollListener();
  }
}

function bindViewportScrollListener(): void {
  const viewport = document.getElementById('reader-viewport');
  if (!viewport) return;

  viewport.addEventListener(
    'scroll',
    () => {
      if (state.prefs.viewMode !== 'scroll' || state.loadingChapter || isRestoringPosition) return;
      const maxScroll = Math.max(1, viewport.scrollHeight - viewport.clientHeight);
      state.scrollRatio = Math.min(1, Math.max(0, viewport.scrollTop / maxScroll));
      updateReaderChrome();
      scheduleSaveProgress();
    },
    { passive: true },
  );
}

// ============================================================================
// Global Event Delegation
// ============================================================================

document.addEventListener('click', async (ev) => {
  const target = ev.target as HTMLElement | null;
  if (!target) return;

  // Lightbox close
  if (target.closest('#mb-lightbox')) {
    document.getElementById('mb-lightbox')?.remove();
    state.lightboxSrc = '';
    return;
  }

  // Selection toolbar actions
  const selBtn = target.closest<HTMLElement>('[data-sel-action]');
  if (selBtn && state.selectionText && state.activeBook) {
    const action = selBtn.dataset.selAction;
    const text = state.selectionText.trim();
    const chapTitle = state.chapter?.chapterTitle || '';
    const bookTitle = state.activeBook.title;

    if (action === 'copy') {
      await copyText(text);
      showToast('已复制选中段落');
    } else if (action === 'bookmark') {
      const res = await app.callServerTool({
        name: 'app_toggle_bookmark',
        arguments: {
          bookId: state.activeBook.id,
          spineIndex: state.chapter?.spineIndex ?? 0,
          scrollRatio: state.scrollRatio,
          chapterTitle: chapTitle,
          excerpt: text,
        },
      });
      state.bookmarks =
        (res.structuredContent as { bookmarks?: BookmarkEntry[] } | undefined)?.bookmarks ??
        state.bookmarks;
      showToast('已保存到书签摘录');
    } else if (action === 'context' && state.canUpdateContext) {
      await app.updateModelContext({
        content: [
          {
            type: 'text',
            text: `来自图书《${bookTitle}》（${chapTitle}）的摘录：\n> ${text}`,
          },
        ],
      });
      showToast('已引用到下一条对话输入');
    } else if (action === 'ask' && state.canMessage) {
      await app.sendMessage({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `我正在阅读《${bookTitle}》的「${chapTitle}」，请帮我解读下面这段内容：\n\n> ${text}`,
          },
        ],
      });
      showToast('已发送到当前对话');
    }

    window.getSelection()?.removeAllRanges();
    state.selectionText = '';
    renderSelectionToolbar();
    return;
  }

  // Shelf interactions
  if (target.closest('#refresh-shelf-btn')) {
    void refreshLibrary();
    return;
  }
  if (target.closest('#toggle-sources-btn')) {
    state.sourcesOpen = !state.sourcesOpen;
    renderRoot();
    void loadMissingCovers();
    return;
  }
  if (target.closest('#shelf-search-clear')) {
    state.shelfQuery = '';
    renderRoot();
    void loadMissingCovers();
    return;
  }
  if (target.closest('#add-dir-btn')) {
    const inp = document.getElementById('custom-dir-input') as HTMLInputElement | null;
    const dirPath = inp?.value.trim() || '';
    if (!dirPath) return;
    const res = await app.callServerTool({
      name: 'app_manage_dirs',
      arguments: { action: 'add', dirPath },
    });
    const sc = res.structuredContent as LibraryPayload & { error?: string };
    if (sc?.error) {
      showToast(sc.error);
    } else {
      applyLibraryPayload(sc, false);
      showToast('已添加图书目录');
    }
    return;
  }
  const removeDirBtn = target.closest<HTMLElement>('[data-remove-dir]');
  if (removeDirBtn) {
    const dirPath = removeDirBtn.dataset.removeDir || '';
    const res = await app.callServerTool({
      name: 'app_manage_dirs',
      arguments: { action: 'remove', dirPath },
    });
    applyLibraryPayload(res.structuredContent as LibraryPayload, false);
    showToast('已移除目录');
    return;
  }

  const openCard = target.closest<HTMLElement>('[data-open-book]');
  if (openCard) {
    const id = openCard.dataset.openBook;
    if (id) void openBook(id);
    return;
  }

  // Reader Top Bar
  if (target.closest('#back-to-shelf-btn')) {
    state.view = 'shelf';
    state.overlay = null;
    state.selectionText = '';
    renderRoot();
    void loadMissingCovers();
    return;
  }
  if (target.closest('#toggle-toc-btn')) {
    state.overlay = state.overlay === 'toc' ? null : 'toc';
    renderReaderOverlay();
    updateReaderChrome();
    return;
  }
  if (target.closest('#toggle-search-btn')) {
    state.overlay = state.overlay === 'search' ? null : 'search';
    renderReaderOverlay();
    updateReaderChrome();
    requestAnimationFrame(() => {
      (document.getElementById('book-search-input') as HTMLInputElement | null)?.focus();
    });
    return;
  }
  if (target.closest('#toggle-prefs-btn')) {
    state.overlay = state.overlay === 'prefs' ? null : 'prefs';
    renderReaderOverlay();
    updateReaderChrome();
    return;
  }
  if (target.closest('#quick-bookmark-btn') && state.activeBook && state.chapter) {
    const existing = isCurrentSpotBookmarked();
    const res = await app.callServerTool({
      name: 'app_toggle_bookmark',
      arguments: existing
        ? { bookId: state.activeBook.id, removeId: existing.id }
        : {
            bookId: state.activeBook.id,
            spineIndex: state.chapter.spineIndex,
            scrollRatio: state.scrollRatio,
            chapterTitle: state.chapter.chapterTitle,
          },
    });
    state.bookmarks =
      (res.structuredContent as { bookmarks?: BookmarkEntry[] } | undefined)?.bookmarks ??
      state.bookmarks;
    updateReaderChrome();
    if (state.overlay === 'toc' && state.tocTab === 'bookmarks') renderReaderOverlay();
    showToast(existing ? '已移除书签' : '已添加书签');
    return;
  }

  // Close drawer when clicking backdrop outside drawer-panel / prefs-popover
  if (target.id === 'overlay-backdrop') {
    state.overlay = null;
    renderReaderOverlay();
    updateReaderChrome();
    return;
  }

  // TOC / Bookmarks Drawer actions
  const tocTabBtn = target.closest<HTMLElement>('[data-toc-tab]');
  if (tocTabBtn) {
    state.tocTab = tocTabBtn.dataset.tocTab === 'bookmarks' ? 'bookmarks' : 'toc';
    renderReaderOverlay();
    return;
  }

  const jumpTocBtn = target.closest<HTMLElement>('[data-jump-spine]');
  if (jumpTocBtn) {
    const sp = Number.parseInt(jumpTocBtn.dataset.jumpSpine || '0', 10);
    const anchor = jumpTocBtn.dataset.jumpAnchor || undefined;
    state.overlay = null;
    renderReaderOverlay();
    updateReaderChrome();
    if (state.chapter?.spineIndex === sp && anchor) {
      restorePositionAfterChapterLoad(anchor);
    } else {
      void loadChapter(sp, { anchor });
    }
    return;
  }

  const deleteBmBtn = target.closest<HTMLElement>('[data-delete-bm]');
  if (deleteBmBtn && state.activeBook) {
    ev.stopPropagation();
    const bmId = deleteBmBtn.dataset.deleteBm;
    const res = await app.callServerTool({
      name: 'app_toggle_bookmark',
      arguments: { bookId: state.activeBook.id, removeId: bmId },
    });
    state.bookmarks =
      (res.structuredContent as { bookmarks?: BookmarkEntry[] } | undefined)?.bookmarks ??
      state.bookmarks;
    renderReaderOverlay();
    updateReaderChrome();
    return;
  }

  const jumpBmCard = target.closest<HTMLElement>('[data-jump-bm]');
  if (jumpBmCard) {
    const bm = state.bookmarks.find((b) => b.id === jumpBmCard.dataset.jumpBm);
    if (bm) {
      state.overlay = null;
      renderReaderOverlay();
      updateReaderChrome();
      if (state.chapter?.spineIndex === bm.spineIndex) {
        state.scrollRatio = bm.scrollRatio;
        restorePositionAfterChapterLoad();
      } else {
        void loadChapter(bm.spineIndex, { targetRatio: bm.scrollRatio });
      }
    }
    return;
  }

  // Search inside book
  if (target.closest('#run-book-search-btn')) {
    void executeBookSearch();
    return;
  }
  const searchHitCard = target.closest<HTMLElement>('[data-search-hit-spine]');
  if (searchHitCard) {
    const sp = Number.parseInt(searchHitCard.dataset.searchHitSpine || '0', 10);
    const kw = state.bookSearchQuery.trim();
    state.overlay = null;
    renderReaderOverlay();
    updateReaderChrome();
    void loadChapter(sp, { highlight: kw });
    return;
  }

  // Prefs controls
  const fontDeltaBtn = target.closest<HTMLElement>('[data-font-delta]');
  if (fontDeltaBtn) {
    const delta = Number.parseInt(fontDeltaBtn.dataset.fontDelta || '0', 10);
    const nextSize = Math.min(28, Math.max(13, state.prefs.fontSize + delta));
    void updatePrefs({ fontSize: nextSize });
    return;
  }
  const lhBtn = target.closest<HTMLElement>('[data-line-height]');
  if (lhBtn) {
    void updatePrefs({ lineHeight: Number.parseFloat(lhBtn.dataset.lineHeight || '1.8') });
    return;
  }
  const ffBtn = target.closest<HTMLElement>('[data-font-family]');
  if (ffBtn) {
    const val = ffBtn.dataset.fontFamily || 'songti';
    void updatePrefs({
      fontFamily: val,
    });
    return;
  }
  if (target.closest('#apply-custom-font-btn')) {
    const inp = document.getElementById('custom-font-input') as HTMLInputElement | null;
    const cleaned = sanitizeCustomFontName(inp?.value || '');
    if (!cleaned) {
      showToast('请输入本地已安装的字体名称');
      return;
    }
    void updatePrefs({ fontFamily: `custom:${cleaned}` });
    showToast(`已切换字体：${cleaned}`);
    return;
  }
  const vmBtn = target.closest<HTMLElement>('[data-view-mode]');
  if (vmBtn) {
    void updatePrefs({
      viewMode: vmBtn.dataset.viewMode as ReaderPrefs['viewMode'],
    });
    return;
  }
  const rtBtn = target.closest<HTMLElement>('[data-reader-theme]');
  if (rtBtn) {
    void updatePrefs({
      readerTheme: rtBtn.dataset.readerTheme as ReaderPrefs['readerTheme'],
    });
    return;
  }
  if (target.closest('#open-in-books-app-btn') || target.closest('#open-native-books-btn')) {
    if (state.activeBook) {
      const res = await app.callServerTool({
        name: 'app_book_action',
        arguments: { bookId: state.activeBook.id, action: 'open_in_apple_books' },
      });
      showToast(
        (res.structuredContent as { message?: string } | undefined)?.message || '已在图书中打开',
      );
    }
    return;
  }

  // Chapter navigation buttons
  const stepChapBtn = target.closest<HTMLElement>('[data-step-chap]');
  if (stepChapBtn && state.chapter) {
    const delta = Number.parseInt(stepChapBtn.dataset.stepChap || '0', 10);
    void loadChapter(state.chapter.spineIndex + delta);
    return;
  }
  if (target.closest('#bottom-prev-btn')) {
    stepPage(-1);
    return;
  }
  if (target.closest('#bottom-next-btn')) {
    stepPage(1);
    return;
  }

  // In-article links and image zoom
  const linkEl = target.closest<HTMLAnchorElement>('#reader-article a');
  if (linkEl) {
    ev.preventDefault();
    const extUrl = linkEl.dataset.externalHref;
    if (extUrl) {
      void app.openLink({ url: extUrl });
      return;
    }
    if (linkEl.dataset.bookSpine !== undefined) {
      const sp = Number.parseInt(linkEl.dataset.bookSpine, 10);
      const anchor = linkEl.dataset.bookAnchor || undefined;
      if (state.chapter?.spineIndex === sp && anchor) {
        restorePositionAfterChapterLoad(anchor);
      } else {
        void loadChapter(sp, { anchor });
      }
    }
    return;
  }

  if (target instanceof HTMLImageElement && target.closest('#reader-article') && target.src) {
    const lb = document.createElement('div');
    lb.id = 'mb-lightbox';
    lb.className = 'lightbox';
    lb.innerHTML = `<img src="${target.src}" alt="" />`;
    document.body.appendChild(lb);
    return;
  }
});

async function executeBookSearch(): Promise<void> {
  const inp = document.getElementById('book-search-input') as HTMLInputElement | null;
  const q = inp?.value.trim() || '';
  if (!q || !state.activeBook) return;
  state.bookSearchQuery = q;
  state.bookSearchLoading = true;
  renderReaderOverlay();

  try {
    const res = await app.callServerTool({
      name: 'app_search_book',
      arguments: { bookId: state.activeBook.id, query: q },
    });
    state.bookSearchMatches =
      (res.structuredContent as { matches?: SearchMatch[] } | undefined)?.matches ?? [];
  } catch {
    state.bookSearchMatches = [];
  } finally {
    state.bookSearchLoading = false;
    renderReaderOverlay();
  }
}

document.addEventListener('input', (ev) => {
  const target = ev.target as HTMLInputElement | null;
  if (!target) return;

  if (target.id === 'shelf-search-input') {
    state.shelfQuery = target.value;
    const pos = target.selectionStart ?? target.value.length;
    renderRoot();
    void loadMissingCovers();
    const nextInp = document.getElementById('shelf-search-input') as HTMLInputElement | null;
    if (nextInp) {
      nextInp.focus();
      nextInp.setSelectionRange(pos, pos);
    }
  } else if (target.id === 'toc-filter-input') {
    state.tocFilter = target.value;
    const pos = target.selectionStart ?? target.value.length;
    renderReaderOverlay();
    const nextInp = document.getElementById('toc-filter-input') as HTMLInputElement | null;
    if (nextInp) {
      nextInp.focus();
      nextInp.setSelectionRange(pos, pos);
    }
  }
});

document.addEventListener('keydown', (ev) => {
  const target = ev.target as HTMLElement | null;
  const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

  if (inInput && ev.key === 'Enter' && target.id === 'book-search-input') {
    ev.preventDefault();
    void executeBookSearch();
    return;
  }
  if (inInput && ev.key === 'Enter' && target.id === 'custom-font-input') {
    ev.preventDefault();
    const cleaned = sanitizeCustomFontName((target as HTMLInputElement).value || '');
    if (cleaned) {
      void updatePrefs({ fontFamily: `custom:${cleaned}` });
      showToast(`已切换字体：${cleaned}`);
    }
    return;
  }

  if (inInput) return;

  if (state.view === 'reader' && !state.overlay) {
    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      stepPage(1);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      stepPage(-1);
    } else if (ev.key === 'Escape') {
      document.getElementById('mb-lightbox')?.remove();
    }
  } else if (ev.key === 'Escape' && state.overlay) {
    state.overlay = null;
    renderReaderOverlay();
    updateReaderChrome();
  }
});

// Text selection tracking inside reader article
document.addEventListener('mouseup', () => {
  if (state.view !== 'reader') return;
  window.setTimeout(() => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() || '';
    const article = document.getElementById('reader-article');
    if (
      !text ||
      text.length < 2 ||
      !sel ||
      sel.rangeCount === 0 ||
      !article ||
      !article.contains(sel.anchorNode)
    ) {
      if (state.selectionText) {
        state.selectionText = '';
        renderSelectionToolbar();
      }
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    state.selectionText = text;
    state.selectionX = rect.left + rect.width / 2;
    state.selectionY = rect.top;
    renderSelectionToolbar();
  }, 20);
});

window.addEventListener('resize', () => {
  if (state.view === 'reader' && state.prefs.viewMode === 'paginated') {
    recalculatePagination(true);
  }
});

// ============================================================================
// MCP App Initialization (Register Handlers BEFORE app.connect())
// ============================================================================

app.ontoolinput = () => {
  if (state.books.length === 0) {
    state.loadingLibrary = true;
    renderRoot();
  }
};

app.ontoolresult = (result) => {
  applyLibraryPayload(result.structuredContent as LibraryPayload | undefined, true);
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot(): Promise<void> {
  renderRoot();
  await app.connect();
  state.connected = true;

  const caps = app.getHostCapabilities();
  state.canMessage = Boolean(caps?.message);
  state.canUpdateContext = Boolean(caps?.updateModelContext);

  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  // Fallback load if opened without initial structuredContent
  if (state.loadingLibrary && state.books.length === 0) {
    const res = await app.callServerTool({
      name: 'app_get_library',
      arguments: {},
    });
    applyLibraryPayload(res.structuredContent as LibraryPayload, false);
  } else {
    void loadMissingCovers();
  }
}

void boot();
