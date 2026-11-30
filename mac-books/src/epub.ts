import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';

const execFileAsync = promisify(execFile);

export type BookFormat = 'epub-dir' | 'epub-zip' | 'pdf' | 'icloud-placeholder';

export interface BookSummary {
  id: string;
  title: string;
  author: string;
  publisher?: string;
  language?: string;
  description?: string;
  format: BookFormat;
  sourceLabel: string;
  filePath: string;
  sizeBytes: number;
  updatedAt: number;
  chapterCount: number;
  hasCover: boolean;
  drmProtected: boolean;
}

export interface TocItem {
  title: string;
  spineIndex: number;
  anchor?: string;
  level: number;
}

export interface SpineItem {
  index: number;
  id: string;
  href: string; // normalized path relative to book root
  mediaType: string;
  linear: boolean;
}

export interface ParsedEpub {
  summary: BookSummary;
  opfPath: string;
  opfDir: string;
  coverPath: string | null;
  coverMediaType: string | null;
  spine: SpineItem[];
  toc: TocItem[];
  spineIndexByPath: Map<string, number>;
}

export interface ChapterContent {
  bookId: string;
  spineIndex: number;
  totalSpine: number;
  chapterTitle: string;
  html: string;
  plainTextLength: number;
}

export interface BookSearchMatch {
  spineIndex: number;
  chapterTitle: string;
  snippet: string;
  matchCount: number;
}

interface BookAccessor {
  exists(relPath: string): boolean;
  readBuffer(relPath: string): Buffer | null;
  readText(relPath: string): string | null;
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};

// Small LRU cache for zipped .epub files so repeated chapter reads don't re-unzip
const zipArchiveCache = new Map<string, { mtimeMs: number; files: Map<string, Uint8Array> }>();
const parsedBookCache = new Map<string, { mtimeMs: number; parsed: ParsedEpub }>();

function makeBookId(canonicalPath: string): string {
  return crypto.createHash('sha1').update(canonicalPath).digest('hex').slice(0, 12);
}

function normalizeRelPath(p: string): string {
  const decoded = tryDecodeUri(p.trim().replace(/\\/g, '/'));
  const normalized = path.posix.normalize(decoded).replace(/^\/+/, '');
  if (normalized === '.' || normalized.startsWith('../') || normalized === '..') {
    return '';
  }
  return normalized;
}

function resolveRelativeToBase(baseDir: string, targetHref: string): string {
  const cleanHref = tryDecodeUri(targetHref.trim().replace(/\\/g, '/'));
  if (!cleanHref) return '';
  const joined = baseDir ? path.posix.join(baseDir, cleanHref) : cleanHref;
  const normalized = path.posix.normalize(joined).replace(/^\/+/, '');
  if (normalized === '.' || normalized.startsWith('../') || normalized === '..') {
    return '';
  }
  return normalized;
}

function tryDecodeUri(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

export function decodeXmlEntities(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function stripTags(html: string): string {
  return decodeXmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function parseXmlAttrs(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrString)) !== null) {
    const key = m[1];
    const val = decodeXmlEntities(m[2] ?? m[3] ?? '');
    attrs[key] = val;
  }
  return attrs;
}

function extractFirstTagText(xml: string, localName: string): string {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`, 'i');
  const m = xml.match(re);
  return m ? stripTags(m[1]) : '';
}

function extractAllTagTexts(xml: string, localName: string): string[] {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`, 'gi');
  const results: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const txt = stripTags(m[1]);
    if (txt) results.push(txt);
  }
  return results;
}

function createDirAccessor(rootDir: string): BookAccessor {
  const realRoot = path.resolve(rootDir);
  let caseInsensitiveMap: Map<string, string> | null = null;

  const resolveSafe = (relPath: string): string | null => {
    const norm = normalizeRelPath(relPath);
    if (!norm) return null;
    const candidate = path.resolve(realRoot, norm);
    if (candidate !== realRoot && !candidate.startsWith(realRoot + path.sep)) {
      return null;
    }
    if (fs.existsSync(candidate)) return candidate;

    // Lazy case-insensitive fallback for messy EPUB manifests
    if (!caseInsensitiveMap) {
      caseInsensitiveMap = new Map();
      const walk = (dir: string, prefix: string) => {
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const ent of entries) {
          const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
          if (ent.isDirectory()) {
            walk(path.join(dir, ent.name), rel);
          } else {
            caseInsensitiveMap!.set(rel.toLowerCase(), path.join(dir, ent.name));
          }
        }
      };
      walk(realRoot, '');
    }
    return caseInsensitiveMap.get(norm.toLowerCase()) ?? null;
  };

  return {
    exists(relPath: string): boolean {
      const p = resolveSafe(relPath);
      if (!p) return false;
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    },
    readBuffer(relPath: string): Buffer | null {
      const p = resolveSafe(relPath);
      if (!p) return null;
      try {
        return fs.readFileSync(p);
      } catch {
        return null;
      }
    },
    readText(relPath: string): string | null {
      const buf = this.readBuffer(relPath);
      return buf ? buf.toString('utf-8') : null;
    },
  };
}

function createZipAccessor(zipFilePath: string): BookAccessor {
  const stat = fs.statSync(zipFilePath);
  const cached = zipArchiveCache.get(zipFilePath);
  let fileMap: Map<string, Uint8Array>;
  let lowerMap = new Map<string, Uint8Array>();

  if (cached && cached.mtimeMs === stat.mtimeMs) {
    fileMap = cached.files;
    for (const [k, v] of fileMap.entries()) {
      lowerMap.set(k.toLowerCase(), v);
    }
  } else {
    const raw = fs.readFileSync(zipFilePath);
    const unzipped = unzipSync(new Uint8Array(raw));
    fileMap = new Map();
    for (const [k, v] of Object.entries(unzipped)) {
      const norm = normalizeRelPath(k);
      if (norm) {
        fileMap.set(norm, v);
        lowerMap.set(norm.toLowerCase(), v);
      }
    }
    if (zipArchiveCache.size >= 3) {
      const oldestKey = zipArchiveCache.keys().next().value;
      if (oldestKey) zipArchiveCache.delete(oldestKey);
    }
    zipArchiveCache.set(zipFilePath, { mtimeMs: stat.mtimeMs, files: fileMap });
  }

  const lookup = (relPath: string): Uint8Array | null => {
    const norm = normalizeRelPath(relPath);
    if (!norm) return null;
    return fileMap.get(norm) ?? lowerMap.get(norm.toLowerCase()) ?? null;
  };

  return {
    exists(relPath: string): boolean {
      return lookup(relPath) !== null;
    },
    readBuffer(relPath: string): Buffer | null {
      const arr = lookup(relPath);
      return arr ? Buffer.from(arr) : null;
    },
    readText(relPath: string): string | null {
      const buf = this.readBuffer(relPath);
      return buf ? buf.toString('utf-8') : null;
    },
  };
}

function getAccessor(format: BookFormat, filePath: string): BookAccessor | null {
  if (format === 'epub-dir') return createDirAccessor(filePath);
  if (format === 'epub-zip') return createZipAccessor(filePath);
  return null;
}

function estimateDirSize(dirPath: string): { sizeBytes: number; latestMtime: number } {
  let sizeBytes = 0;
  let latestMtime = 0;
  try {
    const rootStat = fs.statSync(dirPath);
    latestMtime = rootStat.mtimeMs;
  } catch {
    return { sizeBytes: 0, latestMtime: 0 };
  }

  const stack = [dirPath];
  let visited = 0;
  while (stack.length > 0 && visited < 5000) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      visited++;
      const full = path.join(cur, ent.name);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
        if (ent.isDirectory()) {
          stack.push(full);
        } else {
          sizeBytes += st.size;
        }
      } catch {
        // ignore transient file errors
      }
    }
  }
  return { sizeBytes, latestMtime };
}

function cleanBookFilename(fileName: string): string {
  return fileName
    .replace(/^\./, '')
    .replace(/\.icloud$/i, '')
    .replace(/\.(epub|pdf)$/i, '')
    .trim();
}

function detectDrm(accessor: BookAccessor): boolean {
  const encXml = accessor.readText('META-INF/encryption.xml');
  if (!encXml) return false;
  // Font obfuscation uses idpf.org/2008/embedding or adobe font mangling; FairPlay or XHTML encryption blocks reading
  if (/itunes\.apple\.com\/data\/enc/i.test(encXml)) return true;
  if (/CipherReference[^>]+URI="[^"]*\.(?:x?html?|xml)"/i.test(encXml)) return true;
  return false;
}

/**
 * Parse nested <navPoint> elements in an EPUB 2 NCX document while preserving hierarchy depth.
 */
function parseNcxToc(
  ncxXml: string,
  ncxDir: string,
  spineIndexByPath: Map<string, number>,
): TocItem[] {
  const items: TocItem[] = [];
  const tokenRe = /<(\/?)(?:[a-zA-Z0-9_-]+:)?navPoint\b([^>]*)>/gi;
  const openStack: { startEndIdx: number; level: number }[] = [];

  interface RawPoint {
    headerSliceStart: number;
    headerSliceEnd: number;
    level: number;
    order: number;
  }
  const points: RawPoint[] = [];
  let seq = 0;

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(ncxXml)) !== null) {
    const isClosing = m[1] === '/';
    const selfClosing = !isClosing && /\/\s*$/.test(m[2]);
    if (!isClosing && !selfClosing) {
      const parent = openStack[openStack.length - 1];
      if (parent && parent.headerSliceEnd === -1) {
        parent.headerSliceEnd = m.index;
      }
      const entry = {
        startEndIdx: m.index + m[0].length,
        headerSliceEnd: -1,
        level: openStack.length,
        order: seq++,
      };
      openStack.push(entry as unknown as { startEndIdx: number; level: number });
      points.push({
        headerSliceStart: entry.startEndIdx,
        headerSliceEnd: -1,
        level: entry.level,
        order: entry.order,
      });
    } else if (isClosing && openStack.length > 0) {
      const popped = openStack.pop() as unknown as {
        startEndIdx: number;
        headerSliceEnd: number;
        level: number;
        order: number;
      };
      const target = points[popped.order];
      if (target && target.headerSliceEnd === -1) {
        target.headerSliceEnd = m.index;
      }
    }
  }

  for (const pt of points) {
    const end = pt.headerSliceEnd > pt.headerSliceStart ? pt.headerSliceEnd : pt.headerSliceStart + 1500;
    const chunk = ncxXml.slice(pt.headerSliceStart, end);
    const labelMatch = chunk.match(
      /<(?:[a-zA-Z0-9_-]+:)?navLabel[^>]*>[\s\S]*?<(?:[a-zA-Z0-9_-]+:)?text[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?text>/i,
    );
    const contentMatch = chunk.match(/<(?:[a-zA-Z0-9_-]+:)?content\b([^>]*)\/?>/i);
    if (!labelMatch || !contentMatch) continue;

    const title = stripTags(labelMatch[1]);
    const attrs = parseXmlAttrs(contentMatch[1]);
    const rawSrc = attrs.src || '';
    if (!title || !rawSrc) continue;

    const [relPart, anchorPart] = rawSrc.split('#');
    const resolvedPath = resolveRelativeToBase(ncxDir, relPart);
    const spineIndex =
      spineIndexByPath.get(resolvedPath) ??
      spineIndexByPath.get(resolvedPath.toLowerCase()) ??
      -1;
    if (spineIndex >= 0) {
      items.push({
        title,
        spineIndex,
        anchor: anchorPart || undefined,
        level: Math.min(pt.level, 4),
      });
    }
  }

  return items;
}

/**
 * Parse EPUB 3 <nav epub:type="toc"> XHTML navigation document.
 */
function parseNavXhtmlToc(
  navXml: string,
  navDir: string,
  spineIndexByPath: Map<string, number>,
): TocItem[] {
  const navMatch =
    navXml.match(/<nav\b[^>]*epub:type\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i) ||
    navXml.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/i);
  const scope = navMatch ? navMatch[1] : navXml;

  const items: TocItem[] = [];
  const tokenRe = /<(\/?)(ol|a)\b([^>]*)>/gi;
  let olDepth = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(scope)) !== null) {
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (tag === 'ol') {
      if (!isClose) olDepth++;
      else olDepth = Math.max(0, olDepth - 1);
    } else if (tag === 'a' && !isClose) {
      const attrs = parseXmlAttrs(m[3]);
      const rawHref = attrs.href || '';
      const closeIdx = scope.indexOf('</a>', m.index + m[0].length);
      if (closeIdx === -1 || !rawHref) continue;
      const title = stripTags(scope.slice(m.index + m[0].length, closeIdx));
      if (!title) continue;
      const [relPart, anchorPart] = rawHref.split('#');
      const resolvedPath = resolveRelativeToBase(navDir, relPart);
      const spineIndex =
        spineIndexByPath.get(resolvedPath) ??
        spineIndexByPath.get(resolvedPath.toLowerCase()) ??
        -1;
      if (spineIndex >= 0) {
        items.push({
          title,
          spineIndex,
          anchor: anchorPart || undefined,
          level: Math.max(0, Math.min(olDepth - 1, 4)),
        });
      }
    }
  }
  return items;
}

export function parseEpubBook(
  filePath: string,
  format: 'epub-dir' | 'epub-zip',
  sourceLabel: string,
): ParsedEpub | null {
  const canonicalPath = (() => {
    try {
      return fs.realpathSync(filePath);
    } catch {
      return path.resolve(filePath);
    }
  })();

  let sizeBytes = 0;
  let updatedAt = 0;
  if (format === 'epub-dir') {
    let rootMtime = 0;
    try {
      rootMtime = fs.statSync(canonicalPath).mtimeMs;
    } catch {
      return null;
    }
    const cached = parsedBookCache.get(canonicalPath);
    if (cached && cached.mtimeMs === rootMtime) {
      return cached.parsed;
    }
    const est = estimateDirSize(canonicalPath);
    sizeBytes = est.sizeBytes;
    updatedAt = Math.max(rootMtime, est.latestMtime);
  } else {
    try {
      const st = fs.statSync(canonicalPath);
      sizeBytes = st.size;
      updatedAt = st.mtimeMs;
      const cached = parsedBookCache.get(canonicalPath);
      if (cached && cached.mtimeMs === st.mtimeMs) {
        return cached.parsed;
      }
    } catch {
      return null;
    }
  }

  const accessor = getAccessor(format, canonicalPath);
  if (!accessor) return null;

  const containerXml = accessor.readText('META-INF/container.xml');
  let opfPath = '';
  if (containerXml) {
    const m = containerXml.match(/full-path\s*=\s*["']([^"']+)["']/i);
    if (m) opfPath = normalizeRelPath(m[1]);
  }
  if (!opfPath || !accessor.exists(opfPath)) {
    for (const fallback of ['OEBPS/content.opf', 'content.opf', 'OPS/content.opf']) {
      if (accessor.exists(fallback)) {
        opfPath = fallback;
        break;
      }
    }
  }
  if (!opfPath) return null;

  const opfXml = accessor.readText(opfPath);
  if (!opfXml) return null;
  const opfDir = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath);

  const metadataBlock = opfXml.match(/<(?:[a-zA-Z0-9_-]+:)?metadata[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?metadata>/i)?.[0] ?? opfXml;
  const rawTitle = extractFirstTagText(metadataBlock, 'title');
  const creators = extractAllTagTexts(metadataBlock, 'creator');
  const publisher = extractFirstTagText(metadataBlock, 'publisher');
  const language = extractFirstTagText(metadataBlock, 'language');
  const description = extractFirstTagText(metadataBlock, 'description');

  // Parse manifest
  interface ManifestEntry {
    id: string;
    href: string; // normalized relative to book root
    rawHref: string;
    mediaType: string;
    properties: string;
  }
  const manifestById = new Map<string, ManifestEntry>();
  const manifestList: ManifestEntry[] = [];
  const itemRe = /<(?:[a-zA-Z0-9_-]+:)?item\b([^>]*)\/?>/gi;
  let im: RegExpExecArray | null;
  while ((im = itemRe.exec(opfXml)) !== null) {
    const attrs = parseXmlAttrs(im[1]);
    if (!attrs.id || !attrs.href) continue;
    const resolvedHref = resolveRelativeToBase(opfDir, attrs.href.split('#')[0]);
    if (!resolvedHref) continue;
    const entry: ManifestEntry = {
      id: attrs.id,
      href: resolvedHref,
      rawHref: attrs.href,
      mediaType: attrs['media-type'] || '',
      properties: attrs.properties || '',
    };
    manifestById.set(entry.id, entry);
    manifestList.push(entry);
  }

  // Parse spine
  const spine: SpineItem[] = [];
  const spineIndexByPath = new Map<string, number>();
  const spineTagMatch = opfXml.match(/<(?:[a-zA-Z0-9_-]+:)?spine\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?spine>/i);
  const spineAttrs = spineTagMatch ? parseXmlAttrs(spineTagMatch[1]) : {};
  const spineBody = spineTagMatch ? spineTagMatch[2] : opfXml;

  const itemrefRe = /<(?:[a-zA-Z0-9_-]+:)?itemref\b([^>]*)\/?>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = itemrefRe.exec(spineBody)) !== null) {
    const attrs = parseXmlAttrs(sm[1]);
    const idref = attrs.idref;
    if (!idref) continue;
    const man = manifestById.get(idref);
    if (!man) continue;
    const idx = spine.length;
    spine.push({
      index: idx,
      id: man.id,
      href: man.href,
      mediaType: man.mediaType,
      linear: attrs.linear !== 'no',
    });
    if (!spineIndexByPath.has(man.href)) {
      spineIndexByPath.set(man.href, idx);
      spineIndexByPath.set(man.href.toLowerCase(), idx);
    }
  }

  // Resolve cover image
  let coverEntry: ManifestEntry | undefined = manifestList.find((e) =>
    /\bcover-image\b/i.test(e.properties),
  );
  if (!coverEntry) {
    const metaRe = /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*)\/?>/gi;
    let mm: RegExpExecArray | null;
    while ((mm = metaRe.exec(metadataBlock)) !== null) {
      const attrs = parseXmlAttrs(mm[1]);
      if (attrs.name?.toLowerCase() === 'cover' && attrs.content) {
        const ref = attrs.content;
        coverEntry =
          manifestById.get(ref) ||
          manifestList.find(
            (e) =>
              e.mediaType.startsWith('image/') &&
              (e.rawHref === ref || path.posix.basename(e.href) === ref),
          );
        if (coverEntry) break;
      }
    }
  }
  if (!coverEntry) {
    coverEntry = manifestList.find(
      (e) => e.mediaType.startsWith('image/') && /(?:^|\/)cover\.(?:jpe?g|png|webp|gif)$/i.test(e.href),
    );
  }
  let coverPath: string | null = coverEntry && accessor.exists(coverEntry.href) ? coverEntry.href : null;
  let coverMediaType: string | null = coverEntry?.mediaType || null;
  if (!coverPath) {
    for (const candidate of ['cover.jpg', 'cover.jpeg', 'cover.png', 'OEBPS/Images/cover.jpg', 'OEBPS/Images/cover.jpeg', 'Images/cover.jpg']) {
      if (accessor.exists(candidate)) {
        coverPath = candidate;
        coverMediaType = IMAGE_MIME_BY_EXT[path.posix.extname(candidate).toLowerCase()] || 'image/jpeg';
        break;
      }
    }
  }

  // Parse TOC (EPUB 3 nav first if present, else NCX)
  let toc: TocItem[] = [];
  const navEntry = manifestList.find((e) => /\bnav\b/i.test(e.properties));
  if (navEntry) {
    const navXml = accessor.readText(navEntry.href);
    if (navXml) {
      const navDir = path.posix.dirname(navEntry.href) === '.' ? '' : path.posix.dirname(navEntry.href);
      toc = parseNavXhtmlToc(navXml, navDir, spineIndexByPath);
    }
  }
  if (toc.length === 0) {
    const ncxEntry =
      (spineAttrs.toc ? manifestById.get(spineAttrs.toc) : undefined) ||
      manifestList.find((e) => e.mediaType === 'application/x-dtbncx+xml' || /\.ncx$/i.test(e.href));
    if (ncxEntry) {
      const ncxXml = accessor.readText(ncxEntry.href);
      if (ncxXml) {
        const ncxDir = path.posix.dirname(ncxEntry.href) === '.' ? '' : path.posix.dirname(ncxEntry.href);
        toc = parseNcxToc(ncxXml, ncxDir, spineIndexByPath);
      }
    }
  }
  if (toc.length === 0 && spine.length > 0) {
    // Fallback TOC from spine items
    toc = spine.map((sp, i) => ({
      title: `第 ${i + 1} 节`,
      spineIndex: i,
      level: 0,
    }));
  }

  const fallbackName = cleanBookFilename(path.basename(canonicalPath));
  const summary: BookSummary = {
    id: makeBookId(canonicalPath),
    title: rawTitle || fallbackName || '未命名图书',
    author: creators.length > 0 ? creators.join(' / ') : '未知作者',
    publisher: publisher || undefined,
    language: language || undefined,
    description: description ? description.slice(0, 400) : undefined,
    format,
    sourceLabel,
    filePath: canonicalPath,
    sizeBytes,
    updatedAt,
    chapterCount: Math.max(toc.length, spine.length),
    hasCover: Boolean(coverPath),
    drmProtected: detectDrm(accessor),
  };

  const parsed: ParsedEpub = {
    summary,
    opfPath,
    opfDir,
    coverPath,
    coverMediaType,
    spine,
    toc,
    spineIndexByPath,
  };

  try {
    const mtimeKey = fs.statSync(canonicalPath).mtimeMs;
    parsedBookCache.set(canonicalPath, { mtimeMs: mtimeKey, parsed });
  } catch {
    // ignore
  }

  return parsed;
}

export function scanBooksLibrary(customDirs: string[] = []): {
  books: BookSummary[];
  parsedMap: Map<string, ParsedEpub>;
  scannedSources: { path: string; label: string; accessible: boolean; bookCount: number }[];
} {
  const home = os.homedir();
  const candidateSources: { dir: string; label: string }[] = [
    {
      dir: path.join(home, 'Library', 'Mobile Documents', 'iCloud~com~apple~iBooks', 'Documents'),
      label: 'Apple Books (iCloud)',
    },
    {
      dir: path.join(home, 'Library', 'Containers', 'com.apple.BKAgentService', 'Data', 'Documents', 'iBooks', 'Books'),
      label: 'Apple Books (本地)',
    },
    {
      dir: path.join(home, 'Library', 'Containers', 'com.apple.iBooksX', 'Data', 'Documents'),
      label: 'Apple Books (容器)',
    },
    ...customDirs
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => ({
        dir: d.startsWith('~/') ? path.join(home, d.slice(2)) : path.resolve(d),
        label: `自定义 (${path.basename(d)})`,
      })),
  ];

  const seenPaths = new Set<string>();
  const books: BookSummary[] = [];
  const parsedMap = new Map<string, ParsedEpub>();
  const scannedSources: { path: string; label: string; accessible: boolean; bookCount: number }[] = [];

  for (const src of candidateSources) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(src.dir, { withFileTypes: true });
    } catch {
      // Only report primary iCloud or custom folders if inaccessible
      if (src.label.includes('iCloud') || src.label.startsWith('自定义')) {
        scannedSources.push({ path: src.dir, label: src.label, accessible: false, bookCount: 0 });
      }
      continue;
    }

    let foundInSource = 0;
    for (const ent of entries) {
      const fullPath = path.join(src.dir, ent.name);
      let realPath = fullPath;
      try {
        realPath = fs.realpathSync(fullPath);
      } catch {
        realPath = path.resolve(fullPath);
      }
      if (seenPaths.has(realPath)) continue;

      // 1. Check .icloud evicted placeholder: .<BookName>.epub.icloud or .<BookName>.pdf.icloud
      const icloudMatch = ent.name.match(/^\.(.+\.(?:epub|pdf))\.icloud$/i);
      if (icloudMatch) {
        seenPaths.add(realPath);
        const cleanTitle = cleanBookFilename(icloudMatch[1]);
        let stMtime = Date.now();
        try {
          stMtime = fs.statSync(fullPath).mtimeMs;
        } catch {
          // ignore
        }
        books.push({
          id: makeBookId(realPath),
          title: cleanTitle,
          author: 'iCloud 云端未下载',
          format: 'icloud-placeholder',
          sourceLabel: src.label,
          filePath: fullPath,
          sizeBytes: 0,
          updatedAt: stMtime,
          chapterCount: 0,
          hasCover: false,
          drmProtected: false,
        });
        foundInSource++;
        continue;
      }

      if (ent.name.startsWith('.')) continue;

      // 2. Unpacked .epub directory
      if (ent.isDirectory() && /\.epub$/i.test(ent.name)) {
        seenPaths.add(realPath);
        const parsed = parseEpubBook(realPath, 'epub-dir', src.label);
        if (parsed) {
          books.push(parsed.summary);
          parsedMap.set(parsed.summary.id, parsed);
          foundInSource++;
        }
        continue;
      }

      // 3. Packed .epub zip archive
      if (ent.isFile() && /\.epub$/i.test(ent.name)) {
        seenPaths.add(realPath);
        try {
          const parsed = parseEpubBook(realPath, 'epub-zip', src.label);
          if (parsed) {
            books.push(parsed.summary);
            parsedMap.set(parsed.summary.id, parsed);
            foundInSource++;
          }
        } catch {
          // ignore malformed zip
        }
        continue;
      }

      // 4. PDF file
      if (ent.isFile() && /\.pdf$/i.test(ent.name)) {
        seenPaths.add(realPath);
        try {
          const st = fs.statSync(realPath);
          books.push({
            id: makeBookId(realPath),
            title: cleanBookFilename(ent.name),
            author: 'PDF 文档',
            format: 'pdf',
            sourceLabel: src.label,
            filePath: realPath,
            sizeBytes: st.size,
            updatedAt: st.mtimeMs,
            chapterCount: 1,
            hasCover: false,
            drmProtected: false,
          });
          foundInSource++;
        } catch {
          // ignore
        }
      }
    }

    scannedSources.push({
      path: src.dir,
      label: src.label,
      accessible: true,
      bookCount: foundInSource,
    });
  }

  books.sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title, 'zh-CN'));
  return { books, parsedMap, scannedSources };
}

export function getBookCoverDataUri(parsed: ParsedEpub): string | null {
  if (!parsed.coverPath) return null;
  const accessor = getAccessor(parsed.summary.format, parsed.summary.filePath);
  if (!accessor) return null;
  const buf = accessor.readBuffer(parsed.coverPath);
  if (!buf || buf.length === 0 || buf.length > 2.5 * 1024 * 1024) return null;
  const ext = path.posix.extname(parsed.coverPath).toLowerCase();
  const mime = parsed.coverMediaType || IMAGE_MIME_BY_EXT[ext] || 'image/jpeg';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function findChapterTitle(parsed: ParsedEpub, spineIndex: number, bodyHtml: string): string {
  const tocMatches = parsed.toc.filter((t) => t.spineIndex === spineIndex);
  if (tocMatches.length > 0) {
    return tocMatches[0].title;
  }
  const headingMatch = bodyHtml.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i);
  if (headingMatch) {
    const txt = stripTags(headingMatch[1]);
    if (txt) return txt.slice(0, 80);
  }
  return `第 ${spineIndex + 1} 节`;
}

export function renderChapterHtml(parsed: ParsedEpub, spineIndex: number): ChapterContent | null {
  if (spineIndex < 0 || spineIndex >= parsed.spine.length) return null;
  const accessor = getAccessor(parsed.summary.format, parsed.summary.filePath);
  if (!accessor) return null;

  const spineItem = parsed.spine[spineIndex];
  const rawXhtml = accessor.readText(spineItem.href);
  if (!rawXhtml) return null;

  const chapterDir =
    path.posix.dirname(spineItem.href) === '.' ? '' : path.posix.dirname(spineItem.href);

  const bodyMatch = rawXhtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  let html = bodyMatch ? bodyMatch[1] : rawXhtml;

  // Strip scripts, comments, xml declarations
  html = html
    .replace(/<\?xml[^>]*\?>/gi, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');

  // Convert self-closing non-void XHTML tags like <div .../>, <p .../>, <span .../>, <a id="..."/> so HTML5 parser doesn't swallow siblings
  html = html.replace(
    /<(div|p|span|a|section|article|h[1-6]|blockquote|ul|ol|li|strong|em|b|i)\b([^>]*?)\/>/gi,
    '<$1$2></$1>',
  );

  let inlinedImageBytes = 0;
  const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;

  const inlineImageAttr = (rawSrc: string): string | null => {
    const trimmed = rawSrc.trim();
    if (!trimmed || trimmed.startsWith('data:') || /^https?:\/\//i.test(trimmed)) {
      return null;
    }
    const relTarget = resolveRelativeToBase(chapterDir, trimmed.split('#')[0]);
    if (!relTarget) return null;
    const buf = accessor.readBuffer(relTarget);
    if (!buf || buf.length === 0) return null;
    if (inlinedImageBytes + buf.length > MAX_INLINE_IMAGE_BYTES) return null;
    inlinedImageBytes += buf.length;
    const ext = path.posix.extname(relTarget).toLowerCase();
    const mime = IMAGE_MIME_BY_EXT[ext] || 'image/jpeg';
    return `data:${mime};base64,${buf.toString('base64')}`;
  };

  // Inline <img src="...">
  html = html.replace(/<img\b([^>]*)>/gi, (full, attrStr: string) => {
    const attrs = parseXmlAttrs(attrStr);
    const src = attrs.src;
    if (!src) return full;
    const dataUri = inlineImageAttr(src);
    if (!dataUri) return full;
    return full.replace(/(\bsrc\s*=\s*)(?:"[^"]*"|'[^']*')/i, `$1"${dataUri}"`);
  });

  // Inline SVG <image xlink:href="..."> or <image href="...">
  html = html.replace(/<image\b([^>]*)>/gi, (full, attrStr: string) => {
    const attrs = parseXmlAttrs(attrStr);
    const src = attrs['xlink:href'] || attrs.href;
    if (!src) return full;
    const dataUri = inlineImageAttr(src);
    if (!dataUri) return full;
    return full
      .replace(/(\bxlink:href\s*=\s*)(?:"[^"]*"|'[^']*')/i, `$1"${dataUri}"`)
      .replace(/(\bhref\s*=\s*)(?:"[^"]*"|'[^']*')/i, `$1"${dataUri}"`);
  });

  // Rewrite <a href="..."> for smooth in-book chapter/anchor navigation or external link opening
  html = html.replace(/<a\b([^>]*)>/gi, (full, attrStr: string) => {
    const attrs = parseXmlAttrs(attrStr);
    const href = (attrs.href || '').trim();
    if (!href) return full;

    if (/^https?:\/\//i.test(href)) {
      const safeUrl = href.replace(/"/g, '&quot;');
      return `<a href="${safeUrl}" data-external-href="${safeUrl}">`;
    }

    if (href.startsWith('#')) {
      const anchor = href.slice(1).replace(/"/g, '&quot;');
      return `<a href="#${anchor}" data-book-spine="${spineIndex}" data-book-anchor="${anchor}">`;
    }

    const [relPart, anchorPart] = href.split('#');
    const resolved = resolveRelativeToBase(chapterDir, relPart);
    const targetSpine =
      parsed.spineIndexByPath.get(resolved) ??
      parsed.spineIndexByPath.get(resolved.toLowerCase()) ??
      -1;
    if (targetSpine >= 0) {
      const anchorAttr = anchorPart ? ` data-book-anchor="${anchorPart.replace(/"/g, '&quot;')}"` : '';
      return `<a href="#" data-book-spine="${targetSpine}"${anchorAttr}>`;
    }
    return full;
  });

  const plainText = stripTags(html);
  const chapterTitle = findChapterTitle(parsed, spineIndex, html);

  return {
    bookId: parsed.summary.id,
    spineIndex,
    totalSpine: parsed.spine.length,
    chapterTitle,
    html,
    plainTextLength: plainText.length,
  };
}

export function getChapterPlainText(parsed: ParsedEpub, spineIndex: number): {
  chapterTitle: string;
  text: string;
} | null {
  if (spineIndex < 0 || spineIndex >= parsed.spine.length) return null;
  const accessor = getAccessor(parsed.summary.format, parsed.summary.filePath);
  if (!accessor) return null;
  const rawXhtml = accessor.readText(parsed.spine[spineIndex].href);
  if (!rawXhtml) return null;
  const bodyMatch = rawXhtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const body = bodyMatch ? bodyMatch[1] : rawXhtml;
  const chapterTitle = findChapterTitle(parsed, spineIndex, body);

  // Preserve paragraph breaks for AI reading
  const text = decodeXmlEntities(
    body
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<\/(p|div|h[1-6]|li|blockquote|tr)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { chapterTitle, text };
}

export function searchInBook(
  parsed: ParsedEpub,
  query: string,
  maxResults = 40,
): BookSearchMatch[] {
  const q = query.trim();
  if (!q) return [];
  const lowerQ = q.toLowerCase();
  const accessor = getAccessor(parsed.summary.format, parsed.summary.filePath);
  if (!accessor) return [];

  const matches: BookSearchMatch[] = [];
  for (let i = 0; i < parsed.spine.length; i++) {
    const raw = accessor.readText(parsed.spine[i].href);
    if (!raw) continue;
    const plain = stripTags(raw);
    const lowerPlain = plain.toLowerCase();
    const firstIdx = lowerPlain.indexOf(lowerQ);
    if (firstIdx === -1) continue;

    let count = 0;
    let pos = firstIdx;
    while (pos !== -1) {
      count++;
      pos = lowerPlain.indexOf(lowerQ, pos + lowerQ.length);
    }

    const start = Math.max(0, firstIdx - 36);
    const end = Math.min(plain.length, firstIdx + q.length + 54);
    const snippet =
      (start > 0 ? '…' : '') + plain.slice(start, end).trim() + (end < plain.length ? '…' : '');

    matches.push({
      spineIndex: i,
      chapterTitle: findChapterTitle(parsed, i, raw),
      snippet,
      matchCount: count,
    });
    if (matches.length >= maxResults) break;
  }
  return matches;
}

export async function triggerIcloudDownload(placeholderPath: string): Promise<{ ok: boolean; message: string }> {
  // Convert .<Book>.epub.icloud -> <Book>.epub target path for brctl download
  const dir = path.dirname(placeholderPath);
  const base = path.basename(placeholderPath);
  const m = base.match(/^\.(.+)\.icloud$/i);
  const targetPath = m ? path.join(dir, m[1]) : placeholderPath;
  try {
    await execFileAsync('/usr/bin/brctl', ['download', targetPath], { timeout: 8000 });
    return {
      ok: true,
      message: '已通知 iCloud 开始下载该图书，稍后点击刷新即可阅读。',
    };
  } catch (err) {
    return {
      ok: false,
      message: `触发 iCloud 下载失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function openInAppleBooksApp(filePath: string): Promise<{ ok: boolean; message: string }> {
  try {
    await execFileAsync('/usr/bin/open', ['-a', 'Books', filePath], { timeout: 6000 });
    return { ok: true, message: '已在 macOS「图书 (Books)」中打开。' };
  } catch (err) {
    return {
      ok: false,
      message: `无法打开 Apple Books：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
