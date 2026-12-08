import express from "express";
import cors from "cors";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db, PDF_DIR, loadSettings, saveSettings, logActivity, type ThemeId } from "./db";
import {
  aiAskPaperQuestion,
  aiExplainSentence,
  aiGenerateGuideChunk,
  aiGenerateOverview,
  aiLookupTerm,
  aiLookupWord,
  callLLM,
  hasConfiguredAI,
  type GuideSection,
  type PaperGuide,
  type PaperOverview,
  type SentenceExplanation,
  type TermEntry,
  type WordEntry,
} from "./ai";

const app = express();
app.use(cors());
app.use(express.json({ limit: "120mb" }));

function hashStr(input: string): string {
  return crypto.createHash("sha256").update(input.trim().toLowerCase()).digest("hex").slice(0, 24);
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const VALID_THEMES: ThemeId[] = ["paper", "sepia", "jade", "midnight"];
const GUIDE_CHUNK_SIZE = 5;

function flattenParas(contentJson: string): { idx: number; page: number; text: string }[] {
  const pages = parseJson<string[][][]>(contentJson, []);
  const out: { idx: number; page: number; text: string }[] = [];
  let idx = 1;
  pages.forEach((pageParas, page) => {
    for (const para of pageParas) {
      const text = para.join(" ").trim();
      if (text) {
        out.push({ idx: idx++, page, text });
      }
    }
  });
  return out;
}

export interface SymbolItem {
  id: string;
  symbol: string;
  meaning: string;
  page: number;
}

export interface FreeNoteItem {
  id: string;
  category: "quote" | "idea" | "question" | "critique" | "note";
  title: string;
  quote: string;
  content: string;
  page: number;
  createdAt: number;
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

// ---------- Settings ----------

app.get("/api/settings", (_req, res) => {
  const s = loadSettings();
  res.json({
    ...s,
    apiKeyMasked: s.apiKey ? `${s.apiKey.slice(0, 6)}••••${s.apiKey.slice(-4)}` : "",
    configured: hasConfiguredAI(s),
  });
});

app.post("/api/settings", (req, res) => {
  const patch = req.body ?? {};
  const current = loadSettings();
  const nextTheme = VALID_THEMES.includes(patch.theme) ? (patch.theme as ThemeId) : current.theme;
  const next = saveSettings({
    provider: typeof patch.provider === "string" ? patch.provider : current.provider,
    baseUrl: typeof patch.baseUrl === "string" ? patch.baseUrl : current.baseUrl,
    apiKey: typeof patch.apiKey === "string" ? patch.apiKey : current.apiKey,
    model: typeof patch.model === "string" ? patch.model : current.model,
    sparringMode: typeof patch.sparringMode === "boolean" ? patch.sparringMode : current.sparringMode,
    theme: nextTheme,
  });
  res.json({
    ...next,
    apiKeyMasked: next.apiKey ? `${next.apiKey.slice(0, 6)}••••${next.apiKey.slice(-4)}` : "",
    configured: hasConfiguredAI(next),
  });
});

app.post("/api/settings/test", async (req, res) => {
  try {
    const s = { ...loadSettings(), ...(req.body ?? {}) };
    const reply = await callLLM(
      [{ role: "user", content: "Reply with exactly: OK" }],
      { temperature: 0, settingsOverride: s },
    );
    res.json({ ok: true, reply: reply.slice(0, 40) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "连接失败";
    const s = { ...loadSettings(), ...(req.body ?? {}) };
    if (msg.includes("fetch failed") || msg.includes("ECONNREFUSED")) {
      const hint = s.baseUrl.includes("11434")
        ? "无法连接本地 Ollama (127.0.0.1:11434)：本机未启动或未安装 Ollama。请先安装并运行 `ollama serve` + `ollama pull qwen2.5:7b`，或改选 DeepSeek / 硅基流动 / Gemini 填入 API Key。"
        : `无法连接到 ${s.baseUrl}（网络/代理不可达或地址有误）。`;
      res.status(400).json({ ok: false, error: hint });
      return;
    }
    res.status(400).json({ ok: false, error: msg });
  }
});

// ---------- Focus Timer & Analytics ----------

app.post("/api/activity/focus", (req, res) => {
  const minutes = Math.max(1, Math.min(180, Number(req.body?.minutes ?? 25)));
  const paperId = req.body?.paperId ? Number(req.body.paperId) : undefined;
  logActivity("focus", paperId, minutes);
  res.json({ ok: true, minutes });
});

app.get("/api/analytics", (_req, res) => {
  const days: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000);
    days.push(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    );
  }
  const rows = db
    .prepare("SELECT day, kind, SUM(count) as total FROM activity_logs WHERE day >= ? GROUP BY day, kind")
    .all(days[0]!) as { day: string; kind: string; total: number }[];

  const byDay = new Map<
    string,
    { day: string; label: string; words: number; sentences: number; chats: number; pages: number; focusMinutes: number }
  >();
  for (const d of days) {
    byDay.set(d, { day: d, label: d.slice(5), words: 0, sentences: 0, chats: 0, pages: 0, focusMinutes: 0 });
  }
  for (const r of rows) {
    const bucket = byDay.get(r.day);
    if (!bucket) continue;
    if (r.kind === "word") bucket.words += r.total;
    if (r.kind === "sentence") bucket.sentences += r.total;
    if (r.kind === "chat") bucket.chats += r.total;
    if (r.kind === "page") bucket.pages += r.total;
    if (r.kind === "focus") bucket.focusMinutes += r.total;
  }

  const paperStats = db
    .prepare(
      "SELECT COUNT(*) as totalPapers, COALESCE(SUM(page_count), 0) as totalPages, COALESCE(SUM(last_page), 0) as readPages FROM papers",
    )
    .get() as { totalPapers: number; totalPages: number; readPages: number };
  const vocabStats = db
    .prepare("SELECT status, COUNT(*) as c FROM vocab GROUP BY status")
    .all() as { status: string; c: number }[];
  const chatCount = (db.prepare("SELECT COUNT(*) as c FROM paper_chats").get() as { c: number }).c;
  const explainCount = (db.prepare("SELECT COUNT(*) as c FROM sentence_explanations").get() as { c: number }).c;
  const annotationPages = (
    db.prepare("SELECT COUNT(*) as c FROM annotations WHERE strokes_json != '[]'").get() as { c: number }
  ).c;
  const focusTotal = (
    db.prepare("SELECT COALESCE(SUM(count), 0) as total FROM activity_logs WHERE kind = 'focus'").get() as {
      total: number;
    }
  ).total;

  let learning = 0;
  let known = 0;
  for (const v of vocabStats) {
    if (v.status === "known") known = v.c;
    else learning = v.c;
  }

  res.json({
    daily: Array.from(byDay.values()),
    totals: {
      papers: paperStats.totalPapers,
      totalPages: paperStats.totalPages,
      readPages: paperStats.readPages,
      vocabLearning: learning,
      vocabKnown: known,
      chats: chatCount,
      explanations: explainCount,
      annotatedPages: annotationPages,
      focusMinutes: focusTotal,
    },
  });
});

// ---------- Literature Comparison Matrix ----------

app.get("/api/matrix", (_req, res) => {
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.page_count, p.last_page, p.overview_json, p.created_at,
              n.problem, n.method, n.metrics, n.limitations, n.symbols_json, n.tags_json,
              (SELECT COUNT(*) FROM vocab v WHERE v.paper_id = p.id) as vocab_count,
              (SELECT COUNT(*) FROM paper_chats c WHERE c.paper_id = p.id) as chat_count
       FROM papers p
       LEFT JOIN paper_notes n ON n.paper_id = p.id
       ORDER BY p.created_at DESC`,
    )
    .all() as Record<string, unknown>[];

  res.json({
    rows: rows.map((r) => {
      const ov = parseJson<PaperOverview | null>(r.overview_json as string | null, null);
      return {
        id: r.id as number,
        title: r.title as string,
        pageCount: r.page_count as number,
        lastPage: r.last_page as number,
        problem: (r.problem as string) || ov?.problem || "",
        method: (r.method as string) || ov?.method || "",
        metrics: (r.metrics as string) || ov?.experimentFindings || "",
        limitations: (r.limitations as string) || "",
        symbolCount: parseJson<SymbolItem[]>(r.symbols_json as string | null, []).length,
        tags: parseJson<string[]>(r.tags_json as string | null, []),
        vocabCount: Number(r.vocab_count ?? 0),
        chatCount: Number(r.chat_count ?? 0),
        hasUserCard: Boolean((r.problem as string) || (r.method as string) || (r.limitations as string)),
        createdAt: new Date(r.created_at as number).toISOString(),
      };
    }),
  });
});

// ---------- Papers ----------

app.get("/api/papers", (_req, res) => {
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.file_name, p.page_count, p.sentence_count, p.last_page,
              p.overview_json, p.guide_json, p.pdf_file, p.created_at,
              n.tags_json, n.symbols_json,
              (CASE WHEN n.problem != '' OR n.method != '' THEN 1 ELSE 0 END) as has_notes
       FROM papers p
       LEFT JOIN paper_notes n ON n.paper_id = p.id
       ORDER BY p.created_at DESC`,
    )
    .all() as Record<string, unknown>[];

  res.json({
    papers: rows.map((r) => ({
      id: r.id as number,
      title: r.title as string,
      fileName: r.file_name as string,
      pageCount: r.page_count as number,
      sentenceCount: r.sentence_count as number,
      lastPage: r.last_page as number,
      hasOverview: Boolean(r.overview_json),
      hasGuide: Boolean(r.guide_json),
      hasPdf: Boolean(r.pdf_file),
      hasNotes: Boolean(r.has_notes),
      symbolCount: parseJson<SymbolItem[]>(r.symbols_json as string | null, []).length,
      tags: parseJson<string[]>(r.tags_json as string | null, []),
      createdAt: new Date(r.created_at as number).toISOString(),
    })),
  });
});

app.post("/api/papers/import", (req, res) => {
  const { title, fileName, pageCount, pages, pdfBase64 } = req.body as {
    title: string;
    fileName: string;
    pageCount: number;
    pages: string[][][];
    pdfBase64?: string;
  };
  if (!title || !Array.isArray(pages)) {
    res.status(400).json({ error: "Invalid paper payload" });
    return;
  }
  const sentenceCount = pages.reduce((n, p) => n + p.reduce((m, para) => m + para.length, 0), 0);
  let pdfFile: string | null = null;
  if (pdfBase64 && pdfBase64.startsWith("JVBERi")) {
    const safeName = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}.pdf`;
    fs.writeFileSync(path.join(PDF_DIR, safeName), Buffer.from(pdfBase64, "base64"));
    pdfFile = safeName;
  }
  const info = db
    .prepare(
      "INSERT INTO papers (title, file_name, page_count, sentence_count, content_json, pdf_file, last_page, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
    )
    .run(title, fileName || `${title}.pdf`, pageCount || pages.length, sentenceCount, JSON.stringify(pages), pdfFile, Date.now());
  const id = Number(info.lastInsertRowid);
  logActivity("page", id);
  res.json({ id });
});

app.get("/api/papers/:id", (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare("SELECT * FROM papers WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: "Paper not found" });
    return;
  }
  const pages = parseJson<string[][][]>(row.content_json as string, []);
  const overview = parseJson<PaperOverview | null>(row.overview_json as string | null, null);
  const guide = parseJson<PaperGuide | null>(row.guide_json as string | null, null);
  const guideProgress = parseJson<{ chunkSize: number; totalChunks: number } | null>(
    row.guide_progress_json as string | null,
    null,
  );
  res.json({
    paper: {
      id: row.id as number,
      title: row.title as string,
      fileName: row.file_name as string,
      pageCount: row.page_count as number,
      sentenceCount: row.sentence_count as number,
      lastPage: row.last_page as number,
      pages,
      overview,
      guide,
      guideProgress,
      hasPdf: Boolean(row.pdf_file),
      createdAt: new Date(row.created_at as number).toISOString(),
    },
  });
});

// ---------- User Paper Card & Symbol Bank ----------

app.get("/api/papers/:id/notes", (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare("SELECT * FROM paper_notes WHERE paper_id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) {
    res.json({
      notes: {
        paperId: id,
        problem: "",
        method: "",
        metrics: "",
        limitations: "",
        symbols: [],
        tags: [],
        freeNotes: [],
        updatedAt: 0,
      } satisfies PaperNotes,
    });
    return;
  }
  res.json({
    notes: {
      paperId: id,
      problem: row.problem as string,
      method: row.method as string,
      metrics: row.metrics as string,
      limitations: row.limitations as string,
      symbols: parseJson<SymbolItem[]>(row.symbols_json as string, []),
      tags: parseJson<string[]>(row.tags_json as string, []),
      freeNotes: parseJson<FreeNoteItem[]>(row.free_notes_json as string | null, []),
      updatedAt: row.updated_at as number,
    } satisfies PaperNotes,
  });
});

app.post("/api/papers/:id/notes", (req, res) => {
  const id = Number(req.params.id);
  const body = req.body ?? {};
  const now = Date.now();
  const problem = typeof body.problem === "string" ? body.problem : "";
  const method = typeof body.method === "string" ? body.method : "";
  const metrics = typeof body.metrics === "string" ? body.metrics : "";
  const limitations = typeof body.limitations === "string" ? body.limitations : "";
  const symbols = Array.isArray(body.symbols) ? body.symbols : [];
  const tags = Array.isArray(body.tags) ? body.tags : [];
  const freeNotes = Array.isArray(body.freeNotes) ? body.freeNotes : [];

  db.prepare(
    `INSERT INTO paper_notes (paper_id, problem, method, metrics, limitations, symbols_json, tags_json, free_notes_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(paper_id) DO UPDATE SET
       problem = excluded.problem,
       method = excluded.method,
       metrics = excluded.metrics,
       limitations = excluded.limitations,
       symbols_json = excluded.symbols_json,
       tags_json = excluded.tags_json,
       free_notes_json = excluded.free_notes_json,
       updated_at = excluded.updated_at`,
  ).run(
    id,
    problem,
    method,
    metrics,
    limitations,
    JSON.stringify(symbols),
    JSON.stringify(tags),
    JSON.stringify(freeNotes),
    now,
  );

  res.json({
    notes: { paperId: id, problem, method, metrics, limitations, symbols, tags, freeNotes, updatedAt: now } satisfies PaperNotes,
  });
});

app.get("/api/papers/:id/pdf", (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare("SELECT pdf_file FROM papers WHERE id = ?").get(id) as { pdf_file: string | null } | undefined;
  if (!row?.pdf_file) {
    res.status(404).json({ error: "PDF not found" });
    return;
  }
  const fullPath = path.join(PDF_DIR, row.pdf_file);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: "PDF file missing on disk" });
    return;
  }
  res.setHeader("Content-Type", "application/pdf");
  fs.createReadStream(fullPath).pipe(res);
});

app.post("/api/papers/:id/progress", (req, res) => {
  const id = Number(req.params.id);
  const lastPage = Number(req.body?.lastPage ?? 0);
  db.prepare("UPDATE papers SET last_page = ? WHERE id = ?").run(lastPage, id);
  logActivity("page", id);
  res.json({ ok: true });
});

app.delete("/api/papers/:id", (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare("SELECT pdf_file FROM papers WHERE id = ?").get(id) as { pdf_file: string | null } | undefined;
  if (row?.pdf_file) {
    const fullPath = path.join(PDF_DIR, row.pdf_file);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  }
  db.prepare("DELETE FROM papers WHERE id = ?").run(id);
  db.prepare("DELETE FROM paper_notes WHERE paper_id = ?").run(id);
  db.prepare("DELETE FROM annotations WHERE paper_id = ?").run(id);
  db.prepare("DELETE FROM paper_chats WHERE paper_id = ?").run(id);
  db.prepare("DELETE FROM sentence_explanations WHERE paper_id = ?").run(id);
  db.prepare("DELETE FROM followups WHERE paper_id = ?").run(id);
  db.prepare("DELETE FROM guide_parts WHERE paper_id = ?").run(id);
  res.json({ ok: true });
});

// ---------- Obsidian / Markdown Export ----------

app.get("/api/papers/:id/export", (req, res) => {
  const id = Number(req.params.id);
  const paper = db.prepare("SELECT * FROM papers WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!paper) {
    res.status(404).json({ error: "Paper not found" });
    return;
  }
  const overview = parseJson<PaperOverview | null>(paper.overview_json as string | null, null);
  const notesRow = db.prepare("SELECT * FROM paper_notes WHERE paper_id = ?").get(id) as Record<string, unknown> | undefined;
  const explanations = db
    .prepare("SELECT sentence, result_json FROM sentence_explanations WHERE paper_id = ? ORDER BY created_at ASC")
    .all(id) as { sentence: string; result_json: string }[];
  const chats = db
    .prepare("SELECT page, mode, question, answer FROM paper_chats WHERE paper_id = ? ORDER BY created_at ASC")
    .all(id) as { page: number; mode: string; question: string; answer: string }[];
  const vocabs = db
    .prepare("SELECT word, phonetic, part_of_speech, context_meaning, sentence FROM vocab WHERE paper_id = ? ORDER BY created_at ASC")
    .all(id) as { word: string; phonetic: string; part_of_speech: string; context_meaning: string; sentence: string }[];

  const tags = parseJson<string[]>(notesRow?.tags_json as string | null, []);
  const symbols = parseJson<SymbolItem[]>(notesRow?.symbols_json as string | null, []);
  const freeNotes = parseJson<FreeNoteItem[]>(notesRow?.free_notes_json as string | null, []);

  const lines: string[] = [
    `# ${paper.title as string}`,
    "",
    `- **文件**：\`${paper.file_name as string}\``,
    `- **阅读进度**：第 ${(paper.last_page as number) + 1} / ${paper.page_count as number} 页`,
    `- **标签**：#paper-note ${tags.map((t) => `#${t.replace(/\s+/g, "-")}`).join(" ")}`,
    "",
  ];

  if (notesRow && ((notesRow.problem as string) || (notesRow.method as string) || (notesRow.metrics as string) || (notesRow.limitations as string))) {
    lines.push("## 我的 Paper Card（独立研读笔记）", "");
    if (notesRow.problem) lines.push(`- **研究痛点**：${notesRow.problem as string}`);
    if (notesRow.method) lines.push(`- **核心方法**：${notesRow.method as string}`);
    if (notesRow.metrics) lines.push(`- **关键指标与实验**：${notesRow.metrics as string}`);
    if (notesRow.limitations) lines.push(`- **漏洞与可改进点**：${notesRow.limitations as string}`);
    lines.push("");
  }

  if (symbols.length > 0) {
    lines.push("## 符号与公式物理含义表", "", "| 符号 | 物理/工程含义 | 页码 |", "|---|---|---|");
    for (const s of symbols) {
      lines.push(`| $${s.symbol}$ | ${s.meaning} | p.${s.page} |`);
    }
    lines.push("");
  }

  if (freeNotes.length > 0) {
    lines.push("## 自由观点与原句摘录笔记", "");
    for (const fn of freeNotes) {
      lines.push(`### [${fn.category} · p.${fn.page}] ${fn.title || "随记"}`, "");
      if (fn.quote) lines.push(`> ${fn.quote}`, "");
      if (fn.content) lines.push(fn.content, "");
    }
  }

  if (overview) {
    lines.push("## AI 骨架导读参考", "", `**痛点**：${overview.problem}`, "", `**方法**：${overview.method}`, "", "**核心贡献**：");
    for (const c of overview.contributions) lines.push(`- ${c}`);
    lines.push("");
  }

  if (vocabs.length > 0) {
    lines.push("## 术语与生词", "");
    for (const v of vocabs) {
      lines.push(`- **[[${v.word}]]** ${v.phonetic} (${v.part_of_speech})：${v.context_meaning}`);
    }
    lines.push("");
  }

  if (explanations.length > 0) {
    lines.push("## 精读句解笔记", "");
    for (const e of explanations) {
      const exp = parseJson<SentenceExplanation | null>(e.result_json, null);
      if (!exp) continue;
      lines.push(`> ${e.sentence}`, "", `- **直译**：${exp.translation}`, `- **直觉**：${exp.plainExplanation}`, "");
    }
  }

  if (chats.length > 0) {
    lines.push("## 边看边问 / 费曼记录", "");
    for (const c of chats) {
      lines.push(`### [P.${c.page + 1} · ${c.mode}] ${c.question}`, "", c.answer, "");
    }
  }

  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.send(lines.join("\n"));
});

// ---------- Word Lookup ----------

app.post("/api/word/lookup", async (req, res) => {
  try {
    const { word, sentence } = req.body as { word: string; sentence: string };
    const clean = (word || "").trim();
    if (!clean) {
      res.status(400).json({ error: "Missing word" });
      return;
    }
    const key = hashStr(`${clean}::${sentence || ""}`);
    const cached = db.prepare("SELECT result_json FROM word_lookups WHERE lookup_key = ?").get(key) as
      | { result_json: string }
      | undefined;
    if (cached && hasConfiguredAI()) {
      const entry = parseJson<WordEntry | null>(cached.result_json, null);
      if (entry && !entry.contextMeaning.includes("离线")) {
        logActivity("word");
        res.json({ entry, cached: true });
        return;
      }
    }
    const entry = await aiLookupWord(clean, sentence || "");
    if (hasConfiguredAI()) {
      db.prepare(
        "INSERT OR REPLACE INTO word_lookups (lookup_key, word, sentence, result_json, created_at) VALUES (?, ?, ?, ?, ?)",
      ).run(key, clean, sentence || "", JSON.stringify(entry), Date.now());
    }
    logActivity("word");
    res.json({ entry, cached: false });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "查词失败" });
  }
});

app.post("/api/term/lookup", async (req, res) => {
  try {
    const { term, sentence, paperTitle } = req.body as {
      term: string;
      sentence?: string;
      paperTitle?: string;
    };
    const clean = (term || "").trim().replace(/\s+/g, " ");
    if (!clean) {
      res.status(400).json({ error: "Missing term" });
      return;
    }
    const key = hashStr(`term::${clean.toLowerCase()}::${sentence || ""}`);
    const cached = db.prepare("SELECT result_json FROM word_lookups WHERE lookup_key = ?").get(key) as
      | { result_json: string }
      | undefined;
    if (cached && hasConfiguredAI()) {
      const entry = parseJson<TermEntry | null>(cached.result_json, null);
      if (entry && !entry.contextRole.includes("AI 设置")) {
        logActivity("word");
        res.json({ entry, cached: true });
        return;
      }
    }
    const entry = await aiLookupTerm(clean, sentence || "", paperTitle);
    if (hasConfiguredAI()) {
      db.prepare(
        "INSERT OR REPLACE INTO word_lookups (lookup_key, word, sentence, result_json, created_at) VALUES (?, ?, ?, ?, ?)",
      ).run(key, clean, sentence || "", JSON.stringify(entry), Date.now());
    }
    logActivity("word");
    res.json({ entry, cached: false });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "查术语失败" });
  }
});

// ---------- Sentence Explanation & Followups ----------

app.post("/api/sentence/explain", async (req, res) => {
  try {
    const { paperId, sentence, pageContext } = req.body as {
      paperId: number;
      sentence: string;
      pageContext?: string;
    };
    const paper = db.prepare("SELECT title FROM papers WHERE id = ?").get(paperId) as { title: string } | undefined;
    const sHash = hashStr(sentence);
    const cached = db
      .prepare("SELECT result_json FROM sentence_explanations WHERE paper_id = ? AND sentence_hash = ?")
      .get(paperId, sHash) as { result_json: string } | undefined;

    let explanation: SentenceExplanation | null = null;
    if (cached) {
      const parsed = parseJson<SentenceExplanation | null>(cached.result_json, null);
      if (parsed && (!hasConfiguredAI() || !parsed.translation.includes("【离线预览模式】"))) {
        explanation = parsed;
      }
    }
    if (!explanation) {
      explanation = await aiExplainSentence(sentence, pageContext || "", paper?.title || "Paper");
      if (hasConfiguredAI()) {
        db.prepare(
          "INSERT OR REPLACE INTO sentence_explanations (paper_id, sentence_hash, sentence, result_json, created_at) VALUES (?, ?, ?, ?, ?)",
        ).run(paperId, sHash, sentence, JSON.stringify(explanation), Date.now());
      }
    }
    const followups = db
      .prepare("SELECT id, question, answer, created_at FROM followups WHERE paper_id = ? AND sentence_hash = ? ORDER BY created_at ASC")
      .all(paperId, sHash) as { id: number; question: string; answer: string; created_at: number }[];
    logActivity("sentence", paperId);
    res.json({ explanation, followups, sentenceHash: sHash });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "句解失败" });
  }
});

app.post("/api/sentence/followup", async (req, res) => {
  try {
    const { paperId, sentence, question, pageContext } = req.body as {
      paperId: number;
      sentence: string;
      question: string;
      pageContext?: string;
    };
    const paper = db.prepare("SELECT title FROM papers WHERE id = ?").get(paperId) as { title: string } | undefined;
    const sHash = hashStr(sentence);
    const prev = db
      .prepare("SELECT question, answer FROM followups WHERE paper_id = ? AND sentence_hash = ? ORDER BY created_at ASC")
      .all(paperId, sHash) as { question: string; answer: string }[];
    const answer = await aiAskPaperQuestion({
      paperTitle: paper?.title || "Paper",
      pageNumber: 1,
      pageText: pageContext || sentence,
      selectedSentence: sentence,
      question,
      history: prev,
      mode: loadSettings().sparringMode ? "sparring" : "standard",
    });
    const info = db
      .prepare("INSERT INTO followups (paper_id, sentence_hash, question, answer, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(paperId, sHash, question, answer, Date.now());
    logActivity("chat", paperId);
    res.json({ id: Number(info.lastInsertRowid), question, answer });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "追问失败" });
  }
});

// ---------- Paper-Level Chat ----------

app.get("/api/papers/:id/chat", (req, res) => {
  const id = Number(req.params.id);
  const rows = db
    .prepare("SELECT id, question, answer, page, mode, created_at FROM paper_chats WHERE paper_id = ? ORDER BY created_at ASC")
    .all(id);
  res.json({ messages: rows });
});

app.post("/api/papers/:id/chat", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { question, page, selectedSentence, mode } = req.body as {
      question: string;
      page: number;
      selectedSentence?: string | null;
      mode?: "sparring" | "feynman" | "reviewer" | "standard";
    };
    const paper = db.prepare("SELECT title, content_json FROM papers WHERE id = ?").get(id) as
      | { title: string; content_json: string }
      | undefined;
    if (!paper) {
      res.status(404).json({ error: "Paper not found" });
      return;
    }
    const pages = parseJson<string[][][]>(paper.content_json, []);
    const pageText = (pages[page] ?? []).map((p) => p.join(" ")).join("\n\n");
    const history = db
      .prepare("SELECT question, answer FROM paper_chats WHERE paper_id = ? ORDER BY created_at DESC LIMIT 4")
      .all(id) as { question: string; answer: string }[];
    history.reverse();

    const activeMode = mode || (loadSettings().sparringMode ? "sparring" : "standard");
    const answer = await aiAskPaperQuestion({
      paperTitle: paper.title,
      pageNumber: page + 1,
      pageText,
      selectedSentence,
      question,
      history,
      mode: activeMode,
    });
    const info = db
      .prepare("INSERT INTO paper_chats (paper_id, question, answer, page, mode, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, question, answer, page, activeMode, Date.now());
    logActivity("chat", id);
    res.json({
      message: {
        id: Number(info.lastInsertRowid),
        question,
        answer,
        page,
        mode: activeMode,
        created_at: Date.now(),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "问答失败" });
  }
});

// ---------- Overview & Companion Guide ----------

app.post("/api/papers/:id/overview", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const paper = db.prepare("SELECT title, content_json FROM papers WHERE id = ?").get(id) as
      | { title: string; content_json: string }
      | undefined;
    if (!paper) {
      res.status(404).json({ error: "Paper not found" });
      return;
    }
    const pages = parseJson<string[][][]>(paper.content_json, []);
    const samplePages = [...pages.slice(0, 3), ...(pages.length > 5 ? pages.slice(-2) : [])];
    const sampleText = samplePages.map((p) => p.map((para) => para.join(" ")).join("\n")).join("\n\n");
    const overview = await aiGenerateOverview(paper.title, sampleText);
    db.prepare("UPDATE papers SET overview_json = ? WHERE id = ?").run(JSON.stringify(overview), id);
    res.json({ overview });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "导读生成失败" });
  }
});

app.post("/api/papers/:id/guide/start", (req, res) => {
  const id = Number(req.params.id);
  const force = Boolean(req.body?.force);
  const paper = db.prepare("SELECT content_json, guide_json FROM papers WHERE id = ?").get(id) as
    | { content_json: string; guide_json: string | null }
    | undefined;
  if (!paper) {
    res.status(404).json({ error: "Paper not found" });
    return;
  }
  if (paper.guide_json && !force) {
    const total = Math.max(1, Math.ceil(flattenParas(paper.content_json).length / GUIDE_CHUNK_SIZE));
    res.json({ state: "ready", done: total, total });
    return;
  }
  if (force) {
    db.prepare("DELETE FROM guide_parts WHERE paper_id = ?").run(id);
    db.prepare("UPDATE papers SET guide_json = NULL WHERE id = ?").run(id);
  }
  const paras = flattenParas(paper.content_json);
  const totalChunks = Math.min(24, Math.max(1, Math.ceil(paras.length / GUIDE_CHUNK_SIZE)));
  db.prepare("UPDATE papers SET guide_progress_json = ? WHERE id = ?").run(
    JSON.stringify({ chunkSize: GUIDE_CHUNK_SIZE, totalChunks }),
    id,
  );
  const done = (db.prepare("SELECT COUNT(*) as c FROM guide_parts WHERE paper_id = ?").get(id) as { c: number }).c;
  res.json({ state: "generating", done, total: totalChunks });
});

app.post("/api/papers/:id/guide/chunk", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const chunkIndex = Number(req.body?.chunkIndex ?? 0);
    const paper = db.prepare("SELECT title, content_json, guide_progress_json FROM papers WHERE id = ?").get(id) as
      | { title: string; content_json: string; guide_progress_json: string | null }
      | undefined;
    if (!paper) {
      res.status(404).json({ error: "Paper not found" });
      return;
    }
    const progress = parseJson<{ chunkSize: number; totalChunks: number }>(paper.guide_progress_json, {
      chunkSize: GUIDE_CHUNK_SIZE,
      totalChunks: 1,
    });
    const paras = flattenParas(paper.content_json);
    const slice = paras.slice(chunkIndex * progress.chunkSize, (chunkIndex + 1) * progress.chunkSize);
    if (slice.length > 0) {
      const sections = await aiGenerateGuideChunk(paper.title, slice);
      db.prepare(
        "INSERT OR REPLACE INTO guide_parts (paper_id, chunk_index, sections_json, created_at) VALUES (?, ?, ?, ?)",
      ).run(id, chunkIndex, JSON.stringify(sections), Date.now());
    }
    const parts = db
      .prepare("SELECT chunk_index, sections_json FROM guide_parts WHERE paper_id = ? ORDER BY chunk_index ASC")
      .all(id) as { chunk_index: number; sections_json: string }[];
    if (parts.length >= progress.totalChunks) {
      const allSections: GuideSection[] = [];
      for (const p of parts) {
        allSections.push(...parseJson<GuideSection[]>(p.sections_json, []));
      }
      db.prepare("UPDATE papers SET guide_json = ?, guide_progress_json = NULL WHERE id = ?").run(
        JSON.stringify({ sections: allSections }),
        id,
      );
      res.json({ state: "ready", done: progress.totalChunks, total: progress.totalChunks });
      return;
    }
    res.json({ state: "generating", done: parts.length, total: progress.totalChunks });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "伴读分块生成失败" });
  }
});

// ---------- Annotations ----------

app.get("/api/papers/:id/annotations/:page", (req, res) => {
  const id = Number(req.params.id);
  const page = Number(req.params.page);
  const row = db
    .prepare("SELECT strokes_json FROM annotations WHERE paper_id = ? AND page = ?")
    .get(id, page) as { strokes_json: string } | undefined;
  res.json({ strokes: parseJson(row?.strokes_json, []) });
});

app.post("/api/papers/:id/annotations/:page", (req, res) => {
  const id = Number(req.params.id);
  const page = Number(req.params.page);
  const strokes = Array.isArray(req.body?.strokes) ? req.body.strokes : [];
  const now = Date.now();
  db.prepare(
    "INSERT INTO annotations (paper_id, page, strokes_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(paper_id, page) DO UPDATE SET strokes_json = excluded.strokes_json, updated_at = excluded.updated_at",
  ).run(id, page, JSON.stringify(strokes), now, now);
  res.json({ ok: true });
});

// ---------- Vocab ----------

app.get("/api/vocab", (req, res) => {
  const status = String(req.query.status || "all");
  const rows =
    status === "learning" || status === "known"
      ? (db.prepare("SELECT * FROM vocab WHERE status = ? ORDER BY created_at DESC").all(status) as Record<string, unknown>[])
      : (db.prepare("SELECT * FROM vocab ORDER BY created_at DESC").all() as Record<string, unknown>[]);

  res.json({
    entries: rows.map((r) => ({
      id: r.id as number,
      word: r.word as string,
      phonetic: r.phonetic as string,
      partOfSpeech: r.part_of_speech as string,
      commonMeanings: parseJson<string[]>(r.meanings_json as string, []),
      contextMeaning: r.context_meaning as string,
      memoryTip: r.memory_tip as string,
      sentence: r.sentence as string,
      paperId: (r.paper_id as number | null) ?? null,
      paperTitle: r.paper_title as string,
      status: r.status as "learning" | "known",
      kind: (r.kind as "word" | "term" | undefined) || "word",
      termMeta: r.term_meta_json ? parseJson<TermEntry | undefined>(r.term_meta_json as string, undefined) : undefined,
      createdAt: new Date(r.created_at as number).toISOString(),
    })),
  });
});

app.post("/api/vocab", (req, res) => {
  const { entry, sentence, paperId, paperTitle, kind, termMeta } = req.body as {
    entry: WordEntry;
    sentence: string;
    paperId?: number;
    paperTitle: string;
    kind?: "word" | "term";
    termMeta?: TermEntry;
  };
  const existing = db
    .prepare("SELECT id, term_meta_json FROM vocab WHERE LOWER(word) = LOWER(?)")
    .get(entry.word) as { id: number; term_meta_json?: string | null } | undefined;
  if (existing) {
    if (kind === "term" && termMeta && !existing.term_meta_json) {
      db.prepare("UPDATE vocab SET kind = 'term', term_meta_json = ? WHERE id = ?").run(
        JSON.stringify(termMeta),
        existing.id,
      );
    }
    res.json({ id: existing.id, alreadySaved: true });
    return;
  }
  const resolvedKind = kind ?? (termMeta ? "term" : "word");
  const info = db
    .prepare(
      "INSERT INTO vocab (word, phonetic, part_of_speech, meanings_json, context_meaning, memory_tip, sentence, paper_id, paper_title, status, kind, term_meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'learning', ?, ?, ?)",
    )
    .run(
      entry.word,
      entry.phonetic || "",
      entry.partOfSpeech || "",
      JSON.stringify(entry.commonMeanings || []),
      entry.contextMeaning || "",
      entry.memoryTip || "",
      sentence || "",
      paperId ?? null,
      paperTitle || "",
      resolvedKind,
      termMeta ? JSON.stringify(termMeta) : null,
      Date.now(),
    );
  logActivity("vocab", paperId);
  res.json({ id: Number(info.lastInsertRowid), alreadySaved: false });
});

app.patch("/api/vocab/:id", (req, res) => {
  const id = Number(req.params.id);
  const status = req.body?.status === "known" ? "known" : "learning";
  db.prepare("UPDATE vocab SET status = ? WHERE id = ?").run(status, id);
  res.json({ ok: true });
});

app.delete("/api/vocab/:id", (req, res) => {
  const id = Number(req.params.id);
  db.prepare("DELETE FROM vocab WHERE id = ?").run(id);
  res.json({ ok: true });
});

// ---------- Static Frontend (Production) ----------

const clientDist = path.resolve(process.cwd(), "dist/client");
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

const PORT = Number(process.env.PORT || 3847);
app.listen(PORT, "127.0.0.1", () => {
  console.log(`[Paper Reader Studio] Server ready at http://127.0.0.1:${PORT}`);
});
