import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps/app-with-deps';
import DOMPurify from 'dompurify';
import { z } from 'zod';
import {
  buildStealthArticleHtml,
  findActiveStealthNode,
  getLanguageLabel,
  renderExtIcon,
  renderStealthTreeHtml,
  type StealthBookToc,
} from './stealth_ui.js';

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
  stealthMode?: 'off' | 'diff' | 'code';
  stealthTreeOpen?: boolean;
  disguiseTabTitle?: boolean;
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

interface TtsPublicConfig {
  hasApiKey: boolean;
  apiKeySource: 'stored' | 'env' | 'none';
  maskedApiKey: string;
  model: string;
  voice: string;
  playbackRate: number;
  stylePrompt: string;
  cachedCount: number;
}

interface TtsSegment {
  index: number;
  text: string;
  elements: HTMLElement[];
  ranges: Range[];
}

interface LibraryPayload {
  books?: BookItem[];
  lastBookId?: string | null;
  prefs?: ReaderPrefs;
  ttsConfig?: TtsPublicConfig;
  customDirs?: string[];
  scannedSources?: ScannedSource[];
  initialBookId?: string | null;
  initialChapterIndex?: number | null;
  initialView?: 'shelf' | 'reader';
}

const TTS_MODELS: { id: string; label: string; desc: string }[] = [
  {
    id: 'gemini-3.8-flash-tts',
    label: 'Google AI Ultra · Gemini 3.8 Flash TTS（推荐·自动容灾）',
    desc: '新一代高保真语音；单模型日配额满时自动无缝切至备用模型',
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    label: 'Google AI · Gemini 3.8 Flash Lite TTS',
    desc: '轻量极速多语种语音，独立配额池、响应极快',
  },
  {
    id: 'gemini-2.5-flash-preview-tts',
    label: 'Google AI · Gemini 2.5 Flash TTS',
    desc: '经典快速语音合成模型，独立配额池',
  },
  {
    id: 'gemini-2.5-pro-preview-tts',
    label: 'Google AI Ultra · Gemini Pro Studio TTS',
    desc: '高表现力戏剧旁白模型（合成耗时较长）',
  },
  {
    id: 'cloud-chirp3-hd',
    label: 'Google Cloud · Chirp 3 HD',
    desc: '使用 Google Cloud Text-to-Speech API（无预览日次数限制）',
  },
];

const TTS_VOICES: { id: string; label: string; desc: string }[] = [
  { id: 'Kore', label: 'Kore', desc: '清澈温润 · 女声推荐' },
  { id: 'Charon', label: 'Charon', desc: '沉稳深邃 · 男声推荐' },
  { id: 'Aoede', label: 'Aoede', desc: '知性柔和 · 女声叙事' },
  { id: 'Puck', label: 'Puck', desc: '生动明快 · 男声小说' },
  { id: 'Leda', label: 'Leda', desc: '轻盈自然 · 女声' },
  { id: 'Orus', label: 'Orus', desc: '浑厚磁性 · 男声' },
  { id: 'Zephyr', label: 'Zephyr', desc: '明亮舒展 · 中性' },
  { id: 'Fenrir', label: 'Fenrir', desc: '低沉有力 · 男声' },
];

const TTS_RATES = [0.8, 1.0, 1.25, 1.5, 2.0];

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
const ICON_HEADPHONES = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/></svg>`;
const ICON_PLAY = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const ICON_PAUSE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
const ICON_SKIP_PREV = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="19 20 9 12 19 4 19 20"/><line x1="5" x2="5" y1="19" y2="5"/></svg>`;
const ICON_SKIP_NEXT = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" x2="19" y1="5" y2="19"/></svg>`;
const ICON_SLIDERS = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>`;
const ICON_CODE_STEALTH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`;
const ICON_SIDEBAR_TREE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>`;
const ICON_GEAR = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;

const ICON_GIT_DIFF = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><line x1="6" y1="8.5" x2="6" y2="15.5"/><path d="M6 10c0 4 12 1 12 5.5"/><line x1="15" y1="6" x2="21" y2="6"/><line x1="18" y1="3" x2="18" y2="9"/></svg>`;

const app = new App({ name: 'Git Diff', version: '0.2.0' }, {}, { autoResize: false });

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
    stealthMode: 'diff',
    stealthTreeOpen: true,
    disguiseTabTitle: true,
  } as ReaderPrefs,

  // Reader active state
  activeBook: null as BookItem | null,
  toc: [] as TocItem[],
  stealthToc: null as StealthBookToc | null,
  stealthTranslating: false,
  stealthShowCnHint: false,
  stealthCollapsedFolders: new Set<string>(),
  bossShieldActive: false,
  bookmarks: [] as BookmarkEntry[],
  chapter: null as ChapterContent | null,
  loadingChapter: false,
  readerError: '',
  scrollRatio: 0,

  // Paginated state
  pageIndex: 0,
  totalPages: 1,

  // Overlays inside reader
  overlay: null as null | 'toc' | 'search' | 'prefs' | 'tts-settings',
  tocTab: 'toc' as 'toc' | 'bookmarks',
  tocFilter: '',
  bookSearchQuery: '',
  bookSearchLoading: false,
  bookSearchMatches: [] as SearchMatch[],
  highlightKeyword: '',

  // Audiobook (TTS) state
  ttsConfig: {
    hasApiKey: false,
    apiKeySource: 'none',
    maskedApiKey: '',
    model: 'gemini-3.8-flash-tts',
    voice: 'Kore',
    playbackRate: 1.0,
    stylePrompt: '',
    cachedCount: 0,
  } as TtsPublicConfig,
  ttsOpen: false,
  ttsStatus: 'idle' as 'idle' | 'synthesizing' | 'playing' | 'paused' | 'error',
  ttsActiveModel: '',
  ttsError: '',
  ttsSegIndex: 0,
  ttsSleepMode: 'off' as 'off' | '15m' | '30m' | 'chapter',
  ttsSleepUntilMs: 0,

  // Selection toolbar
  selectionText: '',
  selectionSegIndex: -1,
  selectionX: 0,
  selectionY: 0,

  // Image zoom lightbox
  lightboxSrc: '',
};

let toastTimer: number | null = null;
let saveProgressTimer: number | null = null;
let coverFetchInFlight = false;
let isRestoringPosition = false;
let savedPreBossPos: { pageIndex: number; scrollRatio: number; scrollTop: number } | null = null;

// TTS runtime objects
let ttsSegments: TtsSegment[] = [];
let ttsAudioEl: HTMLAudioElement | null = null;
let ttsRunToken = 0;
const ttsMemCache = new Map<string, string>();
const ttsInFlightPromises = new Map<string, Promise<{ ok: boolean; audioDataUri?: string; error?: string }>>();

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

function isStealthMode(): boolean {
  return state.prefs.stealthMode === 'diff' || state.prefs.stealthMode === 'code';
}

function resolveSurfaceTitle(): string {
  if (state.prefs.disguiseTabTitle === false && state.prefs.stealthMode === 'off') {
    return 'Mac Books';
  }
  if (state.prefs.stealthMode === 'code') return 'Code Review';
  if (state.prefs.stealthMode === 'diff') return 'Git Diff';
  return 'Code Review';
}

function applyPrefsToCss(): void {
  const root = document.documentElement;
  root.style.setProperty('--reader-font-size', `${state.prefs.fontSize}px`);
  root.style.setProperty('--reader-line-height', String(state.prefs.lineHeight));
  root.style.setProperty('--reader-font-family', resolveFontStack(state.prefs.fontFamily));
  document.title = resolveSurfaceTitle();

  const shell = document.querySelector('.reader-shell');
  if (shell) {
    shell.classList.remove('reader-theme-paper', 'reader-theme-light', 'reader-theme-night');
    if (!isStealthMode() && state.prefs.readerTheme !== 'auto') {
      shell.classList.add(`reader-theme-${state.prefs.readerTheme}`);
    }
    shell.classList.toggle('stealth-active', isStealthMode());
    shell.classList.toggle('boss-shield-active', isStealthMode() && state.bossShieldActive);
  }
}

function toggleBossShield(): void {
  if (!isStealthMode()) return;
  const viewport = document.getElementById('reader-viewport');
  const article = document.getElementById('reader-article');

  if (!state.bossShieldActive) {
    savedPreBossPos = {
      pageIndex: state.pageIndex,
      scrollRatio: state.scrollRatio,
      scrollTop: viewport?.scrollTop ?? 0,
    };
    state.bossShieldActive = true;
    applyPrefsToCss();

    if (state.prefs.viewMode === 'paginated' && viewport && article) {
      measurePagination();
      const targetPage = Math.min(
        state.totalPages - 1,
        Math.max(0, Math.round(savedPreBossPos.scrollRatio * Math.max(0, state.totalPages - 1))),
      );
      state.pageIndex = targetPage;
      const vw = viewport.clientWidth;
      article.style.transition = 'none';
      article.style.transform = `translateX(${-state.pageIndex * vw}px)`;
      void article.offsetWidth;
      article.style.transition = '';
    } else if (viewport && savedPreBossPos) {
      const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      viewport.scrollTop = Math.round(savedPreBossPos.scrollRatio * maxScroll);
    }
  } else {
    state.bossShieldActive = false;
    applyPrefsToCss();

    if (state.prefs.viewMode === 'paginated' && viewport && article) {
      measurePagination();
      if (savedPreBossPos) {
        state.scrollRatio = savedPreBossPos.scrollRatio;
        state.pageIndex = Math.min(
          state.totalPages - 1,
          Math.max(0, savedPreBossPos.pageIndex),
        );
      } else {
        state.pageIndex = Math.min(state.totalPages - 1, Math.max(0, state.pageIndex));
      }
      const vw = viewport.clientWidth;
      article.style.transition = 'none';
      article.style.transform = `translateX(${-state.pageIndex * vw}px)`;
      void article.offsetWidth;
      article.style.transition = '';
    } else if (viewport && savedPreBossPos) {
      viewport.scrollTop = savedPreBossPos.scrollTop;
      state.scrollRatio = savedPreBossPos.scrollRatio;
    }
    savedPreBossPos = null;

    if (state.ttsOpen && state.ttsStatus === 'playing') {
      highlightAndFollowSegment(state.ttsSegIndex);
    }
  }

  updateReaderChrome();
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
  if (payload.ttsConfig) {
    state.ttsConfig = { ...state.ttsConfig, ...payload.ttsConfig };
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

  stopTtsPlayback(true);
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
      stealthToc?: StealthBookToc;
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
    state.stealthToc = data?.stealthToc ?? null;
    state.stealthCollapsedFolders.clear();
    state.bossShieldActive = false;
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
    if (isStealthMode()) {
      void maybeEnsureSemanticStealthToc();
    }
  } catch (err) {
    state.loadingChapter = false;
    state.readerError = `加载图书失败：${err instanceof Error ? err.message : String(err)}`;
    renderRoot();
  }
}

async function loadChapter(
  spineIndex: number,
  opts?: {
    anchor?: string;
    jumpToEndPage?: boolean;
    highlight?: string;
    targetRatio?: number;
    autoPlayTts?: boolean;
  },
): Promise<void> {
  if (!state.activeBook || state.loadingChapter) return;
  const total = state.chapter?.totalSpine ?? state.activeBook.chapterCount;
  if (spineIndex < 0 || (total > 0 && spineIndex >= total)) return;

  if (!opts?.autoPlayTts) {
    stopTtsPlayback(false);
  } else {
    ttsRunToken++;
    if (ttsAudioEl) {
      ttsAudioEl.pause();
      ttsAudioEl.removeAttribute('src');
    }
  }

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
    state.bossShieldActive = false;
    savedPreBossPos = null;
    applyPrefsToCss();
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

    if (opts?.autoPlayTts && state.ttsOpen) {
      requestAnimationFrame(() => {
        void playTtsSegment(0);
      });
    }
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

async function maybeEnsureSemanticStealthToc(force = false): Promise<void> {
  if (!state.activeBook || state.stealthTranslating) return;
  if (!force && state.stealthToc?.semanticTranslated) return;
  if (!state.ttsConfig.hasApiKey) {
    if (force) showToast('配置 Google AI API Key 后可自动语义意译英文文件名');
    return;
  }

  const targetBookId = state.activeBook.id;
  state.stealthTranslating = true;
  renderDockedStealthTree();
  if (state.overlay === 'toc') renderReaderOverlay();

  try {
    const res = await app.callServerTool(
      {
        name: 'app_get_stealth_toc',
        arguments: { bookId: targetBookId, translateWithAi: true },
      },
      { timeout: 35000 },
    );
    const nextToc = (res.structuredContent as { stealthToc?: StealthBookToc } | undefined)?.stealthToc;
    if (nextToc && state.activeBook?.id === targetBookId) {
      state.stealthToc = nextToc;
    }
  } catch {
    // keep deterministic local file tree on network/API failure
  } finally {
    state.stealthTranslating = false;
    renderDockedStealthTree();
    if (state.overlay === 'toc') renderReaderOverlay();
    updateReaderChrome();
  }
}

async function updatePrefs(patch: Partial<ReaderPrefs>): Promise<void> {
  const viewModeChanged = patch.viewMode !== undefined && patch.viewMode !== state.prefs.viewMode;
  const stealthChanged =
    patch.stealthMode !== undefined && patch.stealthMode !== state.prefs.stealthMode;
  const treeChanged =
    patch.stealthTreeOpen !== undefined && patch.stealthTreeOpen !== state.prefs.stealthTreeOpen;

  state.prefs = { ...state.prefs, ...patch };
  if (!isStealthMode()) {
    state.bossShieldActive = false;
  }
  applyPrefsToCss();

  if (viewModeChanged || stealthChanged || treeChanged) {
    const wasPlayingTts = state.ttsOpen && state.ttsStatus === 'playing';
    renderRoot();
    restorePositionAfterChapterLoad();
    if (wasPlayingTts) {
      highlightAndFollowSegment(state.ttsSegIndex);
    }
    if (isStealthMode()) {
      void maybeEnsureSemanticStealthToc();
    }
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

  const disguisedShelf = isStealthMode() || state.prefs.disguiseTabTitle !== false;
  const shelfTitle = resolveSurfaceTitle();
  const shelfBrandIcon =
    !disguisedShelf
      ? `<span style="color:var(--accent);display:inline-flex">${ICON_BOOK}</span>`
      : state.prefs.stealthMode === 'code'
        ? `<span style="color:#60a5fa;display:inline-flex">${ICON_CODE_STEALTH}</span>`
        : `<span style="color:#4ade80;display:inline-flex">${ICON_GIT_DIFF}</span>`;

  return `
    <div class="shelf-shell">
      <div class="shelf-header">
        <div class="shelf-title-row">
          <div class="shelf-brand">
            ${shelfBrandIcon}
            <span>${escapeHtml(shelfTitle)}</span>
            <span class="shelf-badge">${state.books.length}</span>
          </div>
          <div class="shelf-actions">
            <button
              class="icon-btn ${isStealthMode() ? 'active' : ''}"
              id="shelf-stealth-toggle-btn"
              title="${isStealthMode() ? `伪装模式已开启 (${state.prefs.stealthMode?.toUpperCase()})` : '开启 Git Diff / Code Review 伪装模式'}"
            >
              ${ICON_CODE_STEALTH}
            </button>
            <button class="icon-btn ${state.sourcesOpen ? 'active' : ''}" id="toggle-sources-btn" title="目录源设置">
              ${ICON_FOLDER}
            </button>
            <button class="icon-btn" id="refresh-shelf-btn" title="同步列表">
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
            placeholder="${disguisedShelf ? 'Filter repositories or modules…' : '搜索书名或作者…'}"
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

  if (isStealthMode()) {
    const activeNode = findActiveStealthNode(
      state.stealthToc,
      state.chapter.spineIndex,
      state.chapter.chapterTitle,
    );
    article.innerHTML = buildStealthArticleHtml({
      sanitizedHtml: sanitized,
      mode: state.prefs.stealthMode === 'code' ? 'code' : 'diff',
      node: activeNode,
      spineIndex: state.chapter.spineIndex,
      hasPrev,
      hasNext,
      isScrollMode: state.prefs.viewMode === 'scroll',
    });
    renderDockedStealthTree();
    buildTtsSegmentsFromDom();
    return;
  }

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
  buildTtsSegmentsFromDom();
}

// ============================================================================
// Audiobook (TTS) Engine: Segmenting, Prefetching, Synchronized Highlighting
// ============================================================================

interface TextSlice {
  start: number;
  end: number;
  text: string;
}

function splitBlockTextIntoSlices(rawText: string, maxLen = 185): TextSlice[] {
  const slices: TextSlice[] = [];
  const pushSlice = (start: number, end: number) => {
    while (start < end && /\s/.test(rawText[start])) start++;
    while (end > start && /\s/.test(rawText[end - 1])) end--;
    if (end <= start) return;
    const clean = rawText.slice(start, end).replace(/\s+/g, ' ').trim();
    if (clean) slices.push({ start, end, text: clean });
  };

  if (rawText.trim().length <= maxLen) {
    pushSlice(0, rawText.length);
    return slices;
  }

  // Tokenize into sentence spans keeping exact rawText start/end indices
  const sentenceRe = /[^。！？.!?；;：\n]+[。！？.!?；;：\n]*/g;
  const spans: { start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = sentenceRe.exec(rawText)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }
  if (spans.length === 0) {
    pushSlice(0, rawText.length);
    return slices;
  }

  let curStart = -1;
  let curEnd = -1;

  const flushCur = () => {
    if (curStart >= 0 && curEnd > curStart) {
      pushSlice(curStart, curEnd);
    }
    curStart = -1;
    curEnd = -1;
  };

  for (const sp of spans) {
    const spCleanLen = rawText.slice(sp.start, sp.end).replace(/\s+/g, ' ').trim().length;
    if (spCleanLen === 0) continue;

    if (spCleanLen > maxLen) {
      flushCur();
      // Further split extra-long sentence on commas while preserving exact indices
      const clauseRe = /[^，,、]+[，,、]*/g;
      let cm: RegExpExecArray | null;
      let subStart = -1;
      let subEnd = -1;
      const subText = rawText.slice(sp.start, sp.end);
      while ((cm = clauseRe.exec(subText)) !== null) {
        const cStart = sp.start + cm.index;
        const cEnd = cStart + cm[0].length;
        if (subStart === -1) {
          subStart = cStart;
          subEnd = cEnd;
        } else if (rawText.slice(subStart, cEnd).replace(/\s+/g, ' ').trim().length <= maxLen) {
          subEnd = cEnd;
        } else {
          pushSlice(subStart, subEnd);
          subStart = cStart;
          subEnd = cEnd;
        }
      }
      if (subStart >= 0 && subEnd > subStart) {
        for (let pos = subStart; pos < subEnd; pos += maxLen) {
          pushSlice(pos, Math.min(subEnd, pos + maxLen));
        }
      }
      continue;
    }

    if (curStart === -1) {
      curStart = sp.start;
      curEnd = sp.end;
    } else if (rawText.slice(curStart, sp.end).replace(/\s+/g, ' ').trim().length <= maxLen) {
      curEnd = sp.end;
    } else {
      flushCur();
      curStart = sp.start;
      curEnd = sp.end;
    }
  }
  flushCur();
  return slices;
}

function createRangeInElement(el: HTMLElement, charStart: number, charEnd: number): Range | null {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  let lastTextNode: Text | null = null;

  let n: Node | null;
  while ((n = walker.nextNode())) {
    const tn = n as Text;
    const len = tn.nodeValue?.length ?? 0;
    if (len === 0) continue;
    lastTextNode = tn;

    if (!startNode && charStart < pos + len) {
      startNode = tn;
      startOffset = Math.max(0, charStart - pos);
    }
    if (!endNode && charEnd <= pos + len) {
      endNode = tn;
      endOffset = Math.max(0, charEnd - pos);
      break;
    }
    pos += len;
  }

  if (!startNode) return null;
  if (!endNode && lastTextNode) {
    endNode = lastTextNode;
    endOffset = lastTextNode.nodeValue?.length ?? 0;
  }
  if (!endNode) return null;

  try {
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
  } catch {
    return null;
  }
}

function buildTtsSegmentsFromDom(): void {
  ttsSegments = [];
  const article = document.getElementById('reader-article');
  if (!article) return;

  const leafBlocks: HTMLElement[] = [];
  if (isStealthMode()) {
    for (const el of Array.from(article.querySelectorAll<HTMLElement>('.stealth-prose-text'))) {
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt.length > 0 && !el.querySelector('.st-img-chip')) {
        leafBlocks.push(el);
      }
    }
  } else {
    const selector = 'h1, h2, h3, h4, h5, h6, p, li, blockquote, div';
    const candidates = Array.from(article.querySelectorAll<HTMLElement>(selector));

    for (const el of candidates) {
      if (el.closest('.chapter-end-nav')) continue;
      if (el.querySelector(selector)) continue;
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt.length > 0) {
        leafBlocks.push(el);
      }
    }
  }

  if (leafBlocks.length === 0) {
    const raw = article.textContent || '';
    for (const sl of splitBlockTextIntoSlices(raw, 185)) {
      const r = createRangeInElement(article, sl.start, sl.end);
      ttsSegments.push({
        index: ttsSegments.length,
        text: sl.text,
        elements: [article],
        ranges: r ? [r] : [],
      });
    }
    return;
  }

  // Pending short heading (e.g. "第二章") to combine naturally with the opening sentence
  let pendingHeading: { text: string; el: HTMLElement; range: Range | null } | null = null;

  for (const block of leafBlocks) {
    const raw = block.textContent || '';
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean) continue;

    const isShortHeading = /^H[1-6]$/.test(block.tagName) && clean.length <= 28;
    if (isShortHeading && !pendingHeading) {
      const r = createRangeInElement(block, 0, raw.length);
      pendingHeading = { text: clean, el: block, range: r };
      continue;
    }

    const slices = splitBlockTextIntoSlices(raw, 185);
    slices.forEach((sl, sIdx) => {
      const r = createRangeInElement(block, sl.start, sl.end);
      const idx = ttsSegments.length;
      if (sIdx === 0 && !block.hasAttribute('data-tts-seg')) {
        block.setAttribute('data-tts-seg', String(idx));
      }

      if (pendingHeading && sIdx === 0) {
        if (!pendingHeading.el.hasAttribute('data-tts-seg')) {
          pendingHeading.el.setAttribute('data-tts-seg', String(idx));
        }
        const ranges: Range[] = [];
        if (pendingHeading.range) ranges.push(pendingHeading.range);
        if (r) ranges.push(r);
        ttsSegments.push({
          index: idx,
          text: `${pendingHeading.text}。${sl.text}`,
          elements: [pendingHeading.el, block],
          ranges,
        });
        pendingHeading = null;
      } else {
        ttsSegments.push({
          index: idx,
          text: sl.text,
          elements: [block],
          ranges: r ? [r] : [],
        });
      }
    });
  }

  if (pendingHeading) {
    const idx = ttsSegments.length;
    pendingHeading.el.setAttribute('data-tts-seg', String(idx));
    ttsSegments.push({
      index: idx,
      text: pendingHeading.text,
      elements: [pendingHeading.el],
      ranges: pendingHeading.range ? [pendingHeading.range] : [],
    });
  }
}

function getCssHighlightsRegistry(): {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
} | null {
  const cssAny = CSS as unknown as {
    highlights?: { set(name: string, h: unknown): void; delete(name: string): void };
  };
  return cssAny?.highlights ?? null;
}

function applyRangeHighlight(seg: TtsSegment): boolean {
  const reg = getCssHighlightsRegistry();
  const HighlightCtor = (
    window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }
  ).Highlight;
  if (reg && HighlightCtor && seg.ranges.length > 0) {
    try {
      reg.set('tts-active', new HighlightCtor(...seg.ranges));
      return true;
    } catch {
      // fallback below
    }
  }
  return false;
}

function clearTtsHighlight(): void {
  getCssHighlightsRegistry()?.delete('tts-active');
  document
    .querySelectorAll('#reader-article .tts-active-block')
    .forEach((el) => el.classList.remove('tts-active-block'));
  document
    .querySelectorAll('#reader-article .st-tts-active-row')
    .forEach((el) => el.classList.remove('st-tts-active-row'));
}

function getSegmentRects(seg: TtsSegment): DOMRect[] {
  const rects: DOMRect[] = [];
  for (const r of seg.ranges) {
    for (const cr of Array.from(r.getClientRects())) {
      if (cr.width > 0.5 && cr.height > 0.5) rects.push(cr);
    }
  }
  return rects;
}

function computeSegmentPageSpan(seg: TtsSegment): {
  startPage: number;
  endPage: number;
  firstPageRatio: number;
} {
  const viewport = document.getElementById('reader-viewport');
  const article = document.getElementById('reader-article');
  if (!viewport || !article) return { startPage: 0, endPage: 0, firstPageRatio: 1 };
  const vw = Math.max(1, viewport.clientWidth);
  // Subtracting article.getBoundingClientRect().left cancels out any in-flight CSS translateX transition!
  const artLeft = article.getBoundingClientRect().left;

  const rects = getSegmentRects(seg);
  if (rects.length === 0) {
    const el = seg.elements[0];
    if (!el) return { startPage: state.pageIndex, endPage: state.pageIndex, firstPageRatio: 1 };
    const p = Math.min(state.totalPages - 1, Math.max(0, Math.floor(el.offsetLeft / vw)));
    return { startPage: p, endPage: p, firstPageRatio: 1 };
  }

  let minPage = Infinity;
  let maxPage = -Infinity;
  const widthByPage = new Map<number, number>();
  let totalWidth = 0;

  for (const cr of rects) {
    const relCenterX = cr.left + cr.width * 0.5 - artLeft;
    const p = Math.min(state.totalPages - 1, Math.max(0, Math.floor(relCenterX / vw)));
    if (p < minPage) minPage = p;
    if (p > maxPage) maxPage = p;
    widthByPage.set(p, (widthByPage.get(p) || 0) + cr.width);
    totalWidth += cr.width;
  }

  const startPage = Number.isFinite(minPage) ? minPage : state.pageIndex;
  const endPage = Number.isFinite(maxPage) ? maxPage : startPage;
  const firstPageWidth = widthByPage.get(startPage) ?? totalWidth;
  const firstPageRatio = totalWidth > 0 ? firstPageWidth / totalWidth : 1;
  return { startPage, endPage, firstPageRatio };
}

function highlightAndFollowSegment(segIndex: number): {
  startPage: number;
  endPage: number;
  firstPageRatio: number;
} {
  clearTtsHighlight();
  const seg = ttsSegments[segIndex];
  if (!seg || seg.elements.length === 0) {
    return { startPage: state.pageIndex, endPage: state.pageIndex, firstPageRatio: 1 };
  }

  if (isStealthMode()) {
    for (const el of seg.elements) {
      el.closest('.st-prose-row')?.classList.add('st-tts-active-row');
    }
  }
  const usedCustomHighlight = applyRangeHighlight(seg);
  if (!usedCustomHighlight && !isStealthMode()) {
    for (const el of seg.elements) {
      el.classList.add('tts-active-block');
    }
  }

  const viewport = document.getElementById('reader-viewport');
  if (!viewport) {
    return { startPage: state.pageIndex, endPage: state.pageIndex, firstPageRatio: 1 };
  }

  if (state.prefs.viewMode === 'paginated') {
    const span = computeSegmentPageSpan(seg);
    if (span.startPage !== state.pageIndex) {
      state.pageIndex = span.startPage;
      applyPageTransform(true);
    }
    return span;
  }

  const vpRect = viewport.getBoundingClientRect();
  const rects = getSegmentRects(seg);
  const firstRect = rects[0] ?? seg.elements[0]?.getBoundingClientRect();
  const lastRect = rects[rects.length - 1] ?? firstRect;
  if (firstRect && lastRect) {
    if (firstRect.top < vpRect.top + 30 || lastRect.bottom > vpRect.bottom - 38) {
      const targetTop = viewport.scrollTop + (firstRect.top - vpRect.top) - vpRect.height * 0.32;
      viewport.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }
  }
  return { startPage: 0, endPage: 0, firstPageRatio: 1 };
}

function findVisibleSegmentIndex(): number {
  if (ttsSegments.length === 0) return 0;
  const viewport = document.getElementById('reader-viewport');
  if (!viewport) return 0;

  if (state.prefs.viewMode === 'paginated') {
    const exactStart = ttsSegments.find((s) => computeSegmentPageSpan(s).startPage >= state.pageIndex);
    if (exactStart) return exactStart.index;
    const spanning = ttsSegments.find((s) => computeSegmentPageSpan(s).endPage >= state.pageIndex);
    return spanning ? spanning.index : 0;
  }

  const vpRect = viewport.getBoundingClientRect();
  const found = ttsSegments.find((s) => {
    const rects = getSegmentRects(s);
    const r = rects[rects.length - 1] ?? s.elements[0]?.getBoundingClientRect();
    return Boolean(r && r.bottom > vpRect.top + 24);
  });
  return found ? found.index : 0;
}

function findSegmentIndexForRange(targetRange: Range): number {
  for (const seg of ttsSegments) {
    for (const r of seg.ranges) {
      try {
        const endBeforeStart =
          targetRange.compareBoundaryPoints(Range.START_TO_END, r) <= 0;
        const startAfterEnd =
          targetRange.compareBoundaryPoints(Range.END_TO_START, r) >= 0;
        if (!endBeforeStart && !startAfterEnd) {
          return seg.index;
        }
      } catch {
        // ignore cross-root comparison errors
      }
    }
  }
  return -1;
}

function makeMemCacheKey(text: string): string {
  const c = state.ttsConfig;
  return `${c.model}|${c.voice}|${c.stylePrompt}|${text}`;
}

async function fetchSegmentAudioUri(
  segIndex: number,
): Promise<{ ok: boolean; audioDataUri?: string; usedModel?: string; error?: string }> {
  const seg = ttsSegments[segIndex];
  if (!seg) return { ok: false, error: '无效的朗读段落' };

  const key = makeMemCacheKey(seg.text);
  const memHit = ttsMemCache.get(key);
  if (memHit) return { ok: true, audioDataUri: memHit };

  const existingPromise = ttsInFlightPromises.get(key);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    try {
      const res = await app.callServerTool(
        {
          name: 'app_tts_synthesize',
          arguments: {
            text: seg.text,
            model: state.ttsConfig.model,
            voice: state.ttsConfig.voice,
            stylePrompt: state.ttsConfig.stylePrompt,
          },
        },
        { timeout: 95000 },
      );
      const data = res.structuredContent as {
        ok?: boolean;
        audioDataUri?: string;
        usedModel?: string;
        error?: string;
      };
      if (data?.ok && data.audioDataUri) {
        if (ttsMemCache.size >= 18) {
          const firstKey = ttsMemCache.keys().next().value;
          if (firstKey) ttsMemCache.delete(firstKey);
        }
        ttsMemCache.set(key, data.audioDataUri);
        return { ok: true, audioDataUri: data.audioDataUri, usedModel: data.usedModel };
      }
      return { ok: false, error: data?.error || '语音合成失败' };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      ttsInFlightPromises.delete(key);
    }
  })();

  ttsInFlightPromises.set(key, promise);
  return promise;
}

function ensureAudioElement(): HTMLAudioElement {
  if (!ttsAudioEl) {
    ttsAudioEl = new Audio();
    ttsAudioEl.preload = 'auto';
  }
  return ttsAudioEl;
}

function stopTtsPlayback(closeBar = false): void {
  ttsRunToken++;
  if (ttsAudioEl) {
    ttsAudioEl.onended = null;
    ttsAudioEl.onerror = null;
    ttsAudioEl.ontimeupdate = null;
    ttsAudioEl.pause();
    ttsAudioEl.removeAttribute('src');
  }
  clearTtsHighlight();
  state.ttsStatus = 'idle';
  state.ttsError = '';
  if (closeBar) {
    state.ttsOpen = false;
  }
  renderTtsBar();
  updateReaderChrome();
}

async function playTtsSegment(segIndex: number): Promise<void> {
  if (ttsSegments.length === 0) {
    buildTtsSegmentsFromDom();
  }
  if (ttsSegments.length === 0) {
    showToast('当前章节没有可朗读的正文内容');
    return;
  }
  if (!state.ttsConfig.hasApiKey) {
    state.ttsOpen = true;
    state.overlay = 'tts-settings';
    renderTtsBar();
    renderReaderOverlay();
    updateReaderChrome();
    showToast('请先配置 Google AI / Gemini API Key 开启听书');
    return;
  }

  const clamped = Math.min(ttsSegments.length - 1, Math.max(0, segIndex));
  const myToken = ++ttsRunToken;
  state.ttsOpen = true;
  state.ttsSegIndex = clamped;
  state.ttsStatus = 'synthesizing';
  state.ttsError = '';
  const pageSpan = highlightAndFollowSegment(clamped);
  renderTtsBar();
  updateReaderChrome();

  const result = await fetchSegmentAudioUri(clamped);
  if (myToken !== ttsRunToken) return;

  if (!result.ok || !result.audioDataUri) {
    state.ttsStatus = 'error';
    state.ttsError = result.error || '合成失败';
    renderTtsBar();
    showToast(state.ttsError);
    return;
  }
  if (result.usedModel) {
    state.ttsActiveModel = result.usedModel;
  }

  // Re-evaluate span right before playing in case layout/resize updated while synthesizing
  const activeSeg = ttsSegments[clamped];
  const liveSpan =
    state.prefs.viewMode === 'paginated' && activeSeg
      ? computeSegmentPageSpan(activeSeg)
      : pageSpan;
  if (state.prefs.viewMode === 'paginated' && liveSpan.startPage !== state.pageIndex) {
    state.pageIndex = liveSpan.startPage;
    applyPageTransform(true);
  }

  const audio = ensureAudioElement();
  audio.onended = null;
  audio.onerror = null;
  audio.ontimeupdate = null;
  audio.pause();
  audio.src = result.audioDataUri;
  audio.playbackRate = state.ttsConfig.playbackRate || 1.0;

  // If this single sentence spans across a page break (bottom of Page N -> top of Page N+1),
  // automatically turn to Page N+1 as soon as playback passes the portion on Page N!
  let flippedCrossPage = false;
  if (liveSpan.endPage > liveSpan.startPage) {
    audio.ontimeupdate = () => {
      if (myToken !== ttsRunToken || flippedCrossPage) return;
      if (state.prefs.viewMode !== 'paginated') return;
      const dur = audio.duration;
      if (!Number.isFinite(dur) || dur <= 0) return;
      const progress = audio.currentTime / dur;
      if (progress >= Math.max(0.06, liveSpan.firstPageRatio - 0.03)) {
        flippedCrossPage = true;
        if (state.pageIndex === liveSpan.startPage) {
          state.pageIndex = liveSpan.endPage;
          applyPageTransform(true);
        }
      }
    };
  }

  // Prefetch only 1 segment ahead to conserve per-day API request quota while staying gapless
  if (clamped + 1 < ttsSegments.length) {
    void fetchSegmentAudioUri(clamped + 1);
  }

  audio.onended = () => {
    if (myToken !== ttsRunToken) return;

    // Check sleep timer
    if (state.ttsSleepUntilMs > 0 && Date.now() >= state.ttsSleepUntilMs) {
      state.ttsSleepMode = 'off';
      state.ttsSleepUntilMs = 0;
      stopTtsPlayback(false);
      showToast('已到达听书定时关闭时间');
      return;
    }

    if (clamped + 1 < ttsSegments.length) {
      void playTtsSegment(clamped + 1);
      return;
    }

    if (state.ttsSleepMode === 'chapter') {
      state.ttsSleepMode = 'off';
      stopTtsPlayback(false);
      showToast('本章朗读完毕（定时已停止）');
      return;
    }

    if (state.chapter && state.chapter.spineIndex + 1 < state.chapter.totalSpine) {
      void loadChapter(state.chapter.spineIndex + 1, { autoPlayTts: true });
    } else {
      stopTtsPlayback(false);
      showToast('全书已朗读完毕');
    }
  };

  audio.onerror = () => {
    if (myToken !== ttsRunToken) return;
    state.ttsStatus = 'error';
    state.ttsError = '音频解码播放失败';
    renderTtsBar();
  };

  try {
    await audio.play();
    if (myToken !== ttsRunToken) return;
    state.ttsStatus = 'playing';
    renderTtsBar();
    updateReaderChrome();
  } catch (err) {
    if (myToken !== ttsRunToken) return;
    state.ttsStatus = 'error';
    state.ttsError = `播放受阻：${err instanceof Error ? err.message : String(err)}`;
    renderTtsBar();
  }
}

function toggleTtsPlayPause(): void {
  if (state.ttsStatus === 'playing' && ttsAudioEl) {
    ttsAudioEl.pause();
    state.ttsStatus = 'paused';
    renderTtsBar();
    updateReaderChrome();
    return;
  }
  if (state.ttsStatus === 'paused' && ttsAudioEl && ttsAudioEl.src) {
    void ttsAudioEl.play();
    state.ttsStatus = 'playing';
    renderTtsBar();
    updateReaderChrome();
    return;
  }
  if (state.ttsStatus === 'synthesizing') return;

  const startIdx =
    state.ttsStatus === 'error' ? state.ttsSegIndex : findVisibleSegmentIndex();
  void playTtsSegment(startIdx);
}

async function saveTtsSettingsPatch(patch: {
  apiKey?: string;
  clearApiKey?: boolean;
  model?: string;
  voice?: string;
  playbackRate?: number;
  stylePrompt?: string;
}): Promise<void> {
  try {
    const res = await app.callServerTool({
      name: 'app_tts_save_config',
      arguments: patch,
    });
    const cfg = (res.structuredContent as { ttsConfig?: TtsPublicConfig } | undefined)?.ttsConfig;
    if (cfg) {
      state.ttsConfig = cfg;
    }
    if (patch.playbackRate && ttsAudioEl) {
      ttsAudioEl.playbackRate = state.ttsConfig.playbackRate;
    }
    renderTtsBar();
    if (state.overlay === 'tts-settings') {
      renderReaderOverlay();
    }
  } catch (err) {
    showToast(`保存听书设置失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

function renderDockedStealthTree(): void {
  const dock = document.getElementById('stealth-docked-tree');
  if (!dock) return;
  if (!isStealthMode() || state.prefs.stealthTreeOpen === false) {
    dock.style.display = 'none';
    dock.innerHTML = '';
    return;
  }
  dock.style.display = '';
  dock.innerHTML = renderStealthTreeHtml({
    stealthToc: state.stealthToc,
    activeSpineIndex: state.chapter?.spineIndex ?? 0,
    filterQuery: state.tocFilter,
    collapsedFolders: state.stealthCollapsedFolders,
    showCnHint: state.stealthShowCnHint,
    translating: state.stealthTranslating,
    hasApiKey: state.ttsConfig.hasApiKey,
  });
}

function renderTtsBar(): void {
  const slot = document.getElementById('reader-tts-slot');
  const stealthInline = document.getElementById('st-status-tts-inline');

  const totalSegs = Math.max(1, ttsSegments.length);
  const curSeg = Math.min(totalSegs, state.ttsSegIndex + 1);
  const voiceObj = TTS_VOICES.find((v) => v.id === state.ttsConfig.voice);
  const effectiveModel = state.ttsActiveModel || state.ttsConfig.model;
  const modelShort =
    effectiveModel === 'gemini-2.5-pro-preview-tts'
      ? 'Ultra Pro'
      : effectiveModel === 'gemini-3.8-flash-tts'
        ? '3.8 Flash'
        : effectiveModel === 'gemini-3.8-flash-lite-tts'
          ? '3.8 Lite'
          : effectiveModel === 'cloud-chirp3-hd'
            ? 'Chirp3 HD'
            : '2.5 Flash';

  if (isStealthMode()) {
    if (slot) slot.innerHTML = '';
    if (!stealthInline) return;
    if (!state.ttsOpen) {
      stealthInline.innerHTML = '';
      return;
    }
    const sym =
      state.ttsStatus === 'synthesizing'
        ? '↻'
        : state.ttsStatus === 'playing'
          ? '⏸'
          : state.ttsStatus === 'error'
            ? '!'
            : '▶';
    const watchText = !state.ttsConfig.hasApiKey
      ? 'env: missing_api_key'
      : state.ttsStatus === 'synthesizing'
        ? `compile [${curSeg}/${totalSegs}]`
        : state.ttsStatus === 'error'
          ? 'ERR: check_quota'
          : `vitest --watch [PASS ${curSeg}/${totalSegs} · ${modelShort}]`;

    stealthInline.innerHTML = `
      <span class="st-status-sep">|</span>
      <button class="st-status-btn" id="tts-prev-seg-btn" title="Prev segment" ${state.ttsSegIndex <= 0 ? 'disabled' : ''}>⏮</button>
      <button class="st-status-btn st-watch-run" id="tts-play-toggle-btn" title="${state.ttsStatus === 'playing' ? 'Pause' : 'Run'}">${sym}</button>
      <button class="st-status-btn" id="tts-next-seg-btn" title="Next segment" ${state.ttsSegIndex + 1 >= totalSegs ? 'disabled' : ''}>⏭</button>
      <span class="st-watch-label" id="tts-open-settings-area" title="点击打开 TTS 引擎设置">${escapeHtml(watchText)}</span>
      <button class="st-status-btn" id="tts-rate-cycle-btn" title="Speed">${state.ttsConfig.playbackRate}x</button>
      <button class="st-status-btn" id="tts-close-btn" title="Stop watcher">✕</button>
    `;
    return;
  }

  if (!slot) return;
  if (!state.ttsOpen) {
    slot.innerHTML = '';
    return;
  }

  let statusTitle = `第 ${curSeg} / ${totalSegs} 段 · ${voiceObj?.label || state.ttsConfig.voice}`;
  let statusSub = `${modelShort}`;
  if (!state.ttsConfig.hasApiKey) {
    statusTitle = '尚未配置 Google AI API Key';
    statusSub = '点击右侧设置按钮填入 Key 即可开启听书';
  } else if (state.ttsStatus === 'synthesizing') {
    statusTitle = `正在合成第 ${curSeg}/${totalSegs} 段语音…`;
    statusSub = `${modelShort} · ${state.ttsConfig.voice}`;
  } else if (state.ttsStatus === 'error') {
    statusTitle = '语音合成出错';
    statusSub = state.ttsError || '请检查网络或 API Key 配置';
  } else if (state.ttsStatus === 'playing') {
    const preview = ttsSegments[state.ttsSegIndex]?.text.slice(0, 32) || '';
    statusSub = preview ? `${modelShort} · ${preview}…` : modelShort;
  } else if (state.ttsStatus === 'paused') {
    statusTitle = `已暂停 (${curSeg}/${totalSegs})`;
  }

  const playIcon =
    state.ttsStatus === 'synthesizing'
      ? `<span class="tts-spinner"></span>`
      : state.ttsStatus === 'playing'
        ? ICON_PAUSE
        : ICON_PLAY;

  const sleepLabel =
    state.ttsSleepMode === '15m'
      ? '15m'
      : state.ttsSleepMode === '30m'
        ? '30m'
        : state.ttsSleepMode === 'chapter'
          ? '本章'
          : '定时';

  slot.innerHTML = `
    <div class="tts-bar">
      <div class="tts-controls-left">
        <button class="icon-btn" id="tts-prev-seg-btn" title="上一段" ${state.ttsSegIndex <= 0 ? 'disabled' : ''}>
          ${ICON_SKIP_PREV}
        </button>
        <button class="tts-play-btn" id="tts-play-toggle-btn" title="${state.ttsStatus === 'playing' ? '暂停' : '开始朗读'}" ${state.ttsStatus === 'synthesizing' ? 'disabled' : ''}>
          ${playIcon}
        </button>
        <button class="icon-btn" id="tts-next-seg-btn" title="下一段" ${state.ttsSegIndex + 1 >= totalSegs ? 'disabled' : ''}>
          ${ICON_SKIP_NEXT}
        </button>
      </div>

      <div class="tts-status-mid" id="tts-open-settings-area" style="cursor:pointer" title="点击打开听书音色与引擎设置">
        <div class="tts-status-title">${escapeHtml(statusTitle)}</div>
        <div class="tts-status-sub">${escapeHtml(statusSub)}</div>
      </div>

      <div class="tts-controls-right">
        <button class="tts-pill-btn" id="tts-rate-cycle-btn" title="切换朗读倍速">
          ${state.ttsConfig.playbackRate}x
        </button>
        <button class="tts-pill-btn ${state.ttsSleepMode !== 'off' ? 'active' : ''}" id="tts-sleep-cycle-btn" title="定时关闭">
          ${sleepLabel}
        </button>
        <button class="icon-btn ${state.overlay === 'tts-settings' ? 'active' : ''}" id="tts-settings-btn" title="Google AI TTS 音色与引擎设置">
          ${ICON_SLIDERS}
        </button>
        <button class="icon-btn" id="tts-close-btn" title="关闭听书模式" style="font-size:12px">✕</button>
      </div>
    </div>
  `;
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
  const stealth = isStealthMode();
  const activeNode = state.chapter
    ? findActiveStealthNode(state.stealthToc, state.chapter.spineIndex, state.chapter.chapterTitle)
    : null;

  const chapNameEl = document.getElementById('reader-chap-title');
  if (chapNameEl) {
    if (stealth && activeNode) {
      chapNameEl.innerHTML = state.loadingChapter
        ? `syncing module…`
        : `${renderExtIcon(activeNode.ext)} <span class="st-crumb-path">${escapeHtml(activeNode.folder)}/${escapeHtml(activeNode.fileName)}</span> <span class="st-crumb-stat"><b class="st-plus">+${activeNode.addedLines}</b> <b class="st-minus">-${activeNode.removedLines}</b></span> <span class="st-header-cn ${state.stealthShowCnHint ? 'force-show' : ''}">// ${escapeHtml(state.chapter?.chapterTitle ?? '')}</span>`;
      chapNameEl.title = `${state.activeBook?.title ?? ''} · ${state.chapter?.chapterTitle ?? ''}`;
    } else {
      chapNameEl.textContent = state.loadingChapter
        ? '加载章节中…'
        : (state.chapter?.chapterTitle ?? '');
    }
  }

  const bossBranchEl = document.getElementById('st-boss-branch-label');
  if (bossBranchEl) {
    bossBranchEl.textContent = state.bossShieldActive ? '⎇ hotfix/strict*' : '⎇ main*';
    bossBranchEl.classList.toggle('boss-on', state.bossShieldActive);
  }

  const langEl = document.getElementById('st-status-lang');
  if (langEl && activeNode) {
    langEl.textContent = getLanguageLabel(activeNode.ext);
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
  const ttsBtn = document.getElementById('toggle-tts-btn');
  if (ttsBtn) {
    ttsBtn.classList.toggle(
      'active',
      state.ttsOpen || state.overlay === 'tts-settings',
    );
    if (stealth) {
      ttsBtn.innerHTML = state.ttsOpen && state.ttsStatus === 'playing' ? ICON_PAUSE : ICON_PLAY;
    }
  }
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
      if (stealth) {
        const fakeLn =
          state.prefs.viewMode === 'paginated'
            ? 20 + state.pageIndex * 18
            : 20 + Math.round(state.scrollRatio * 180);
        const col = state.prefs.viewMode === 'paginated' ? state.pageIndex + 1 : state.chapter.spineIndex + 1;
        bottomCenter.textContent = `Ln ${fakeLn}, Col ${col} · Cov ${overallPct}%`;
        bottomCenter.title =
          state.prefs.viewMode === 'paginated'
            ? `第 ${state.pageIndex + 1}/${state.totalPages} 页 · 全书 ${overallPct}%`
            : `第 ${state.chapter.spineIndex + 1}/${total} 章 · 全书 ${overallPct}%`;
      } else if (state.prefs.viewMode === 'paginated') {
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
    if (isStealthMode()) {
      const treeBody =
        state.tocTab === 'toc'
          ? renderStealthTreeHtml({
              stealthToc: state.stealthToc,
              activeSpineIndex: state.chapter?.spineIndex ?? 0,
              filterQuery: state.tocFilter,
              collapsedFolders: state.stealthCollapsedFolders,
              showCnHint: state.stealthShowCnHint,
              translating: state.stealthTranslating,
              hasApiKey: state.ttsConfig.hasApiKey,
            })
          : `<div class="drawer-list">${
              state.bookmarks.length === 0
                ? `<div class="st-tree-empty">// 0 pinned lines</div>`
                : state.bookmarks
                    .map(
                      (bm) => `
                    <div class="bookmark-card" data-jump-bm="${bm.id}">
                      <div class="bookmark-card-top">
                        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace">line_pin_${bm.spineIndex + 1}</span>
                        <button class="icon-btn" data-delete-bm="${bm.id}" title="Remove">${ICON_TRASH}</button>
                      </div>
                      ${bm.excerpt ? `<div class="bookmark-excerpt">// ${escapeHtml(bm.excerpt)}</div>` : ''}
                    </div>
                  `,
                    )
                    .join('')
            }</div>`;

      host.innerHTML = `
        <div class="drawer-backdrop" id="overlay-backdrop">
          <div class="drawer-panel st-drawer-panel">
            <div class="drawer-tabs">
              <button class="drawer-tab ${state.tocTab === 'toc' ? 'active' : ''}" data-toc-tab="toc">
                EXPLORER (${state.stealthToc?.nodes.length ?? state.toc.length})
              </button>
              <button class="drawer-tab ${state.tocTab === 'bookmarks' ? 'active' : ''}" data-toc-tab="bookmarks">
                PINS (${state.bookmarks.length})
              </button>
            </div>
            ${treeBody}
          </div>
        </div>
      `;
      requestAnimationFrame(() => {
        host.querySelector('.st-file-row.active')?.scrollIntoView({ block: 'center' });
      });
      return;
    }

    const fq = state.tocFilter.trim().toLowerCase();
    const filteredToc = fq
      ? state.toc.filter((t) => t.title.toLowerCase().includes(fq))
      : state.toc;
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
            <input id="book-search-input" type="text" placeholder="${isStealthMode() ? 'Search in workspace files…' : '搜索全书内容…'}" value="${escapeHtml(state.bookSearchQuery)}" />
            <button class="primary-btn" id="run-book-search-btn">${isStealthMode() ? 'Find' : '搜索'}</button>
          </div>
          <div class="drawer-list">
            ${
              state.bookSearchLoading
                ? `<div class="center-state"><p>${isStealthMode() ? 'Indexing workspace…' : '正在检索全书章节…'}</p></div>`
                : state.bookSearchMatches.length === 0
                  ? `<div class="center-state"><p>${state.bookSearchQuery ? '0 results' : isStealthMode() ? 'Enter symbol or text pattern' : '输入关键词检索全书正文'}</p></div>`
                  : state.bookSearchMatches
                      .map((m) => {
                        const stNode = isStealthMode()
                          ? findActiveStealthNode(state.stealthToc, m.spineIndex, m.chapterTitle)
                          : null;
                        const label = stNode
                          ? `${stNode.folder}/${stNode.fileName}`
                          : m.chapterTitle;
                        return `
                      <div class="bookmark-card" data-search-hit-spine="${m.spineIndex}">
                        <div class="bookmark-card-top">
                          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(label)}</span>
                          <span style="font-size:10.5px;color:var(--accent);flex-shrink:0">${m.matchCount}</span>
                        </div>
                        <div class="bookmark-excerpt">${escapeHtml(m.snippet)}</div>
                      </div>
                    `;
                      })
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
    const sm = p.stealthMode || 'off';
    const normalizedFont = normalizeFontKey(p.fontFamily);
    const customFontVal = normalizedFont.startsWith('custom:')
      ? normalizedFont.slice('custom:'.length)
      : '';
    host.innerHTML = `
      <div class="drawer-backdrop" id="overlay-backdrop" style="background:transparent">
        <div class="prefs-popover" id="prefs-popover-card">
          <div class="pref-block" style="padding-bottom:8px;border-bottom:1px solid var(--reader-border)">
            <div style="display:flex;align-items:center;justify-content:space-between">
              <span class="pref-label" style="font-weight:650;color:var(--reader-fg)">摸鱼伪装模式</span>
              <span style="font-size:10.5px;color:var(--reader-muted)">Esc×2 老板键 · 按住 ⌥ 看原章名</span>
            </div>
            <div class="segmented" style="justify-content:stretch">
              <button class="seg-btn ${sm === 'off' ? 'active' : ''}" data-stealth-mode="off">标准阅读</button>
              <button class="seg-btn ${sm === 'diff' ? 'active' : ''}" data-stealth-mode="diff">Git Diff</button>
              <button class="seg-btn ${sm === 'code' ? 'active' : ''}" data-stealth-mode="code">Code 源码</button>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:4px;font-size:11px;color:var(--reader-muted)">
              <span>外层标签与图标伪装 (<code>Git Diff</code> / <code>Code Review</code>)</span>
              <button class="tts-pill-btn ${p.disguiseTabTitle !== false ? 'active' : ''}" id="toggle-disguise-tab-btn">
                ${p.disguiseTabTitle !== false ? '已开启' : '开启'}
              </button>
            </div>
          </div>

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

          ${
            sm === 'off'
              ? `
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
          `
              : ''
          }

          <div class="pref-row">
            <span class="pref-label">翻页</span>
            <div class="segmented">
              <button class="seg-btn ${p.viewMode === 'scroll' ? 'active' : ''}" data-view-mode="scroll">上下滚动</button>
              <button class="seg-btn ${p.viewMode === 'paginated' ? 'active' : ''}" data-view-mode="paginated">左右翻页</button>
            </div>
          </div>

          ${
            sm === 'off'
              ? `
          <div class="pref-row">
            <span class="pref-label">纸张</span>
            <div class="theme-swatches">
              <button class="theme-swatch ${p.readerTheme === 'auto' ? 'active' : ''}" data-reader-theme="auto" style="background:linear-gradient(135deg,#fff 50%,#1f2024 50%);color:#ea580c" title="跟随系统">A</button>
              <button class="theme-swatch ${p.readerTheme === 'light' ? 'active' : ''}" data-reader-theme="light" style="background:#ffffff;color:#1d1d1f" title="纯净纸白">白</button>
              <button class="theme-swatch ${p.readerTheme === 'paper' ? 'active' : ''}" data-reader-theme="paper" style="background:#fbf5e8;color:#5c4732" title="暖色羊皮纸">暖</button>
              <button class="theme-swatch ${p.readerTheme === 'night' ? 'active' : ''}" data-reader-theme="night" style="background:#15161a;color:#d6d8e0" title="夜间深色">夜</button>
            </div>
          </div>
          `
              : ''
          }

          <div style="border-top:1px solid var(--reader-border);padding-top:8px;display:flex;justify-content:space-between;align-items:center">
            <span style="font-size:11px;color:var(--reader-muted)">系统联动</span>
            <button class="icon-btn" id="open-in-books-app-btn" style="font-size:11.5px">
              ${ICON_EXTERNAL} 在「图书」打开
            </button>
          </div>
        </div>
      </div>
    `;
    return;
  }

  if (state.overlay === 'tts-settings') {
    const tc = state.ttsConfig;
    const keyBadge =
      tc.apiKeySource === 'stored'
        ? `<span style="color:#16a34a;font-size:11px;font-weight:600">● 已配置 (${escapeHtml(tc.maskedApiKey)})</span>`
        : tc.apiKeySource === 'env'
          ? `<span style="color:#16a34a;font-size:11px;font-weight:600">● 环境变量已生效 (${escapeHtml(tc.maskedApiKey)})</span>`
          : `<span style="color:#ea580c;font-size:11px;font-weight:600">● 未配置 API Key</span>`;

    host.innerHTML = `
      <div class="drawer-backdrop" id="overlay-backdrop" style="background:transparent">
        <div class="prefs-popover" id="tts-settings-card" style="width:min(324px,calc(100% - 16px))">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <span style="font-size:12.5px;font-weight:700">🎧 Google AI Ultra 听书设置</span>
            ${keyBadge}
          </div>

          <div class="pref-block">
            <div style="display:flex;align-items:center;justify-content:space-between">
              <span class="pref-label">Google AI / Gemini API Key</span>
              <button class="icon-btn" id="open-aistudio-key-link" style="height:22px;font-size:11px;color:var(--accent)">
                ${ICON_EXTERNAL} 获取 Key
              </button>
            </div>
            <div class="custom-font-row">
              <input
                id="tts-apikey-input"
                type="password"
                placeholder="${tc.hasApiKey ? '输入新 Key 覆盖当前配置…' : '粘贴 AQ... 或 AIza... 开头的 Gemini API Key'}"
                autocomplete="off"
              />
              <button class="primary-btn" id="save-tts-apikey-btn" style="height:27px;padding:0 10px;font-size:11.5px">保存</button>
              ${
                tc.apiKeySource === 'stored'
                  ? `<button class="icon-btn" id="clear-tts-apikey-btn" title="清除已保存的 Key">${ICON_TRASH}</button>`
                  : ''
              }
            </div>
            <span style="font-size:10.5px;color:var(--reader-muted);line-height:1.4">
              密钥仅加密权限保存在本机插件目录，支持 Google AI Ultra 订阅附带的 Cloud / AI Studio 额度。
            </span>
          </div>

          <div class="pref-block">
            <span class="pref-label">TTS 语音模型</span>
            <select id="tts-model-select" class="model-select">
              ${TTS_MODELS.map(
                (m) => `
                <option value="${escapeHtml(m.id)}" ${tc.model === m.id ? 'selected' : ''}>
                  ${escapeHtml(m.label)}
                </option>
              `,
              ).join('')}
            </select>
            <span style="font-size:10.5px;color:var(--reader-muted)">
              ${escapeHtml(TTS_MODELS.find((m) => m.id === tc.model)?.desc || '')}
            </span>
          </div>

          <div class="pref-block">
            <span class="pref-label">Studio 主播音色（支持中英双语）</span>
            <div class="voice-grid">
              ${TTS_VOICES.map(
                (v) => `
                <button class="voice-chip ${tc.voice === v.id ? 'active' : ''}" data-tts-voice="${v.id}">
                  <span class="voice-chip-name">${escapeHtml(v.label)}</span>
                  <span class="voice-chip-desc">${escapeHtml(v.desc)}</span>
                </button>
              `,
              ).join('')}
            </div>
          </div>

          <div class="pref-block">
            <span class="pref-label">语气导演提示（可选，仅 Gemini TTS）</span>
            <div class="custom-font-row">
              <input
                id="tts-style-input"
                type="text"
                placeholder="留空为纯净原声，或如：温和沉稳的有声书旁白"
                value="${escapeHtml(tc.stylePrompt)}"
              />
              <button class="primary-btn" id="save-tts-style-btn" style="height:27px;padding:0 9px;font-size:11.5px">保存</button>
            </div>
          </div>

          <div style="border-top:1px solid var(--reader-border);padding-top:8px;display:flex;justify-content:space-between;align-items:center">
            <span style="font-size:11px;color:var(--reader-muted)">本地已缓存 ${tc.cachedCount} 段音频</span>
            <button class="icon-btn" id="clear-tts-cache-btn" style="font-size:11px">
              ${ICON_TRASH} 清理缓存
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

  if (isStealthMode()) {
    bar.innerHTML = `
      <button class="sel-btn" data-sel-action="listen">▶ Watch</button>
      ${state.canUpdateContext ? `<button class="sel-btn" data-sel-action="context">+ Context</button>` : ''}
      ${state.canMessage ? `<button class="sel-btn" data-sel-action="ask">Explain</button>` : ''}
      <button class="sel-btn" data-sel-action="bookmark">Pin</button>
      <button class="sel-btn" data-sel-action="copy">Copy</button>
    `;
    return;
  }

  bar.innerHTML = `
    <button class="sel-btn" data-sel-action="listen">🎧 朗读</button>
    ${state.canUpdateContext ? `<button class="sel-btn" data-sel-action="context">📌 引用到对话</button>` : ''}
    ${state.canMessage ? `<button class="sel-btn" data-sel-action="ask">✨ 问 AI</button>` : ''}
    <button class="sel-btn" data-sel-action="bookmark">🔖 摘录</button>
    <button class="sel-btn" data-sel-action="copy">复制</button>
  `;
}

function renderReaderView(): string {
  const stealth = isStealthMode();
  const bookTitle = state.activeBook?.title ?? '阅读器';
  const themeClass =
    !stealth && state.prefs.readerTheme !== 'auto' ? `reader-theme-${state.prefs.readerTheme}` : '';
  const stealthClasses = stealth
    ? `stealth-active ${state.bossShieldActive ? 'boss-shield-active' : ''}`
    : '';

  if (stealth) {
    const modeLabel = state.prefs.stealthMode === 'code' ? 'CODE' : 'DIFF';
    return `
      <div class="reader-shell ${stealthClasses}">
        <div class="reader-topbar st-topbar">
          <div class="reader-top-left st-top-left">
            <button class="icon-btn st-top-icon" id="back-to-shelf-btn" title="返回书库 (Workspace)">
              ${ICON_BACK}
            </button>
            <button class="icon-btn st-top-icon" id="toggle-stealth-explorer-btn" title="展开/收起英文工程目录树 (Explorer)">
              ${ICON_SIDEBAR_TREE}
            </button>
            <div class="st-breadcrumb" id="reader-chap-title"></div>
          </div>
          <div class="reader-top-actions st-top-actions">
            <button class="st-mode-pill" id="cycle-stealth-mode-btn" title="点击切换 Git Diff / Code 源码（右键或设置可切回标准阅读）">${modeLabel}</button>
            <button class="icon-btn st-top-icon" id="toggle-search-btn" title="Find in workspace">${ICON_SEARCH}</button>
            <button class="icon-btn st-top-icon" id="toggle-tts-btn" title="Run / Pause Watcher (Google AI 听书)">${ICON_PLAY}</button>
            <button class="icon-btn st-top-icon" id="quick-bookmark-btn" title="Pin line">${ICON_BOOKMARK}</button>
            <button class="icon-btn st-top-icon" id="toggle-prefs-btn" title="Editor & Stealth Settings">${ICON_GEAR}</button>
          </div>
        </div>

        <div id="reader-overlay-slot"></div>

        <div class="st-workspace-body">
          <aside id="stealth-docked-tree" class="st-docked-tree"></aside>
          <div id="reader-viewport" class="reader-viewport st-viewport ${state.prefs.viewMode === 'paginated' ? 'paginated' : ''}">
            <article id="reader-article" class="reader-article st-article"></article>
          </div>
        </div>

        <div id="reader-tts-slot" style="display:none"></div>

        <div class="st-statusbar">
          <div class="st-status-left">
            <button class="st-status-btn" id="st-boss-toggle-btn" title="老板键：点击或双击 Esc 瞬间切换纯英文代码">
              <span id="st-boss-branch-label">⎇ main*</span>
            </button>
            <div id="st-status-tts-inline" class="st-status-tts-inline"></div>
          </div>
          <div class="st-status-right">
            <button class="st-status-btn" id="bottom-prev-btn" title="Prev">‹</button>
            <span id="reader-bottom-status" class="st-status-ln">Ln 20, Col 1</span>
            <button class="st-status-btn" id="bottom-next-btn" title="Next">›</button>
            <span class="st-status-utf">UTF-8</span>
            <span id="st-status-lang" class="st-status-lang">TypeScript</span>
          </div>
        </div>
      </div>
    `;
  }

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
          <button class="icon-btn" id="toggle-tts-btn" title="Google AI 听书模式">${ICON_HEADPHONES}</button>
          <button class="icon-btn" id="quick-bookmark-btn" title="添加/移除书签">${ICON_BOOKMARK}</button>
          <button class="icon-btn" id="quick-enter-stealth-btn" title="一键进入 Git Diff 摸鱼伪装视图">${ICON_CODE_STEALTH}</button>
          <button class="icon-btn" id="toggle-prefs-btn" title="字体与阅读主题" style="font-weight:700;font-size:12.5px">Aa</button>
        </div>
      </div>

      <div id="reader-overlay-slot"></div>

      <div id="reader-viewport" class="reader-viewport ${state.prefs.viewMode === 'paginated' ? 'paginated' : ''}">
        <article id="reader-article" class="reader-article"></article>
      </div>

      <div id="reader-tts-slot"></div>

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
    renderDockedStealthTree();
    renderTtsBar();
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

    if (action === 'listen') {
      const targetSeg = state.selectionSegIndex >= 0 ? state.selectionSegIndex : findVisibleSegmentIndex();
      window.getSelection()?.removeAllRanges();
      state.selectionText = '';
      renderSelectionToolbar();
      void playTtsSegment(targetSeg);
      return;
    } else if (action === 'copy') {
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
  if (target.closest('#shelf-stealth-toggle-btn')) {
    const next = isStealthMode() ? 'off' : 'diff';
    await updatePrefs({ stealthMode: next });
    showToast(next === 'diff' ? '已开启伪装模式（打开任意书籍即进入 Git Diff 视图）' : '已切回标准阅读模式');
    return;
  }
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
    stopTtsPlayback(true);
    state.view = 'shelf';
    state.overlay = null;
    state.selectionText = '';
    renderRoot();
    void loadMissingCovers();
    return;
  }
  if (target.closest('#toggle-tts-btn')) {
    if (!state.ttsOpen) {
      state.ttsOpen = true;
      renderTtsBar();
      updateReaderChrome();
      if (state.ttsConfig.hasApiKey) {
        void playTtsSegment(findVisibleSegmentIndex());
      } else {
        state.overlay = 'tts-settings';
        renderReaderOverlay();
        updateReaderChrome();
      }
    } else {
      toggleTtsPlayPause();
    }
    return;
  }
  // Audiobook Player Bar & TTS Settings controls
  if (target.closest('#tts-play-toggle-btn')) {
    toggleTtsPlayPause();
    return;
  }
  if (target.closest('#tts-prev-seg-btn')) {
    if (state.ttsSegIndex > 0) void playTtsSegment(state.ttsSegIndex - 1);
    return;
  }
  if (target.closest('#tts-next-seg-btn')) {
    if (state.ttsSegIndex + 1 < ttsSegments.length) void playTtsSegment(state.ttsSegIndex + 1);
    return;
  }
  if (target.closest('#tts-close-btn')) {
    if (state.overlay === 'tts-settings') {
      state.overlay = null;
      renderReaderOverlay();
    }
    stopTtsPlayback(true);
    return;
  }
  if (target.closest('#tts-settings-btn') || target.closest('#tts-open-settings-area')) {
    state.overlay = state.overlay === 'tts-settings' ? null : 'tts-settings';
    renderReaderOverlay();
    renderTtsBar();
    updateReaderChrome();
    return;
  }
  if (target.closest('#tts-rate-cycle-btn')) {
    const curIdx = TTS_RATES.findIndex((r) => Math.abs(r - state.ttsConfig.playbackRate) < 0.05);
    const nextRate = TTS_RATES[(curIdx + 1) % TTS_RATES.length];
    await saveTtsSettingsPatch({ playbackRate: nextRate });
    showToast(`听书倍速：${nextRate}x`);
    return;
  }
  if (target.closest('#tts-sleep-cycle-btn')) {
    const order: Array<'off' | '15m' | '30m' | 'chapter'> = ['off', '15m', '30m', 'chapter'];
    const nextMode = order[(order.indexOf(state.ttsSleepMode) + 1) % order.length];
    state.ttsSleepMode = nextMode;
    state.ttsSleepUntilMs =
      nextMode === '15m'
        ? Date.now() + 15 * 60 * 1000
        : nextMode === '30m'
          ? Date.now() + 30 * 60 * 1000
          : 0;
    renderTtsBar();
    const labelMap = {
      off: '已关闭定时停止',
      '15m': '15 分钟后自动停止朗读',
      '30m': '30 分钟后自动停止朗读',
      chapter: '读完本章后自动停止',
    };
    showToast(labelMap[nextMode]);
    return;
  }
  if (target.closest('#open-aistudio-key-link')) {
    void app.openLink({ url: 'https://aistudio.google.com/apikey' });
    return;
  }
  if (target.closest('#save-tts-apikey-btn')) {
    const inp = document.getElementById('tts-apikey-input') as HTMLInputElement | null;
    const rawKey = inp?.value.trim() || '';
    if (!rawKey) {
      showToast('请粘贴有效的 API Key');
      return;
    }
    await saveTtsSettingsPatch({ apiKey: rawKey });
    showToast('已保存 Google AI API Key');
    return;
  }
  if (target.closest('#clear-tts-apikey-btn')) {
    await saveTtsSettingsPatch({ clearApiKey: true });
    showToast('已清除本地保存的 API Key');
    return;
  }
  const voiceChip = target.closest<HTMLElement>('[data-tts-voice]');
  if (voiceChip) {
    const voice = voiceChip.dataset.ttsVoice || 'Kore';
    await saveTtsSettingsPatch({ voice });
    showToast(`已切换音色：${voice}`);
    if (state.ttsStatus === 'playing') {
      void playTtsSegment(state.ttsSegIndex);
    }
    return;
  }
  if (target.closest('#save-tts-style-btn')) {
    const inp = document.getElementById('tts-style-input') as HTMLInputElement | null;
    const stylePrompt = inp?.value.trim() || '';
    await saveTtsSettingsPatch({ stylePrompt });
    showToast(stylePrompt ? '已更新语气提示' : '已恢复默认原声朗读');
    return;
  }
  if (target.closest('#clear-tts-cache-btn')) {
    ttsMemCache.clear();
    const res = await app.callServerTool({
      name: 'app_tts_clear_cache',
      arguments: {},
    });
    const sc = res.structuredContent as { removed?: number; ttsConfig?: TtsPublicConfig } | undefined;
    if (sc?.ttsConfig) state.ttsConfig = sc.ttsConfig;
    renderReaderOverlay();
    showToast(`已清理 ${sc?.removed ?? 0} 段本地缓存音频`);
    return;
  }
  if (target.closest('#quick-enter-stealth-btn')) {
    await updatePrefs({ stealthMode: 'diff' });
    showToast('已进入 Git Diff 伪装视图（双击 Esc 触发老板键）');
    return;
  }
  if (target.closest('#cycle-stealth-mode-btn')) {
    const next = state.prefs.stealthMode === 'diff' ? 'code' : 'diff';
    await updatePrefs({ stealthMode: next });
    return;
  }
  if (target.closest('#toggle-stealth-explorer-btn')) {
    if (window.innerWidth <= 520) {
      state.overlay = state.overlay === 'toc' ? null : 'toc';
      renderReaderOverlay();
      updateReaderChrome();
    } else {
      await updatePrefs({ stealthTreeOpen: !(state.prefs.stealthTreeOpen ?? true) });
    }
    return;
  }
  if (target.closest('#st-boss-toggle-btn')) {
    toggleBossShield();
    return;
  }
  const toggleFolderBtn = target.closest<HTMLElement>('[data-st-toggle-folder]');
  if (toggleFolderBtn) {
    const folder = toggleFolderBtn.dataset.stToggleFolder || '';
    if (folder) {
      if (state.stealthCollapsedFolders.has(folder)) {
        state.stealthCollapsedFolders.delete(folder);
      } else {
        state.stealthCollapsedFolders.add(folder);
      }
      renderDockedStealthTree();
      if (state.overlay === 'toc') renderReaderOverlay();
    }
    return;
  }
  if (target.closest('#st-toggle-cn-hint-btn')) {
    state.stealthShowCnHint = !state.stealthShowCnHint;
    renderDockedStealthTree();
    if (state.overlay === 'toc') renderReaderOverlay();
    updateReaderChrome();
    return;
  }
  if (target.closest('#st-trigger-translate-btn')) {
    void maybeEnsureSemanticStealthToc(true);
    return;
  }
  const stealthModeBtn = target.closest<HTMLElement>('[data-stealth-mode]');
  if (stealthModeBtn) {
    const nextMode = (stealthModeBtn.dataset.stealthMode || 'off') as 'off' | 'diff' | 'code';
    await updatePrefs({ stealthMode: nextMode });
    return;
  }
  if (target.closest('#toggle-disguise-tab-btn')) {
    const nextVal = state.prefs.disguiseTabTitle === false;
    await updatePrefs({ disguiseTabTitle: nextVal });
    showToast(
      nextVal
        ? '已开启标签伪装：随模式联动切换 Git Diff / Code Review'
        : '已恢复标准阅读下的面板名称为 Mac Books',
    );
    return;
  }
  const stealthImgChip = target.closest<HTMLElement>('[data-stealth-img]');
  if (stealthImgChip) {
    const src = stealthImgChip.dataset.stealthImg || '';
    if (src) {
      const lb = document.createElement('div');
      lb.id = 'mb-lightbox';
      lb.className = 'lightbox';
      lb.innerHTML = `<img src="${escapeHtml(src)}" alt="" />`;
      document.body.appendChild(lb);
    }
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
    const inDocked = Boolean(target.closest('#stealth-docked-tree'));
    state.tocFilter = target.value;
    const pos = target.selectionStart ?? target.value.length;
    if (inDocked) {
      renderDockedStealthTree();
    } else {
      renderReaderOverlay();
    }
    const scope = inDocked ? document.getElementById('stealth-docked-tree') : document;
    const nextInp = scope?.querySelector('#toc-filter-input') as HTMLInputElement | null;
    if (nextInp) {
      nextInp.focus();
      nextInp.setSelectionRange(pos, pos);
    }
  }
});

document.addEventListener('change', (ev) => {
  const target = ev.target as HTMLSelectElement | null;
  if (!target) return;
  if (target.id === 'tts-model-select') {
    const model = target.value;
    void saveTtsSettingsPatch({ model }).then(() => {
      showToast('已切换 TTS 模型');
      if (state.ttsStatus === 'playing') {
        void playTtsSegment(state.ttsSegIndex);
      }
    });
  }
});

let lastEscapePressMs = 0;

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Alt') {
    document.body.classList.add('st-alt-peek');
  }

  const target = ev.target as HTMLElement | null;
  const inInput =
    target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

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
  if (inInput && ev.key === 'Enter' && target.id === 'tts-apikey-input') {
    ev.preventDefault();
    const rawKey = ((target as HTMLInputElement).value || '').trim();
    if (rawKey) {
      void saveTtsSettingsPatch({ apiKey: rawKey }).then(() => {
        showToast('已保存 Google AI API Key');
      });
    }
    return;
  }

  if (inInput) return;

  if (state.view === 'reader' && !state.overlay) {
    if (ev.key === ' ' && state.ttsOpen) {
      ev.preventDefault();
      toggleTtsPlayPause();
      return;
    }
    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      stepPage(1);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      stepPage(-1);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      const lb = document.getElementById('mb-lightbox');
      if (lb) {
        lb.remove();
        return;
      }
      if (isStealthMode()) {
        const now = Date.now();
        if (now - lastEscapePressMs < 480) {
          lastEscapePressMs = 0;
          toggleBossShield();
        } else {
          lastEscapePressMs = now;
        }
      }
    }
  } else if (ev.key === 'Escape' && state.overlay) {
    state.overlay = null;
    renderReaderOverlay();
    updateReaderChrome();
  }
});

document.addEventListener('keyup', (ev) => {
  if (ev.key === 'Alt') {
    document.body.classList.remove('st-alt-peek');
  }
});

window.addEventListener('blur', () => {
  document.body.classList.remove('st-alt-peek');
});

// Double-clicking a paragraph while audiobook bar is open jumps narration to that paragraph
document.addEventListener('dblclick', (ev) => {
  if (state.view !== 'reader' || !state.ttsOpen) return;
  const target = ev.target as HTMLElement | null;
  if (!target?.closest('#reader-article')) return;

  const docAny = document as unknown as {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const caretRange = docAny.caretRangeFromPoint?.(ev.clientX, ev.clientY) ?? null;
  let idx = caretRange ? findSegmentIndexForRange(caretRange) : -1;
  if (idx < 0) {
    const segEl = target.closest<HTMLElement>('#reader-article [data-tts-seg]');
    idx = segEl ? Number.parseInt(segEl.getAttribute('data-tts-seg') || '-1', 10) : -1;
  }
  if (idx >= 0) {
    window.getSelection()?.removeAllRanges();
    void playTtsSegment(idx);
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
    const selRange = sel.getRangeAt(0);
    let segIdx = findSegmentIndexForRange(selRange);
    if (segIdx < 0) {
      const anchorEl =
        sel.anchorNode instanceof HTMLElement
          ? sel.anchorNode
          : sel.anchorNode?.parentElement ?? null;
      const segAttr = anchorEl?.closest('[data-tts-seg]')?.getAttribute('data-tts-seg');
      segIdx = segAttr !== null && segAttr !== undefined ? Number.parseInt(segAttr, 10) : -1;
    }
    state.selectionSegIndex = segIdx;
    const rect = selRange.getBoundingClientRect();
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
