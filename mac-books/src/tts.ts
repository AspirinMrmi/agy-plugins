import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type TtsEngineModel =
  | 'gemini-3.8-flash-tts'
  | 'gemini-3.8-flash-lite-tts'
  | 'gemini-2.5-flash-preview-tts'
  | 'gemini-2.5-pro-preview-tts'
  | 'cloud-chirp3-hd';

export interface TtsPublicConfig {
  hasApiKey: boolean;
  apiKeySource: 'stored' | 'env' | 'none';
  maskedApiKey: string;
  model: string;
  voice: string;
  playbackRate: number;
  stylePrompt: string;
  cachedCount: number;
}

interface TtsStoredSecrets {
  apiKey?: string;
  model?: string;
  voice?: string;
  playbackRate?: number;
  stylePrompt?: string;
}

export interface SynthesizeResult {
  ok: boolean;
  audioDataUri?: string;
  mimeType?: string;
  usedModel?: string;
  fromCache?: boolean;
  durationEstSec?: number;
  error?: string;
}

const DEFAULT_MODEL: TtsEngineModel = 'gemini-3.8-flash-tts';
const DEFAULT_VOICE = 'Kore';
const MAX_CACHE_FILES = 120;

const GEMINI_FALLBACK_CHAIN: string[] = [
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
];

// Track temporary 429 cooldowns per model so subsequent paragraphs skip exhausted models immediately
const modelCooldownUntilMs = new Map<string, number>();

// Map Gemini voice names to Google Cloud Chirp3-HD voice suffixes when using cloud-chirp3-hd
const CLOUD_CHIRP_VOICE_MAP: Record<string, string> = {
  Kore: 'Kore',
  Aoede: 'Aoede',
  Leda: 'Leda',
  Zephyr: 'Zephyr',
  Charon: 'Charon',
  Puck: 'Puck',
  Orus: 'Orus',
  Fenrir: 'Fenrir',
};

function secretsFilePath(dataDir: string): string {
  return path.join(dataDir, 'tts_config.json');
}

function cacheDirPath(dataDir: string): string {
  return path.join(dataDir, 'tts_cache');
}

function readStoredConfig(dataDir: string): TtsStoredSecrets {
  try {
    const raw = fs.readFileSync(secretsFilePath(dataDir), 'utf-8');
    const parsed = JSON.parse(raw) as TtsStoredSecrets;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredConfig(dataDir: string, cfg: TtsStoredSecrets): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const filePath = secretsFilePath(dataDir);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore chmod errors on non-POSIX filesystems
  }
}

function resolveApiKey(stored: TtsStoredSecrets): { key: string; source: 'stored' | 'env' | 'none' } {
  const fromStore = (stored.apiKey || '').trim();
  if (fromStore) return { key: fromStore, source: 'stored' };
  const fromEnv = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  ).trim();
  if (fromEnv) return { key: fromEnv, source: 'env' };
  return { key: '', source: 'none' };
}

function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 4)}••••••${key.slice(-4)}`;
}

function countCacheFiles(dataDir: string): number {
  try {
    return fs.readdirSync(cacheDirPath(dataDir)).filter((f) => f.endsWith('.audio')).length;
  } catch {
    return 0;
  }
}

export function getResolvedGeminiApiKey(dataDir: string): string {
  const stored = readStoredConfig(dataDir);
  return resolveApiKey(stored).key;
}

export function getTtsPublicConfig(dataDir: string): TtsPublicConfig {
  const stored = readStoredConfig(dataDir);
  const { key, source } = resolveApiKey(stored);
  return {
    hasApiKey: Boolean(key),
    apiKeySource: source,
    maskedApiKey: maskKey(key),
    model: stored.model || DEFAULT_MODEL,
    voice: stored.voice || DEFAULT_VOICE,
    playbackRate:
      typeof stored.playbackRate === 'number' && stored.playbackRate >= 0.5 && stored.playbackRate <= 2.5
        ? stored.playbackRate
        : 1.0,
    stylePrompt: stored.stylePrompt || '',
    cachedCount: countCacheFiles(dataDir),
  };
}

export function saveTtsConfig(
  dataDir: string,
  patch: {
    apiKey?: string;
    clearApiKey?: boolean;
    model?: string;
    voice?: string;
    playbackRate?: number;
    stylePrompt?: string;
  },
): TtsPublicConfig {
  const prev = readStoredConfig(dataDir);
  const next: TtsStoredSecrets = { ...prev };

  if (patch.clearApiKey) {
    delete next.apiKey;
  } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    next.apiKey = patch.apiKey.trim();
  }

  if (typeof patch.model === 'string' && patch.model.trim()) {
    next.model = patch.model.trim();
  }
  if (typeof patch.voice === 'string' && patch.voice.trim()) {
    next.voice = patch.voice.trim();
  }
  if (typeof patch.playbackRate === 'number') {
    next.playbackRate = Math.min(2.5, Math.max(0.5, patch.playbackRate));
  }
  if (typeof patch.stylePrompt === 'string') {
    next.stylePrompt = patch.stylePrompt.trim().slice(0, 200);
  }

  writeStoredConfig(dataDir, next);
  return getTtsPublicConfig(dataDir);
}

export function clearTtsAudioCache(dataDir: string): { removed: number } {
  const dir = cacheDirPath(dataDir);
  let removed = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      try {
        fs.unlinkSync(path.join(dir, f));
        removed++;
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return { removed };
}

/**
 * Wrap raw 16-bit signed little-endian PCM bytes into a standard 44-byte RIFF/WAVE container.
 */
export function wrapPcm16LeToWav(pcmBuffer: Buffer, sampleRate = 24000, channels = 1): Buffer {
  // Check if buffer already begins with RIFF....WAVE
  if (
    pcmBuffer.length >= 12 &&
    pcmBuffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    pcmBuffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return pcmBuffer;
  }

  const bitsPerSample = 16;
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // Subchunk1Size for PCM
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (Linear PCM)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function parseSampleRateFromMime(mimeType: string): { sampleRate: number; channels: number } {
  const rateMatch = mimeType.match(/rate\s*=\s*(\d+)/i);
  const chanMatch = mimeType.match(/channels\s*=\s*(\d+)/i);
  return {
    sampleRate: rateMatch ? Number.parseInt(rateMatch[1], 10) || 24000 : 24000,
    channels: chanMatch ? Number.parseInt(chanMatch[1], 10) || 1 : 1,
  };
}

function detectDominantLangCode(text: string): string {
  const cjkMatches = text.match(/[\u4e00-\u9fff]/g);
  const cjkRatio = (cjkMatches?.length ?? 0) / Math.max(1, text.length);
  if (cjkRatio > 0.12) return 'cmn-CN';
  return 'en-US';
}

function pruneCacheIfNeeded(dir: string): void {
  try {
    const entries = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.audio'))
      .map((f) => {
        const full = path.join(dir, f);
        const st = fs.statSync(full);
        return { base: f.slice(0, -'.audio'.length), mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    if (entries.length <= MAX_CACHE_FILES) return;
    for (const old of entries.slice(MAX_CACHE_FILES)) {
      try {
        fs.unlinkSync(path.join(dir, `${old.base}.audio`));
        fs.unlinkSync(path.join(dir, `${old.base}.meta.json`));
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

/**
 * Compress a WAV buffer to compact 64kbps AAC (.m4a, audio/mp4) using macOS native afconvert
 * so MCP tool responses stay ~100KB (well below the 1 MiB MCP App payload limit).
 * Gracefully falls back to WAV if afconvert fails.
 */
async function compressWavToM4aIfAvailable(wavBuffer: Buffer): Promise<{ buffer: Buffer; mimeType: string }> {
  const id = `${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const tmpWav = path.join(os.tmpdir(), `mb_tts_${id}.wav`);
  const tmpM4a = path.join(os.tmpdir(), `mb_tts_${id}.m4a`);
  try {
    fs.writeFileSync(tmpWav, wavBuffer);
    await execFileAsync('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '64000', tmpWav, tmpM4a], {
      timeout: 8000,
    });
    const m4aBuf = fs.readFileSync(tmpM4a);
    if (m4aBuf.length > 0) {
      return { buffer: m4aBuf, mimeType: 'audio/mp4' };
    }
  } catch {
    // Fallback to uncompressed WAV
  } finally {
    try { fs.unlinkSync(tmpWav); } catch {}
    try { fs.unlinkSync(tmpM4a); } catch {}
  }
  return { buffer: wavBuffer, mimeType: 'audio/wav' };
}

async function callGeminiTtsApi(params: {
  apiKey: string;
  model: string;
  voice: string;
  text: string;
  stylePrompt: string;
}): Promise<{ buffer: Buffer; mimeType: string }> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent`;
  const promptText = params.stylePrompt
    ? `Say in the following style (${params.stylePrompt}):\n${params.text}`
    : params.text;

  const body = {
    contents: [
      {
        parts: [{ text: promptText }],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: params.voice,
          },
        },
      },
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      // non-json error
    }

    if (!res.ok) {
      const errObj = json.error as { message?: string; details?: Array<Record<string, unknown>> } | undefined;
      const apiErr = errObj?.message || rawText.slice(0, 240) || `HTTP ${res.status}`;
      if (res.status === 429) {
        // Parse retryDelay if provided (e.g. "19875s" or "42s"), capped between 60s and 2h
        let cooldownMs = 5 * 60 * 1000;
        const retryInfo = errObj?.details?.find((d) => String(d['@type'] || '').includes('RetryInfo'));
        const delayStr = String(retryInfo?.retryDelay || '');
        const secMatch = delayStr.match(/^(\d+(?:\.\d+)?)s$/);
        if (secMatch) {
          cooldownMs = Math.min(2 * 3600 * 1000, Math.max(30 * 1000, Number.parseFloat(secMatch[1]) * 1000));
        }
        modelCooldownUntilMs.set(params.model, Date.now() + cooldownMs);
      }
      const err = new Error(`Gemini TTS 请求失败 (${res.status}): ${apiErr}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }

    const candidates = json.candidates as
      | Array<{
          content?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
          finishReason?: string;
        }>
      | undefined;

    const inlineData = candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    if (!inlineData?.data) {
      const reason = candidates?.[0]?.finishReason || '未返回音频数据';
      throw new Error(`Gemini TTS 未返回有效音频 (${reason})`);
    }

    const rawBytes = Buffer.from(inlineData.data, 'base64');
    const rawMime = (inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000').toLowerCase();

    if (rawMime.includes('mpeg') || rawMime.includes('mp3')) {
      return { buffer: rawBytes, mimeType: 'audio/mpeg' };
    }
    if (rawMime.includes('ogg')) {
      return { buffer: rawBytes, mimeType: 'audio/ogg' };
    }

    let wavBuffer: Buffer;
    if (
      rawMime.includes('wav') &&
      rawBytes.length >= 12 &&
      rawBytes.subarray(0, 4).toString('ascii') === 'RIFF'
    ) {
      wavBuffer = rawBytes;
    } else {
      const { sampleRate, channels } = parseSampleRateFromMime(rawMime);
      wavBuffer = wrapPcm16LeToWav(rawBytes, sampleRate, channels);
    }

    return await compressWavToM4aIfAvailable(wavBuffer);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('语音合成请求超时，请检查网络或尝试切换 Flash TTS 模型');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function callCloudChirpTtsApi(params: {
  apiKey: string;
  voice: string;
  text: string;
}): Promise<{ buffer: Buffer; mimeType: string }> {
  const endpoint = `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(params.apiKey)}`;
  const langCode = detectDominantLangCode(params.text);
  const speaker = CLOUD_CHIRP_VOICE_MAP[params.voice] || 'Kore';
  const voiceName = `${langCode}-Chirp3-HD-${speaker}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: { text: params.text },
        voice: {
          languageCode: langCode,
          name: voiceName,
        },
        audioConfig: {
          audioEncoding: 'MP3',
        },
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      // ignore
    }

    if (!res.ok) {
      const apiErr =
        (json.error as { message?: string } | undefined)?.message ||
        rawText.slice(0, 240) ||
        `HTTP ${res.status}`;
      throw new Error(`Google Cloud TTS 请求失败 (${res.status}): ${apiErr}`);
    }

    const audioContent = json.audioContent as string | undefined;
    if (!audioContent) {
      throw new Error('Google Cloud TTS 未返回音频内容');
    }

    return {
      buffer: Buffer.from(audioContent, 'base64'),
      mimeType: 'audio/mpeg',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeSpeechSegment(
  dataDir: string,
  req: {
    text: string;
    model?: string;
    voice?: string;
    stylePrompt?: string;
  },
): Promise<SynthesizeResult> {
  const cleanText = req.text.replace(/\s+/g, ' ').trim();
  if (!cleanText) {
    return { ok: false, error: '朗读段落为空' };
  }

  const stored = readStoredConfig(dataDir);
  const { key: apiKey } = resolveApiKey(stored);
  if (!apiKey) {
    return {
      ok: false,
      error: '尚未配置 Google AI / Gemini API Key，请先在听书面板的设置中填入 API Key。',
    };
  }

  const preferredModel = (req.model || stored.model || DEFAULT_MODEL).trim();
  const voice = (req.voice || stored.voice || DEFAULT_VOICE).trim();
  const stylePrompt = (req.stylePrompt ?? stored.stylePrompt ?? '').trim();
  const dir = cacheDirPath(dataDir);

  const makeCachePaths = (m: string) => {
    const key = crypto
      .createHash('sha256')
      .update(JSON.stringify({ v: 2, model: m, voice, stylePrompt, text: cleanText }))
      .digest('hex')
      .slice(0, 24);
    return {
      audioFile: path.join(dir, `${key}.audio`),
      metaFile: path.join(dir, `${key}.meta.json`),
    };
  };

  // Build candidate model list: preferred model first (if not on 429 cooldown), then fallback Gemini TTS models
  const candidateModels: string[] =
    preferredModel === 'cloud-chirp3-hd'
      ? ['cloud-chirp3-hd']
      : [
          preferredModel,
          ...GEMINI_FALLBACK_CHAIN.filter((m) => m !== preferredModel),
        ];

  // 1. Check disk cache across candidate models first (even if a model is on 429 cooldown, cached audio is free!)
  for (const m of candidateModels) {
    const { audioFile, metaFile } = makeCachePaths(m);
    if (fs.existsSync(audioFile) && fs.existsSync(metaFile)) {
      try {
        const buf = fs.readFileSync(audioFile);
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf-8')) as { mimeType?: string };
        const mimeType = meta.mimeType || 'audio/mp4';
        const now = new Date();
        fs.utimesSync(audioFile, now, now);
        return {
          ok: true,
          mimeType,
          usedModel: m,
          audioDataUri: `data:${mimeType};base64,${buf.toString('base64')}`,
          fromCache: true,
        };
      } catch {
        // ignore broken cache entry
      }
    }
  }

  // 2. Filter out models currently in active 429 cooldown (keep last resort if all are in cooldown)
  const nowMs = Date.now();
  const activeCandidates = candidateModels.filter(
    (m) => (modelCooldownUntilMs.get(m) ?? 0) <= nowMs,
  );
  const modelsToTry = activeCandidates.length > 0 ? activeCandidates : [preferredModel];

  let lastError = '语音合成失败';
  for (const m of modelsToTry) {
    try {
      const synthesized =
        m === 'cloud-chirp3-hd'
          ? await callCloudChirpTtsApi({ apiKey, voice, text: cleanText })
          : await callGeminiTtsApi({ apiKey, model: m, voice, text: cleanText, stylePrompt });

      const { audioFile, metaFile } = makeCachePaths(m);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(audioFile, synthesized.buffer);
      fs.writeFileSync(metaFile, JSON.stringify({ mimeType: synthesized.mimeType }), 'utf-8');
      pruneCacheIfNeeded(dir);

      return {
        ok: true,
        mimeType: synthesized.mimeType,
        usedModel: m,
        audioDataUri: `data:${synthesized.mimeType};base64,${synthesized.buffer.toString('base64')}`,
        fromCache: false,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      const status = (err as { status?: number } | undefined)?.status;
      // Fail over to next model on 429 (quota/rate limit) or 404/503 (preview unavailability)
      if (status === 429 || status === 404 || status === 503) {
        continue;
      }
      break;
    }
  }

  return {
    ok: false,
    error: lastError,
  };
}
