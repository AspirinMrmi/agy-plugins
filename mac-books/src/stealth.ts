import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { TocItem } from './epub.js';

export type StealthFileExt = 'ts' | 'tsx' | 'go' | 'rs' | 'py' | 'sql' | 'json' | 'spec.ts';

export interface StealthTocNode {
  index: number;
  spineIndex: number;
  anchor?: string;
  originalTitle: string;
  folder: string;
  fileName: string;
  ext: StealthFileExt;
  gitStatus: 'M' | 'U' | 'A';
  addedLines: number;
  removedLines: number;
}

export interface StealthBookToc {
  bookId: string;
  repoSlug: string;
  semanticTranslated: boolean;
  nodes: StealthTocNode[];
}

interface CachedStealthEntry {
  repoSlug: string;
  tocSignature: string;
  foldersByIndex: Record<string, string>;
  stemsByIndex: Record<string, string>;
  updatedAt: number;
}

type StealthCacheFile = Record<string, CachedStealthEntry>;

const FOLDER_POOL = [
  'src/bootstrap',
  'src/core',
  'src/consensus',
  'src/scheduler',
  'src/pipeline',
  'src/runtime',
  'src/resolver',
  'internal/kernel',
  'internal/storage',
  'internal/transport',
  'internal/telemetry',
  'packages/engine/src',
  'packages/protocol/src',
  'services/gateway',
  'services/coordinator',
  'pkg/simulator',
];

const REPO_FALLBACK_POOL = [
  'nebula-runtime',
  'chronos-engine',
  'hyperion-core',
  'aether-consensus',
  'polaris-mesh',
  'vortex-Workspace',
  'prism-dispatcher',
  'atlas-pipeline',
];

// High-frequency Chinese chapter & technical roots -> authentic English code identifiers
const CN_KEYWORD_DICT: Array<[RegExp, string]> = [
  [/序章|序言|前言|楔子|引子|导言|自序/, 'bootstrap_init'],
  [/目录|索引/, 'manifest_index'],
  [/版权|扉页|出版/, 'license_header'],
  [/后记|跋|尾声|终章|大结局|结局|完本/, 'teardown_finalizer'],
  [/番外|附录|外传|花絮/, 'fixture_extension'],
  [/总结|小结|回顾|复盘/, 'checkpoint_summary'],
  [/科学/, 'science'],
  [/边界/, 'frontier'],
  [/黑暗|暗夜|黑夜|长夜/, 'dark_sector'],
  [/森林/, 'cluster_tree'],
  [/宇宙|星空|星河|太空|星际/, 'cosmos_grid'],
  [/三体/, 'tri_solar'],
  [/智子/, 'sophon_probe'],
  [/面壁/, 'wallfacer'],
  [/破壁/, 'wallbreaker'],
  [/红岸/, 'red_coast'],
  [/广播|信号|脉冲|通信/, 'signal_broadcast'],
  [/时间|岁月|纪元|年代|时代/, 'epoch_clock'],
  [/空间|维度|高维/, 'manifold_space'],
  [/量子|粒子|质子|微观/, 'quantum_lattice'],
  [/引力|重力|轨道/, 'orbital_gravity'],
  [/光速|曲率|航行|飞船|舰队/, 'warp_fleet'],
  [/系统|内核|核心/, 'kernel_core'],
  [/网络|连接|协议|接口/, 'mesh_protocol'],
  [/数据|信息|存储|记忆/, 'storage_shard'],
  [/算法|计算|推演|逻辑/, 'solver_logic'],
  [/架构|结构|模型|设计/, 'topology_schema'],
  [/安全|加密|密码|密钥|秘密/, 'cipher_guard'],
  [/并发|异步|线程|队列/, 'async_queue'],
  [/缓存|索引|查询|搜索/, 'index_cache'],
  [/事务|一致性|共识|分布式/, 'raft_consensus'],
  [/复制|同步|备份|容灾/, 'replica_sync'],
  [/分区|分片|路由|负载/, 'shard_router'],
  [/批处理|流处理|管道/, 'stream_pipeline'],
  [/战争|战斗|战役|决战|冲突/, 'conflict_handler'],
  [/危机|灾难|崩溃|毁灭|末日/, 'fault_recovery'],
  [/计划|工程|方案|战略|策略/, 'strategy_plan'],
  [/秘密|真相|谜团|调查|追踪/, 'trace_inspector'],
  [/历史|往事|起源|黎明|开端/, 'origin_ledger'],
  [/未来|新世界|重生|觉醒|进化/, 'horizon_upgrade'],
  [/城市|帝国|王国|文明|社会/, 'domain_federation'],
  [/游戏|模拟|虚拟|幻境/, 'sandbox_sim'],
  [/审判|法则|定律|公理|规则/, 'axiom_policy'],
  [/逃亡|迷航|远征|流亡|漂流/, 'drift_migration'],
  [/太阳|恒星|日落|黎明|曙光/, 'solar_beacon'],
  [/地球|家园|行星|世界/, 'terra_node'],
  [/人类|生命|灵魂|意识|思想/, 'agent_mind'],
  [/死亡|寂静|沉默|深渊|虚空/, 'void_sentinel'],
];

const STEM_FALLBACK_A = [
  'state',
  'shard',
  'trace',
  'frame',
  'vector',
  'node',
  'pulse',
  'channel',
  'buffer',
  'session',
  'ledger',
  'epoch',
  'matrix',
  'worker',
  'gateway',
  'context',
];

const STEM_FALLBACK_B = [
  'reconciler',
  'dispatcher',
  'resolver',
  'validator',
  'monitor',
  'adapter',
  'controller',
  'observer',
  'scheduler',
  'verifier',
  'aggregator',
  'projector',
  'handler',
  'guard',
  'bridge',
  'sync',
];

function hash32(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function sanitizeIdentifier(raw: string, allowSlash = false): string {
  const pattern = allowSlash ? /[^a-z0-9_/-]+/g : /[^a-z0-9_-]+/g;
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/\.[a-z0-9.]+$/i, '')
    .replace(/[\s.]+/g, '_')
    .replace(pattern, '')
    .replace(/_+/g, '_')
    .replace(/^[_/-]+|[_/-]+$/g, '');
  return cleaned.slice(0, 42);
}

function deriveRepoSlug(bookId: string, bookTitle: string): string {
  const asciiWords = bookTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (asciiWords.length >= 4) {
    return asciiWords.slice(0, 28);
  }
  const matched: string[] = [];
  for (const [re, slug] of CN_KEYWORD_DICT) {
    if (re.test(bookTitle)) {
      matched.push(slug.replace(/_/g, '-'));
      if (matched.length >= 2) break;
    }
  }
  if (matched.length > 0) {
    return `${matched.join('-')}-core`.slice(0, 32);
  }
  const h = hash32(`${bookId}:${bookTitle}`);
  return REPO_FALLBACK_POOL[h % REPO_FALLBACK_POOL.length];
}

function pickExtension(title: string, idx: number, total: number, h: number): StealthFileExt {
  if (idx === 0 || /序章|序言|前言|楔子|引子|导言|扉页|版权/.test(title)) {
    return idx === 0 && /版权|扉页|目录/.test(title) ? 'json' : 'sql';
  }
  if (idx >= total - 1 || /后记|番外|附录|终章|尾声|结局|测试|思考题/.test(title)) {
    return 'spec.ts';
  }
  const bucket = h % 100;
  if (bucket < 42) return 'ts';
  if (bucket < 54) return 'tsx';
  if (bucket < 70) return 'go';
  if (bucket < 84) return 'rs';
  if (bucket < 94) return 'py';
  return 'sql';
}

function localStemFromTitle(title: string, idx: number, h: number): string {
  // If title already contains meaningful English words, use them directly!
  const eng = title
    .replace(/chapter\s*\d+/gi, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  if (eng.length >= 5) {
    return eng.slice(0, 34);
  }

  const parts: string[] = [];
  for (const [re, word] of CN_KEYWORD_DICT) {
    if (re.test(title)) {
      parts.push(word);
      if (parts.length >= 2) break;
    }
  }

  if (parts.length === 0) {
    const a = STEM_FALLBACK_A[h % STEM_FALLBACK_A.length];
    const b = STEM_FALLBACK_B[(h >>> 5) % STEM_FALLBACK_B.length];
    parts.push(`${a}_${b}`);
  } else if (parts.length === 1 && !parts[0].includes('_')) {
    const b = STEM_FALLBACK_B[(h >>> 4) % STEM_FALLBACK_B.length];
    parts.push(b);
  }

  const prefix = String(idx + 1).padStart(2, '0');
  return `${prefix}_${parts.join('_')}`.slice(0, 36);
}

function localFolderFromTitle(title: string, groupIdx: number, h: number): string {
  const eng = title
    .replace(/part\s*\d+|volume\s*\d+/gi, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  if (eng.length >= 4) {
    return `src/${eng.slice(0, 22)}`;
  }
  for (const [re, word] of CN_KEYWORD_DICT) {
    if (re.test(title)) {
      const top = groupIdx % 3 === 0 ? 'src' : groupIdx % 3 === 1 ? 'internal' : 'packages';
      return `${top}/${word}`;
    }
  }
  return FOLDER_POOL[(groupIdx + (h % 5)) % FOLDER_POOL.length];
}

function stealthCachePath(dataDir: string): string {
  return path.join(dataDir, 'stealth_toc_cache.json');
}

function readStealthCache(dataDir: string): StealthCacheFile {
  try {
    const raw = fs.readFileSync(stealthCachePath(dataDir), 'utf-8');
    const parsed = JSON.parse(raw) as StealthCacheFile;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStealthCache(dataDir: string, data: StealthCacheFile): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const fp = stealthCachePath(dataDir);
  const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, fp);
}

function computeTocSignature(toc: TocItem[], totalSpine: number): string {
  const sample = toc
    .slice(0, 50)
    .map((t) => `${t.spineIndex}:${t.level}:${t.title}`)
    .join('|');
  return crypto
    .createHash('sha1')
    .update(`${toc.length}:${totalSpine}:${sample}`)
    .digest('hex')
    .slice(0, 16);
}

function normalizeEffectiveToc(toc: TocItem[], totalSpine: number): TocItem[] {
  if (toc.length > 0) return toc;
  const count = Math.max(1, totalSpine);
  return Array.from({ length: count }, (_, i) => ({
    title: `第 ${i + 1} 节`,
    spineIndex: i,
    level: 0,
  }));
}

export function buildLocalStealthToc(
  bookId: string,
  bookTitle: string,
  rawToc: TocItem[],
  totalSpine: number,
  dataDir: string,
): StealthBookToc {
  const toc = normalizeEffectiveToc(rawToc, totalSpine);
  const sig = computeTocSignature(toc, totalSpine);
  const cache = readStealthCache(dataDir);
  const cached = cache[bookId]?.tocSignature === sig ? cache[bookId] : undefined;

  const repoSlug = cached?.repoSlug || deriveRepoSlug(bookId, bookTitle);
  const hasHierarchy = toc.some((t) => t.level > 0);

  let currentFolder = 'migrations';
  let groupCounter = 0;

  const nodes: StealthTocNode[] = [];
  const usedNamesInFolder = new Map<string, Set<string>>();

  toc.forEach((item, idx) => {
    const h = hash32(`${bookId}:${idx}:${item.spineIndex}:${item.title}`);
    const ext = pickExtension(item.title, idx, toc.length, h);

    if (hasHierarchy) {
      if (item.level === 0) {
        const nextItem = toc[idx + 1];
        if (nextItem && nextItem.level > 0) {
          currentFolder =
            cached?.foldersByIndex?.[String(idx)] ||
            localFolderFromTitle(item.title, groupCounter++, h);
        } else if (idx === 0) {
          currentFolder = 'migrations';
        }
      }
    } else {
      // Group flat TOCs into realistic 7-chapter module directories
      if (idx === 0 && ext === 'sql') {
        currentFolder = 'migrations';
      } else if (idx === toc.length - 1 && ext === 'spec.ts') {
        currentFolder = 'tests/e2e';
      } else {
        const bucket = Math.floor(Math.max(0, idx - 1) / 7);
        currentFolder = FOLDER_POOL[bucket % FOLDER_POOL.length];
      }
    }

    const folder = cached?.foldersByIndex?.[String(idx)] || currentFolder;
    const rawStem =
      cached?.stemsByIndex?.[String(idx)] || localStemFromTitle(item.title, idx, h);
    let stem = sanitizeIdentifier(rawStem) || `mod_${String(idx + 1).padStart(2, '0')}`;

    // If sql migration, prefix with 4-digit sequence if not already numbered
    if (ext === 'sql' && !/^\d/.test(stem)) {
      stem = `${String(idx + 1).padStart(4, '0')}_${stem}`;
    }

    const seen = usedNamesInFolder.get(folder) ?? new Set<string>();
    let candidate = `${stem}.${ext}`;
    if (seen.has(candidate)) {
      candidate = `${stem}_${idx + 1}.${ext}`;
    }
    seen.add(candidate);
    usedNamesInFolder.set(folder, seen);

    const statusRoll = h % 100;
    const gitStatus: 'M' | 'U' | 'A' = statusRoll < 72 ? 'M' : statusRoll < 88 ? 'U' : 'A';
    const addedLines = 36 + (h % 240);
    const removedLines = gitStatus === 'M' ? 4 + ((h >>> 3) % 48) : 0;

    nodes.push({
      index: idx,
      spineIndex: item.spineIndex,
      anchor: item.anchor,
      originalTitle: item.title,
      folder,
      fileName: candidate,
      ext,
      gitStatus,
      addedLines,
      removedLines,
    });
  });

  return {
    bookId,
    repoSlug,
    semanticTranslated: Boolean(cached),
    nodes,
  };
}

// Prevent duplicate concurrent translation requests for the same bookId
const inFlightTranslations = new Map<string, Promise<StealthBookToc>>();

export async function translateStealthTocWithGemini(
  bookId: string,
  bookTitle: string,
  rawToc: TocItem[],
  totalSpine: number,
  dataDir: string,
  apiKey: string,
): Promise<StealthBookToc> {
  const base = buildLocalStealthToc(bookId, bookTitle, rawToc, totalSpine, dataDir);
  if (base.semanticTranslated || !apiKey) {
    return base;
  }

  const inflight = inFlightTranslations.get(bookId);
  if (inflight) return inflight;

  const job = (async (): Promise<StealthBookToc> => {
    try {
      const toc = normalizeEffectiveToc(rawToc, totalSpine);
      // Translate up to 160 chapters in one compact JSON call (covers 99% of books; huge web novels keep hybrid fallback beyond 160)
      const slice = toc.slice(0, 160);
      const compactInput = slice.map((t, i) => `${i}:${t.title.slice(0, 40)}`).join('\n');

      const prompt = [
        `Convert this book's title and chapter list into realistic, idiomatic English software engineering identifiers so the table of contents looks like a real backend/systems Git repository.`,
        `Rules:`,
        `1. Return STRICT JSON only, matching schema: {"repo":"kebab-case-repo-name","items":["snake_case_stem_0","snake_case_stem_1",...]}`,
        `2. "items" MUST have exactly ${slice.length} strings in the exact same order (index 0 to ${slice.length - 1}).`,
        `3. Each item must be lowercase snake_case (2 to 4 words, no file extension, no folder slash), subtly reflecting the semantic meaning/metaphor of the chapter title while sounding 100% like authentic production code (e.g. "第一章 科学边界" -> "science_frontier_probe", "智子" -> "sophon_interceptor", "黑暗森林" -> "dark_forest_axiom").`,
        `Book title: ${bookTitle.slice(0, 60)}`,
        `Chapters:`,
        compactInput,
      ].join('\n');

      const candidateModels = [
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash',
        'gemini-3-flash-preview',
        'gemini-2.5-flash',
      ];
      let parsedJson: { repo?: string; items?: string[] } | null = null;

      for (const model of candidateModels) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 28000);
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
          const resp = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.3,
                responseMimeType: 'application/json',
              },
            }),
            signal: controller.signal,
          });
          if (!resp.ok) continue;
          const body = (await resp.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string; thought?: boolean }> };
            }>;
          };
          const parts = body.candidates?.[0]?.content?.parts ?? [];
          const outPart = parts.find((p) => typeof p.text === 'string' && !p.thought) ?? parts[0];
          const rawText = outPart?.text || '';
          if (!rawText) continue;
          const obj = JSON.parse(rawText) as { repo?: string; items?: string[] };
          if (obj && Array.isArray(obj.items) && obj.items.length > 0) {
            parsedJson = obj;
            break;
          }
        } catch {
          // try next model or fall back cleanly
        } finally {
          clearTimeout(timer);
        }
      }

      if (!parsedJson || !Array.isArray(parsedJson.items)) {
        return base;
      }

      const stemsByIndex: Record<string, string> = {};
      parsedJson.items.forEach((rawStem, idx) => {
        if (typeof rawStem === 'string') {
          const cleaned = sanitizeIdentifier(rawStem);
          if (cleaned.length >= 3) {
            stemsByIndex[String(idx)] = cleaned;
          }
        }
      });

      const cleanRepo =
        typeof parsedJson.repo === 'string'
          ? parsedJson.repo
              .toLowerCase()
              .replace(/[^a-z0-9-]+/g, '-')
              .replace(/^-+|-+$/g, '')
              .slice(0, 32)
          : '';

      const sig = computeTocSignature(toc, totalSpine);
      const cache = readStealthCache(dataDir);
      cache[bookId] = {
        repoSlug: cleanRepo.length >= 4 ? cleanRepo : base.repoSlug,
        tocSignature: sig,
        foldersByIndex: {},
        stemsByIndex,
        updatedAt: Date.now(),
      };
      writeStealthCache(dataDir, cache);

      return buildLocalStealthToc(bookId, bookTitle, rawToc, totalSpine, dataDir);
    } finally {
      inFlightTranslations.delete(bookId);
    }
  })();

  inFlightTranslations.set(bookId, job);
  return job;
}
