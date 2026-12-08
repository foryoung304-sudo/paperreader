import {
  isLocalAIConfigured,
  loadLocalSettings,
  localStore,
  logLocalActivity,
  saveLocalSettings,
} from "./localStore";
import {
  callClientLLM,
  localAskPaperQuestion,
  localExplainSentence,
  localGenerateGuideChunk,
  localGenerateOverview,
  localLookupTerm,
  localLookupWord,
  localTranslatePageBlocks,
  localTranslateSingleBlock,
} from "./localAi";
import {
  computeBlocksFingerprint,
  segmentPageBlocks,
  type BilingualBlockKind,
  type SourceBlock,
} from "./bilingual";

import {
  aiExtractPaperMeta,
  aiSynthesizeLibrary,
  heuristicBuildRelations,
  heuristicExtractPaper,
} from "./paperAnalyzer";
import type { ReadingInsightsData } from "./readingInsights";

export type { ReadingInsightsData, BilingualBlockKind };

export interface BilingualBlock {
  idx: number;
  kind: BilingualBlockKind;
  label?: string;
  en: string;
  zh: string;
}

export interface PageTranslation {
  page: number; // 0-indexed
  fingerprint: string;
  blocks: BilingualBlock[];
  updatedAt: number;
}

export const IS_STANDALONE =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_STANDALONE === "1";

export type ThemeId = "paper" | "sepia" | "jade" | "midnight";

export interface AppSettings {
  provider: string;
  baseUrl: string;
  apiKey: string;
  apiKeyMasked?: string;
  model: string;
  sparringMode: boolean;
  theme: ThemeId;
  configured: boolean;
}

export type DepthLevel = 1 | 2 | 3 | 4;
export type ReadStatus = "unread" | "reading" | "done" | "skipped";

export interface PaperMeta {
  paperId: number;
  direction: string;
  depthLevel: DepthLevel;
  depthScore: number;
  venueYear: string;
  datasets: string;
  benchmarks: string;
  hyperparams: string;
  coreProblem: string;
  coreMethod: string;
  keyDifference: string;
  prereqIds: number[];
  readStatus?: ReadStatus;
  manualOverride?: boolean;
  updatedAt: number;
}

export interface PaperRelation {
  id: string;
  fromId: number;
  toId: number;
  kind: "prerequisite" | "extends" | "compares" | "survey_covers";
  label: string;
}

export interface LibrarySynthesis {
  directions: string[];
  relations: PaperRelation[];
  summaryNote: string;
  updatedAt: number;
}

export interface PaperSummary {
  id: number;
  title: string;
  fileName: string;
  pageCount: number;
  sentenceCount: number;
  lastPage: number;
  hasOverview: boolean;
  hasGuide: boolean;
  hasPdf: boolean;
  hasNotes?: boolean;
  symbolCount?: number;
  tags?: string[];
  direction?: string;
  depthLevel?: DepthLevel;
  depthScore?: number;
  venueYear?: string;
  readStatus?: ReadStatus;
  createdAt: string;
}

export interface SymbolItem {
  id: string;
  symbol: string;
  meaning: string;
  page: number;
}

export interface NoteAnchorRect {
  /** Normalized 0..1 coordinates relative to PDF page width & height */
  x: number;
  y: number;
  w: number;
  h: number;
}

export type NoteMarkStyle = "highlight" | "underline";
export type NoteColor = "gold" | "blue" | "emerald" | "red";

export interface FreeNoteItem {
  id: string;
  category: "quote" | "idea" | "question" | "critique" | "note";
  title: string;
  quote: string;
  content: string;
  page: number;
  createdAt: number;
  rects?: NoteAnchorRect[];
  markStyle?: NoteMarkStyle;
  color?: NoteColor;
}

export interface PaperNotes {
  paperId: number;
  problem: string;
  method: string;
  metrics: string;
  limitations: string;
  symbols: SymbolItem[];
  tags: string[];
  freeNotes: FreeNoteItem[];
  updatedAt: number;
}

export interface MatrixRow {
  id: number;
  title: string;
  pageCount: number;
  lastPage: number;
  problem: string;
  method: string;
  metrics: string;
  limitations: string;
  symbolCount: number;
  tags: string[];
  vocabCount: number;
  chatCount: number;
  hasUserCard: boolean;
  meta: PaperMeta;
  createdAt: string;
}

export interface PaperOverview {
  problem: string;
  method: string;
  contributions: string[];
  experimentFindings: string;
  watchPoints: string[];
}

export interface GuideFormula {
  latex: string | null;
  note: string;
  page: number | null;
}

export interface GuideBlock {
  original: string;
  keySentences: string[];
  keyNumbers: string[];
  plain: string;
  howToRead: string;
  pitfall: string;
  pass: 1 | 2 | 3;
  formula: GuideFormula | null;
}

export interface GuideSection {
  title: string;
  priority: string;
  blocks: GuideBlock[];
}

export interface PaperGuide {
  sections: GuideSection[];
}

export interface PaperDetail extends PaperSummary {
  pages: string[][][];
  overview: PaperOverview | null;
  guide: PaperGuide | null;
  guideProgress: { chunkSize: number; totalChunks: number } | null;
}

export interface WordEntry {
  word: string;
  phonetic: string;
  partOfSpeech: string;
  commonMeanings: string[];
  contextMeaning: string;
  memoryTip: string;
}

export interface TermEntry {
  term: string;
  zhName: string;
  domain: string;
  definition: string;
  intuition: string;
  contextRole: string;
  formulaHint?: string;
  relatedTerms: string[];
}

export interface VocabEntry extends WordEntry {
  id: number;
  sentence: string;
  paperId: number | null;
  paperTitle: string;
  status: "learning" | "known";
  kind?: "word" | "term";
  termMeta?: TermEntry;
  createdAt: string;
}

export interface SentenceExplanation {
  translation: string;
  plainExplanation: string;
  structure: {
    summary: string;
    parts: { text: string; role: string }[];
  };
  terms: { term: string; meaning: string }[];
  intuitionTip?: string;
}

export interface Followup {
  id: number;
  question: string;
  answer: string;
  created_at?: number;
}

export interface ChatMessage {
  id: number;
  question: string;
  answer: string;
  page: number;
  mode: "sparring" | "feynman" | "reviewer" | "standard";
  created_at: number;
}

/**
 * Single point in an ink stroke:
 * - v2 normalized (`coordSpace === "norm"`): `[nx, ny, pressure]` with `nx, ny ∈ [0, 1]`
 *   relative to page width/height (top-left origin) and `pressure ∈ [0, 1]`.
 * - v1 legacy (`coordSpace !== "norm"`): `[px, py]` in PDF user space (bottom-left origin).
 */
export type InkPoint = [number, number] | [number, number, number];

export interface InkStroke {
  color: string;
  /** Base stroke width in CSS px at 1000px reference page width (scales proportionally with zoom). */
  width: number;
  opacity?: number;
  tool?: "pen" | "highlighter";
  coordSpace?: "norm" | "pdf";
  points: InkPoint[];
}

export interface AnnotatedPageSummary {
  page: number; // 0-indexed
  count: number;
}

export interface AnalyticsData {
  daily: {
    day: string;
    label: string;
    words: number;
    sentences: number;
    chats: number;
    pages: number;
    focusMinutes: number;
  }[];
  totals: {
    papers: number;
    totalPages: number;
    readPages: number;
    vocabLearning: number;
    vocabKnown: number;
    chats: number;
    explanations: number;
    annotatedPages: number;
    focusMinutes: number;
  };
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((body as { error?: string }).error || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function fileToBase64(file: File): Promise<{ mimeType: string; dataBase64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      const dataBase64 = idx >= 0 ? result.slice(idx + 1) : result;
      resolve({ mimeType: file.type || "application/pdf", dataBase64 });
    };
    reader.onerror = () => reject(reader.error ?? new Error("File read failed"));
    reader.readAsDataURL(file);
  });
}

function triggerBlobDownload(filename: string, content: string, mime = "text/markdown;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const serverApi = {
  getSettings: () => req<AppSettings>("/api/settings"),
  saveSettings: (patch: Partial<AppSettings>) =>
    req<AppSettings>("/api/settings", { method: "POST", body: JSON.stringify(patch) }),
  testSettings: (patch: Partial<AppSettings>) =>
    req<{ ok: boolean; reply?: string; error?: string }>("/api/settings/test", {
      method: "POST",
      body: JSON.stringify(patch),
    }),

  getAnalytics: () => req<AnalyticsData>("/api/analytics"),
  getReadingInsights: () => localStore.getReadingInsights(),
  logDwell: (paperId: number, page: number, seconds: number) => localStore.logDwell(paperId, page, seconds),
  logPageVisit: (paperId: number, page: number) => localStore.logPageVisit(paperId, page),
  logFocus: (minutes: number, paperId?: number) =>
    req<{ ok: boolean; minutes: number }>("/api/activity/focus", {
      method: "POST",
      body: JSON.stringify({ minutes, paperId }),
    }),
  getMatrix: async (): Promise<{ rows: MatrixRow[]; synthesis: LibrarySynthesis }> => {
    const res = await req<{ rows: Omit<MatrixRow, "meta">[] }>("/api/matrix");
    const local = await localStore.getMatrix();
    const localMap = new Map(local.rows.map((r) => [r.id, r.meta]));
    const rows: MatrixRow[] = res.rows.map((r) => ({
      ...r,
      meta: localMap.get(r.id) ?? {
        paperId: r.id,
        direction: "未分类",
        depthLevel: 2,
        depthScore: 50,
        venueYear: "—",
        datasets: "",
        benchmarks: r.metrics || "",
        hyperparams: "",
        coreProblem: r.problem || "",
        coreMethod: r.method || "",
        keyDifference: r.limitations || "",
        prereqIds: [],
        updatedAt: Date.now(),
      },
    }));
    const synthesis =
      local.synthesis.directions.length > 0
        ? local.synthesis
        : heuristicBuildRelations(
            rows.map((r) => ({ id: r.id, title: r.title })),
            Object.fromEntries(rows.map((r) => [r.id, r.meta])),
          );
    return { rows, synthesis };
  },
  savePaperMeta: (paperId: number, patch: Partial<PaperMeta>) => localStore.savePaperMeta(paperId, patch),
  addDirection: (name: string) => localStore.addDirection(name),
  renameDirection: (oldName: string, newName: string) => localStore.renameDirection(oldName, newName),
  deleteDirection: (name: string) => localStore.deleteDirection(name),
  addRelation: (rel: Omit<PaperRelation, "id">) => localStore.addRelation(rel),
  removeRelation: (relId: string) => localStore.removeRelation(relId),
  runBatchAnalysis: async (
    opts: {
      mode: "heuristic" | "ai";
      paperIds?: number[];
      onProgress?: (info: { done: number; total: number; stage: string }) => void;
    },
  ): Promise<{ synthesis: LibrarySynthesis; analyzed: number; usedAI: boolean }> => {
    const { rows, synthesis: curSyn } = await (IS_STANDALONE ? standaloneApi.getMatrix() : serverApi.getMatrix());
    const targetRows = opts.paperIds?.length
      ? rows.filter((r) => opts.paperIds!.includes(r.id))
      : rows;
    const metas: Record<number, PaperMeta> = Object.fromEntries(rows.map((r) => [r.id, r.meta]));
    const dirs = [...curSyn.directions];
    const useAI = opts.mode === "ai" && isLocalAIConfigured(loadLocalSettings());

    let done = 0;
    for (const row of targetRows) {
      opts.onProgress?.({
        done,
        total: targetRows.length,
        stage: `${useAI ? "AI 抽取" : "本地解析"}《${row.title.slice(0, 26)}》`,
      });
      try {
        const { paper } = await (IS_STANDALONE ? standaloneApi.getPaper(row.id) : serverApi.getPaper(row.id));
        const nextMeta = useAI
          ? await aiExtractPaperMeta(paper, metas[row.id], dirs)
          : {
              ...heuristicExtractPaper(paper),
              ...(metas[row.id]?.manualOverride
                ? {
                    direction: metas[row.id]!.direction,
                    depthLevel: metas[row.id]!.depthLevel,
                    depthScore: metas[row.id]!.depthScore,
                    manualOverride: true,
                  }
                : {}),
            };
        metas[row.id] = nextMeta;
        if (nextMeta.direction && !dirs.includes(nextMeta.direction)) {
          dirs.push(nextMeta.direction);
        }
        await localStore.savePaperMeta(row.id, nextMeta);
      } catch {
        // Keep previous meta for this paper if one fails
      }
      done++;
    }

    opts.onProgress?.({
      done: targetRows.length,
      total: targetRows.length,
      stage: useAI ? "AI 梳理方向聚类、深度排序与关联脉络…" : "生成阅读顺序与关联脉络…",
    });

    const paperBriefs = rows.map((r) => ({ id: r.id, title: r.title, pageCount: r.pageCount }));
    const result = useAI
      ? await aiSynthesizeLibrary(paperBriefs, metas)
      : { metas, synthesis: heuristicBuildRelations(paperBriefs, metas) };

    await localStore.saveBatchMetasAndSynthesis(result.metas, result.synthesis);
    return { synthesis: result.synthesis, analyzed: done, usedAI: useAI };
  },

  listPapers: () => req<{ papers: PaperSummary[] }>("/api/papers"),
  getPaper: (id: number) => req<{ paper: PaperDetail }>(`/api/papers/${id}`),
  importPaper: (payload: {
    title: string;
    fileName: string;
    pageCount: number;
    pages: string[][][];
    pdfBase64?: string;
  }) => req<{ id: number; duplicate?: boolean }>("/api/papers/import", { method: "POST", body: JSON.stringify(payload) }),
  deletePaper: (id: number) => req<{ ok: boolean }>(`/api/papers/${id}`, { method: "DELETE" }),
  updateProgress: (id: number, lastPage: number) =>
    req<{ ok: boolean }>(`/api/papers/${id}/progress`, { method: "POST", body: JSON.stringify({ lastPage }) }),
  getPaperPdfUrl: (id: number) => `/api/papers/${id}/pdf`,
  getPaperExportUrl: (id: number) => `/api/papers/${id}/export`,
  downloadPaperMarkdown: async (id: number, title: string) => {
    const a = document.createElement("a");
    a.href = `/api/papers/${id}/export`;
    a.download = `${title.slice(0, 40)}.md`;
    a.click();
  },

  getPaperNotes: (id: number) => req<{ notes: PaperNotes }>(`/api/papers/${id}/notes`),
  savePaperNotes: (id: number, notes: Omit<PaperNotes, "paperId" | "updatedAt">) =>
    req<{ notes: PaperNotes }>(`/api/papers/${id}/notes`, {
      method: "POST",
      body: JSON.stringify(notes),
    }),

  lookupWord: (word: string, sentence: string, ctx?: { paperId?: number; page?: number }) => {
    void localStore.logWordLookup(word, ctx);
    return req<{ entry: WordEntry; cached: boolean }>("/api/word/lookup", {
      method: "POST",
      body: JSON.stringify({ word, sentence }),
    });
  },
  lookupTerm: (
    term: string,
    sentence: string,
    ctx?: { paperId?: number; page?: number; paperTitle?: string },
  ) => {
    void localStore.logWordLookup(term, ctx);
    return req<{ entry: TermEntry; cached: boolean }>("/api/term/lookup", {
      method: "POST",
      body: JSON.stringify({ term, sentence, paperTitle: ctx?.paperTitle }),
    });
  },
  explainSentence: (paperId: number, sentence: string, pageContext: string, page?: number) => {
    void logLocalActivity("sentence", 1, { paperId, page });
    return req<{ explanation: SentenceExplanation; followups: Followup[]; sentenceHash: string }>("/api/sentence/explain", {
      method: "POST",
      body: JSON.stringify({ paperId, sentence, pageContext }),
    });
  },
  askFollowup: (paperId: number, sentence: string, question: string, pageContext: string, page?: number) => {
    void logLocalActivity("chat", 1, { paperId, page });
    return req<Followup>("/api/sentence/followup", {
      method: "POST",
      body: JSON.stringify({ paperId, sentence, question, pageContext }),
    });
  },

  listPaperChat: (paperId: number) => req<{ messages: ChatMessage[] }>(`/api/papers/${paperId}/chat`),
  askPaperQuestion: (
    paperId: number,
    payload: {
      question: string;
      page: number;
      selectedSentence?: string | null;
      mode: "sparring" | "feynman" | "reviewer" | "standard";
    },
  ) =>
    req<{ message: ChatMessage }>(`/api/papers/${paperId}/chat`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  generateOverview: (paperId: number) =>
    req<{ overview: PaperOverview }>(`/api/papers/${paperId}/overview`, { method: "POST" }),
  startGuide: (paperId: number, force: boolean) =>
    req<{ state: "ready" | "generating"; done: number; total: number }>(`/api/papers/${paperId}/guide/start`, {
      method: "POST",
      body: JSON.stringify({ force }),
    }),
  generateGuideChunk: (paperId: number, chunkIndex: number) =>
    req<{ state: "ready" | "generating"; done: number; total: number }>(`/api/papers/${paperId}/guide/chunk`, {
      method: "POST",
      body: JSON.stringify({ chunkIndex }),
    }),

  getAnnotations: (paperId: number, page: number) =>
    req<{ strokes: InkStroke[] }>(`/api/papers/${paperId}/annotations/${page}`),
  saveAnnotations: (paperId: number, page: number, strokes: InkStroke[]) =>
    req<{ ok: boolean }>(`/api/papers/${paperId}/annotations/${page}`, {
      method: "POST",
      body: JSON.stringify({ strokes }),
    }),
  listAnnotatedPages: (paperId: number) => localStore.listAnnotatedPages(paperId),

  getPageTranslation: (paperId: number, page: number, scope?: string) =>
    localStore.getPageTranslation(paperId, page, scope),
  translatePage: async (
    paperId: number,
    page: number,
    opts?: {
      force?: boolean;
      paperTitle?: string;
      pageParas?: string[][];
      sourceBlocks?: SourceBlock[];
      scope?: string;
      onPartial?: (blocks: BilingualBlock[]) => void;
    },
  ): Promise<{ translation: PageTranslation; cached: boolean }> => {
    let title = opts?.paperTitle;
    let paras = opts?.pageParas;
    if (!title || (!opts?.sourceBlocks && !paras)) {
      const { paper } = await (IS_STANDALONE ? standaloneApi.getPaper(paperId) : serverApi.getPaper(paperId));
      title = paper.title;
      paras = paper.pages[page] ?? [];
    }
    const sourceBlocks = opts?.sourceBlocks ?? segmentPageBlocks(paras, page, title);
    const fingerprint = computeBlocksFingerprint(sourceBlocks);

    if (sourceBlocks.length === 0) {
      return {
        translation: { page, fingerprint, blocks: [], updatedAt: Date.now() },
        cached: true,
      };
    }

    if (!opts?.force) {
      const { translation: cached } = await localStore.getPageTranslation(paperId, page, opts?.scope);
      if (
        cached &&
        cached.fingerprint === fingerprint &&
        cached.blocks.length === sourceBlocks.length &&
        cached.blocks.some((b) => b.zh.trim().length > 0)
      ) {
        return { translation: cached, cached: true };
      }
    }

    const translatedBlocks = await localTranslatePageBlocks({
      paperTitle: title,
      pageNumber: page + 1,
      blocks: sourceBlocks,
      onPartial: opts?.onPartial
        ? (zhByIdx) => {
            opts.onPartial!(
              sourceBlocks.map((b) => ({
                idx: b.idx,
                kind: b.kind,
                label: b.label,
                en: b.en,
                zh: zhByIdx[b.idx] ?? "",
              })),
            );
          }
        : undefined,
    });

    const translation: PageTranslation = {
      page,
      fingerprint,
      blocks: translatedBlocks,
      updatedAt: Date.now(),
    };
    if (translatedBlocks.some((b) => b.zh.trim().length > 0)) {
      await localStore.savePageTranslation(paperId, translation, opts?.scope);
    }
    return { translation, cached: false };
  },
  retranslateBlock: async (
    paperId: number,
    page: number,
    blockIdx: number,
    opts?: {
      paperTitle?: string;
      pageParas?: string[][];
      sourceBlocks?: SourceBlock[];
      scope?: string;
    },
  ): Promise<{ translation: PageTranslation }> => {
    let title = opts?.paperTitle;
    let paras = opts?.pageParas;
    if (!title || (!opts?.sourceBlocks && !paras)) {
      const { paper } = await (IS_STANDALONE ? standaloneApi.getPaper(paperId) : serverApi.getPaper(paperId));
      title = paper.title;
      paras = paper.pages[page] ?? [];
    }
    const sourceBlocks = opts?.sourceBlocks ?? segmentPageBlocks(paras, page, title);
    const fingerprint = computeBlocksFingerprint(sourceBlocks);
    const target = sourceBlocks[blockIdx];
    if (!target) throw new Error("段落不存在");

    const zh = await localTranslateSingleBlock({
      paperTitle: title,
      pageNumber: page + 1,
      block: target,
    });

    const { translation: existing } = await localStore.getPageTranslation(paperId, page, opts?.scope);
    const mergedBlocks: BilingualBlock[] = sourceBlocks.map((b) => {
      if (b.idx === blockIdx) {
        return { idx: b.idx, kind: b.kind, label: b.label, en: b.en, zh };
      }
      const prev = existing?.fingerprint === fingerprint ? existing.blocks[b.idx] : undefined;
      return {
        idx: b.idx,
        kind: b.kind,
        label: b.label,
        en: b.en,
        zh: prev?.zh ?? "",
      };
    });
    const next: PageTranslation = {
      page,
      fingerprint,
      blocks: mergedBlocks,
      updatedAt: Date.now(),
    };
    await localStore.savePageTranslation(paperId, next, opts?.scope);
    return { translation: next };
  },

  listVocab: (status: "all" | "learning" | "known" = "all") =>
    req<{ entries: VocabEntry[] }>(`/api/vocab?status=${status}`),
  saveVocab: (payload: {
    entry: WordEntry;
    sentence: string;
    paperId?: number;
    paperTitle: string;
    kind?: "word" | "term";
    termMeta?: TermEntry;
  }) =>
    req<{ id: number; alreadySaved: boolean }>("/api/vocab", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  setVocabStatus: (id: number, status: "learning" | "known") =>
    req<{ ok: boolean }>(`/api/vocab/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }),
  deleteVocab: (id: number) => req<{ ok: boolean }>(`/api/vocab/${id}`, { method: "DELETE" }),

  exportBackup: async () => {
    const text = await localStore.exportBackupJson();
    triggerBlobDownload(`paper-reader-backup-${new Date().toISOString().slice(0, 10)}.json`, text, "application/json;charset=utf-8");
  },
  importBackup: (jsonText: string) => localStore.importBackupJson(jsonText),
};

const standaloneApi: typeof serverApi = {
  getSettings: async () => loadLocalSettings(),
  saveSettings: async (patch) => saveLocalSettings(patch),
  testSettings: async (patch) => {
    const merged: AppSettings = { ...loadLocalSettings(), ...patch };
    merged.configured = isLocalAIConfigured(merged);
    if (!merged.configured) {
      throw new Error("请先填入 API Key");
    }
    const reply = await callClientLLM(
      [{ role: "user", content: "Reply with OK only." }],
      { settingsOverride: merged, temperature: 0 },
    );
    return { ok: true, reply };
  },

  getAnalytics: () => localStore.getAnalytics(),
  getReadingInsights: () => localStore.getReadingInsights(),
  logDwell: (paperId, page, seconds) => localStore.logDwell(paperId, page, seconds),
  logPageVisit: (paperId, page) => localStore.logPageVisit(paperId, page),
  logFocus: async (minutes, paperId) => {
    await logLocalActivity("focus", minutes, { paperId });
    return { ok: true, minutes };
  },
  getMatrix: () => localStore.getMatrix(),
  savePaperMeta: (paperId, patch) => localStore.savePaperMeta(paperId, patch),
  addDirection: (name) => localStore.addDirection(name),
  renameDirection: (oldName, newName) => localStore.renameDirection(oldName, newName),
  deleteDirection: (name) => localStore.deleteDirection(name),
  addRelation: (rel) => localStore.addRelation(rel),
  removeRelation: (relId) => localStore.removeRelation(relId),
  runBatchAnalysis: (opts) => serverApi.runBatchAnalysis(opts),

  listPapers: () => localStore.listPapers(),
  getPaper: (id) => localStore.getPaper(id),
  importPaper: (payload) => localStore.importPaper(payload),
  deletePaper: (id) => localStore.deletePaper(id),
  updateProgress: (id, lastPage) => localStore.updateProgress(id, lastPage),
  getPaperPdfUrl: (id) => `idb-pdf://${id}`,
  getPaperExportUrl: (id) => `#export-${id}`,
  downloadPaperMarkdown: async (id) => {
    const { fileName, markdown } = await localStore.buildPaperMarkdown(id);
    triggerBlobDownload(fileName, markdown);
  },

  getPaperNotes: (id) => localStore.getPaperNotes(id),
  savePaperNotes: (id, notes) => localStore.savePaperNotes(id, notes),

  lookupWord: async (word, sentence, ctx) => {
    const aiReady = isLocalAIConfigured(loadLocalSettings());
    const cached = await localStore.getCachedWord(word, sentence);
    const isStaleFallback =
      cached &&
      (cached.contextMeaning.includes("AI 设置") ||
        cached.contextMeaning.includes("离线") ||
        cached.contextMeaning.includes("免费英英词典"));
    if (cached && (!aiReady || !isStaleFallback)) {
      await localStore.logWordLookup(cached.word || word, ctx);
      return { entry: cached, cached: true };
    }
    const entry = await localLookupWord(word, sentence);
    if (aiReady) {
      await localStore.setCachedWord(word, sentence, entry, ctx);
    } else {
      await localStore.logWordLookup(entry.word || word, ctx);
    }
    return { entry, cached: false };
  },
  lookupTerm: async (term, sentence, ctx) => {
    const clean = term.trim().replace(/\s+/g, " ");
    const aiReady = isLocalAIConfigured(loadLocalSettings());
    const cached = await localStore.getCachedTerm(clean, sentence);
    const isStaleFallback =
      cached &&
      (cached.contextRole.includes("AI 设置") || cached.definition.includes("离线"));
    if (cached && (!aiReady || !isStaleFallback)) {
      await localStore.logWordLookup(cached.term || clean, ctx);
      return { entry: cached, cached: true };
    }
    const entry = await localLookupTerm(clean, sentence, ctx?.paperTitle);
    if (aiReady) {
      await localStore.setCachedTerm(clean, sentence, entry, ctx);
    } else {
      await localStore.logWordLookup(entry.term || clean, ctx);
    }
    return { entry, cached: false };
  },
  explainSentence: async (paperId, sentence, pageContext, page) => {
    const aiReady = isLocalAIConfigured(loadLocalSettings());
    const cached = await localStore.getCachedExplanation(paperId, sentence);
    const isStaleFallback =
      cached &&
      (cached.explanation.translation.includes("未配置 AI") ||
        cached.explanation.translation.includes("离线"));
    if (cached && (!aiReady || !isStaleFallback)) {
      await logLocalActivity("sentence", 1, { paperId, page });
      return cached;
    }
    const { paper } = await localStore.getPaper(paperId);
    const explanation = await localExplainSentence(sentence, pageContext, paper.title);
    if (aiReady) {
      const sentenceHash = await localStore.setCachedExplanation(paperId, sentence, explanation, page);
      return { explanation, followups: cached?.followups ?? [], sentenceHash };
    }
    return { explanation, followups: [], sentenceHash: "" };
  },
  askFollowup: async (paperId, sentence, question, pageContext, page) => {
    const { paper } = await localStore.getPaper(paperId);
    const answer = await localAskPaperQuestion({
      paperTitle: paper.title,
      pageNumber: (page ?? paper.lastPage) + 1,
      pageText: pageContext,
      selectedSentence: sentence,
      question,
      history: [],
      mode: loadLocalSettings().sparringMode ? "sparring" : "standard",
    });
    return localStore.addFollowup(paperId, sentence, question, answer, page);
  },

  listPaperChat: (paperId) => localStore.listPaperChat(paperId),
  askPaperQuestion: async (paperId, payload) => {
    const { paper } = await localStore.getPaper(paperId);
    const { messages } = await localStore.listPaperChat(paperId);
    const pageText = (paper.pages[payload.page] ?? []).map((p) => p.join(" ")).join("\n\n");
    const answer = await localAskPaperQuestion({
      paperTitle: paper.title,
      pageNumber: payload.page + 1,
      pageText,
      selectedSentence: payload.selectedSentence,
      question: payload.question,
      history: messages.map((m) => ({ question: m.question, answer: m.answer })),
      mode: payload.mode,
    });
    const message = await localStore.appendPaperChat(paperId, {
      question: payload.question,
      answer,
      page: payload.page,
      mode: payload.mode,
    });
    return { message };
  },

  generateOverview: async (paperId) => {
    const { paper } = await localStore.getPaper(paperId);
    const pages = paper.pages;
    const sampleIndices = Array.from(
      new Set([0, 1, 2, Math.floor(pages.length / 2), Math.max(0, pages.length - 2), Math.max(0, pages.length - 1)]),
    ).filter((i) => i < pages.length);
    const sampleText = sampleIndices
      .map((i) => `[Page ${i + 1}]\n${(pages[i] ?? []).map((p) => p.join(" ")).join("\n")}`)
      .join("\n\n");
    const overview = await localGenerateOverview(paper.title, sampleText);
    await localStore.saveOverview(paperId, overview);
    return { overview };
  },
  startGuide: (paperId, force) => localStore.startGuide(paperId, force),
  generateGuideChunk: async (paperId, chunkIndex) => {
    const { paper } = await localStore.getPaper(paperId);
    const chunkSize = paper.guideProgress?.chunkSize ?? 8;
    const flat: { idx: number; page: number; text: string }[] = [];
    paper.pages.forEach((paras, pIdx) => {
      for (const para of paras) {
        const text = para.join(" ").trim();
        if (text) flat.push({ idx: flat.length, page: pIdx, text });
      }
    });
    const slice = flat.slice(chunkIndex * chunkSize, (chunkIndex + 1) * chunkSize);
    const sections = slice.length > 0 ? await localGenerateGuideChunk(paper.title, slice) : [];
    return localStore.saveGuidePart(paperId, chunkIndex, sections);
  },

  getAnnotations: (paperId, page) => localStore.getAnnotations(paperId, page),
  saveAnnotations: (paperId, page, strokes) => localStore.saveAnnotations(paperId, page, strokes),
  listAnnotatedPages: (paperId) => localStore.listAnnotatedPages(paperId),

  getPageTranslation: (paperId, page, scope) => serverApi.getPageTranslation(paperId, page, scope),
  translatePage: (paperId, page, opts) => serverApi.translatePage(paperId, page, opts),
  retranslateBlock: (paperId, page, blockIdx, opts) => serverApi.retranslateBlock(paperId, page, blockIdx, opts),

  listVocab: (status) => localStore.listVocab(status),
  saveVocab: (payload) => localStore.saveVocab(payload),
  setVocabStatus: (id, status) => localStore.setVocabStatus(id, status),
  deleteVocab: (id) => localStore.deleteVocab(id),

  exportBackup: async () => {
    const text = await localStore.exportBackupJson();
    triggerBlobDownload(`paper-reader-backup-${new Date().toISOString().slice(0, 10)}.json`, text, "application/json;charset=utf-8");
  },
  importBackup: (jsonText) => localStore.importBackupJson(jsonText),
};

export const api = IS_STANDALONE ? standaloneApi : serverApi;
