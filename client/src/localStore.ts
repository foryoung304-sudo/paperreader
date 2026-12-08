import type {
  AnalyticsData,
  AnnotatedPageSummary,
  AppSettings,
  ChatMessage,
  Followup,
  GuideSection,
  InkStroke,
  LibrarySynthesis,
  MatrixRow,
  PageTranslation,
  PaperDetail,
  PaperGuide,
  PaperMeta,
  PaperNotes,
  PaperOverview,
  PaperRelation,
  PaperSummary,
  SentenceExplanation,
  TermEntry,
  VocabEntry,
  WordEntry,
} from "./api";
import { heuristicBuildRelations, heuristicExtractPaper } from "./paperAnalyzer";
import {
  classifyDomainTerm,
  extractPaperSections,
  findSectionForPage,
  type PageBottleneckCell,
  type PaperBottleneckReport,
  type ReadingInsightsData,
  type SectionBottleneck,
  type StuckTermItem,
  type UnlockedTermItem,
  type WrappedPeriodStats,
} from "./readingInsights";

const DB_NAME = "paper-reader-studio-v1";
const DB_VERSION = 1;
const SETTINGS_KEY = "paper_reader_settings_v1";

interface StoredPaperRecord {
  id: number;
  title: string;
  fileName: string;
  pageCount: number;
  sentenceCount: number;
  lastPage: number;
  pages: string[][][];
  overview: PaperOverview | null;
  guide: PaperGuide | null;
  guideProgress: { chunkSize: number; totalChunks: number } | null;
  hasPdf: boolean;
  createdAt: string;
}

interface ActivityRecord {
  day: string;
  kind: "word" | "sentence" | "chat" | "page" | "focus" | "dwell";
  value: number;
  paperId?: number;
  page?: number;
  word?: string;
  hour?: number;
  ts?: number;
}

interface ExplanationRecord {
  key: string; // `${paperId}::${hash}`
  paperId: number;
  sentenceHash: string;
  sentence: string;
  explanation: SentenceExplanation;
}

interface FollowupRecord extends Followup {
  key: string; // `${paperId}::${hash}`
}

interface StoreSnapshot {
  nextId: number;
  papers: StoredPaperRecord[];
  notes: Record<number, PaperNotes>;
  paperMetas: Record<number, PaperMeta>;
  librarySynthesis: LibrarySynthesis | null;
  annotations: Record<string, InkStroke[]>; // `${paperId}:${page}`
  vocab: VocabEntry[];
  wordLookups: Record<string, WordEntry>; // `${word.toLowerCase()}::${hash}`
  termLookups: Record<string, TermEntry>; // `${term.toLowerCase()}::${hash}`
  explanations: Record<string, ExplanationRecord>;
  followups: Record<string, FollowupRecord[]>;
  chats: Record<number, ChatMessage[]>;
  guideParts: Record<string, GuideSection[]>; // `${paperId}:${chunkIndex}`
  pageTranslations: Record<string, PageTranslation>; // `${paperId}:${page}`
  activity: ActivityRecord[];
}

const DEFAULT_SETTINGS: AppSettings = {
  provider: "deepseek",
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: "",
  model: "deepseek-chat",
  sparringMode: true,
  theme: "paper",
  configured: false,
};

function defaultSnapshot(): StoreSnapshot {
  return {
    nextId: 1,
    papers: [],
    notes: {},
    paperMetas: {},
    librarySynthesis: null,
    annotations: {},
    vocab: [],
    wordLookups: {},
    termLookups: {},
    explanations: {},
    followups: {},
    chats: {},
    guideParts: {},
    pageTranslations: {},
    activity: [],
  };
}

let dbPromise: Promise<IDBDatabase> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function resetDbConnection() {
  dbPromise = null;
}

function isRetryableIdbError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /InvalidStateError|TransactionInactiveError|AbortError|UnknownError|closing|closed|transaction/i.test(msg);
}

async function withIdbRetry<T>(fn: () => Promise<T>, retries = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries && isRetryableIdbError(err)) {
        resetDbConnection();
        await new Promise((r) => setTimeout(r, 80 * Math.pow(2, attempt)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("state")) db.createObjectStore("state");
      if (!db.objectStoreNames.contains("pdfs")) db.createObjectStore("pdfs");
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => resetDbConnection();
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
        resetDbConnection();
      };
      resolve(db);
    };
    req.onerror = () => {
      resetDbConnection();
      reject(req.error ?? new Error("IndexedDB open failed"));
    };
    req.onblocked = () => {
      resetDbConnection();
      reject(new Error("IndexedDB open blocked"));
    };
  });
  return dbPromise;
}

async function idbGet<T>(storeName: "state" | "pdfs", key: IDBValidKey): Promise<T | undefined> {
  return withIdbRetry(async () => {
    const db = await openDb();
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB get aborted"));
    });
  });
}

async function idbPut(storeName: "state" | "pdfs", key: IDBValidKey, value: unknown): Promise<void> {
  return withIdbRetry(async () => {
    const db = await openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB put aborted"));
    });
  });
}

async function idbDelete(storeName: "state" | "pdfs", key: IDBValidKey): Promise<void> {
  return withIdbRetry(async () => {
    const db = await openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB delete aborted"));
    });
  });
}

let cachedSnap: StoreSnapshot | null = null;

async function readSnapshot(): Promise<StoreSnapshot> {
  if (cachedSnap) return cachedSnap;
  const saved = await idbGet<StoreSnapshot>("state", "snapshot");
  cachedSnap = saved ? { ...defaultSnapshot(), ...saved } : defaultSnapshot();
  return cachedSnap;
}

async function writeSnapshot(snap: StoreSnapshot): Promise<void> {
  cachedSnap = snap;
  const next = writeQueue.then(() => idbPut("state", "snapshot", snap));
  writeQueue = next.catch(() => {});
  await next;
}

export function hashText(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function todayKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function loadLocalPdfBuffer(paperId: number): Promise<ArrayBuffer | null> {
  const buf = await idbGet<ArrayBuffer>("pdfs", paperId);
  return buf ?? null;
}

export function loadLocalSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const merged: AppSettings = { ...DEFAULT_SETTINGS, ...parsed };
    merged.configured = isLocalAIConfigured(merged);
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function isLocalAIConfigured(s: AppSettings): boolean {
  if (!s.baseUrl?.trim()) return false;
  if (s.provider === "ollama" || s.baseUrl.includes("11434") || s.baseUrl.includes("127.0.0.1") || s.baseUrl.includes("localhost")) {
    return true;
  }
  return s.apiKey.trim().length > 0;
}

export function saveLocalSettings(patch: Partial<AppSettings>): AppSettings {
  const cur = loadLocalSettings();
  const next: AppSettings = {
    ...cur,
    ...patch,
    apiKey: patch.apiKey !== undefined ? patch.apiKey : cur.apiKey,
  };
  next.configured = isLocalAIConfigured(next);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

function ensureMeta(p: StoredPaperRecord, metas: Record<number, PaperMeta>): PaperMeta {
  const hit = metas[p.id];
  if (hit) return hit;
  return heuristicExtractPaper({ id: p.id, title: p.title, pageCount: p.pageCount, pages: p.pages });
}

function toSummary(
  p: StoredPaperRecord,
  notesMap: Record<number, PaperNotes>,
  metasMap: Record<number, PaperMeta>,
): PaperSummary {
  const n = notesMap[p.id];
  const m = ensureMeta(p, metasMap);
  const hasNotes = Boolean(
    n &&
      (n.problem.trim() ||
        n.method.trim() ||
        n.metrics.trim() ||
        n.limitations.trim() ||
        (n.freeNotes?.length ?? 0) > 0),
  );
  return {
    id: p.id,
    title: p.title,
    fileName: p.fileName,
    pageCount: p.pageCount,
    sentenceCount: p.sentenceCount,
    lastPage: p.lastPage,
    hasOverview: Boolean(p.overview),
    hasGuide: Boolean(p.guide),
    hasPdf: p.hasPdf,
    hasNotes,
    symbolCount: n?.symbols?.length ?? 0,
    tags: n?.tags ?? [],
    direction: m.direction,
    depthLevel: m.depthLevel,
    depthScore: m.depthScore,
    venueYear: m.venueYear,
    readStatus: m.readStatus,
    createdAt: p.createdAt,
  };
}

export async function logLocalActivity(
  kind: ActivityRecord["kind"],
  value = 1,
  extra?: { paperId?: number; page?: number; word?: string },
): Promise<void> {
  const snap = await readSnapshot();
  const now = new Date();
  snap.activity.push({
    day: todayKey(now),
    kind,
    value,
    paperId: extra?.paperId,
    page: extra?.page,
    word: extra?.word,
    hour: now.getHours(),
    ts: now.getTime(),
  });
  if (snap.activity.length > 8000) snap.activity.splice(0, snap.activity.length - 8000);
  await writeSnapshot(snap);
}

export const localStore = {
  async listPapers(): Promise<{ papers: PaperSummary[] }> {
    const snap = await readSnapshot();
    const papers = [...snap.papers]
      .sort((a, b) => b.id - a.id)
      .map((p) => toSummary(p, snap.notes, snap.paperMetas));
    return { papers };
  },

  async getPaper(id: number): Promise<{ paper: PaperDetail }> {
    const snap = await readSnapshot();
    const p = snap.papers.find((x) => x.id === id);
    if (!p) throw new Error("论文不存在");
    return {
      paper: {
        ...toSummary(p, snap.notes, snap.paperMetas),
        pages: p.pages,
        overview: p.overview,
        guide: p.guide,
        guideProgress: p.guideProgress,
      },
    };
  },

  async importPaper(payload: {
    title: string;
    fileName: string;
    pageCount: number;
    pages: string[][][];
    pdfBase64?: string;
  }): Promise<{ id: number; duplicate?: boolean }> {
    const snap = await readSnapshot();
    const normTitle = payload.title.trim().toLowerCase().replace(/\s+/g, " ");
    const normFile = payload.fileName.trim().toLowerCase();
    const firstPageSig = hashText(
      (payload.pages[0] ?? [])
        .slice(0, 3)
        .map((p) => p.join(" "))
        .join(" ")
        .slice(0, 240),
    );
    const existing = snap.papers.find((p) => {
      if (p.pageCount !== payload.pageCount) return false;
      const pTitle = p.title.trim().toLowerCase().replace(/\s+/g, " ");
      const pFile = p.fileName.trim().toLowerCase();
      if (pTitle === normTitle || (normFile && pFile === normFile)) return true;
      const pSig = hashText(
        (p.pages[0] ?? [])
          .slice(0, 3)
          .map((para) => para.join(" "))
          .join(" ")
          .slice(0, 240),
      );
      return firstPageSig.length > 0 && pSig === firstPageSig;
    });
    if (existing) {
      // If paper metadata/notes/ink were restored from JSON backup (hasPdf: false),
      // re-attach the dropped PDF binary to the existing paper ID so all strokes & notes reappear!
      if (!existing.hasPdf && payload.pdfBase64) {
        const buf = base64ToArrayBuffer(payload.pdfBase64);
        await idbPut("pdfs", existing.id, buf);
        existing.hasPdf = true;
        await writeSnapshot(snap);
      }
      return { id: existing.id, duplicate: true };
    }

    const id = snap.nextId++;
    const sentenceCount = payload.pages.reduce(
      (n, page) => n + page.reduce((m, para) => m + para.length, 0),
      0,
    );
    let hasPdf = false;
    if (payload.pdfBase64) {
      const buf = base64ToArrayBuffer(payload.pdfBase64);
      await idbPut("pdfs", id, buf);
      hasPdf = true;
    }
    const record: StoredPaperRecord = {
      id,
      title: payload.title,
      fileName: payload.fileName,
      pageCount: payload.pageCount,
      sentenceCount,
      lastPage: 0,
      pages: payload.pages,
      overview: null,
      guide: null,
      guideProgress: null,
      hasPdf,
      createdAt: new Date().toISOString(),
    };
    snap.papers.push(record);
    snap.paperMetas[id] = heuristicExtractPaper({
      id,
      title: record.title,
      pageCount: record.pageCount,
      pages: record.pages,
    });
    if (snap.librarySynthesis) {
      const d = snap.paperMetas[id]!.direction;
      if (d && !snap.librarySynthesis.directions.includes(d)) {
        snap.librarySynthesis.directions.push(d);
      }
    }
    await writeSnapshot(snap);
    return { id, duplicate: false };
  },

  async deletePaper(id: number): Promise<{ ok: boolean }> {
    const snap = await readSnapshot();
    snap.papers = snap.papers.filter((p) => p.id !== id);
    delete snap.notes[id];
    delete snap.paperMetas[id];
    delete snap.chats[id];
    if (snap.librarySynthesis) {
      snap.librarySynthesis.relations = snap.librarySynthesis.relations.filter(
        (r) => r.fromId !== id && r.toId !== id,
      );
    }
    for (const k of Object.keys(snap.annotations)) {
      if (k.startsWith(`${id}:`)) delete snap.annotations[k];
    }
    for (const k of Object.keys(snap.guideParts)) {
      if (k.startsWith(`${id}:`)) delete snap.guideParts[k];
    }
    for (const k of Object.keys(snap.pageTranslations ?? {})) {
      if (k.startsWith(`${id}:`)) delete snap.pageTranslations[k];
    }
    await idbDelete("pdfs", id).catch(() => {});
    await writeSnapshot(snap);
    return { ok: true };
  },

  async updateProgress(id: number, lastPage: number): Promise<{ ok: boolean }> {
    const snap = await readSnapshot();
    const p = snap.papers.find((x) => x.id === id);
    if (p) {
      p.lastPage = lastPage;
      const now = new Date();
      snap.activity.push({
        day: todayKey(now),
        kind: "page",
        value: 1,
        paperId: id,
        page: lastPage,
        hour: now.getHours(),
        ts: now.getTime(),
      });
      await writeSnapshot(snap);
    }
    return { ok: true };
  },

  async getPaperNotes(id: number): Promise<{ notes: PaperNotes }> {
    const snap = await readSnapshot();
    const n = snap.notes[id];
    return {
      notes: n ?? {
        paperId: id,
        problem: "",
        method: "",
        metrics: "",
        limitations: "",
        symbols: [],
        tags: [],
        freeNotes: [],
        updatedAt: Date.now(),
      },
    };
  },

  async savePaperNotes(id: number, notes: Omit<PaperNotes, "paperId" | "updatedAt">): Promise<{ notes: PaperNotes }> {
    const snap = await readSnapshot();
    const next: PaperNotes = { ...notes, paperId: id, updatedAt: Date.now() };
    snap.notes[id] = next;
    await writeSnapshot(snap);
    return { notes: next };
  },

  async getAnnotations(paperId: number, page: number): Promise<{ strokes: InkStroke[] }> {
    const snap = await readSnapshot();
    return { strokes: snap.annotations[`${paperId}:${page}`] ?? [] };
  },

  async saveAnnotations(paperId: number, page: number, strokes: InkStroke[]): Promise<{ ok: boolean }> {
    const snap = await readSnapshot();
    const key = `${paperId}:${page}`;
    if (strokes.length === 0) {
      delete snap.annotations[key];
    } else {
      snap.annotations[key] = strokes;
    }
    await writeSnapshot(snap);
    return { ok: true };
  },

  async listAnnotatedPages(paperId: number): Promise<{ pages: AnnotatedPageSummary[] }> {
    const snap = await readSnapshot();
    const prefix = `${paperId}:`;
    const pages: AnnotatedPageSummary[] = [];
    for (const [k, strokes] of Object.entries(snap.annotations ?? {})) {
      if (!k.startsWith(prefix) || !Array.isArray(strokes) || strokes.length === 0) continue;
      const page = Number(k.slice(prefix.length));
      if (Number.isInteger(page) && page >= 0) {
        pages.push({ page, count: strokes.length });
      }
    }
    pages.sort((a, b) => a.page - b.page);
    return { pages };
  },

  async getPageTranslation(
    paperId: number,
    page: number,
    scope?: string,
  ): Promise<{ translation: PageTranslation | null }> {
    const snap = await readSnapshot();
    const key = scope ? `${paperId}:${scope}:${page}` : `${paperId}:${page}`;
    const hit = snap.pageTranslations?.[key] ?? null;
    return { translation: hit };
  },

  async savePageTranslation(
    paperId: number,
    translation: PageTranslation,
    scope?: string,
  ): Promise<{ ok: boolean }> {
    const snap = await readSnapshot();
    if (!snap.pageTranslations) snap.pageTranslations = {};
    const key = scope ? `${paperId}:${scope}:${translation.page}` : `${paperId}:${translation.page}`;
    snap.pageTranslations[key] = translation;
    await writeSnapshot(snap);
    return { ok: true };
  },

  async listVocab(status: "all" | "learning" | "known" = "all"): Promise<{ entries: VocabEntry[] }> {
    const snap = await readSnapshot();
    const list = status === "all" ? snap.vocab : snap.vocab.filter((v) => v.status === status);
    return { entries: [...list].sort((a, b) => b.id - a.id) };
  },

  async saveVocab(payload: {
    entry: WordEntry;
    sentence: string;
    paperId?: number;
    paperTitle: string;
    kind?: "word" | "term";
    termMeta?: TermEntry;
  }): Promise<{ id: number; alreadySaved: boolean }> {
    const snap = await readSnapshot();
    const existing = snap.vocab.find((v) => v.word.toLowerCase() === payload.entry.word.toLowerCase());
    if (existing) {
      if (payload.kind === "term" && payload.termMeta && !existing.termMeta) {
        existing.kind = "term";
        existing.termMeta = payload.termMeta;
        await writeSnapshot(snap);
      }
      return { id: existing.id, alreadySaved: true };
    }
    const id = snap.nextId++;
    snap.vocab.push({
      ...payload.entry,
      id,
      sentence: payload.sentence,
      paperId: payload.paperId ?? null,
      paperTitle: payload.paperTitle,
      status: "learning",
      kind: payload.kind ?? (payload.termMeta ? "term" : "word"),
      termMeta: payload.termMeta,
      createdAt: new Date().toISOString(),
    });
    await writeSnapshot(snap);
    return { id, alreadySaved: false };
  },

  async setVocabStatus(id: number, status: "learning" | "known"): Promise<{ ok: boolean }> {
    const snap = await readSnapshot();
    const v = snap.vocab.find((x) => x.id === id);
    if (v) {
      v.status = status;
      await writeSnapshot(snap);
    }
    return { ok: true };
  },

  async deleteVocab(id: number): Promise<{ ok: boolean }> {
    const snap = await readSnapshot();
    snap.vocab = snap.vocab.filter((x) => x.id !== id);
    await writeSnapshot(snap);
    return { ok: true };
  },

  async getCachedWord(word: string, sentence: string): Promise<WordEntry | null> {
    const snap = await readSnapshot();
    const key = `${word.toLowerCase()}::${hashText(sentence)}`;
    return snap.wordLookups[key] ?? null;
  },

  async setCachedWord(
    word: string,
    sentence: string,
    entry: WordEntry,
    ctx?: { paperId?: number; page?: number },
  ): Promise<void> {
    const snap = await readSnapshot();
    const key = `${word.toLowerCase()}::${hashText(sentence)}`;
    snap.wordLookups[key] = entry;
    const now = new Date();
    snap.activity.push({
      day: todayKey(now),
      kind: "word",
      value: 1,
      paperId: ctx?.paperId,
      page: ctx?.page,
      word: (entry.word || word).toLowerCase(),
      hour: now.getHours(),
      ts: now.getTime(),
    });
    await writeSnapshot(snap);
  },

  async getCachedTerm(term: string, sentence: string): Promise<TermEntry | null> {
    const snap = await readSnapshot();
    const map = snap.termLookups ?? {};
    const key = `${term.trim().toLowerCase()}::${hashText(sentence)}`;
    return map[key] ?? null;
  },

  async setCachedTerm(
    term: string,
    sentence: string,
    entry: TermEntry,
    ctx?: { paperId?: number; page?: number },
  ): Promise<void> {
    const snap = await readSnapshot();
    if (!snap.termLookups) snap.termLookups = {};
    const key = `${term.trim().toLowerCase()}::${hashText(sentence)}`;
    snap.termLookups[key] = entry;
    const now = new Date();
    snap.activity.push({
      day: todayKey(now),
      kind: "word",
      value: 1,
      paperId: ctx?.paperId,
      page: ctx?.page,
      word: (entry.term || term).toLowerCase(),
      hour: now.getHours(),
      ts: now.getTime(),
    });
    await writeSnapshot(snap);
  },

  async logWordLookup(word: string, ctx?: { paperId?: number; page?: number }): Promise<void> {
    const snap = await readSnapshot();
    const now = new Date();
    snap.activity.push({
      day: todayKey(now),
      kind: "word",
      value: 1,
      paperId: ctx?.paperId,
      page: ctx?.page,
      word: word.toLowerCase(),
      hour: now.getHours(),
      ts: now.getTime(),
    });
    await writeSnapshot(snap);
  },

  async logPageVisit(paperId: number, page: number): Promise<void> {
    const snap = await readSnapshot();
    const now = new Date();
    const day = todayKey(now);
    const alreadyLogged = snap.activity.some(
      (a) => a.day === day && a.kind === "page" && a.paperId === paperId && a.page === page,
    );
    if (!alreadyLogged) {
      snap.activity.push({
        day,
        kind: "page",
        value: 1,
        paperId,
        page,
        hour: now.getHours(),
        ts: now.getTime(),
      });
      await writeSnapshot(snap);
    }
  },

  async logDwell(paperId: number, page: number, seconds: number): Promise<void> {
    if (seconds <= 0) return;
    const snap = await readSnapshot();
    const now = new Date();
    snap.activity.push({
      day: todayKey(now),
      kind: "dwell",
      value: seconds,
      paperId,
      page,
      hour: now.getHours(),
      ts: now.getTime(),
    });
    await writeSnapshot(snap);
  },

  async getCachedExplanation(paperId: number, sentence: string): Promise<{
    explanation: SentenceExplanation;
    followups: Followup[];
    sentenceHash: string;
  } | null> {
    const snap = await readSnapshot();
    const sentenceHash = hashText(sentence);
    const key = `${paperId}::${sentenceHash}`;
    const hit = snap.explanations[key];
    if (!hit) return null;
    return {
      explanation: hit.explanation,
      followups: snap.followups[key] ?? [],
      sentenceHash,
    };
  },

  async setCachedExplanation(
    paperId: number,
    sentence: string,
    explanation: SentenceExplanation,
    page?: number,
  ): Promise<string> {
    const snap = await readSnapshot();
    const sentenceHash = hashText(sentence);
    const key = `${paperId}::${sentenceHash}`;
    snap.explanations[key] = { key, paperId, sentenceHash, sentence, explanation };
    const now = new Date();
    snap.activity.push({
      day: todayKey(now),
      kind: "sentence",
      value: 1,
      paperId,
      page,
      hour: now.getHours(),
      ts: now.getTime(),
    });
    await writeSnapshot(snap);
    return sentenceHash;
  },

  async addFollowup(
    paperId: number,
    sentence: string,
    question: string,
    answer: string,
    page?: number,
  ): Promise<Followup> {
    const snap = await readSnapshot();
    const key = `${paperId}::${hashText(sentence)}`;
    const now = new Date();
    const item: FollowupRecord = {
      id: snap.nextId++,
      key,
      question,
      answer,
      created_at: now.getTime(),
    };
    snap.followups[key] = [...(snap.followups[key] ?? []), item];
    snap.activity.push({
      day: todayKey(now),
      kind: "chat",
      value: 1,
      paperId,
      page,
      hour: now.getHours(),
      ts: now.getTime(),
    });
    await writeSnapshot(snap);
    return item;
  },

  async listPaperChat(paperId: number): Promise<{ messages: ChatMessage[] }> {
    const snap = await readSnapshot();
    return { messages: snap.chats[paperId] ?? [] };
  },

  async appendPaperChat(
    paperId: number,
    msg: Omit<ChatMessage, "id" | "created_at">,
  ): Promise<ChatMessage> {
    const snap = await readSnapshot();
    const now = new Date();
    const created: ChatMessage = {
      ...msg,
      id: snap.nextId++,
      created_at: now.getTime(),
    };
    snap.chats[paperId] = [...(snap.chats[paperId] ?? []), created];
    snap.activity.push({
      day: todayKey(now),
      kind: "chat",
      value: 1,
      paperId,
      page: msg.page,
      hour: now.getHours(),
      ts: now.getTime(),
    });
    await writeSnapshot(snap);
    return created;
  },

  async saveOverview(paperId: number, overview: PaperOverview): Promise<void> {
    const snap = await readSnapshot();
    const p = snap.papers.find((x) => x.id === paperId);
    if (p) {
      p.overview = overview;
      await writeSnapshot(snap);
    }
  },

  async startGuide(paperId: number, force: boolean): Promise<{ state: "ready" | "generating"; done: number; total: number }> {
    const snap = await readSnapshot();
    const p = snap.papers.find((x) => x.id === paperId);
    if (!p) throw new Error("论文不存在");
    if (p.guide && !force) {
      return { state: "ready", done: 1, total: 1 };
    }
    if (force) {
      p.guide = null;
      for (const k of Object.keys(snap.guideParts)) {
        if (k.startsWith(`${paperId}:`)) delete snap.guideParts[k];
      }
    }
    const flatCount = p.pages.reduce((sum, page) => sum + page.length, 0);
    const chunkSize = 8;
    const totalChunks = Math.max(1, Math.ceil(flatCount / chunkSize));
    p.guideProgress = { chunkSize, totalChunks };
    await writeSnapshot(snap);
    const done = Object.keys(snap.guideParts).filter((k) => k.startsWith(`${paperId}:`)).length;
    return { state: done >= totalChunks ? "ready" : "generating", done, total: totalChunks };
  },

  async saveGuidePart(
    paperId: number,
    chunkIndex: number,
    sections: GuideSection[],
  ): Promise<{ state: "ready" | "generating"; done: number; total: number }> {
    const snap = await readSnapshot();
    const p = snap.papers.find((x) => x.id === paperId);
    if (!p) throw new Error("论文不存在");
    snap.guideParts[`${paperId}:${chunkIndex}`] = sections;
    const total = p.guideProgress?.totalChunks ?? 1;
    let done = 0;
    const merged: GuideSection[] = [];
    for (let i = 0; i < total; i++) {
      const part = snap.guideParts[`${paperId}:${i}`];
      if (part) {
        done++;
        merged.push(...part);
      }
    }
    if (done >= total) {
      p.guide = { sections: merged };
    }
    await writeSnapshot(snap);
    return { state: done >= total ? "ready" : "generating", done, total };
  },

  async getAnalytics(): Promise<AnalyticsData> {
    const snap = await readSnapshot();
    const days: AnalyticsData["daily"] = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = todayKey(d);
      const label = `${d.getMonth() + 1}/${d.getDate()}`;
      const items = snap.activity.filter((a) => a.day === key);
      const dwellSec = items.filter((a) => a.kind === "dwell").reduce((s, x) => s + x.value, 0);
      const focusMin = items.filter((a) => a.kind === "focus").reduce((s, x) => s + x.value, 0);
      const readingMin = focusMin + (dwellSec >= 20 ? Math.max(1, Math.round(dwellSec / 60)) : 0);
      days.push({
        day: key,
        label,
        words: items.filter((a) => a.kind === "word").reduce((s, x) => s + x.value, 0),
        sentences: items.filter((a) => a.kind === "sentence").reduce((s, x) => s + x.value, 0),
        chats: items.filter((a) => a.kind === "chat").reduce((s, x) => s + x.value, 0),
        pages: items.filter((a) => a.kind === "page").reduce((s, x) => s + x.value, 0),
        focusMinutes: readingMin,
      });
    }
    const annotatedPages = Object.values(snap.annotations).filter((s) => s.length > 0).length;
    const totalDwellSec = snap.activity
      .filter((a) => a.kind === "dwell")
      .reduce((s, x) => s + x.value, 0);
    const totalFocusMin = snap.activity
      .filter((a) => a.kind === "focus")
      .reduce((s, x) => s + x.value, 0);
    const focusMinutes =
      totalFocusMin + (totalDwellSec >= 20 ? Math.max(1, Math.round(totalDwellSec / 60)) : 0);
    return {
      daily: days,
      totals: {
        papers: snap.papers.length,
        totalPages: snap.papers.reduce((s, p) => s + p.pageCount, 0),
        readPages: snap.papers.reduce((s, p) => s + Math.min(p.pageCount, p.lastPage + 1), 0),
        vocabLearning: snap.vocab.filter((v) => v.status === "learning").length,
        vocabKnown: snap.vocab.filter((v) => v.status === "known").length,
        chats: Object.values(snap.chats).reduce((s, list) => s + list.length, 0),
        explanations: Object.keys(snap.explanations).length,
        annotatedPages,
        focusMinutes,
      },
    };
  },

  async getReadingInsights(): Promise<ReadingInsightsData> {
    const snap = await readSnapshot();
    const now = new Date();
    const todayStr = todayKey(now);
    const dayOffsetKey = (offsetDays: number): string => {
      const d = new Date(now);
      d.setDate(now.getDate() - offsetDays);
      return todayKey(d);
    };

    // 1. Collect per-day activity counts for streak + 12-week calendar (84 days)
    const dayCounts = new Map<string, number>();
    const bumpDay = (day: string, amount = 1) => {
      if (!day) return;
      dayCounts.set(day, (dayCounts.get(day) ?? 0) + amount);
    };

    for (const a of snap.activity) {
      const weight = a.kind === "dwell" ? Math.max(1, Math.round(a.value / 60)) : Math.max(1, a.value);
      bumpDay(a.day, weight);
    }
    // Backfill from existing vocab/chats/papers if activity log was sparse
    for (const v of snap.vocab) {
      if (v.createdAt) bumpDay(v.createdAt.slice(0, 10), 1);
    }
    for (const list of Object.values(snap.chats)) {
      for (const c of list) {
        if (c.created_at) bumpDay(todayKey(new Date(c.created_at)), 1);
      }
    }

    const activeDaySet = new Set(Array.from(dayCounts.keys()).filter((d) => (dayCounts.get(d) ?? 0) > 0));
    const activeToday = activeDaySet.has(todayStr);

    // Current streak (consecutive days ending today, or yesterday if not yet active today)
    let currentStreak = 0;
    let cursorOffset = activeToday ? 0 : 1;
    while (activeDaySet.has(dayOffsetKey(cursorOffset))) {
      currentStreak++;
      cursorOffset++;
    }

    // Longest streak across all recorded dates
    const sortedDays = Array.from(activeDaySet).sort();
    let longestStreak = 0;
    let run = 0;
    let prevTime: number | null = null;
    for (const dStr of sortedDays) {
      const t = new Date(`${dStr}T00:00:00`).getTime();
      if (prevTime !== null && Math.round((t - prevTime) / 86400000) === 1) {
        run++;
      } else {
        run = 1;
      }
      if (run > longestStreak) longestStreak = run;
      prevTime = t;
    }

    // Today's unique visited pages & active reading minutes
    const todayItems = snap.activity.filter((a) => a.day === todayStr);
    const todayPageKeys = new Set<string>();
    let legacyTodayPages = 0;
    for (const a of todayItems) {
      if (a.kind === "page" || a.kind === "dwell") {
        if (typeof a.paperId === "number" && typeof a.page === "number") {
          todayPageKeys.add(`${a.paperId}:${a.page}`);
        } else if (a.kind === "page") {
          legacyTodayPages += a.value;
        }
      }
    }
    const todayPages = todayPageKeys.size > 0 ? todayPageKeys.size : legacyTodayPages;
    const todayDwellSec = todayItems.filter((a) => a.kind === "dwell").reduce((s, a) => s + a.value, 0);
    const todayFocusMin = todayItems.filter((a) => a.kind === "focus").reduce((s, a) => s + a.value, 0);
    const todayMinutes = todayFocusMin + (todayDwellSec >= 20 ? Math.max(1, Math.round(todayDwellSec / 60)) : 0);

    // 12-week (84 days) calendar cells
    const calendar: ReadingInsightsData["calendar"] = [];
    for (let i = 83; i >= 0; i--) {
      const day = dayOffsetKey(i);
      const count = dayCounts.get(day) ?? 0;
      const level: 0 | 1 | 2 | 3 | 4 =
        count === 0 ? 0 : count <= 3 ? 1 : count <= 8 ? 2 : count <= 18 ? 3 : 4;
      calendar.push({ day, count, level });
    }

    // Helper: find which page a sentence appears on inside a paper
    const locateSentencePage = (p: StoredPaperRecord, sentence: string): number => {
      const needle = sentence.trim().slice(0, 48).toLowerCase();
      if (!needle) return p.lastPage;
      for (let i = 0; i < p.pages.length; i++) {
        const joined = (p.pages[i] ?? []).map((para) => para.join(" ")).join(" ").toLowerCase();
        if (joined.includes(needle)) return i;
      }
      return p.lastPage;
    };

    // 2. Per-paper bottleneck heatmap (by page & by section)
    const paperMap = new Map(snap.papers.map((p) => [p.id, p]));
    const paperBottlenecks: PaperBottleneckReport[] = snap.papers.map((p) => {
      const meta = ensureMeta(p, snap.paperMetas);
      const spans = extractPaperSections(p.pages);
      const pageCount = Math.max(1, p.pageCount);
      const cells: PageBottleneckCell[] = Array.from({ length: pageCount }, (_, idx) => ({
        page: idx,
        section: findSectionForPage(spans, idx),
        words: 0,
        sentences: 0,
        chats: 0,
        dwellSeconds: 0,
        score: 0,
      }));

      // Aggregate activity records with explicit paperId & page
      let hasExplicitWord = false;
      let hasExplicitSent = false;
      let hasExplicitChat = false;
      for (const a of snap.activity) {
        if (a.paperId !== p.id || typeof a.page !== "number") continue;
        const idx = Math.max(0, Math.min(pageCount - 1, a.page));
        const c = cells[idx]!;
        if (a.kind === "word") {
          c.words += a.value;
          hasExplicitWord = true;
        } else if (a.kind === "sentence") {
          c.sentences += a.value;
          hasExplicitSent = true;
        } else if (a.kind === "chat") {
          c.chats += a.value;
          hasExplicitChat = true;
        } else if (a.kind === "dwell") {
          c.dwellSeconds += a.value;
        }
      }

      // Backfill from stored chats / explanations / vocab if no explicit page-level activity logged yet
      if (!hasExplicitChat) {
        for (const msg of snap.chats[p.id] ?? []) {
          const idx = Math.max(0, Math.min(pageCount - 1, msg.page));
          cells[idx]!.chats += 1;
        }
      }
      if (!hasExplicitSent) {
        for (const exp of Object.values(snap.explanations)) {
          if (exp.paperId !== p.id) continue;
          const idx = Math.max(0, Math.min(pageCount - 1, locateSentencePage(p, exp.sentence)));
          cells[idx]!.sentences += 1;
        }
      }
      if (!hasExplicitWord) {
        for (const v of snap.vocab) {
          if (v.paperId !== p.id) continue;
          const idx = Math.max(0, Math.min(pageCount - 1, locateSentencePage(p, v.sentence)));
          cells[idx]!.words += 1;
        }
      }

      // Compute weighted friction score per page
      let totalDwellSeconds = 0;
      let totalFriction = 0;
      let peakPage = 0;
      let peakScore = -1;
      for (const c of cells) {
        c.score = c.words * 1 + c.sentences * 2 + c.chats * 2.5 + Math.min(4, Math.floor(c.dwellSeconds / 180));
        totalDwellSeconds += c.dwellSeconds;
        totalFriction += c.words + c.sentences + c.chats;
        if (c.score > peakScore) {
          peakScore = c.score;
          peakPage = c.page;
        }
      }

      // Aggregate by section spans
      const sections: SectionBottleneck[] = spans.map((sp) => {
        let words = 0;
        let sentences = 0;
        let chats = 0;
        let dwellSeconds = 0;
        let score = 0;
        for (let i = sp.startPage; i <= Math.min(pageCount - 1, sp.endPage); i++) {
          const c = cells[i]!;
          words += c.words;
          sentences += c.sentences;
          chats += c.chats;
          dwellSeconds += c.dwellSeconds;
          score += c.score;
        }
        return {
          title: sp.title,
          startPage: sp.startPage,
          endPage: Math.min(pageCount - 1, sp.endPage),
          words,
          sentences,
          chats,
          dwellSeconds,
          score,
        };
      });

      const peakSection = cells[peakPage]?.section ?? spans[0]?.title ?? "正文";

      return {
        paperId: p.id,
        title: p.title,
        direction: meta.direction,
        pageCount,
        totalDwellSeconds,
        totalFriction,
        peakPage,
        peakSection,
        pages: cells,
        sections,
      };
    });

    // 3. Domain-relevant unlocked term board (from vocab + paper symbols)
    const weekCutoffMs = now.getTime() - 7 * 86400000;
    const monthCutoffMs = now.getTime() - 30 * 86400000;
    const wordLookupCounts = new Map<string, number>();
    for (const a of snap.activity) {
      if (a.kind === "word" && a.word) {
        const w = a.word.toLowerCase();
        wordLookupCounts.set(w, (wordLookupCounts.get(w) ?? 0) + a.value);
      }
    }

    const unlockedTerms: UnlockedTermItem[] = [];
    const seenTermKeys = new Set<string>();

    for (const v of snap.vocab) {
      const p = v.paperId ? paperMap.get(v.paperId) : undefined;
      const dir = p ? ensureMeta(p, snap.paperMetas).direction : undefined;
      const cls = classifyDomainTerm({
        word: v.word,
        meaning: `${v.commonMeanings.join("；")} ${v.contextMeaning}`,
        tip: v.memoryTip,
        paperDirection: dir,
      });
      const lookupCount = Math.max(1, wordLookupCounts.get(v.word.toLowerCase()) ?? 1);
      // Include domain terms OR repeatedly looked up academic words
      if (!cls.isDomain && lookupCount < 2) continue;
      const createdMs = v.createdAt ? new Date(v.createdAt).getTime() : now.getTime();
      const key = v.word.toLowerCase();
      if (seenTermKeys.has(key)) continue;
      seenTermKeys.add(key);
      unlockedTerms.push({
        id: `vocab-${v.id}`,
        term: v.word,
        meaning: v.contextMeaning || v.commonMeanings[0] || "",
        domain: cls.domain,
        source: "vocab",
        status: v.status,
        paperId: v.paperId,
        paperTitle: v.paperTitle,
        lookupCount,
        createdAt: createdMs,
        isThisWeek: createdMs >= weekCutoffMs,
        isThisMonth: createdMs >= monthCutoffMs,
      });
    }

    for (const [paperIdStr, note] of Object.entries(snap.notes)) {
      const pid = Number(paperIdStr);
      const p = paperMap.get(pid);
      const dir = p ? ensureMeta(p, snap.paperMetas).direction : "符号";
      for (const sym of note.symbols ?? []) {
        const key = `sym:${sym.symbol.toLowerCase()}`;
        if (seenTermKeys.has(key)) continue;
        seenTermKeys.add(key);
        const createdMs = note.updatedAt || now.getTime();
        unlockedTerms.push({
          id: `sym-${pid}-${sym.id}`,
          term: sym.symbol,
          meaning: sym.meaning,
          domain: dir !== "未分类" ? dir : "符号与公式",
          source: "symbol",
          status: "known",
          paperId: pid,
          paperTitle: p?.title ?? "",
          lookupCount: 1,
          createdAt: createdMs,
          isThisWeek: createdMs >= weekCutoffMs,
          isThisMonth: createdMs >= monthCutoffMs,
        });
      }
    }

    unlockedTerms.sort((a, b) => b.createdAt - a.createdAt);

    // 4. Wrapped period stats (week = 7 days, month = 30 days)
    const buildPeriod = (period: "week" | "month", daysCount: number): WrappedPeriodStats => {
      const validDays = new Set<string>();
      for (let i = 0; i < daysCount; i++) validDays.add(dayOffsetKey(i));
      const startDate = new Date(now);
      startDate.setDate(now.getDate() - (daysCount - 1));
      const fmtMd = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
      const rangeText = `${fmtMd(startDate)} – ${fmtMd(now)}`;
      const cutoffMs = startDate.getTime();

      const items = snap.activity.filter((a) => validDays.has(a.day));
      const periodPageKeys = new Set<string>();
      let legacyPagesRead = 0;
      for (const a of items) {
        if (a.kind === "page" || a.kind === "dwell") {
          if (typeof a.paperId === "number" && typeof a.page === "number") {
            periodPageKeys.add(`${a.day}:${a.paperId}:${a.page}`);
          } else if (a.kind === "page") {
            legacyPagesRead += a.value;
          }
        }
      }
      const pagesRead = periodPageKeys.size > 0 ? periodPageKeys.size : legacyPagesRead;
      const wordsLookedUp = items.filter((a) => a.kind === "word").reduce((s, a) => s + a.value, 0);
      const sentencesExplained = items.filter((a) => a.kind === "sentence").reduce((s, a) => s + a.value, 0);
      const questionsAsked = items.filter((a) => a.kind === "chat").reduce((s, a) => s + a.value, 0);
      const focusMinutes = items.filter((a) => a.kind === "focus").reduce((s, a) => s + a.value, 0);
      const dwellSeconds = items.filter((a) => a.kind === "dwell").reduce((s, a) => s + a.value, 0);
      const activeDays = new Set(items.map((a) => a.day)).size;

      const touchedPaperIds = new Set<number>();
      for (const a of items) {
        if (typeof a.paperId === "number") touchedPaperIds.add(a.paperId);
      }
      if (touchedPaperIds.size === 0 && snap.papers.length > 0) {
        for (const p of snap.papers) {
          if (new Date(p.createdAt).getTime() >= cutoffMs) touchedPaperIds.add(p.id);
        }
      }

      // Top 5 stuck terms in this period
      const stuckCounts = new Map<string, number>();
      for (const a of items) {
        if (a.kind === "word" && a.word) {
          const w = a.word.toLowerCase();
          stuckCounts.set(w, (stuckCounts.get(w) ?? 0) + a.value);
        }
      }
      // Also blend in learning vocab added in this period
      const vocabByWord = new Map(snap.vocab.map((v) => [v.word.toLowerCase(), v]));
      for (const v of snap.vocab) {
        const ms = v.createdAt ? new Date(v.createdAt).getTime() : 0;
        if (ms >= cutoffMs && !stuckCounts.has(v.word.toLowerCase())) {
          stuckCounts.set(v.word.toLowerCase(), 1);
        }
      }
      const lookupByWord = new Map<string, WordEntry>();
      for (const [k, entry] of Object.entries(snap.wordLookups)) {
        const w = (entry.word || k.split("::")[0] || "").toLowerCase();
        if (w && !lookupByWord.has(w)) lookupByWord.set(w, entry);
      }

      const topStuckTerms: StuckTermItem[] = Array.from(stuckCounts.entries())
        .map(([w, count]) => {
          const v = vocabByWord.get(w);
          const l = lookupByWord.get(w);
          return {
            term: v?.word ?? l?.word ?? w,
            meaning: v?.contextMeaning || v?.commonMeanings[0] || l?.contextMeaning || l?.commonMeanings[0] || "",
            count,
            status: v ? v.status : ("unlisted" as const),
            paperTitle: v?.paperTitle ?? "",
          };
        })
        .sort((a, b) => {
          const aLearn = a.status === "learning" ? 0.5 : 0;
          const bLearn = b.status === "learning" ? 0.5 : 0;
          return b.count + bLearn - (a.count + aLearn);
        })
        .slice(0, 5);

      // Hardest / longest dwell papers in this period
      const periodDwellByPaper = new Map<number, number>();
      const periodFrictionByPaper = new Map<number, number>();
      for (const a of items) {
        if (typeof a.paperId !== "number") continue;
        if (a.kind === "dwell") {
          periodDwellByPaper.set(a.paperId, (periodDwellByPaper.get(a.paperId) ?? 0) + a.value);
        } else if (a.kind === "word" || a.kind === "sentence" || a.kind === "chat") {
          periodFrictionByPaper.set(a.paperId, (periodFrictionByPaper.get(a.paperId) ?? 0) + a.value);
        }
      }

      const hardestPapers = paperBottlenecks
        .map((pb) => {
          const dSec = periodDwellByPaper.get(pb.paperId) ?? pb.totalDwellSeconds;
          const fric = periodFrictionByPaper.get(pb.paperId) ?? pb.totalFriction;
          return {
            paperId: pb.paperId,
            title: pb.title,
            dwellMinutes: Math.round(dSec / 60),
            friction: fric,
            peakPage: pb.peakPage,
            peakSection: pb.peakSection,
          };
        })
        .filter((x) => x.dwellMinutes > 0 || x.friction > 0)
        .sort((a, b) => b.friction * 2 + b.dwellMinutes - (a.friction * 2 + a.dwellMinutes))
        .slice(0, 4);

      // Time-of-day reading buckets
      const buckets = [
        { label: "上午 6-12", count: 0 },
        { label: "下午 12-18", count: 0 },
        { label: "晚上 18-23", count: 0 },
        { label: "深夜 23-6", count: 0 },
      ];
      for (const a of items) {
        if (typeof a.hour !== "number") continue;
        if (a.hour >= 6 && a.hour < 12) buckets[0]!.count += 1;
        else if (a.hour >= 12 && a.hour < 18) buckets[1]!.count += 1;
        else if (a.hour >= 18 && a.hour < 23) buckets[2]!.count += 1;
        else buckets[3]!.count += 1;
      }

      const periodTerms = unlockedTerms.filter((t) => t.createdAt >= cutoffMs);

      return {
        period,
        label: period === "week" ? "周报" : "月报",
        rangeText,
        pagesRead,
        papersTouched: touchedPaperIds.size,
        wordsLookedUp,
        sentencesExplained,
        questionsAsked,
        focusMinutes,
        dwellMinutes: Math.round(dwellSeconds / 60),
        activeDays,
        newTermsCount: periodTerms.length,
        masteredTermsCount: periodTerms.filter((t) => t.status === "known").length,
        topStuckTerms,
        hardestPapers,
        hourBuckets: buckets,
      };
    };

    return {
      streak: {
        current: currentStreak,
        longest: longestStreak,
        activeToday,
        totalActiveDays: activeDaySet.size,
        todayPages,
        todayMinutes,
      },
      calendar,
      paperBottlenecks,
      unlockedTerms,
      wrapped: {
        week: buildPeriod("week", 7),
        month: buildPeriod("month", 30),
      },
    };
  },

  async getMatrix(): Promise<{ rows: MatrixRow[]; synthesis: LibrarySynthesis }> {
    const snap = await readSnapshot();
    let dirty = false;
    for (const p of snap.papers) {
      if (!snap.paperMetas[p.id]) {
        snap.paperMetas[p.id] = heuristicExtractPaper({
          id: p.id,
          title: p.title,
          pageCount: p.pageCount,
          pages: p.pages,
        });
        dirty = true;
      }
    }
    const synthesis =
      snap.librarySynthesis ??
      heuristicBuildRelations(
        snap.papers.map((p) => ({ id: p.id, title: p.title })),
        snap.paperMetas,
      );
    // Ensure all active paper directions are present
    const dirSet = new Set(synthesis.directions);
    for (const p of snap.papers) {
      const d = snap.paperMetas[p.id]?.direction;
      if (d) dirSet.add(d);
    }
    synthesis.directions = Array.from(dirSet);
    if (dirty) await writeSnapshot(snap);

    const rows: MatrixRow[] = [...snap.papers]
      .sort((a, b) => {
        const ma = snap.paperMetas[a.id]!;
        const mb = snap.paperMetas[b.id]!;
        if (ma.depthLevel !== mb.depthLevel) return ma.depthLevel - mb.depthLevel;
        return ma.depthScore - mb.depthScore;
      })
      .map((p) => {
        const n = snap.notes[p.id];
        const m = snap.paperMetas[p.id]!;
        const hasUserCard = Boolean(
          n && (n.problem.trim() || n.method.trim() || n.metrics.trim() || n.limitations.trim()),
        );
        return {
          id: p.id,
          title: p.title,
          pageCount: p.pageCount,
          lastPage: p.lastPage,
          problem: n?.problem || m.coreProblem || p.overview?.problem || "",
          method: n?.method || m.coreMethod || p.overview?.method || "",
          metrics: n?.metrics || m.benchmarks || p.overview?.experimentFindings || "",
          limitations: n?.limitations || m.keyDifference || "",
          symbolCount: n?.symbols?.length ?? 0,
          tags: n?.tags ?? [],
          vocabCount: snap.vocab.filter((v) => v.paperId === p.id).length,
          chatCount: (snap.chats[p.id] ?? []).length,
          hasUserCard,
          meta: m,
          createdAt: p.createdAt,
        };
      });
    return { rows, synthesis };
  },

  async savePaperMeta(paperId: number, patch: Partial<PaperMeta>): Promise<{ meta: PaperMeta }> {
    const snap = await readSnapshot();
    const p = snap.papers.find((x) => x.id === paperId);
    const prev =
      snap.paperMetas[paperId] ??
      (p
        ? heuristicExtractPaper({ id: p.id, title: p.title, pageCount: p.pageCount, pages: p.pages })
        : {
            paperId,
            direction: "未分类",
            depthLevel: 2 as const,
            depthScore: 50,
            venueYear: "—",
            datasets: "",
            benchmarks: "",
            hyperparams: "",
            coreProblem: "",
            coreMethod: "",
            keyDifference: "",
            prereqIds: [],
            updatedAt: Date.now(),
          });
    const next: PaperMeta = {
      ...prev,
      ...patch,
      paperId,
      updatedAt: Date.now(),
    };
    snap.paperMetas[paperId] = next;
    if (next.direction) {
      const curSyn =
        snap.librarySynthesis ??
        heuristicBuildRelations(
          snap.papers.map((x) => ({ id: x.id, title: x.title })),
          snap.paperMetas,
        );
      if (!curSyn.directions.includes(next.direction)) {
        curSyn.directions = [...curSyn.directions, next.direction];
      }
      snap.librarySynthesis = curSyn;
    }
    await writeSnapshot(snap);
    return { meta: next };
  },

  async saveBatchMetasAndSynthesis(
    metas: Record<number, PaperMeta>,
    synthesis: LibrarySynthesis,
  ): Promise<{ synthesis: LibrarySynthesis }> {
    const snap = await readSnapshot();
    snap.paperMetas = { ...snap.paperMetas, ...metas };
    snap.librarySynthesis = synthesis;
    await writeSnapshot(snap);
    return { synthesis };
  },

  async addDirection(name: string): Promise<{ synthesis: LibrarySynthesis }> {
    const clean = name.trim();
    const snap = await readSnapshot();
    const syn =
      snap.librarySynthesis ??
      heuristicBuildRelations(
        snap.papers.map((x) => ({ id: x.id, title: x.title })),
        snap.paperMetas,
      );
    if (clean && !syn.directions.includes(clean)) {
      syn.directions = [...syn.directions, clean];
      syn.updatedAt = Date.now();
    }
    snap.librarySynthesis = syn;
    await writeSnapshot(snap);
    return { synthesis: syn };
  },

  async renameDirection(oldName: string, newName: string): Promise<{ synthesis: LibrarySynthesis }> {
    const from = oldName.trim();
    const to = newName.trim();
    const snap = await readSnapshot();
    const syn =
      snap.librarySynthesis ??
      heuristicBuildRelations(
        snap.papers.map((x) => ({ id: x.id, title: x.title })),
        snap.paperMetas,
      );
    if (from && to && from !== to) {
      syn.directions = Array.from(
        new Set(syn.directions.map((d) => (d === from ? to : d))),
      );
      if (!syn.directions.includes(to)) syn.directions.push(to);
      for (const m of Object.values(snap.paperMetas)) {
        if (m.direction === from) {
          m.direction = to;
          m.manualOverride = true;
          m.updatedAt = Date.now();
        }
      }
      syn.updatedAt = Date.now();
      snap.librarySynthesis = syn;
      await writeSnapshot(snap);
    }
    return { synthesis: syn };
  },

  async deleteDirection(name: string): Promise<{ synthesis: LibrarySynthesis }> {
    const target = name.trim();
    const snap = await readSnapshot();
    const syn =
      snap.librarySynthesis ??
      heuristicBuildRelations(
        snap.papers.map((x) => ({ id: x.id, title: x.title })),
        snap.paperMetas,
      );
    if (target && target !== "未分类") {
      syn.directions = syn.directions.filter((d) => d !== target);
      for (const m of Object.values(snap.paperMetas)) {
        if (m.direction === target) {
          m.direction = "未分类";
          m.updatedAt = Date.now();
        }
      }
      if (syn.directions.length === 0) syn.directions = ["未分类"];
      syn.updatedAt = Date.now();
      snap.librarySynthesis = syn;
      await writeSnapshot(snap);
    }
    return { synthesis: syn };
  },

  async addRelation(rel: Omit<PaperRelation, "id">): Promise<{ synthesis: LibrarySynthesis }> {
    const snap = await readSnapshot();
    const syn =
      snap.librarySynthesis ??
      heuristicBuildRelations(
        snap.papers.map((x) => ({ id: x.id, title: x.title })),
        snap.paperMetas,
      );
    const created: PaperRelation = {
      ...rel,
      id: `rel-usr-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    };
    syn.relations = [...syn.relations, created];
    syn.updatedAt = Date.now();
    snap.librarySynthesis = syn;
    await writeSnapshot(snap);
    return { synthesis: syn };
  },

  async removeRelation(relId: string): Promise<{ synthesis: LibrarySynthesis }> {
    const snap = await readSnapshot();
    const syn =
      snap.librarySynthesis ??
      heuristicBuildRelations(
        snap.papers.map((x) => ({ id: x.id, title: x.title })),
        snap.paperMetas,
      );
    syn.relations = syn.relations.filter((r) => r.id !== relId);
    syn.updatedAt = Date.now();
    snap.librarySynthesis = syn;
    await writeSnapshot(snap);
    return { synthesis: syn };
  },

  async buildPaperMarkdown(paperId: number): Promise<{ fileName: string; markdown: string }> {
    const snap = await readSnapshot();
    const p = snap.papers.find((x) => x.id === paperId);
    if (!p) throw new Error("论文不存在");
    const n = snap.notes[paperId];
    const vocab = snap.vocab.filter((v) => v.paperId === paperId);
    const chats = snap.chats[paperId] ?? [];

    const lines: string[] = [
      "---",
      `title: "${p.title.replace(/"/g, '\\"')}"`,
      `pages: ${p.pageCount}`,
      `progress: ${p.lastPage + 1}/${p.pageCount}`,
      ...(n?.tags?.length ? [`tags: [${n.tags.join(", ")}]`] : []),
      "---",
      "",
      `# ${p.title}`,
      "",
    ];

    if (n && (n.problem || n.method || n.metrics || n.limitations)) {
      lines.push("## 摘要卡", "");
      if (n.problem) lines.push(`- **研究问题**：${n.problem}`);
      if (n.method) lines.push(`- **核心方法**：${n.method}`);
      if (n.metrics) lines.push(`- **实验与指标**：${n.metrics}`);
      if (n.limitations) lines.push(`- **局限与想法**：${n.limitations}`);
      lines.push("");
    }

    if (n?.freeNotes?.length) {
      lines.push("## 阅读笔记", "");
      for (const item of n.freeNotes) {
        lines.push(`### [p.${item.page}] ${item.title || item.category}`);
        if (item.quote) lines.push(`> ${item.quote}`);
        if (item.content) lines.push(item.content);
        lines.push("");
      }
    }

    if (n?.symbols?.length) {
      lines.push("## 符号表", "", "| 符号 | 含义 | 页码 |", "|---|---|---|");
      for (const s of n.symbols) {
        lines.push(`| $${s.symbol}$ | ${s.meaning.replace(/\|/g, "\\|")} | p.${s.page} |`);
      }
      lines.push("");
    }

    if (vocab.length > 0) {
      lines.push("## 生词记录", "");
      for (const v of vocab) {
        lines.push(`- **[[${v.word}]]** ${v.phonetic} (${v.partOfSpeech})：${v.commonMeanings.join("；")} — ${v.contextMeaning}`);
      }
      lines.push("");
    }

    if (chats.length > 0) {
      lines.push("## 问答记录", "");
      for (const c of chats) {
        lines.push(`### Q (p.${c.page + 1}): ${c.question}`, "", c.answer, "");
      }
    }

    return {
      fileName: `${p.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60)}.md`,
      markdown: lines.join("\n"),
    };
  },

  async exportBackupJson(): Promise<string> {
    const snap = await readSnapshot();
    const settings = loadLocalSettings();
    return JSON.stringify(
      {
        version: 2,
        inkSchemaVersion: 2,
        exportedAt: new Date().toISOString(),
        settings: { ...settings, apiKey: "" }, // do not leak raw API key in backup file
        snapshot: snap,
      },
      null,
      2,
    );
  },

  async importBackupJson(
    jsonText: string,
  ): Promise<{ papers: number; vocab: number; annotatedPages: number; backupVersion: number }> {
    const parsed = JSON.parse(jsonText) as {
      version?: number;
      snapshot?: Partial<StoreSnapshot>;
    };
    if (!parsed.snapshot || !Array.isArray(parsed.snapshot.papers)) {
      throw new Error("备份文件格式无效");
    }
    const backupVersion = typeof parsed.version === "number" ? parsed.version : 1;

    // Sanitize annotations for full backward compatibility with v1 backups (which may omit `annotations`
    // or contain legacy PDF-user-space `[x, y]` strokes) and v2 backups (`coordSpace: "norm"` `[x, y, p]`).
    const cleanAnnotations: Record<string, InkStroke[]> = {};
    const rawAnn = parsed.snapshot.annotations;
    if (rawAnn && typeof rawAnn === "object") {
      for (const [k, list] of Object.entries(rawAnn)) {
        if (!Array.isArray(list)) continue;
        const valid = list.filter(
          (s): s is InkStroke =>
            Boolean(s) &&
            typeof s.color === "string" &&
            typeof s.width === "number" &&
            Array.isArray(s.points) &&
            s.points.length > 0,
        );
        if (valid.length > 0) cleanAnnotations[k] = valid;
      }
    }

    const merged: StoreSnapshot = {
      ...defaultSnapshot(),
      ...parsed.snapshot,
      annotations: cleanAnnotations,
    };

    // Preserve hasPdf = true if the PDF binary already exists in this browser's IndexedDB store;
    // otherwise mark false until user re-drops the PDF (which auto-relinks to the same paper ID).
    const papersWithPdfCheck = await Promise.all(
      merged.papers.map(async (p) => {
        const existingBuf = await idbGet<ArrayBuffer>("pdfs", p.id).catch(() => undefined);
        return { ...p, hasPdf: Boolean(existingBuf) };
      }),
    );
    merged.papers = papersWithPdfCheck;
    await writeSnapshot(merged);
    return {
      papers: merged.papers.length,
      vocab: merged.vocab.length,
      annotatedPages: Object.keys(cleanAnnotations).length,
      backupVersion,
    };
  },
};
