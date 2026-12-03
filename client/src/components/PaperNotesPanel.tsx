import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import katex from "katex";
import {
  ArrowUpRight,
  Check,
  Copy,
  FileEdit,
  Highlighter,
  Lightbulb,
  MapPin,
  Plus,
  Quote,
  Sigma,
  Sparkles,
  Trash2,
  Underline,
  X,
} from "lucide-react";
import {
  api,
  type FreeNoteItem,
  type NoteAnchorRect,
  type NoteColor,
  type NoteMarkStyle,
  type SymbolItem,
} from "../api";

const MARK_COLORS: { id: NoteColor; label: string; dot: string; border: string }[] = [
  { id: "gold", label: "藤黄", dot: "#d49b1a", border: "#c48b12" },
  { id: "blue", label: "群青", dot: "#3469bd", border: "#2b5ca8" },
  { id: "emerald", label: "竹青", dot: "#2a8f65", border: "#237a57" },
  { id: "red", label: "朱砂", dot: "#c84335", border: "#b83b2e" },
];

const CATEGORIES: { id: FreeNoteItem["category"]; label: string; tone: string }[] = [
  { id: "quote", label: "摘录", tone: "bg-[var(--accent2-soft)] text-[var(--accent2)]" },
  { id: "idea", label: "观点", tone: "bg-[var(--emerald-soft)] text-[var(--emerald)]" },
  { id: "question", label: "疑问", tone: "bg-[var(--gold-soft)] text-[var(--gold)]" },
  { id: "critique", label: "批注", tone: "bg-[var(--accent-soft)] text-[var(--accent)]" },
  { id: "note", label: "随记", tone: "bg-[var(--bg-subtle)] text-[var(--dim)]" },
];

export function PaperNotesPanel({
  paperId,
  currentPage,
  lastSentence,
  pendingQuote,
  activeNoteId,
  onClearPendingQuote,
  onJumpPage,
  onFocusNote,
  onSendToSparring,
  onClose,
}: {
  paperId: number;
  currentPage: number;
  lastSentence: string | null;
  pendingQuote?: { text: string; page: number; rects?: NoteAnchorRect[]; ts: number } | null;
  activeNoteId?: string | null;
  onClearPendingQuote?: () => void;
  onJumpPage: (pageIdx: number) => void;
  onFocusNote?: (note: FreeNoteItem) => void;
  onSendToSparring: (mode: "feynman" | "reviewer", text: string) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"free" | "card" | "symbols">("free");
  const [problem, setProblem] = useState("");
  const [method, setMethod] = useState("");
  const [metrics, setMetrics] = useState("");
  const [limitations, setLimitations] = useState("");
  const [symbols, setSymbols] = useState<SymbolItem[]>([]);
  const [freeNotes, setFreeNotes] = useState<FreeNoteItem[]>([]);
  const [tagsText, setTagsText] = useState("");
  const [savedFlag, setSavedFlag] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Free note composer state
  const [category, setCategory] = useState<FreeNoteItem["category"]>("idea");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteQuote, setNoteQuote] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [notePage, setNotePage] = useState(currentPage + 1);
  const [noteRects, setNoteRects] = useState<NoteAnchorRect[] | undefined>(undefined);
  const [noteMarkStyle, setNoteMarkStyle] = useState<NoteMarkStyle>("highlight");
  const [noteColor, setNoteColor] = useState<NoteColor>("gold");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);

  // Symbol adder state
  const [symInput, setSymInput] = useState("");
  const [meaningInput, setMeaningInput] = useState("");

  useEffect(() => {
    setNotePage(currentPage + 1);
  }, [currentPage]);

  // Auto-fill when user clicks "引用到笔记" / "送入侧栏" from PDF or Sentence panel
  useEffect(() => {
    if (pendingQuote?.text) {
      setTab("free");
      setCategory("quote");
      setNoteQuote(pendingQuote.text);
      setNotePage(pendingQuote.page);
      setNoteRects(pendingQuote.rects && pendingQuote.rects.length > 0 ? pendingQuote.rects : undefined);
      onClearPendingQuote?.();
    }
  }, [pendingQuote, onClearPendingQuote]);

  // Switch to free tab when jumping from a PDF margin pin
  useEffect(() => {
    if (activeNoteId) {
      setTab("free");
    }
  }, [activeNoteId]);

  const notesQuery = useQuery({
    queryKey: ["paperNotes", paperId],
    queryFn: () => api.getPaperNotes(paperId),
  });

  useEffect(() => {
    if (notesQuery.data?.notes) {
      const n = notesQuery.data.notes;
      setProblem(n.problem);
      setMethod(n.method);
      setMetrics(n.metrics);
      setLimitations(n.limitations);
      setSymbols(n.symbols);
      setFreeNotes(n.freeNotes ?? []);
      setTagsText(n.tags.join(", "));
    }
  }, [notesQuery.data]);

  const saveMutation = useMutation({
    mutationFn: (payload: {
      problem: string;
      method: string;
      metrics: string;
      limitations: string;
      symbols: SymbolItem[];
      tags: string[];
      freeNotes: FreeNoteItem[];
    }) => api.savePaperNotes(paperId, payload),
    onSuccess: () => {
      setSavedFlag(true);
      window.setTimeout(() => setSavedFlag(false), 1800);
      queryClient.invalidateQueries({ queryKey: ["paperNotes", paperId] });
      queryClient.invalidateQueries({ queryKey: ["papers"] });
      queryClient.invalidateQueries({ queryKey: ["matrix"] });
    },
  });

  const persist = (overrides?: { symbols?: SymbolItem[]; freeNotes?: FreeNoteItem[]; problem?: string; method?: string; metrics?: string; limitations?: string }) => {
    const parsedTags = tagsText
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    saveMutation.mutate({
      problem: overrides?.problem ?? problem,
      method: overrides?.method ?? method,
      metrics: overrides?.metrics ?? metrics,
      limitations: overrides?.limitations ?? limitations,
      symbols: overrides?.symbols ?? symbols,
      freeNotes: overrides?.freeNotes ?? freeNotes,
      tags: parsedTags,
    });
  };

  const commitFreeNote = () => {
    if (!noteQuote.trim() && !noteContent.trim() && !noteTitle.trim()) return;
    let next: FreeNoteItem[];
    if (editingNoteId) {
      next = freeNotes.map((n) =>
        n.id === editingNoteId
          ? {
              ...n,
              category,
              title: noteTitle.trim(),
              quote: noteQuote.trim(),
              content: noteContent.trim(),
              page: notePage,
              rects: noteRects ?? n.rects,
              markStyle: noteMarkStyle,
              color: noteColor,
            }
          : n,
      );
      setEditingNoteId(null);
    } else {
      const item: FreeNoteItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category,
        title: noteTitle.trim(),
        quote: noteQuote.trim(),
        content: noteContent.trim(),
        page: notePage,
        rects: noteRects,
        markStyle: noteMarkStyle,
        color: noteColor,
        createdAt: Date.now(),
      };
      next = [item, ...freeNotes];
    }
    setFreeNotes(next);
    setNoteTitle("");
    setNoteQuote("");
    setNoteContent("");
    setNoteRects(undefined);
    persist({ freeNotes: next });
  };

  const startEditFreeNote = (item: FreeNoteItem) => {
    setEditingNoteId(item.id);
    setCategory(item.category);
    setNoteTitle(item.title);
    setNoteQuote(item.quote);
    setNoteContent(item.content);
    setNotePage(item.page);
    setNoteRects(item.rects);
    setNoteMarkStyle(item.markStyle ?? "highlight");
    setNoteColor(item.color ?? "gold");
  };

  const removeFreeNote = (id: string) => {
    const next = freeNotes.filter((n) => n.id !== id);
    setFreeNotes(next);
    if (editingNoteId === id) {
      setEditingNoteId(null);
      setNoteTitle("");
      setNoteQuote("");
      setNoteContent("");
    }
    persist({ freeNotes: next });
  };

  const addSymbol = () => {
    if (!symInput.trim() || !meaningInput.trim()) return;
    const next: SymbolItem[] = [
      ...symbols,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: symInput.trim().replace(/^\$+|\$+$/g, ""),
        meaning: meaningInput.trim(),
        page: currentPage + 1,
      },
    ];
    setSymbols(next);
    setSymInput("");
    setMeaningInput("");
    persist({ symbols: next });
  };

  const removeSymbol = (id: string) => {
    const next = symbols.filter((s) => s.id !== id);
    setSymbols(next);
    persist({ symbols: next });
  };

  const appendQuoteToCardField = (field: "problem" | "method" | "metrics" | "limitations") => {
    if (!lastSentence) return;
    const quoted = `“${lastSentence}” (p.${currentPage + 1})`;
    if (field === "problem") {
      const v = problem ? `${problem}\n${quoted}` : quoted;
      setProblem(v);
      persist({ problem: v });
    } else if (field === "method") {
      const v = method ? `${method}\n${quoted}` : quoted;
      setMethod(v);
      persist({ method: v });
    } else if (field === "metrics") {
      const v = metrics ? `${metrics}\n${quoted}` : quoted;
      setMetrics(v);
      persist({ metrics: v });
    } else {
      const v = limitations ? `${limitations}\n${quoted}` : quoted;
      setLimitations(v);
      persist({ limitations: v });
    }
  };

  const buildSummaryForSparring = () => {
    const parts: string[] = [];
    if (problem.trim()) parts.push(`【研究痛点】${problem.trim()}`);
    if (method.trim()) parts.push(`【核心方法】${method.trim()}`);
    if (metrics.trim()) parts.push(`【关键实验/指标】${metrics.trim()}`);
    if (limitations.trim()) parts.push(`【发现的漏洞/改进设想】${limitations.trim()}`);
    if (freeNotes.length > 0) {
      parts.push("【我的自由观点与摘录】");
      for (const n of freeNotes.slice(0, 6)) {
        parts.push(`- (p.${n.page}) ${n.title ? `${n.title}: ` : ""}${n.content || n.quote}`);
      }
    }
    return parts.join("\n");
  };

  const previewHtml = symInput.trim()
    ? katex.renderToString(symInput.trim().replace(/^\$+|\$+$/g, ""), { displayMode: false, throwOnError: false })
    : "";

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[var(--border)] px-4 py-3">
        <div className="flex items-center justify-between">
          <span className="serif-sc text-sm font-bold">笔记</span>
          <div className="flex items-center gap-2">
            {savedFlag && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--emerald)]">
                <Check className="h-3.5 w-3.5" /> 已保存
              </span>
            )}
            <button type="button" onClick={onClose} className="rounded-lg p-1 text-[var(--dim)] hover:bg-[var(--bg-subtle)]">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 3 Tabs */}
        <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-subtle)] p-1 text-[11px]">
          <button
            type="button"
            onClick={() => setTab("free")}
            className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 font-medium transition ${
              tab === "free" ? "bg-[var(--surface)] text-[var(--emerald)] shadow-xs" : "text-[var(--dim)]"
            }`}
          >
            <Lightbulb className="h-3.5 w-3.5" /> 随记 ({freeNotes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("card")}
            className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 font-medium transition ${
              tab === "card" ? "bg-[var(--surface)] text-[var(--accent)] shadow-xs" : "text-[var(--dim)]"
            }`}
          >
            <FileEdit className="h-3.5 w-3.5" /> 摘要卡
          </button>
          <button
            type="button"
            onClick={() => setTab("symbols")}
            className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 font-medium transition ${
              tab === "symbols" ? "bg-[var(--surface)] text-[var(--accent2)] shadow-xs" : "text-[var(--dim)]"
            }`}
          >
            <Sigma className="h-3.5 w-3.5" /> 符号表 ({symbols.length})
          </button>
        </div>
      </div>

      {/* TAB 1: Unlimited Free Notes / Viewpoints / Quotes */}
      {tab === "free" && (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="space-y-2.5 border-b border-[var(--border)] bg-[var(--bg-subtle)] p-3.5 text-xs">
            <div className="flex flex-wrap gap-1">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategory(c.id)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                    category === c.id ? c.tone + " ring-1 ring-current" : "bg-[var(--surface)] text-[var(--dim)]"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {noteQuote ? (
              <div className="relative rounded-xl border-l-3 border-[var(--accent2)] bg-[var(--surface)] py-2 pr-7 pl-3">
                <div className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold text-[var(--accent2)]">
                  <Quote className="h-3 w-3" /> 引用原句（p.{notePage}）
                </div>
                <textarea
                  rows={2}
                  value={noteQuote}
                  onChange={(e) => setNoteQuote(e.target.value)}
                  className="serif-en w-full resize-none bg-transparent text-[11px] italic leading-relaxed outline-none"
                />
                <button
                  type="button"
                  onClick={() => setNoteQuote("")}
                  title="移除引用"
                  className="absolute top-2 right-2 text-[var(--dim)] hover:text-[var(--accent)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              lastSentence && (
                <button
                  type="button"
                  onClick={() => {
                    setNoteQuote(lastSentence);
                    setNotePage(currentPage + 1);
                  }}
                  className="flex w-full items-center gap-1.5 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-left text-[11px] text-[var(--dim)] transition hover:border-[var(--accent2)] hover:text-[var(--accent2)]"
                >
                  <Quote className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">引用最近选中句：{lastSentence}</span>
                </button>
              )
            )}

            <input
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="标题（可选）"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--emerald)]"
            />
            <textarea
              rows={2}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="记录笔记或想法…"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs leading-relaxed outline-none focus:border-[var(--emerald)]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="mono text-[10px] text-[var(--dim)]">p.{notePage}</span>
                <div className="flex rounded-md border border-[var(--border)] bg-[var(--surface)] p-0.5">
                  <button
                    type="button"
                    title="荧光笔高亮"
                    onClick={() => setNoteMarkStyle("highlight")}
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      noteMarkStyle === "highlight" ? "bg-[var(--text)] text-[var(--bg)]" : "text-[var(--dim)]"
                    }`}
                  >
                    <Highlighter className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="下划线标记"
                    onClick={() => setNoteMarkStyle("underline")}
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      noteMarkStyle === "underline" ? "bg-[var(--text)] text-[var(--bg)]" : "text-[var(--dim)]"
                    }`}
                  >
                    <Underline className="h-3 w-3" />
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  {MARK_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      title={c.label}
                      onClick={() => setNoteColor(c.id)}
                      className={`h-3.5 w-3.5 rounded-full transition ${
                        noteColor === c.id ? "scale-125 ring-1 ring-[var(--text)]" : "opacity-65 hover:opacity-100"
                      }`}
                      style={{ backgroundColor: c.dot }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {editingNoteId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingNoteId(null);
                      setNoteTitle("");
                      setNoteQuote("");
                      setNoteContent("");
                      setNoteRects(undefined);
                    }}
                    className="rounded-lg px-2 py-1 text-[11px] text-[var(--dim)]"
                  >
                    取消
                  </button>
                )}
                <button
                  type="button"
                  onClick={commitFreeNote}
                  disabled={!noteQuote.trim() && !noteContent.trim() && !noteTitle.trim()}
                  className="inline-flex items-center gap-1 rounded-xl bg-[var(--emerald)] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" /> {editingNoteId ? "保存修改" : "添加"}
                </button>
              </div>
            </div>
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
            {freeNotes.length === 0 ? (
              <div className="py-10 text-center text-xs leading-relaxed text-[var(--dim)]">
                <p>暂无笔记</p>
                <p className="mt-1 text-[11px]">
                  切换顶栏「划选」可直接拖选并引用原文。
                </p>
              </div>
            ) : (
              freeNotes.map((item) => {
                const meta = CATEGORIES.find((c) => c.id === item.category) ?? CATEGORIES[4]!;
                const colorMeta = MARK_COLORS.find((c) => c.id === (item.color ?? "gold")) ?? MARK_COLORS[0]!;
                const isActive = activeNoteId === item.id;
                const hasAnchor = Boolean((item.rects && item.rects.length > 0) || item.quote);
                return (
                  <div
                    key={item.id}
                    className={`space-y-2 rounded-2xl border bg-[var(--bg)] p-3.5 text-xs transition ${
                      isActive ? "border-[var(--accent)] ring-1 ring-[var(--accent)]/30" : "border-[var(--border)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {hasAnchor && (
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            title={item.markStyle === "underline" ? "原文已加下划线" : "原文已荧光高亮"}
                            style={{ backgroundColor: colorMeta.dot }}
                          />
                        )}
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.tone}`}>
                          {meta.label}
                        </span>
                        {item.title && <span className="truncate font-semibold">{item.title}</span>}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => (onFocusNote ? onFocusNote(item) : onJumpPage(Math.max(0, item.page - 1)))}
                          title="定位到原文对应句子"
                          className="mono inline-flex items-center gap-0.5 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--dim)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                        >
                          <MapPin className="h-2.5 w-2.5" />
                          p.{item.page}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditFreeNote(item)}
                          title="编辑"
                          className="p-1 text-[var(--dim)] hover:text-[var(--accent2)]"
                        >
                          <FileEdit className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFreeNote(item.id)}
                          title="删除"
                          className="p-1 text-[var(--dim)] hover:text-[var(--accent)]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {item.quote && (
                      <div
                        onClick={() => onFocusNote?.(item)}
                        title="点击定位原文高亮处"
                        className="group relative cursor-pointer rounded-xl bg-[var(--surface)] px-3 py-2 transition hover:bg-[var(--bg-subtle)]/60"
                        style={{ borderLeft: `3px solid ${colorMeta.border}` }}
                      >
                        <p className="serif-en select-text text-[11px] italic leading-relaxed text-[var(--dim)]">
                          “{item.quote}”
                        </p>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            await navigator.clipboard.writeText(item.quote);
                            setCopiedId(item.id);
                            setTimeout(() => setCopiedId(null), 1500);
                          }}
                          title="复制原句"
                          className="absolute top-1.5 right-1.5 rounded bg-[var(--bg-subtle)] p-1 text-[var(--dim)] opacity-0 transition group-hover:opacity-100 hover:text-[var(--text)]"
                        >
                          {copiedId === item.id ? <Check className="h-3 w-3 text-[var(--emerald)]" /> : <Copy className="h-3 w-3" />}
                        </button>
                      </div>
                    )}

                    {item.content && <p className="whitespace-pre-wrap leading-relaxed">{item.content}</p>}
                  </div>
                );
              })
            )}
          </div>

          {freeNotes.length > 0 && (
            <div className="grid grid-cols-2 gap-2 border-t border-[var(--border)] p-3">
              <button
                type="button"
                onClick={() => {
                  const text = buildSummaryForSparring();
                  if (text) onSendToSparring("feynman", `请检查我整理的笔记是否有遗漏或偏差：\n\n${text}`);
                }}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--accent2)] bg-[var(--accent2-soft)] py-2 text-[11px] font-semibold text-[var(--accent2)] transition hover:bg-[var(--accent2)] hover:text-white"
              >
                <Sparkles className="h-3.5 w-3.5" /> 复述检验
              </button>
              <button
                type="button"
                onClick={() => {
                  const text = buildSummaryForSparring();
                  if (text) onSendToSparring("reviewer", `请以审稿人角度检查这些笔记与想法的潜在漏洞：\n\n${text}`);
                }}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] py-2 text-[11px] font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white"
              >
                <Sparkles className="h-3.5 w-3.5" /> 评审检查
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Structured 4-field Paper Card (feeds Literature Matrix) */}
      {tab === "card" && (
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4 text-xs">
          <p className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-[11px] leading-relaxed text-[var(--dim)]">
            填写后自动汇总至「文献对比」表格。
          </p>

          {(
            [
              ["problem", "研究问题", problem, setProblem, "text-[var(--accent)]", 2],
              ["method", "核心方法", method, setMethod, "text-[var(--accent2)]", 3],
              ["metrics", "实验与指标", metrics, setMetrics, "text-[var(--emerald)]", 2],
              ["limitations", "局限与想法", limitations, setLimitations, "text-[var(--gold)]", 2],
            ] as const
          ).map(([key, label, val, setter, color, rows]) => (
            <div key={key}>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className={`font-semibold ${color}`}>{label}</label>
                {lastSentence && (
                  <button
                    type="button"
                    onClick={() => appendQuoteToCardField(key)}
                    className="shrink-0 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--dim)] hover:text-[var(--accent2)]"
                  >
                    + 引用原句
                  </button>
                )}
              </div>
              <textarea
                rows={rows}
                value={val}
                onChange={(e) => setter(e.target.value)}
                onBlur={() => persist()}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5 text-xs leading-relaxed outline-none focus:border-[var(--accent)]"
              />
            </div>
          ))}

          <div>
            <label className="mb-1 block font-medium text-[var(--dim)]">标签（逗号分隔）</label>
            <input
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              onBlur={() => persist()}
              placeholder="例如：SemCom, DP, Survey"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                persist();
                const text = buildSummaryForSparring();
                if (text) onSendToSparring("feynman", `请检查我整理的摘要笔记是否有遗漏或偏差：\n\n${text}`);
              }}
              className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--accent2)] bg-[var(--accent2-soft)] py-2 text-[11px] font-semibold text-[var(--accent2)] transition hover:bg-[var(--accent2)] hover:text-white"
            >
              <Sparkles className="h-3.5 w-3.5" /> 复述检验
            </button>
            <button
              type="button"
              onClick={() => {
                persist();
                const text = buildSummaryForSparring();
                if (text) onSendToSparring("reviewer", `请以审稿人角度检查这些笔记与想法的潜在漏洞：\n\n${text}`);
              }}
              className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] py-2 text-[11px] font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white"
            >
              <Sparkles className="h-3.5 w-3.5" /> 评审检查
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: Symbol Glossary */}
      {tab === "symbols" && (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="space-y-2.5 border-b border-[var(--border)] bg-[var(--bg-subtle)] p-4 text-xs">
            <p className="text-[11px] text-[var(--dim)]">
              记录第 <strong>{currentPage + 1}</strong> 页公式符号（支持 LaTeX）
            </p>
            <div className="flex min-w-0 items-center gap-2">
              <input
                value={symInput}
                onChange={(e) => setSymInput(e.target.value)}
                placeholder="符号，如 \epsilon"
                className="mono w-24 min-w-0 shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent2)]"
              />
              <input
                value={meaningInput}
                onChange={(e) => setMeaningInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addSymbol()}
                placeholder="含义"
                className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent2)]"
              />
              <button
                type="button"
                onClick={addSymbol}
                disabled={!symInput.trim() || !meaningInput.trim()}
                title="添加符号"
                className="shrink-0 rounded-xl bg-[var(--accent2)] px-3 py-1.5 text-white disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
            {previewHtml && (
              <div className="flex items-center gap-2 text-[11px] text-[var(--dim)]">
                <span>预览：</span>
                <span className="rounded bg-[var(--surface)] px-2 py-0.5 text-[var(--text)]" dangerouslySetInnerHTML={{ __html: previewHtml }} />
              </div>
            )}
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto p-4">
            {symbols.length === 0 ? (
              <p className="py-10 text-center text-xs text-[var(--dim)]">
                暂无符号记录。
              </p>
            ) : (
              symbols.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="min-w-[36px] rounded-lg bg-[var(--accent2-soft)] px-2 py-1 text-center text-sm text-[var(--accent2)]"
                      dangerouslySetInnerHTML={{
                        __html: katex.renderToString(s.symbol, { displayMode: false, throwOnError: false }),
                      }}
                    />
                    <span className="text-xs leading-snug">{s.meaning}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onJumpPage(Math.max(0, s.page - 1))}
                      className="mono inline-flex items-center gap-0.5 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--dim)] hover:text-[var(--accent)]"
                    >
                      p.{s.page}
                      <ArrowUpRight className="h-2.5 w-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSymbol(s.id)}
                      className="p-1 text-[var(--dim)] hover:text-[var(--accent)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
