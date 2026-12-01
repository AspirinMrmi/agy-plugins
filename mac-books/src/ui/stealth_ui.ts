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

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderExtIcon(ext: StealthFileExt): string {
  switch (ext) {
    case 'ts':
      return `<span class="st-ext-icon st-ext-ts" aria-hidden="true">TS</span>`;
    case 'tsx':
      return `<span class="st-ext-icon st-ext-tsx" aria-hidden="true">TSX</span>`;
    case 'go':
      return `<span class="st-ext-icon st-ext-go" aria-hidden="true">GO</span>`;
    case 'rs':
      return `<span class="st-ext-icon st-ext-rs" aria-hidden="true">RS</span>`;
    case 'py':
      return `<span class="st-ext-icon st-ext-py" aria-hidden="true">PY</span>`;
    case 'sql':
      return `<span class="st-ext-icon st-ext-sql" aria-hidden="true">SQL</span>`;
    case 'json':
      return `<span class="st-ext-icon st-ext-json" aria-hidden="true">{}</span>`;
    case 'spec.ts':
      return `<span class="st-ext-icon st-ext-spec" aria-hidden="true">SPEC</span>`;
    default:
      return `<span class="st-ext-icon st-ext-ts" aria-hidden="true">TS</span>`;
  }
}

export function getLanguageLabel(ext: StealthFileExt): string {
  switch (ext) {
    case 'ts':
      return 'TypeScript';
    case 'tsx':
      return 'TypeScript JSX';
    case 'go':
      return 'Go';
    case 'rs':
      return 'Rust';
    case 'py':
      return 'Python';
    case 'sql':
      return 'PostgreSQL';
    case 'json':
      return 'JSON';
    case 'spec.ts':
      return 'Vitest Spec';
    default:
      return 'TypeScript';
  }
}

const FOLDER_SVG_OPEN = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.75;flex-shrink:0"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>`;
const FOLDER_SVG_CLOSED = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.75;flex-shrink:0"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`;

export function findActiveStealthNode(
  stealthToc: StealthBookToc | null,
  spineIndex: number,
  chapterTitle: string,
): StealthTocNode {
  if (stealthToc && stealthToc.nodes.length > 0) {
    const exact = stealthToc.nodes.find((n) => n.spineIndex === spineIndex);
    if (exact) return exact;
    // Closest preceding node
    let best = stealthToc.nodes[0];
    for (const n of stealthToc.nodes) {
      if (n.spineIndex <= spineIndex) best = n;
      else break;
    }
    return best;
  }
  return {
    index: spineIndex,
    spineIndex,
    originalTitle: chapterTitle || `Section ${spineIndex + 1}`,
    folder: 'src/runtime',
    fileName: `module_${String(spineIndex + 1).padStart(2, '0')}.ts`,
    ext: 'ts',
    gitStatus: 'M',
    addedLines: 124,
    removedLines: 18,
  };
}

export function renderStealthTreeHtml(opts: {
  stealthToc: StealthBookToc | null;
  activeSpineIndex: number;
  filterQuery: string;
  collapsedFolders: Set<string>;
  showCnHint: boolean;
  translating: boolean;
  hasApiKey: boolean;
}): string {
  const {
    stealthToc,
    activeSpineIndex,
    filterQuery,
    collapsedFolders,
    showCnHint,
    translating,
    hasApiKey,
  } = opts;

  if (!stealthToc || stealthToc.nodes.length === 0) {
    return `<div class="st-tree-empty">// no workspace changes</div>`;
  }

  const q = filterQuery.trim().toLowerCase();
  const filtered = q
    ? stealthToc.nodes.filter(
        (n) =>
          n.fileName.toLowerCase().includes(q) ||
          n.folder.toLowerCase().includes(q) ||
          n.originalTitle.toLowerCase().includes(q),
      )
    : stealthToc.nodes;

  // Cap visible nodes for huge 1000+ chapter web novels around current spineIndex
  let visibleNodes = filtered;
  if (!q && filtered.length > 500) {
    const curIdx = Math.max(
      0,
      filtered.findIndex((n) => n.spineIndex >= activeSpineIndex),
    );
    const start = Math.max(0, curIdx - 200);
    visibleNodes = filtered.slice(start, start + 500);
  }

  const groups = new Map<string, StealthTocNode[]>();
  for (const node of visibleNodes) {
    const list = groups.get(node.folder) ?? [];
    list.push(node);
    groups.set(node.folder, list);
  }

  const aiBadge = translating
    ? `<span class="st-ai-sync" title="正在通过 Gemini 意译英文模块文件名…">↻ indexing…</span>`
    : stealthToc.semanticTranslated
      ? `<span class="st-ai-sync done" title="已通过语义意译生成英文工程目录">✓ indexed</span>`
      : hasApiKey
        ? `<button class="st-mini-action" id="st-trigger-translate-btn" title="调用 Gemini 将中文目录语义意译为英文工程文件名">↻ sync symbols</button>`
        : '';

  let foldersHtml = '';
  for (const [folder, items] of groups.entries()) {
    const isCollapsed = !q && collapsedFolders.has(folder);
    foldersHtml += `
      <div class="st-folder-group">
        <button class="st-folder-row" data-st-toggle-folder="${esc(folder)}">
          <span class="st-caret">${isCollapsed ? '▸' : '▾'}</span>
          ${isCollapsed ? FOLDER_SVG_CLOSED : FOLDER_SVG_OPEN}
          <span class="st-folder-name">${esc(folder)}</span>
          <span class="st-folder-count">${items.length}</span>
        </button>
        ${
          isCollapsed
            ? ''
            : `<div class="st-folder-children">
                ${items
                  .map((item) => {
                    const isActive = item.spineIndex === activeSpineIndex;
                    return `
                      <button
                        class="st-file-row ${isActive ? 'active' : ''}"
                        data-jump-spine="${item.spineIndex}"
                        data-jump-anchor="${esc(item.anchor || '')}"
                        title="${esc(item.originalTitle)}  (${item.folder}/${item.fileName})"
                      >
                        <div class="st-file-main">
                          ${renderExtIcon(item.ext)}
                          <span class="st-file-name">${esc(item.fileName)}</span>
                          <span class="st-git-badge st-git-${item.gitStatus.toLowerCase()}">${item.gitStatus}</span>
                        </div>
                        <div class="st-cn-sub ${showCnHint ? 'force-show' : ''}">// ${esc(item.originalTitle)}</div>
                      </button>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    `;
  }

  return `
    <div class="st-explorer-head">
      <div class="st-explorer-title-row">
        <span class="st-explorer-label">CHANGES (${stealthToc.nodes.length}) · ${esc(stealthToc.repoSlug)}</span>
        <div style="display:flex;align-items:center;gap:4px">
          ${aiBadge}
          <button
            class="st-mini-action ${showCnHint ? 'active' : ''}"
            id="st-toggle-cn-hint-btn"
            title="显示/隐藏原中文标题注释（也可随时按住 Option/Alt 键临时偷看）"
          >//注</button>
        </div>
      </div>
      <div class="st-filter-wrap">
        <input
          id="toc-filter-input"
          class="st-filter-input"
          type="text"
          placeholder="Filter files or chapters…"
          value="${esc(filterQuery)}"
        />
      </div>
    </div>
    <div class="st-tree-scroll" id="toc-drawer-list">
      ${foldersHtml || `<div class="st-tree-empty">// 0 matching files</div>`}
    </div>
  `;
}

interface HunkTemplate {
  header: string;
  imports: string[];
  sig: string;
  del: string;
  add: string;
  docOpen: string;
  docPrefix: string;
  docClose: string;
  bossCode: string[];
  closeBlock: string;
}

const HUNK_POOLS: Record<'ts' | 'go' | 'rs' | 'py' | 'sql', HunkTemplate[]> = {
  ts: [
    {
      header: 'export async function reconcileShardSnapshot(ctx: RuntimeContext, epoch: number)',
      imports: [
        'import type { RuntimeContext, ShardCommit, SyncMetrics } from "@internal/core-types";',
        'import { computeMerkleDigest, verifyQuorumLease } from "../crypto/merkle_verifier";',
      ],
      sig: 'export async function reconcileShardSnapshot(ctx: RuntimeContext, epoch: number): Promise<ShardCommit> {',
      del: '  const quorumAck = await ctx.transport.pollLegacyPeers(epoch, { timeoutMs: 1200 });',
      add: '  const quorumAck = await verifyQuorumLease(ctx.cluster, { epoch, maxDriftMs: 250 });',
      docOpen: '  /** @remarks Distributed state invariant & trace notes',
      docPrefix: '   * ',
      docClose: '   */',
      bossCode: [
        '  if (!quorumAck.committed || quorumAck.term < ctx.currentTerm) {',
        '    ctx.metrics.increment("consensus.lease_rejected", { epoch: String(epoch) });',
        '    return { status: "retry_backoff", digest: computeMerkleDigest(ctx.pendingLog) };',
        '  }',
        '  return { status: "applied", digest: quorumAck.rootHash, appliedAt: performance.now() };',
      ],
      closeBlock: '}',
    },
    {
      header: 'function flushTelemetryRingBuffer(queue: RingBuffer<SpanRecord>, batchLimit = 128)',
      imports: [],
      sig: 'export function flushTelemetryRingBuffer(queue: RingBuffer<SpanRecord>, batchLimit = 128): FlushStats {',
      del: '  const batch = queue.drainAllSync();',
      add: '  const batch = queue.drainBounded(Math.min(batchLimit, MAX_WIRE_BATCH));',
      docOpen: '  /* Pipeline backpressure & causality window specification',
      docPrefix: '   * ',
      docClose: '   */',
      bossCode: [
        '  let droppedCount = 0;',
        '  for (const span of batch) {',
        '    if (span.durationUs < 0 || !span.traceId) { droppedCount++; continue; }',
        '    wireEncoder.writeFrame(span.traceId, span.payloadBytes);',
        '  }',
        '  return { written: batch.length - droppedCount, dropped: droppedCount };',
      ],
      closeBlock: '}',
    },
    {
      header: 'private resolveDependencyGraph(manifest: ModuleGraph, targetId: SymbolId)',
      imports: [],
      sig: 'function resolveDependencyGraph(manifest: ModuleGraph, targetId: string): ReadonlyArray<string> {',
      del: '  const visited = new Array<string>();',
      add: '  const visited = new Set<string>([targetId]);',
      docOpen: '  /** Topological ordering & cycle isolation constraints',
      docPrefix: '   * ',
      docClose: '   */',
      bossCode: [
        '  const stack = [...(manifest.edges.get(targetId) ?? [])];',
        '  while (stack.length > 0) {',
        '    const next = stack.pop()!;',
        '    if (!visited.has(next)) { visited.add(next); stack.push(...(manifest.edges.get(next) ?? [])); }',
        '  }',
        '  return Array.from(visited);',
      ],
      closeBlock: '}',
    },
    {
      header: 'async function compactWriteAheadSegments(wal: WalHandle, watermarkLsn: bigint)',
      imports: [],
      sig: 'export async function compactWriteAheadSegments(wal: WalHandle, watermarkLsn: bigint): Promise<number> {',
      del: '  await wal.truncateBefore(Number(watermarkLsn));',
      add: '  const sealedSegments = await wal.collectSealedBeforeLsn(watermarkLsn);',
      docOpen: '  /** Checkpoint durability & fsync barrier semantics',
      docPrefix: '   * ',
      docClose: '   */',
      bossCode: [
        '  let reclaimedBytes = 0;',
        '  for (const seg of sealedSegments) {',
        '    reclaimedBytes += await wal.unlinkVerifiedSegment(seg.id, seg.crc32);',
        '  }',
        '  return reclaimedBytes;',
      ],
      closeBlock: '}',
    },
  ],
  go: [
    {
      header: 'func (r *RaftNode) AdvanceCommitIndex(ctx context.Context, matchIdx []uint64) error',
      imports: [
        'package consensus',
        'import ("context"; "fmt"; "sync/atomic"; "time")',
      ],
      sig: 'func (r *RaftNode) AdvanceCommitIndex(ctx context.Context, matchIdx []uint64) (uint64, error) {',
      del: '	if len(matchIdx) == 0 { return 0, ErrEmptyPeerSet }',
      add: '	quorumPos := (len(matchIdx) - 1) / 2',
      docOpen: '	/* Quorum commit monotonic boundary & replication invariant:',
      docPrefix: '	 * ',
      docClose: '	 */',
      bossCode: [
        '	candidate := selectNthUint64(matchIdx, quorumPos)',
        '	if candidate > atomic.LoadUint64(&r.commitIndex) && r.log.TermAt(candidate) == r.currentTerm {',
        '		atomic.StoreUint64(&r.commitIndex, candidate)',
        '		r.applyCond.Broadcast()',
        '	}',
        '	return candidate, nil',
      ],
      closeBlock: '}',
    },
    {
      header: 'func (p *ConnPool) AcquireLease(ctx context.Context, key ShardKey) (*LeaseConn, error)',
      imports: [],
      sig: 'func (p *ConnPool) AcquireLease(ctx context.Context, key string) (*LeaseConn, error) {',
      del: '	conn := <-p.idleCh',
      add: '	select { case conn := <-p.idleCh: return conn.WithDeadline(time.Now().Add(p.ttl)), nil',
      docOpen: '	/* Adaptive circuit breaker & idle eviction lifecycle:',
      docPrefix: '	 * ',
      docClose: '	 */',
      bossCode: [
        '	case <-ctx.Done():',
        '		return nil, fmt.Errorf("acquire shard %s lease canceled: %w", key, ctx.Err())',
        '	}',
      ],
      closeBlock: '}',
    },
  ],
  rs: [
    {
      header: 'pub fn verify_merkle_inclusion(root: &[u8; 32], proof: &ProofSlice) -> Result<bool, VerifyErr>',
      imports: [
        'use std::sync::atomic::{AtomicU64, Ordering};',
        'use crate::storage::{Blake3Hasher, PageFrame, VerifyErr};',
      ],
      sig: 'pub fn verify_merkle_inclusion(root: &[u8; 32], proof: &[([u8; 32], bool)]) -> Result<bool, VerifyErr> {',
      del: '    let mut acc = proof.first().copied().unwrap_or_default().0;',
      add: '    let mut acc = proof.first().ok_or(VerifyErr::EmptyBranch)?.0;',
      docOpen: '    // Constant-time branch folding & zero-copy frame layout:',
      docPrefix: '    // ',
      docClose: '    // --- end invariant ---',
      bossCode: [
        '    for &(sibling, is_right) in &proof[1..] {',
        '        acc = if is_right { Blake3Hasher::pair(&acc, &sibling) } else { Blake3Hasher::pair(&sibling, &acc) };',
        '    }',
        '    Ok(&acc == root)',
      ],
      closeBlock: '}',
    },
    {
      header: 'pub async fn compact_lsm_level(&mut self, level: usize) -> io::Result<CompactionStats>',
      imports: [],
      sig: 'pub async fn compact_lsm_level(&mut self, level: usize) -> std::io::Result<usize> {',
      del: '    let candidates = self.manifest.tables_at(level).to_vec();',
      add: '    let candidates = self.manifest.select_overlapping_window(level, self.max_fanout);',
      docOpen: '    // Tombstone retention & snapshot sequence visibility:',
      docPrefix: '    // ',
      docClose: '    // --- merge barrier ---',
      bossCode: [
        '    let merged = self.merge_iterators(candidates.as_slice()).await?;',
        '    self.manifest.atomic_install(level + 1, merged.descriptor())?;',
        '    Ok(merged.bytes_written())',
      ],
      closeBlock: '}',
    },
  ],
  py: [
    {
      header: 'async def calibrate_gradient_window(batch: TensorBatch, clip_norm: float = 1.0) -> StepMetrics:',
      imports: [
        'from __future__ import annotations',
        'from dataclasses import dataclass',
      ],
      sig: 'async def calibrate_gradient_window(batch: Sequence[float], clip_norm: float = 1.0) -> dict[str, float]:',
      del: '    scale = 1.0 / max(len(batch), 1)',
      add: '    l2_norm = math.sqrt(sum(v * v for v in batch) + 1e-12)',
      docOpen: '    """Numerical stability & variance reduction notes:',
      docPrefix: '    ',
      docClose: '    """',
      bossCode: [
        '    clip_coef = min(1.0, clip_norm / l2_norm)',
        '    adjusted = [val * clip_coef for val in batch]',
        '    return {"l2_norm": l2_norm, "clip_coef": clip_coef, "count": float(len(adjusted))}',
      ],
      closeBlock: '',
    },
  ],
  sql: [
    {
      header: '-- migration: partition_telemetry_ledger_by_epoch',
      imports: [
        '-- transactional DDL checkpoint (lock_timeout = 1500ms)',
        'SET LOCAL lock_timeout = \'1500ms\';',
      ],
      sig: 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_ledger_shard_epoch ON telemetry_events (shard_id, created_epoch DESC);',
      del: 'DROP INDEX IF EXISTS idx_legacy_events_unbounded;',
      add: 'ALTER TABLE telemetry_events SET (autovacuum_vacuum_scale_factor = 0.02);',
      docOpen: '/* Migration rollout & retention audit rationale:',
      docPrefix: ' * ',
      docClose: ' */',
      bossCode: [
        'ANALYZE VERBOSE telemetry_events (shard_id, created_epoch);',
        'INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (20261201, \'a94f1c8e\', NOW()) ON CONFLICT DO NOTHING;',
      ],
      closeBlock: '',
    },
  ],
};

function pickPoolKey(ext: StealthFileExt): 'ts' | 'go' | 'rs' | 'py' | 'sql' {
  if (ext === 'go') return 'go';
  if (ext === 'rs') return 'rs';
  if (ext === 'py') return 'py';
  if (ext === 'sql') return 'sql';
  return 'ts';
}

export function buildStealthArticleHtml(opts: {
  sanitizedHtml: string;
  mode: 'diff' | 'code';
  node: StealthTocNode;
  spineIndex: number;
  hasPrev: boolean;
  hasNext: boolean;
  isScrollMode: boolean;
}): string {
  const { sanitizedHtml, mode, node, spineIndex, hasPrev, hasNext, isScrollMode } = opts;

  const temp = document.createElement('div');
  temp.innerHTML = sanitizedHtml;

  // Convert embedded images into stealthy clickable attachment chips so illustrations never blow cover!
  temp.querySelectorAll('img').forEach((img, idx) => {
    const src = img.getAttribute('src') || '';
    if (!src) {
      img.remove();
      return;
    }
    const chip = document.createElement('p');
    chip.innerHTML = `<span class="st-img-chip" data-stealth-img="${esc(src)}">📎 binary fixture_0${idx + 1}.png (click to inspect diff preview)</span>`;
    img.replaceWith(chip);
  });

  const blockSelector = 'h1, h2, h3, h4, h5, h6, p, li, blockquote, pre, div';
  const rawCandidates = Array.from(temp.querySelectorAll<HTMLElement>(blockSelector));
  const blocks: Array<{ html: string; isHeading: boolean }> = [];

  for (const el of rawCandidates) {
    if (el.querySelector(blockSelector)) continue;
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    const hasImgChip = Boolean(el.querySelector('.st-img-chip'));
    if (!text && !hasImgChip) continue;
    blocks.push({
      html: el.innerHTML.trim(),
      isHeading: /^H[1-6]$/.test(el.tagName),
    });
  }

  if (blocks.length === 0 && (temp.textContent || '').trim()) {
    blocks.push({ html: temp.innerHTML.trim(), isHeading: false });
  }

  const pool = HUNK_POOLS[pickPoolKey(node.ext)];
  const groupSize = 4;
  let oldLine = 18 + (spineIndex % 7) * 12;
  let newLine = oldLine;

  const out: string[] = [];

  // Top file diff / module banner
  if (mode === 'diff') {
    out.push(`
      <div class="st-file-banner stealth-deco" aria-hidden="true">
        <span class="st-banner-badge">${node.gitStatus}</span>
        <span class="st-banner-path">a/${esc(node.folder)}/${esc(node.fileName)} → b/${esc(node.folder)}/${esc(node.fileName)}</span>
        <span class="st-banner-stat"><b class="st-plus">+${node.addedLines}</b> <b class="st-minus">-${node.removedLines}</b></span>
      </div>
    `);
  } else {
    const firstTpl = pool[spineIndex % pool.length];
    for (const imp of firstTpl.imports) {
      out.push(`
        <div class="st-line st-code-ctx stealth-deco" aria-hidden="true">
          <span class="st-ln-single">${newLine++}</span>
          <span class="st-code-tok">${esc(imp)}</span>
        </div>
      `);
    }
  }

  for (let g = 0; g < blocks.length; g += groupSize) {
    const chunk = blocks.slice(g, g + groupSize);
    const tpl = pool[(spineIndex + Math.floor(g / groupSize)) % pool.length];
    const hunkOldCount = 4 + tpl.bossCode.length;
    const hunkNewCount = hunkOldCount + chunk.length + 2;

    if (mode === 'diff') {
      out.push(`
        <div class="st-hunk-header stealth-deco" aria-hidden="true">
          @@ -${oldLine},${hunkOldCount} +${newLine},${hunkNewCount} @@ ${esc(tpl.header)}
        </div>
      `);

      // Context function signature
      out.push(`
        <div class="st-line st-diff-ctx stealth-deco" aria-hidden="true">
          <span class="st-ln">${oldLine++}</span>
          <span class="st-ln">${newLine++}</span>
          <span class="st-sign"> </span>
          <span class="st-code-sig">${esc(tpl.sig)}</span>
        </div>
      `);

      // Deleted code line
      out.push(`
        <div class="st-line st-diff-del stealth-deco" aria-hidden="true">
          <span class="st-ln">${oldLine++}</span>
          <span class="st-ln"></span>
          <span class="st-sign st-minus">-</span>
          <span class="st-code-tok">${esc(tpl.del)}</span>
        </div>
      `);

      // Added code line
      out.push(`
        <div class="st-line st-diff-add stealth-deco" aria-hidden="true">
          <span class="st-ln"></span>
          <span class="st-ln">${newLine++}</span>
          <span class="st-sign st-plus">+</span>
          <span class="st-code-tok">${esc(tpl.add)}</span>
        </div>
      `);

      // Doc-comment open (hidden during Boss Key shield)
      out.push(`
        <div class="st-line st-diff-add st-prose-chrome stealth-deco" aria-hidden="true">
          <span class="st-ln"></span>
          <span class="st-ln">${newLine++}</span>
          <span class="st-sign st-plus">+</span>
          <span class="st-doc-delim">${esc(tpl.docOpen)}</span>
        </div>
      `);

      // Actual book prose paragraphs!
      for (const blk of chunk) {
        const ln = newLine++;
        out.push(`
          <div class="st-line st-diff-add st-prose-row ${blk.isHeading ? 'st-prose-heading' : ''}">
            <span class="st-ln st-gutter-marker stealth-deco" aria-hidden="true"></span>
            <span class="st-ln stealth-deco" aria-hidden="true">${ln}</span>
            <span class="st-sign st-plus stealth-deco" aria-hidden="true">+</span>
            <span class="st-doc-prefix stealth-deco" aria-hidden="true">${esc(tpl.docPrefix)}</span><div class="stealth-prose-text">${blk.html}</div>
          </div>
        `);
      }

      // Doc-comment close
      if (tpl.docClose) {
        out.push(`
          <div class="st-line st-diff-add st-prose-chrome stealth-deco" aria-hidden="true">
            <span class="st-ln"></span>
            <span class="st-ln">${newLine++}</span>
            <span class="st-sign st-plus">+</span>
            <span class="st-doc-delim">${esc(tpl.docClose)}</span>
          </div>
        `);
      }

      // Boss-Shield replacement lines (only visible when Boss Key Esc*2 is active!) + 1 real trailing context line
      tpl.bossCode.forEach((bLine, bIdx) => {
        const isAlwaysVisible = bIdx === tpl.bossCode.length - 1;
        if (isAlwaysVisible) {
          out.push(`
            <div class="st-line st-diff-ctx stealth-deco" aria-hidden="true">
              <span class="st-ln">${oldLine++}</span>
              <span class="st-ln">${newLine++}</span>
              <span class="st-sign"> </span>
              <span class="st-code-tok">${esc(bLine)}</span>
            </div>
          `);
        } else {
          out.push(`
            <div class="st-line st-diff-add st-boss-row stealth-deco" aria-hidden="true">
              <span class="st-ln"></span>
              <span class="st-ln">${oldLine + bIdx}</span>
              <span class="st-sign st-plus">+</span>
              <span class="st-code-tok">${esc(bLine)}</span>
            </div>
          `);
        }
      });

      if (tpl.closeBlock) {
        out.push(`
          <div class="st-line st-diff-ctx stealth-deco" aria-hidden="true">
            <span class="st-ln">${oldLine++}</span>
            <span class="st-ln">${newLine++}</span>
            <span class="st-sign"> </span>
            <span class="st-code-tok">${esc(tpl.closeBlock)}</span>
          </div>
        `);
      }
    } else {
      // CODE IDE SOURCE VIEW
      out.push(`
        <div class="st-line st-code-blank stealth-deco" aria-hidden="true">
          <span class="st-ln-single">${newLine++}</span>
          <span></span>
        </div>
        <div class="st-line st-code-ctx stealth-deco" aria-hidden="true">
          <span class="st-ln-single">${newLine++}</span>
          <span class="st-code-sig">${esc(tpl.sig)}</span>
        </div>
        <div class="st-line st-code-ctx st-prose-chrome stealth-deco" aria-hidden="true">
          <span class="st-ln-single">${newLine++}</span>
          <span class="st-doc-delim">${esc(tpl.docOpen)}</span>
        </div>
      `);

      for (const blk of chunk) {
        const ln = newLine++;
        out.push(`
          <div class="st-line st-code-prose st-prose-row ${blk.isHeading ? 'st-prose-heading' : ''}">
            <span class="st-ln-single st-gutter-marker stealth-deco" aria-hidden="true">${ln}</span>
            <span class="st-doc-prefix stealth-deco" aria-hidden="true">${esc(tpl.docPrefix)}</span><div class="stealth-prose-text">${blk.html}</div>
          </div>
        `);
      }

      if (tpl.docClose) {
        out.push(`
          <div class="st-line st-code-ctx st-prose-chrome stealth-deco" aria-hidden="true">
            <span class="st-ln-single">${newLine++}</span>
            <span class="st-doc-delim">${esc(tpl.docClose)}</span>
          </div>
        `);
      }

      out.push(`
        <div class="st-line st-code-ctx stealth-deco" aria-hidden="true">
          <span class="st-ln-single">${newLine++}</span>
          <span class="st-code-tok">${esc(tpl.add)}</span>
        </div>
      `);

      tpl.bossCode.forEach((bLine, bIdx) => {
        const isAlwaysVisible = bIdx === tpl.bossCode.length - 1;
        out.push(`
          <div class="st-line st-code-ctx ${isAlwaysVisible ? '' : 'st-boss-row'} stealth-deco" aria-hidden="true">
            <span class="st-ln-single">${newLine++}</span>
            <span class="st-code-tok">${esc(bLine)}</span>
          </div>
        `);
      });

      if (tpl.closeBlock) {
        out.push(`
          <div class="st-line st-code-ctx stealth-deco" aria-hidden="true">
            <span class="st-ln-single">${newLine++}</span>
            <span class="st-code-tok">${esc(tpl.closeBlock)}</span>
          </div>
        `);
      }
    }
  }

  if (isScrollMode) {
    out.push(`
      <div class="chapter-end-nav st-end-nav stealth-deco">
        <button class="chapter-nav-btn st-nav-btn" data-step-chap="-1" ${hasPrev ? '' : 'disabled'}>← prev diff file</button>
        <button class="chapter-nav-btn st-nav-btn" data-step-chap="1" ${hasNext ? '' : 'disabled'}>next diff file →</button>
      </div>
    `);
  }

  return `<div class="st-editor-surface st-mode-${mode}">${out.join('')}</div>`;
}
