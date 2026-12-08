import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  BarChart3,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Download,
  Eraser,
  Eye,
  FileEdit,
  GraduationCap,
  Hand,
  Highlighter,
  Languages,
  Layers,
  ListTree,
  Loader2,
  MessageSquareText,
  PenTool,
  Quote,
  Redo2,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  TextCursorInput,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import {
  api,
  type ChatMessage,
  type FreeNoteItem,
  type NoteAnchorRect,
  type NoteColor,
  type NoteMarkStyle,
  type PaperDetail,
  type ThemeId,
} from "./api";
import { PdfOverlay, type InkStroke, type InkTool } from "./PdfOverlay";
import { Companion } from "./Companion";
import { BilingualPane } from "./components/BilingualPane";
import { TranslatedPdfPage } from "./components/TranslatedPdfPage";
import { MathText } from "./components/MathText";
import { FocusTimer } from "./components/FocusTimer";
import { PaperAnatomyModal } from "./components/PaperAnatomyModal";
import { PaperNotesPanel } from "./components/PaperNotesPanel";
import { PageHeatmapStrip } from "./components/ReadingReportView";
import { isHeadingParagraph } from "./readingInsights";
import { extractFigures, extractReferences } from "./paperIndexes";

type PanelState =
  | { kind: "word"; word: string; sentence: string }
  | { kind: "term"; term: string; sentence: string }
  | { kind: "sentence"; sentence: string }
  | { kind: "ask"; prefill?: { mode: AskMode; text: string } }
  | { kind: "notes" }
  | { kind: "overview" }
  | null;

type AskMode = "sparring" | "feynman" | "reviewer" | "standard";
type PdfFilter = "none" | "warm" | "dark";

const INK_COLORS = [
  { hex: "#b83b2e", name: "朱砂红" },
  { hex: "#2b4c7e", name: "普鲁士蓝" },
  { hex: "#2e6f52", name: "松烟绿" },
  { hex: "#d99b26", name: "藤黄" },
  { hex: "#1a1c20", name: "徽墨黑" },
];

const THEME_ORDER: ThemeId[] = ["paper", "sepia", "jade", "midnight"];
const THEME_LABELS: Record<ThemeId, string> = {
  paper: "宣纸",
  sepia: "羊皮",
  jade: "竹青",
  midnight: "深夜",
};

function isHeadingPara(sentences: string[]): boolean {
  return isHeadingParagraph(sentences);
}

export function Reader({
  paperId,
  initialPage,
  theme,
  sparringMode,
  aiConfigured,
  onBack,
  onOpenSettings,
  onChangeTheme,
}: {
  paperId: number;
  initialPage?: number;
  theme: ThemeId;
  sparringMode: boolean;
  aiConfigured: boolean;
  onBack: () => void;
  onOpenSettings: () => void;
  onChangeTheme: (next: ThemeId) => void;
}) {
  const queryClient = useQueryClient();
  const paperQuery = useQuery({ queryKey: ["paper", paperId], queryFn: () => api.getPaper(paperId) });
  const vocabQuery = useQuery({ queryKey: ["vocab", "all"], queryFn: () => api.listVocab("all") });
  const notesQuery = useQuery({ queryKey: ["paperNotes", paperId], queryFn: () => api.getPaperNotes(paperId) });
  const insightsQuery = useQuery({ queryKey: ["insights"], queryFn: api.getReadingInsights });

  const [surface, setSurface] = useState<"read" | "bilingual" | "guide">("read");
  const [bilingualLayout, setBilingualLayout] = useState<"split-pdf" | "solo-pdf" | "list">(() => {
    try {
      const saved = localStorage.getItem("paper_reader_bilingual_layout_v1");
      if (saved === "solo-pdf" || saved === "list" || saved === "split-pdf") return saved;
    } catch {
      // ignore storage errors
    }
    return "split-pdf";
  });
  const setBilingualLayoutPersist = (next: "split-pdf" | "solo-pdf" | "list") => {
    setBilingualLayout(next);
    try {
      localStorage.setItem("paper_reader_bilingual_layout_v1", next);
    } catch {
      // ignore storage errors
    }
  };
  const [pageIdx, setPageIdx] = useState<number | null>(initialPage ?? null);
  const [mode, setMode] = useState<"word" | "sentence" | "select" | "ink">("word");
  const [leftTab, setLeftTab] = useState<"toc" | "figures" | "refs" | "ink" | "search" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [refQuery, setRefQuery] = useState("");
  const [jumpHistory, setJumpHistory] = useState<number[]>([]);
  const [heatmapOpen, setHeatmapOpen] = useState(false);
  const lastActivityRef = useRef<number>(Date.now());
  const [anatomyOpen, setAnatomyOpen] = useState(false);
  const [pdfFilter, setPdfFilter] = useState<PdfFilter>(theme === "midnight" ? "dark" : "none");
  const [panel, setPanel] = useState<PanelState>(null);
  const [lastSentence, setLastSentence] = useState<string | null>(null);
  const [pendingQuote, setPendingQuote] = useState<{
    text: string;
    page: number;
    rects?: NoteAnchorRect[];
    ts: number;
  } | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Sync default eye-care filter when entering midnight theme
  useEffect(() => {
    if (theme === "midnight" && pdfFilter === "none") setPdfFilter("dark");
    if (theme !== "midnight" && pdfFilter === "dark") setPdfFilter("none");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  // Ink annotation state (v2 normalized strokes, palm rejection ON by default, 50-step undo/redo)
  const [inkTool, setInkTool] = useState<InkTool>("pen");
  const [inkColor, setInkColor] = useState("#1a1c20");
  const [inkWidth, setInkWidth] = useState(2.6);
  const [isHighlighter, setIsHighlighter] = useState(false);
  const [inkPenOnly, setInkPenOnly] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("paper_reader_ink_pen_only_v1");
      return saved === "0" ? false : true;
    } catch {
      return true;
    }
  });
  const toggleInkPenOnly = () => {
    setInkPenOnly((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("paper_reader_ink_pen_only_v1", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const [inkStrokes, setInkStrokes] = useState<InkStroke[]>([]);
  const [inkUndoStack, setInkUndoStack] = useState<InkStroke[][]>([]);
  const [inkRedoStack, setInkRedoStack] = useState<InkStroke[][]>([]);
  const [confirmClearInk, setConfirmClearInk] = useState(false);
  const inkLoadedRef = useRef<string | null>(null);

  const paper = paperQuery.data?.paper;
  const currentPage = pageIdx ?? (paper ? Math.min(paper.lastPage, Math.max(0, paper.pageCount - 1)) : 0);

  const annotationsQuery = useQuery({
    queryKey: ["annotations", paperId, currentPage],
    queryFn: () => api.getAnnotations(paperId, currentPage),
    enabled: Boolean(paper?.hasPdf),
  });

  const annotatedPagesQuery = useQuery({
    queryKey: ["annotatedPages", paperId],
    queryFn: () => api.listAnnotatedPages(paperId),
    enabled: Boolean(paper?.hasPdf),
  });

  useEffect(() => {
    // Reset per-page undo/redo & clear confirmation on page or paper switch
    setInkUndoStack([]);
    setInkRedoStack([]);
    setConfirmClearInk(false);
    inkLoadedRef.current = null;
  }, [paperId, currentPage]);

  useEffect(() => {
    const key = `${paperId}:${currentPage}`;
    if (annotationsQuery.data && inkLoadedRef.current !== key) {
      inkLoadedRef.current = key;
      setInkStrokes(annotationsQuery.data.strokes);
    }
  }, [annotationsQuery.data, paperId, currentPage]);

  const inkSaveMutation = useMutation({
    mutationFn: (args: { page: number; strokes: InkStroke[] }) => api.saveAnnotations(paperId, args.page, args.strokes),
    onSuccess: (_data, vars) => {
      queryClient.setQueryData(["annotations", paperId, vars.page], { strokes: vars.strokes });
      queryClient.invalidateQueries({ queryKey: ["annotatedPages", paperId] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
    },
  });

  const progressMutation = useMutation({
    mutationFn: (lastPage: number) => api.updateProgress(paperId, lastPage),
  });

  const quickNoteMutation = useMutation({
    mutationFn: async (nextFreeNotes: FreeNoteItem[]) => {
      const cur = notesQuery.data?.notes;
      return api.savePaperNotes(paperId, {
        problem: cur?.problem ?? "",
        method: cur?.method ?? "",
        metrics: cur?.metrics ?? "",
        limitations: cur?.limitations ?? "",
        symbols: cur?.symbols ?? [],
        tags: cur?.tags ?? [],
        freeNotes: nextFreeNotes,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["paperNotes", paperId] });
      queryClient.invalidateQueries({ queryKey: ["papers"] });
      queryClient.invalidateQueries({ queryKey: ["matrix"] });
    },
  });

  useEffect(() => {
    if (paper && pageIdx !== null && pageIdx !== paper.lastPage) {
      progressMutation.mutate(pageIdx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageIdx]);

  // Log unique visited page on initial open & every page change (fixes todayPages undercount)
  useEffect(() => {
    if (!paper) return;
    lastActivityRef.current = Date.now();
    void api.logPageVisit(paper.id, currentPage).then(() => {
      queryClient.invalidateQueries({ queryKey: ["insights"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
    });
  }, [paper, currentPage, queryClient]);

  // Auto active reading timer: starts automatically on open, pauses after 3 min idle, resumes on any interaction
  useEffect(() => {
    if (!paper) return;
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    const events: (keyof WindowEventMap)[] = ["mousemove", "mousedown", "keydown", "wheel", "touchstart", "scroll"];
    events.forEach((ev) => window.addEventListener(ev, markActive, { passive: true }));

    const IDLE_LIMIT_MS = 3 * 60 * 1000;
    const TICK_SEC = 15;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - lastActivityRef.current < IDLE_LIMIT_MS) {
        void api.logDwell(paper.id, currentPage, TICK_SEC).then(() => {
          queryClient.invalidateQueries({ queryKey: ["analytics"] });
          queryClient.invalidateQueries({ queryKey: ["insights"] });
        });
      }
    }, TICK_SEC * 1000);

    return () => {
      window.clearInterval(timer);
      events.forEach((ev) => window.removeEventListener(ev, markActive));
    };
  }, [paper, currentPage, queryClient]);

  const currentPaperHeat = useMemo(
    () => insightsQuery.data?.paperBottlenecks.find((p) => p.paperId === paperId) ?? null,
    [insightsQuery.data, paperId],
  );

  // No-spoiler section TOC
  const tocItems = useMemo(() => {
    if (!paper) return [];
    const items: { title: string; page: number }[] = [];
    paper.pages.forEach((paras, pIdx) => {
      for (const para of paras) {
        if (isHeadingPara(para)) {
          const title = para.join(" ").trim();
          if (!items.some((x) => x.title === title && x.page === pIdx)) {
            items.push({ title, page: pIdx });
          }
        }
      }
    });
    return items;
  }, [paper]);

  // Full-text cross-page search results
  const searchHits = useMemo(() => {
    if (!paper || searchQuery.trim().length < 2) return [];
    const q = searchQuery.trim().toLowerCase();
    const hits: { page: number; snippet: string }[] = [];
    for (let p = 0; p < paper.pages.length; p++) {
      for (const para of paper.pages[p]!) {
        for (const sent of para) {
          if (sent.toLowerCase().includes(q)) {
            hits.push({ page: p, snippet: sent });
            if (hits.length >= 60) return hits;
          }
        }
      }
    }
    return hits;
  }, [paper, searchQuery]);

  const savedWords = useMemo(() => {
    const set = new Set<string>();
    for (const e of vocabQuery.data?.entries ?? []) set.add(e.word.toLowerCase());
    return set;
  }, [vocabQuery.data]);

  const learningWords = useMemo(() => {
    const set = new Set<string>();
    for (const e of vocabQuery.data?.entries ?? []) {
      if (e.status === "learning") set.add(e.word.toLowerCase());
    }
    return set;
  }, [vocabQuery.data]);

  const references = useMemo(() => (paper ? extractReferences(paper.pages) : []), [paper]);
  const referencesMap = useMemo(() => {
    const map = new Map<number, (typeof references)[number]>();
    for (const r of references) map.set(r.num, r);
    return map;
  }, [references]);

  const filteredRefs = useMemo(() => {
    const q = refQuery.trim().toLowerCase();
    if (!q) return references;
    return references.filter(
      (r) =>
        String(r.num).includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.authors.toLowerCase().includes(q) ||
        r.venueYear.toLowerCase().includes(q),
    );
  }, [references, refQuery]);

  const figures = useMemo(() => (paper ? extractFigures(paper.pages) : []), [paper]);

  const goPage = (next: number) => {
    if (!paper) return;
    setPageIdx(Math.max(0, Math.min(paper.pageCount - 1, next)));
  };

  /** Jump to a target page while recording currentPage into the return stack. */
  const jumpToPage = (next: number) => {
    if (!paper) return;
    const clamped = Math.max(0, Math.min(paper.pageCount - 1, next));
    if (clamped !== currentPage) {
      setJumpHistory((prev) => [...prev.slice(-19), currentPage]);
    }
    setSurface((s) => (s === "guide" ? "read" : s));
    setPageIdx(clamped);
  };

  const jumpBack = () => {
    setJumpHistory((prev) => {
      if (prev.length === 0) return prev;
      const target = prev[prev.length - 1]!;
      setSurface((s) => (s === "guide" ? "read" : s));
      setPageIdx(target);
      return prev.slice(0, -1);
    });
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setLeftTab("search");
        setTimeout(() => searchInputRef.current?.focus(), 60);
        return;
      }
      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        jumpBack();
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (mode === "ink" && (e.ctrlKey || e.metaKey)) {
        const k = e.key.toLowerCase();
        if (k === "z" && !e.shiftKey) {
          e.preventDefault();
          undoStroke();
          return;
        }
        if (k === "y" || (k === "z" && e.shiftKey)) {
          e.preventDefault();
          redoStroke();
          return;
        }
      }
      if (e.key === "ArrowLeft") goPage(currentPage - 1);
      else if (e.key === "ArrowRight") goPage(currentPage + 1);
      else if (e.key === "1") setMode("word");
      else if (e.key === "2") setMode("sentence");
      else if (e.key === "3") setMode("select");
      else if (e.key === "4") setMode("ink");
      else if (e.key === "Escape") {
        setPanel(null);
        setAnatomyOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const annotatedPages = annotatedPagesQuery.data?.pages ?? [];
  const annotatedPageMap = useMemo(
    () => new Map(annotatedPages.map((p) => [p.page, p.count])),
    [annotatedPages],
  );

  if (paperQuery.isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-sm text-[var(--dim)]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-[var(--accent)]" /> 加载中…
      </div>
    );
  }

  if (!paper) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] p-6 text-center">
        <p className="text-sm text-[var(--dim)]">论文不存在或加载失败。</p>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium"
        >
          返回书架
        </button>
      </div>
    );
  }

  const pageText = (paper.pages[currentPage] ?? []).map((p) => p.join(" ")).join("\n\n");
  const progressPct = Math.round(((currentPage + 1) / Math.max(1, paper.pageCount)) * 100);
  const notesBadgeCount =
    (notesQuery.data?.notes.symbols.length ?? 0) + (notesQuery.data?.notes.freeNotes?.length ?? 0);

  const sendQuoteToNotes = (text: string, rects?: NoteAnchorRect[]) => {
    setLastSentence(text);
    setPendingQuote({ text, page: currentPage + 1, rects, ts: Date.now() });
    setPanel({ kind: "notes" });
  };

  const handleQuickAddNote = (payload: {
    quote: string;
    content: string;
    rects: NoteAnchorRect[];
    markStyle: NoteMarkStyle;
    color: NoteColor;
  }) => {
    const curList = notesQuery.data?.notes.freeNotes ?? [];
    const created: FreeNoteItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      category: payload.content ? "idea" : "quote",
      title: "",
      quote: payload.quote,
      content: payload.content,
      page: currentPage + 1,
      rects: payload.rects,
      markStyle: payload.markStyle,
      color: payload.color,
      createdAt: Date.now(),
    };
    setActiveNoteId(created.id);
    quickNoteMutation.mutate([created, ...curList]);
  };

  const handleUpdateNoteStyle = (
    noteId: string,
    patch: { markStyle?: NoteMarkStyle; color?: NoteColor },
  ) => {
    const curList = notesQuery.data?.notes.freeNotes ?? [];
    const next = curList.map((n) => (n.id === noteId ? { ...n, ...patch } : n));
    quickNoteMutation.mutate(next);
  };

  const focusNoteOnPage = (note: FreeNoteItem) => {
    setSurface((s) => (s === "guide" ? "read" : s));
    goPage(Math.max(0, note.page - 1));
    setActiveNoteId(null);
    window.setTimeout(() => setActiveNoteId(note.id), 30);
  };

  const pageNotes = (notesQuery.data?.notes.freeNotes ?? []).filter(
    (n) => n.page === currentPage + 1,
  );

  const MAX_INK_HISTORY = 50;

  const applyInkChange = (next: InkStroke[]) => {
    setInkUndoStack((prev) => [...prev.slice(-(MAX_INK_HISTORY - 1)), inkStrokes]);
    setInkRedoStack([]);
    setConfirmClearInk(false);
    setInkStrokes(next);
    inkSaveMutation.mutate({ page: currentPage, strokes: next });
  };

  const commitStroke = (stroke: InkStroke) => {
    const styled: InkStroke = {
      ...stroke,
      tool: isHighlighter ? "highlighter" : "pen",
      width: isHighlighter ? Math.max(16, inkWidth * 5) : inkWidth,
      color: isHighlighter ? `${inkColor}36` : inkColor,
    };
    applyInkChange([...inkStrokes, styled]);
  };

  const eraseStroke = (index: number) => {
    if (index < 0 || index >= inkStrokes.length) return;
    applyInkChange(inkStrokes.filter((_, i) => i !== index));
  };

  const undoStroke = () => {
    if (inkUndoStack.length === 0) return;
    const prev = inkUndoStack[inkUndoStack.length - 1]!;
    setInkUndoStack((stack) => stack.slice(0, -1));
    setInkRedoStack((stack) => [...stack.slice(-(MAX_INK_HISTORY - 1)), inkStrokes]);
    setConfirmClearInk(false);
    setInkStrokes(prev);
    inkSaveMutation.mutate({ page: currentPage, strokes: prev });
  };

  const redoStroke = () => {
    if (inkRedoStack.length === 0) return;
    const next = inkRedoStack[inkRedoStack.length - 1]!;
    setInkRedoStack((stack) => stack.slice(0, -1));
    setInkUndoStack((stack) => [...stack.slice(-(MAX_INK_HISTORY - 1)), inkStrokes]);
    setConfirmClearInk(false);
    setInkStrokes(next);
    inkSaveMutation.mutate({ page: currentPage, strokes: next });
  };

  const clearPageInk = () => {
    if (inkStrokes.length === 0) {
      setConfirmClearInk(false);
      return;
    }
    applyInkChange([]);
  };

  const nextTheme = () => {
    const i = THEME_ORDER.indexOf(theme);
    onChangeTheme(THEME_ORDER[(i + 1) % THEME_ORDER.length]!);
  };

  const cyclePdfFilter = () => {
    setPdfFilter((f) => (f === "none" ? "warm" : f === "warm" ? "dark" : "none"));
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--text)]">
      {/* Top Reader Chrome */}
      <header className="glass-bar sticky top-0 z-30 border-b border-[var(--border)]">
        {/* Gliding reading progress hairline */}
        <div className="h-[2.5px] w-full bg-[var(--bg-subtle)]">
          <motion.div
            className="h-full bg-gradient-to-r from-[var(--accent)] via-[var(--gold)] to-[var(--accent2)]"
            animate={{ width: `${progressPct}%` }}
            transition={{ type: "spring", stiffness: 220, damping: 28 }}
          />
        </div>

        <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-2 px-4 py-2">
          {/* Left: Back + TOC + Search + Title */}
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> 返回
            </button>
            <button
              type="button"
              onClick={() => setLeftTab(leftTab === "toc" ? null : "toc")}
              title="目录"
              className={`inline-flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                leftTab === "toc"
                  ? "border-[var(--accent2)] bg-[var(--accent2-soft)] text-[var(--accent2)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]"
              }`}
            >
              <ListTree className="h-3.5 w-3.5" /> 目录
            </button>
            <button
              type="button"
              onClick={() => {
                setLeftTab(leftTab === "search" ? null : "search");
                setTimeout(() => searchInputRef.current?.focus(), 60);
              }}
              title="全文检索 (Ctrl+F)"
              className={`inline-flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                leftTab === "search"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]"
              }`}
            >
              <Search className="h-3.5 w-3.5" /> 检索
            </button>
            <h1
              title={paper.title}
              className="serif-en ml-1 hidden max-w-[220px] truncate text-xs font-semibold 2xl:block"
            >
              {paper.title}
            </h1>
          </div>

          {/* Center: Surface + Tap Mode */}
          <div className="flex items-center gap-2">
            <div className="flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSurface("read")}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  surface === "read" ? "bg-[var(--surface)] text-[var(--text)] shadow-xs" : "text-[var(--dim)] hover:text-[var(--text)]"
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" /> 原版
              </button>
              <button
                type="button"
                onClick={() => setSurface("bilingual")}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  surface === "bilingual" ? "bg-[var(--surface)] text-[var(--text)] shadow-xs" : "text-[var(--dim)] hover:text-[var(--text)]"
                }`}
              >
                <Languages className="h-3.5 w-3.5" aria-hidden="true" /> 对照
              </button>
              <button
                type="button"
                onClick={() => setSurface("guide")}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  surface === "guide" ? "bg-[var(--surface)] text-[var(--text)] shadow-xs" : "text-[var(--dim)] hover:text-[var(--text)]"
                }`}
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" /> 伴读
              </button>
            </div>

            {(surface === "read" ||
              (surface === "bilingual" && (!paper.hasPdf || bilingualLayout !== "solo-pdf"))) && (
              <div className="flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 text-xs">
                {(
                  [
                    ["word", "查词", Type],
                    ["sentence", "句解", Sparkles],
                    ["select", "划选", TextCursorInput],
                    ["ink", "批注", PenTool],
                  ] as const
                ).map(([m, label, Icon]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
                      mode === m
                        ? "bg-[var(--accent)] text-white shadow-xs"
                        : "text-[var(--dim)] hover:text-[var(--text)]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" /> {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right: Focus Timer / Notes+Symbols / Ask / Anatomy / EyeCare / Settings */}
          <div className="flex items-center gap-1.5">
            <FocusTimer
              paperId={paper.id}
              onComplete={() => queryClient.invalidateQueries({ queryKey: ["analytics"] })}
            />

            <button
              type="button"
              onClick={() => setPanel(panel?.kind === "notes" ? null : { kind: "notes" })}
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                panel?.kind === "notes"
                  ? "border-[var(--emerald)] bg-[var(--emerald)] text-white"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--emerald)]"
              }`}
            >
              <FileEdit className="h-3.5 w-3.5" />
              笔记
              {notesBadgeCount > 0 && (
                <span className="rounded-full bg-black/15 px-1.5 text-[10px] font-bold">{notesBadgeCount}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                setPanel(
                  panel?.kind === "term"
                    ? null
                    : { kind: "term", term: "", sentence: lastSentence ?? "" },
                )
              }
              title="直接查询科研专业术语或缩写"
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                panel?.kind === "term"
                  ? "border-[var(--accent2)] bg-[var(--accent2)] text-white"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent2)]"
              }`}
            >
              <GraduationCap className="h-3.5 w-3.5" /> 术语
            </button>

            <button
              type="button"
              onClick={() => setPanel(panel?.kind === "ask" ? null : { kind: "ask" })}
              className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                panel?.kind === "ask"
                  ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]"
              }`}
            >
              <MessageSquareText className="h-3.5 w-3.5" /> 问答
            </button>

            <button
              type="button"
              onClick={() => setAnatomyOpen(true)}
              title="词频与页数统计"
              className="hidden items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--dim)] hover:text-[var(--accent2)] sm:inline-flex"
            >
              <BarChart3 className="h-3.5 w-3.5" /> 统计
            </button>

            <button
              type="button"
              onClick={cyclePdfFilter}
              title="页面色调（原色 / 暖纸 / 反色）"
              className={`hidden items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs transition md:inline-flex ${
                pdfFilter !== "none"
                  ? "border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              {pdfFilter === "none" ? "原色" : pdfFilter === "warm" ? "暖纸" : "夜反"}
            </button>

            <button
              type="button"
              onClick={() => setPanel(panel?.kind === "overview" ? null : { kind: "overview" })}
              className="hidden items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--dim)] hover:text-[var(--text)] xl:inline-flex"
            >
              导读
            </button>

            <button
              type="button"
              onClick={() => void api.downloadPaperMarkdown(paper.id, paper.title)}
              title="导出 Markdown"
              className="hidden items-center rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--dim)] hover:text-[var(--text)] md:inline-flex"
            >
              <Download className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={nextTheme}
              title="切换主题"
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--dim)] hover:text-[var(--text)]"
            >
              {THEME_LABELS[theme]}
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              title="AI 设置"
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs text-[var(--dim)] hover:text-[var(--text)]"
            >
              <Settings className="h-3.5 w-3.5" />
              <span className={`h-2 w-2 rounded-full ${aiConfigured ? "bg-[var(--emerald)]" : "bg-[var(--gold)]"}`} />
            </button>
          </div>
        </div>

        {/* Ink Sub-toolbar */}
        <AnimatePresence>
          {(surface === "read" ||
            (surface === "bilingual" && (!paper.hasPdf || bilingualLayout !== "solo-pdf"))) &&
            mode === "ink" && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden border-t border-[var(--border)] bg-[var(--bg-subtle)]"
            >
              <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-center gap-3 px-4 py-2 text-xs">
                <div className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setInkTool("pen");
                      setIsHighlighter(false);
                    }}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                      inkTool === "pen" && !isHighlighter ? "bg-[var(--text)] text-[var(--bg)]" : "text-[var(--dim)]"
                    }`}
                  >
                    <PenTool className="h-3.5 w-3.5" /> 钢笔
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInkTool("pen");
                      setIsHighlighter(true);
                    }}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                      inkTool === "pen" && isHighlighter ? "bg-[var(--gold)] text-white" : "text-[var(--dim)]"
                    }`}
                  >
                    <Highlighter className="h-3.5 w-3.5" /> 荧光笔
                  </button>
                  <button
                    type="button"
                    onClick={() => setInkTool("eraser")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                      inkTool === "eraser" ? "bg-[var(--text)] text-[var(--bg)]" : "text-[var(--dim)]"
                    }`}
                  >
                    <Eraser className="h-3.5 w-3.5" /> 橡皮
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {INK_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      title={c.name}
                      onClick={() => setInkColor(c.hex)}
                      className={`h-5 w-5 rounded-full border-2 transition ${
                        inkColor === c.hex ? "scale-125 border-[var(--text)]" : "border-transparent"
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>

                <div className="flex items-center gap-1">
                  {[1.8, 2.6, 4.2].map((w) => (
                    <button
                      key={w}
                      type="button"
                      aria-label={`笔迹粗细 ${w}`}
                      onClick={() => setInkWidth(w)}
                      className={`flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                        inkWidth === w ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface)]"
                      }`}
                    >
                      <span className="rounded-full bg-[var(--text)]" style={{ width: w * 2.1, height: w * 2.1 }} />
                    </button>
                  ))}
                </div>

                {/* Palm rejection toggle (default ON: stylus writes, finger scrolls/zooms) */}
                <button
                  type="button"
                  onClick={toggleInkPenOnly}
                  title={inkPenOnly ? "防误触已开启：仅触控笔落笔，手指可正常滑动/缩放" : "防误触已关闭：手指也可直接书写"}
                  className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 font-medium transition-colors ${
                    inkPenOnly
                      ? "border-[var(--emerald)]/50 bg-[var(--emerald)]/10 text-[var(--emerald)]"
                      : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]"
                  }`}
                >
                  <Hand className="h-3.5 w-3.5" aria-hidden="true" />
                  {inkPenOnly ? "仅笔尖" : "含手指"}
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={undoStroke}
                    disabled={inkUndoStack.length === 0}
                    title="撤销 (Ctrl+Z)"
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[var(--dim)] transition-colors hover:text-[var(--text)] disabled:opacity-40"
                  >
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> 撤销
                  </button>
                  <button
                    type="button"
                    onClick={redoStroke}
                    disabled={inkRedoStack.length === 0}
                    title="重做 (Ctrl+Y)"
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[var(--dim)] transition-colors hover:text-[var(--text)] disabled:opacity-40"
                  >
                    <Redo2 className="h-3.5 w-3.5" aria-hidden="true" /> 重做
                  </button>
                </div>

                {/* Clear page with two-step inline confirmation */}
                {confirmClearInk ? (
                  <div className="flex items-center gap-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-1">
                    <span className="font-medium text-[var(--accent)]">清空本页？</span>
                    <button
                      type="button"
                      onClick={clearPageInk}
                      className="rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90"
                    >
                      确认清空
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearInk(false)}
                      className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] text-[var(--dim)] transition-colors hover:text-[var(--text)]"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={inkStrokes.length === 0}
                    onClick={() => setConfirmClearInk(true)}
                    title="清空本页全部手写笔迹"
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> 清空
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Main Body */}
      <div className="relative flex flex-1">
        {/* Left Collapsible: No-Spoiler TOC OR Full-Text Search */}
        <AnimatePresence>
          {leftTab && (
            <motion.aside
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 318, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ type: "spring", stiffness: 320, damping: 32 }}
              className="sticky top-[56px] flex h-[calc(100vh-56px)] shrink-0 flex-col overflow-hidden border-r border-[var(--border)] bg-[var(--surface)]"
            >
              <div className="flex items-center justify-between gap-1.5 border-b border-[var(--border)] px-2.5 py-2.5">
                <div className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px]">
                  {(
                    [
                      ["toc", "目录", tocItems.length],
                      ["figures", "图表", figures.length],
                      ["refs", "引用", references.length],
                      ["ink", "笔迹", annotatedPages.length],
                      ["search", "检索", 0],
                    ] as const
                  ).map(([id, label, count]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setLeftTab(id);
                        if (id === "search") setTimeout(() => searchInputRef.current?.focus(), 40);
                      }}
                      className={`shrink-0 rounded-md px-2 py-1 font-medium transition-colors ${
                        leftTab === id
                          ? "bg-[var(--surface)] text-[var(--text)] shadow-xs"
                          : "text-[var(--dim)] hover:text-[var(--text)]"
                      }`}
                    >
                      {label}
                      {count > 0 && <span className="mono ml-0.5 text-[10px] text-[var(--dim)]">{count}</span>}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label="关闭左侧栏"
                  onClick={() => setLeftTab(null)}
                  className="p-1 text-[var(--dim)] hover:text-[var(--text)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {leftTab === "toc" ? (
                <div className="flex-1 overflow-y-auto overscroll-contain p-3">
                  {tocItems.length === 0 ? (
                    <p className="py-8 text-center text-xs text-[var(--dim)]">未识别出章节标题</p>
                  ) : (
                    <ul className="space-y-1">
                      {tocItems.map((item, idx) => (
                        <li key={idx}>
                          <button
                            type="button"
                            onClick={() => jumpToPage(item.page)}
                            className={`flex w-full items-baseline justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                              currentPage === item.page
                                ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                                : "text-[var(--text)] hover:bg-[var(--bg-subtle)]"
                            }`}
                          >
                            <span className="line-clamp-2">{item.title}</span>
                            <span className="mono inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--dim)]">
                              {annotatedPageMap.has(item.page) && (
                                <span
                                  title={`该页有 ${annotatedPageMap.get(item.page)} 笔手写批注`}
                                  className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                                />
                              )}
                              p.{item.page + 1}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : leftTab === "figures" ? (
                <div className="flex-1 overflow-y-auto overscroll-contain p-3">
                  {figures.length === 0 ? (
                    <p className="py-8 text-center text-xs text-[var(--dim)]">未识别出图注或表注</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {figures.map((fig) => (
                        <li key={fig.id}>
                          <button
                            type="button"
                            onClick={() => jumpToPage(fig.page)}
                            className={`w-full rounded-xl border p-2.5 text-left text-xs transition-colors ${
                              currentPage === fig.page
                                ? "border-[var(--accent2)] bg-[var(--accent2-soft)]"
                                : "border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent2)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="mono rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent2)]">
                                {fig.label}
                              </span>
                              <span className="mono text-[10px] text-[var(--dim)]">p.{fig.page + 1}</span>
                            </div>
                            <p className="serif-en mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-[var(--text)]">
                              {fig.caption}
                            </p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : leftTab === "refs" ? (
                <div className="flex flex-1 flex-col overflow-hidden p-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[var(--dim)]" aria-hidden="true" />
                    <input
                      value={refQuery}
                      onChange={(e) => setRefQuery(e.target.value)}
                      placeholder="按编号 / 标题 / 作者筛选…"
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 pr-3 pl-8 text-xs outline-none focus:border-[var(--accent2)]"
                    />
                  </div>
                  <p className="mt-2 px-1 text-[11px] text-[var(--dim)]">
                    共识别 {references.length} 条引用（正文点 [编号] 可直接预览）
                  </p>
                  <div className="mt-2 flex-1 space-y-1.5 overflow-y-auto overscroll-contain">
                    {filteredRefs.length === 0 ? (
                      <p className="py-8 text-center text-xs text-[var(--dim)]">
                        {references.length === 0 ? "未识别出编号参考文献区" : "无匹配引用"}
                      </p>
                    ) : (
                      filteredRefs.map((ref) => (
                        <button
                          key={ref.num}
                          type="button"
                          onClick={() => jumpToPage(ref.page)}
                          className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5 text-left transition-colors hover:border-[var(--accent2)]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="mono rounded bg-[var(--accent2-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent2)]">
                              [{ref.num}]
                            </span>
                            <span className="mono text-[10px] text-[var(--dim)]">p.{ref.page + 1}</span>
                          </div>
                          <p className="serif-en mt-1 line-clamp-2 text-[11px] font-semibold leading-snug text-[var(--text)]">
                            {ref.title}
                          </p>
                          {(ref.authors || ref.venueYear) && (
                            <p className="mt-0.5 line-clamp-1 text-[10px] text-[var(--dim)]">
                              {ref.authors}
                              {ref.venueYear ? ` · ${ref.venueYear}` : ""}
                            </p>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              ) : leftTab === "ink" ? (
                <div className="flex-1 overflow-y-auto overscroll-contain p-3">
                  {annotatedPages.length === 0 ? (
                    <p className="py-8 text-center text-xs leading-relaxed text-[var(--dim)]">
                      尚无手写笔迹
                      <br />
                      <span className="text-[11px]">切至顶部「批注」模式即可用笔在原文上圈画书写</span>
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {annotatedPages.map((ap) => {
                        const secTitle =
                          [...tocItems].reverse().find((t) => t.page <= ap.page)?.title ?? "正文";
                        return (
                          <li key={ap.page}>
                            <button
                              type="button"
                              onClick={() => jumpToPage(ap.page)}
                              className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                                currentPage === ap.page
                                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                                  : "border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--accent)]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 font-semibold">
                                  <PenTool className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span className="mono tabular-nums">第 {ap.page + 1} 页</span>
                                </div>
                                <p className="mt-0.5 truncate text-[11px] text-[var(--dim)]">{secTitle}</p>
                              </div>
                              <span className="mono tabular-nums shrink-0 rounded-md bg-[var(--surface)] px-1.5 py-0.5 text-[10px] text-[var(--dim)]">
                                {ap.count} 笔
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : (
                <div className="flex flex-1 flex-col overflow-hidden p-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[var(--dim)]" />
                    <input
                      ref={searchInputRef}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="搜索全文…"
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 pr-3 pl-8 text-xs outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <p className="mt-2 px-1 text-[11px] text-[var(--dim)]">
                    {searchQuery.trim().length < 2
                      ? "输入至少 2 个字符跨全篇检索"
                      : `命中 ${searchHits.length} 处（点击跳转）`}
                  </p>
                  <div className="mt-2 flex-1 space-y-1.5 overflow-y-auto">
                    {searchHits.map((h, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          setSurface((s) => (s === "guide" ? "read" : s));
                          goPage(h.page);
                          setLastSentence(h.snippet);
                        }}
                        className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5 text-left transition hover:border-[var(--accent)]"
                      >
                        <span className="mono inline-block rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                          第 {h.page + 1} 页
                        </span>
                        <p className="serif-en mt-1 line-clamp-3 text-[11px] leading-relaxed text-[var(--text)]">
                          {h.snippet}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </motion.aside>
          )}
        </AnimatePresence>

        {/* Center Reading Surface */}
        <main className="min-w-0 flex-1 pb-44">
          {surface === "guide" ? (
            <Companion
              paper={paper}
              aiConfigured={aiConfigured}
              onOpenSettings={onOpenSettings}
              onJumpToPage={(p) => {
                setSurface("read");
                goPage(p);
              }}
            />
          ) : (
            <div className="w-full px-3 pt-3 sm:px-5">
              {/* Bilingual Sub-bar: choose 原版左右对照 / 单页中文 / 段落对照 */}
              {surface === "bilingual" && paper.hasPdf && (
                <div className="mx-auto mb-3 flex max-w-[1800px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs">
                  <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-0.5">
                    {(
                      [
                        ["split-pdf", "左右对照"],
                        ["solo-pdf", "单页中文"],
                        ["list", "段落对照"],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setBilingualLayoutPersist(id)}
                        className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          bilingualLayout === id
                            ? "bg-[var(--surface)] text-[var(--text)] shadow-xs"
                            : "text-[var(--dim)] hover:text-[var(--text)]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px] text-[var(--dim)]">
                    {bilingualLayout === "split-pdf"
                      ? "左：原版英文（可查词/划选/批注） · 右：原版排版中文（图表与公式保持原样）"
                      : bilingualLayout === "solo-pdf"
                        ? "保留论文原版排版、图表与公式，段落原位替换为中文（点任意段可对照原文）"
                        : "左：原版 PDF · 右：可复制的逐段中英结构列表"}
                  </span>
                </div>
              )}

              <div
                className={
                  surface === "bilingual"
                    ? paper.hasPdf && bilingualLayout === "solo-pdf"
                      ? "mx-auto w-full max-w-[1220px]"
                      : "mx-auto grid w-full max-w-[1800px] grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start"
                    : "w-full"
                }
              >
                {!(surface === "bilingual" && paper.hasPdf && bilingualLayout === "solo-pdf") && (
                  <div className="min-w-0">
                    {paper.hasPdf ? (
                      <motion.div
                        key={currentPage}
                        initial={{ opacity: 0.72, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18 }}
                        className={`w-full ${
                          pdfFilter === "dark" ? "pdf-filter-dark" : pdfFilter === "warm" ? "pdf-filter-warm" : ""
                        }`}
                      >
                        <PdfOverlay
                          url={api.getPaperPdfUrl(paper.id)}
                          pageIdx={currentPage}
                          mode={mode === "sentence" ? "sentence" : mode === "select" ? "select" : "word"}
                          savedWords={learningWords}
                          referencesMap={referencesMap}
                          onJumpToPage={jumpToPage}
                          wordSelection={
                            panel?.kind === "word" ? { word: panel.word, sentence: panel.sentence } : null
                          }
                          sentenceSelection={panel?.kind === "sentence" ? panel.sentence : null}
                          ariaLabel={`${paper.title} 第 ${currentPage + 1} 页`}
                          ink={mode === "ink"}
                          inkTool={inkTool}
                          inkColor={isHighlighter ? `${inkColor}36` : inkColor}
                          inkWidth={isHighlighter ? Math.max(16, inkWidth * 5) : inkWidth}
                          inkIsHighlighter={isHighlighter}
                          inkPenOnly={inkPenOnly}
                          strokes={inkStrokes}
                          pageNotes={pageNotes}
                          activeNoteId={activeNoteId}
                          onCommitStroke={commitStroke}
                          onEraseStroke={eraseStroke}
                          onWord={(word, sentence) => {
                            setLastSentence(sentence);
                            setPanel({ kind: "word", word, sentence });
                          }}
                          onSentence={(sentence) => {
                            setLastSentence(sentence);
                            setPanel({ kind: "sentence", sentence });
                          }}
                          onQuoteToNote={sendQuoteToNotes}
                          onQuickAddNote={handleQuickAddNote}
                          onUpdateNoteStyle={handleUpdateNoteStyle}
                          onOpenNoteInSidebar={(noteId) => {
                            setActiveNoteId(noteId);
                            setPanel({ kind: "notes" });
                          }}
                          onLookupTerm={(term, sentence) => {
                            setLastSentence(sentence);
                            setPanel({ kind: "term", term, sentence });
                          }}
                          onAskSelection={(text) => {
                            setLastSentence(text);
                            setPanel({
                              kind: "ask",
                              prefill: {
                                mode: sparringMode ? "sparring" : "standard",
                                text: `解释这段原文的含义：\n“${text}”`,
                              },
                            });
                          }}
                        />
                      </motion.div>
                    ) : (
                      <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[var(--shadow-sm)]">
                        {(paper.pages[currentPage] ?? []).map((para, pIdx) => (
                          <p key={pIdx} className="serif-en text-[16px] leading-8">
                            {para.map((sent, sIdx) => (
                              <span
                                key={sIdx}
                                onClick={() => {
                                  setLastSentence(sent);
                                  setPanel({ kind: "sentence", sentence: sent });
                                }}
                                className="cursor-pointer rounded px-0.5 transition hover:bg-[var(--accent-soft)]"
                              >
                                {sent}{" "}
                              </span>
                            ))}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {surface === "bilingual" && (
                  <div className="min-w-0">
                    {paper.hasPdf && bilingualLayout !== "list" ? (
                      <TranslatedPdfPage
                        paper={paper}
                        url={api.getPaperPdfUrl(paper.id)}
                        pageIdx={currentPage}
                        pdfFilter={pdfFilter}
                        aiConfigured={aiConfigured}
                        showZoomBar={bilingualLayout === "solo-pdf"}
                        onOpenSettings={onOpenSettings}
                        onExplainBlock={(en) => {
                          setLastSentence(en);
                          setPanel({ kind: "sentence", sentence: en });
                        }}
                        onQuoteToNote={(text) => sendQuoteToNotes(text)}
                      />
                    ) : (
                      <BilingualPane
                        paper={paper}
                        currentPage={currentPage}
                        aiConfigured={aiConfigured}
                        onOpenSettings={onOpenSettings}
                        onExplainBlock={(en) => {
                          setLastSentence(en);
                          setPanel({ kind: "sentence", sentence: en });
                        }}
                        onQuoteToNote={(text) => sendQuoteToNotes(text)}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Floating Bottom Paging Pill */}
          {surface !== "guide" && (
            <div className="pointer-events-none fixed right-0 bottom-4 left-0 z-20 flex flex-col items-center px-4 pb-[env(safe-area-inset-bottom)]">
              <div className="glass-bar pointer-events-auto flex items-center gap-2 rounded-2xl border border-[var(--border)] px-3 py-2 shadow-[var(--shadow-lg)]">
                {jumpHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={jumpBack}
                    title="返回上一个阅读位置 (Alt+←)"
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--accent2)]/40 bg-[var(--accent2-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent2)] transition-colors hover:bg-[var(--accent2)] hover:text-white"
                  >
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                    返回 p.{jumpHistory[jumpHistory.length - 1]! + 1}
                  </button>
                )}
                <button
                  type="button"
                  aria-label="上一页"
                  disabled={currentPage <= 0}
                  onClick={() => goPage(currentPage - 1)}
                  className="rounded-xl p-1.5 text-[var(--text)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="flex items-center gap-1.5 px-2 text-xs">
                  <span className="text-[var(--dim)]">第</span>
                  <input
                    type="number"
                    aria-label="当前页码"
                    min={1}
                    max={paper.pageCount}
                    value={currentPage + 1}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (!Number.isNaN(v) && v >= 1 && v <= paper.pageCount) jumpToPage(v - 1);
                    }}
                    className="mono w-12 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-0.5 text-center text-xs font-semibold outline-none focus:border-[var(--accent)]"
                  />
                  <span className="mono text-[var(--dim)]">/ {paper.pageCount} 页</span>
                  <span className="mono ml-1 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">
                    {progressPct}%
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="下一页"
                  disabled={currentPage >= paper.pageCount - 1}
                  onClick={() => goPage(currentPage + 1)}
                  className="rounded-xl p-1.5 text-[var(--text)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
                {currentPaperHeat && currentPaperHeat.pages.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHeatmapOpen((v) => !v);
                    }}
                    title="展开或收起卡点分布"
                    className={`ml-1 inline-flex items-center gap-1 rounded-xl border px-2 py-1 text-[11px] font-medium transition ${
                      heatmapOpen
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--dim)] hover:text-[var(--text)]"
                    }`}
                  >
                    卡点{heatmapOpen ? " ▾" : " ▴"}
                  </button>
                )}
              </div>
              {heatmapOpen && currentPaperHeat && currentPaperHeat.pages.length > 1 && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="mx-auto mt-2 max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--surface)]/95 px-3.5 py-2.5 shadow-[var(--shadow-md)] backdrop-blur"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] text-[var(--dim)]">
                    <span className="truncate">
                      {currentPaperHeat.totalFriction > 0
                        ? `卡点分布 · 最密：p.${currentPaperHeat.peakPage + 1} · ${currentPaperHeat.peakSection}`
                        : "卡点分布 · 查词或提问后自动标热（点色块跳页）"}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setHeatmapOpen(false);
                      }}
                      className="shrink-0 rounded px-1.5 py-0.5 text-[10px] hover:bg-[var(--bg-subtle)] hover:text-[var(--text)]"
                    >
                      收起
                    </button>
                  </div>
                  <PageHeatmapStrip
                    pages={currentPaperHeat.pages}
                    currentPage={currentPage}
                    onSelectPage={(p) => goPage(p)}
                    compact
                  />
                </div>
              )}
            </div>
          )}
        </main>

        {/* Right Docked Panel */}
        <AnimatePresence mode="wait">
          {panel && (
            <motion.aside
              key={panel.kind}
              initial={{ x: 40, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 40, opacity: 0 }}
              transition={{ type: "spring", stiffness: 360, damping: 32 }}
              className={`${
                surface === "bilingual" ? "fixed top-[56px] right-0 z-30" : "sticky top-[56px]"
              } flex h-[calc(100vh-56px)] w-full max-w-[440px] shrink-0 flex-col overscroll-contain border-l border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-lg)]`}
            >
              {panel.kind === "word" && (
                <WordPanel
                  key={`${panel.word.toLowerCase()}::${panel.sentence}`}
                  word={panel.word}
                  sentence={panel.sentence}
                  paper={paper}
                  currentPage={currentPage}
                  savedWords={savedWords}
                  onClose={() => setPanel(null)}
                  onExplainSentence={() => setPanel({ kind: "sentence", sentence: panel.sentence })}
                  onLookupAsTerm={(term) => setPanel({ kind: "term", term, sentence: panel.sentence })}
                  onQuoteToNote={() => sendQuoteToNotes(panel.sentence)}
                />
              )}
              {panel.kind === "term" && (
                <TermPanel
                  term={panel.term}
                  sentence={panel.sentence}
                  paper={paper}
                  currentPage={currentPage}
                  savedWords={savedWords}
                  onClose={() => setPanel(null)}
                  onSelectTerm={(nextTerm) =>
                    setPanel({ kind: "term", term: nextTerm, sentence: panel.sentence })
                  }
                  onExplainSentence={() =>
                    panel.sentence ? setPanel({ kind: "sentence", sentence: panel.sentence }) : undefined
                  }
                  onQuoteToNote={() =>
                    panel.sentence ? sendQuoteToNotes(panel.sentence) : undefined
                  }
                />
              )}
              {panel.kind === "sentence" && (
                <SentencePanel
                  key={panel.sentence}
                  paper={paper}
                  currentPage={currentPage}
                  sentence={panel.sentence}
                  pageContext={pageText}
                  sparringMode={sparringMode}
                  onLookupTerm={(term) => setPanel({ kind: "term", term, sentence: panel.sentence })}
                  onQuoteToNote={() => sendQuoteToNotes(panel.sentence)}
                  onClose={() => setPanel(null)}
                />
              )}
              {panel.kind === "notes" && (
                <PaperNotesPanel
                  paperId={paper.id}
                  currentPage={currentPage}
                  lastSentence={lastSentence}
                  pendingQuote={pendingQuote}
                  activeNoteId={activeNoteId}
                  onClearPendingQuote={() => setPendingQuote(null)}
                  onJumpPage={(p) => {
                    setSurface((s) => (s === "guide" ? "read" : s));
                    goPage(p);
                  }}
                  onFocusNote={focusNoteOnPage}
                  onSendToSparring={(askMode, text) => setPanel({ kind: "ask", prefill: { mode: askMode, text } })}
                  onClose={() => setPanel(null)}
                />
              )}
              {panel.kind === "ask" && (
                <AskPanel
                  paper={paper}
                  currentPage={currentPage}
                  lastSentence={lastSentence}
                  defaultSparring={sparringMode}
                  prefill={panel.prefill}
                  onClose={() => setPanel(null)}
                />
              )}
              {panel.kind === "overview" && (
                <OverviewPanel
                  paper={paper}
                  aiConfigured={aiConfigured}
                  onOpenSettings={onOpenSettings}
                  onClose={() => setPanel(null)}
                />
              )}
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      {/* Paper Anatomy Recharts Modal */}
      <PaperAnatomyModal
        open={anatomyOpen}
        paper={paper}
        currentPage={currentPage}
        onJumpPage={(p) => {
          setSurface((s) => (s === "guide" ? "read" : s));
          goPage(p);
        }}
        onClose={() => setAnatomyOpen(false)}
      />
    </div>
  );
}

/* ==================== Sub-Panels ==================== */

function WordPanel({
  word,
  sentence,
  paper,
  currentPage,
  savedWords,
  onClose,
  onExplainSentence,
  onLookupAsTerm,
  onQuoteToNote,
}: {
  word: string;
  sentence: string;
  paper: PaperDetail;
  currentPage: number;
  savedWords: Set<string>;
  onClose: () => void;
  onExplainSentence: () => void;
  onLookupAsTerm: (term: string) => void;
  onQuoteToNote: () => void;
}) {
  const queryClient = useQueryClient();
  const [copiedSent, setCopiedSent] = useState(false);
  const lookup = useQuery({
    queryKey: ["word", word.toLowerCase(), sentence],
    queryFn: async () => {
      const res = await api.lookupWord(word, sentence, { paperId: paper.id, page: currentPage });
      queryClient.invalidateQueries({ queryKey: ["insights"] });
      return res;
    },
  });

  const resolvedWord = (lookup.data?.entry.word ?? word).toLowerCase();
  const savedInVocab = savedWords.has(word.toLowerCase()) || savedWords.has(resolvedWord);

  const saveMutation = useMutation({
    mutationFn: (targetWord: string) =>
      api.saveVocab({
        entry: lookup.data!.entry,
        sentence,
        paperId: paper.id,
        paperTitle: paper.title,
      }).then((r) => ({ ...r, targetWord })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vocab"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
    },
  });

  useEffect(() => {
    saveMutation.reset();
    setCopiedSent(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word, sentence]);

  const isSaved = savedInVocab || (saveMutation.isSuccess && saveMutation.variables === resolvedWord);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[var(--accent)]">查词</span>
          <button
            type="button"
            onClick={() => onLookupAsTerm(word)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--accent2)]/35 bg-[var(--accent2-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent2)] transition hover:bg-[var(--accent2)] hover:text-white"
          >
            <GraduationCap className="h-3 w-3" /> 按术语深查
          </button>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-[var(--dim)] hover:bg-[var(--bg-subtle)]">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {lookup.isPending ? (
          <div className="flex items-center gap-2 py-10 text-sm text-[var(--dim)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" /> 查询「{word}」…
          </div>
        ) : lookup.data ? (
          <>
            <div>
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="serif-en text-3xl font-bold">{lookup.data.entry.word}</h2>
                <span className="mono text-xs text-[var(--dim)]">{lookup.data.entry.phonetic}</span>
                <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-xs italic text-[var(--dim)]">
                  {lookup.data.entry.partOfSpeech}
                </span>
              </div>
              <p className="mt-3 text-base font-semibold leading-relaxed">
                {lookup.data.entry.commonMeanings.join("；")}
              </p>
            </div>

            <div className="rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)] p-4">
              <div className="text-[11px] font-semibold text-[var(--accent)]">语境释义</div>
              <p className="mt-1 text-sm leading-relaxed">{lookup.data.entry.contextMeaning}</p>
            </div>

            {lookup.data.entry.memoryTip && (
              <div className="rounded-2xl bg-[var(--accent2-soft)] p-4">
                <div className="text-[11px] font-semibold text-[var(--accent2)]">补充说明</div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text)]">{lookup.data.entry.memoryTip}</p>
              </div>
            )}

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3.5">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--dim)]">
                <span>所在原句</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(sentence);
                      setCopiedSent(true);
                      setTimeout(() => setCopiedSent(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-[var(--surface)] px-2 py-0.5 text-[10px] hover:text-[var(--text)]"
                  >
                    {copiedSent ? <Check className="h-3 w-3 text-[var(--emerald)]" /> : <Copy className="h-3 w-3" />}
                    {copiedSent ? "已复制" : "复制"}
                  </button>
                  <button
                    type="button"
                    onClick={onQuoteToNote}
                    className="inline-flex items-center gap-1 rounded-md bg-[var(--emerald-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--emerald)] hover:bg-[var(--emerald)] hover:text-white"
                  >
                    <Quote className="h-3 w-3" /> 引用到笔记
                  </button>
                </div>
              </div>
              <p className="serif-en mt-1.5 select-text text-xs italic leading-relaxed">{sentence}</p>
            </div>
          </>
        ) : (
          <p className="text-sm text-[var(--accent)]">
            {lookup.error instanceof Error ? lookup.error.message : "查询失败，请检查 AI 设置。"}
          </p>
        )}
      </div>

      {lookup.data && (
        <div className="flex items-center gap-2 border-t border-[var(--border)] p-4">
          <button
            type="button"
            disabled={isSaved || saveMutation.isPending}
            onClick={() => saveMutation.mutate(resolvedWord)}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition ${
              isSaved
                ? "bg-[var(--emerald-soft)] text-[var(--emerald)]"
                : "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
            }`}
          >
            {isSaved ? (
              <>
                <BookmarkCheck className="h-4 w-4" /> 已存入生词本
              </>
            ) : (
              <>
                <BookmarkPlus className="h-4 w-4" /> 存入生词本
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onExplainSentence}
            className="rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-xs font-medium hover:border-[var(--accent2)]"
          >
            查看句解
          </button>
        </div>
      )}
    </div>
  );
}

function TermPanel({
  term,
  sentence,
  paper,
  currentPage,
  savedWords,
  onClose,
  onSelectTerm,
  onExplainSentence,
  onQuoteToNote,
}: {
  term: string;
  sentence: string;
  paper: PaperDetail;
  currentPage: number;
  savedWords: Set<string>;
  onClose: () => void;
  onSelectTerm: (nextTerm: string) => void;
  onExplainSentence: () => void;
  onQuoteToNote: () => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(term);
  const [copiedSent, setCopiedSent] = useState(false);

  useEffect(() => {
    setDraft(term);
    setCopiedSent(false);
  }, [term]);

  const cleanTerm = term.trim().replace(/\s+/g, " ");

  const lookup = useQuery({
    queryKey: ["term", cleanTerm.toLowerCase(), sentence],
    enabled: cleanTerm.length > 0,
    queryFn: async () => {
      const res = await api.lookupTerm(cleanTerm, sentence, {
        paperId: paper.id,
        page: currentPage,
        paperTitle: paper.title,
      });
      queryClient.invalidateQueries({ queryKey: ["insights"] });
      return res;
    },
  });

  const resolvedTerm = (lookup.data?.entry.term ?? cleanTerm).toLowerCase();
  const savedInVocab =
    (cleanTerm !== "" && savedWords.has(cleanTerm.toLowerCase())) ||
    (resolvedTerm !== "" && savedWords.has(resolvedTerm));

  const saveMutation = useMutation({
    mutationFn: (targetKey: string) => {
      const t = lookup.data!.entry;
      return api
        .saveVocab({
          entry: {
            word: t.term,
            phonetic: t.domain,
            partOfSpeech: "术语",
            commonMeanings: [t.zhName],
            contextMeaning: t.contextRole,
            memoryTip: t.intuition || t.definition,
          },
          sentence: sentence || t.definition,
          paperId: paper.id,
          paperTitle: paper.title,
          kind: "term",
          termMeta: t,
        })
        .then((r) => ({ ...r, targetKey }));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vocab"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
    },
  });

  useEffect(() => {
    saveMutation.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanTerm, sentence]);

  const isSaved = savedInVocab || (saveMutation.isSuccess && saveMutation.variables === resolvedTerm);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent2)]">
          <GraduationCap className="h-3.5 w-3.5" /> 查术语
        </span>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-[var(--dim)] hover:bg-[var(--bg-subtle)]">
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Direct Term Search Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const next = draft.trim().replace(/\s+/g, " ");
          if (next) onSelectTerm(next);
        }}
        className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-subtle)]/60 px-4 py-2.5"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--dim)]" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="输入专业术语或缩写，如 Differential Privacy / IB…"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] py-1.5 pr-3 pl-8 text-xs outline-none focus:border-[var(--accent2)]"
          />
        </div>
        <button
          type="submit"
          disabled={!draft.trim()}
          className="rounded-xl bg-[var(--accent2)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-40"
        >
          查询
        </button>
      </form>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {!cleanTerm ? (
          <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-subtle)]/50 p-5 text-xs leading-relaxed text-[var(--dim)]">
            <p className="font-semibold text-[var(--text)]">两种方式直接查科研术语：</p>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              <li>在上方输入框直接输入任意多词术语或缩写（如 <span className="mono text-[var(--text)]">Information Bottleneck</span>、<span className="mono text-[var(--text)]">ELBO</span>）</li>
              <li>切换到顶部「划选」模式，在 PDF 中拖选多词术语，点击浮动栏「查术语」</li>
              <li>在「句解」面板点击任意识别出的「术语与符号」标签</li>
            </ul>
          </div>
        ) : lookup.isPending ? (
          <div className="flex items-center gap-2 py-10 text-sm text-[var(--dim)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent2)]" /> 解析术语「{cleanTerm}」…
          </div>
        ) : lookup.data ? (
          <>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-[var(--accent2-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent2)]">
                  {lookup.data.entry.domain}
                </span>
                {lookup.data.cached && (
                  <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] text-[var(--dim)]">
                    已缓存
                  </span>
                )}
              </div>
              <h2 className="serif-en mt-2 text-2xl font-bold leading-snug">{lookup.data.entry.term}</h2>
              <p className="mt-1 text-base font-semibold text-[var(--accent)]">{lookup.data.entry.zhName}</p>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
              <div className="text-[11px] font-semibold text-[var(--dim)]">学术定义</div>
              <div className="mt-1.5 text-sm leading-relaxed">
                <MathText text={lookup.data.entry.definition} />
              </div>
            </div>

            {lookup.data.entry.intuition && (
              <div className="rounded-2xl border border-[var(--accent2)]/25 bg-[var(--accent2-soft)] p-4">
                <div className="text-[11px] font-semibold text-[var(--accent2)]">大白话直觉</div>
                <div className="mt-1 text-sm leading-relaxed text-[var(--text)]">
                  <MathText text={lookup.data.entry.intuition} />
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)] p-4">
              <div className="text-[11px] font-semibold text-[var(--accent)]">在本文 / 当前句中的作用</div>
              <div className="mt-1 text-sm leading-relaxed">
                <MathText text={lookup.data.entry.contextRole} />
              </div>
            </div>

            {lookup.data.entry.formulaHint && (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                <div className="text-[11px] font-semibold text-[var(--dim)]">核心公式</div>
                <div className="mt-2 overflow-x-auto text-sm">
                  <MathText text={lookup.data.entry.formulaHint} />
                </div>
              </div>
            )}

            {lookup.data.entry.relatedTerms.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold text-[var(--dim)]">关联 / 对比术语（点击连环查）</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {lookup.data.entry.relatedTerms.map((rt) => (
                    <button
                      key={rt}
                      type="button"
                      onClick={() => onSelectTerm(rt)}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text)] transition hover:border-[var(--accent2)] hover:text-[var(--accent2)]"
                    >
                      {rt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {sentence && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--dim)]">
                  <span>所在原句</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(sentence);
                        setCopiedSent(true);
                        setTimeout(() => setCopiedSent(false), 1500);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--surface)] px-2 py-0.5 text-[10px] hover:text-[var(--text)]"
                    >
                      {copiedSent ? <Check className="h-3 w-3 text-[var(--emerald)]" /> : <Copy className="h-3 w-3" />}
                      {copiedSent ? "已复制" : "复制"}
                    </button>
                    <button
                      type="button"
                      onClick={onQuoteToNote}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--emerald-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--emerald)] hover:bg-[var(--emerald)] hover:text-white"
                    >
                      <Quote className="h-3 w-3" /> 引用到笔记
                    </button>
                  </div>
                </div>
                <p className="serif-en mt-1.5 select-text text-xs italic leading-relaxed">{sentence}</p>
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-[var(--accent)]">
            {lookup.error instanceof Error ? lookup.error.message : "查询失败，请检查 AI 设置。"}
          </p>
        )}
      </div>

      {lookup.data && (
        <div className="flex items-center gap-2 border-t border-[var(--border)] p-4">
          <button
            type="button"
            disabled={isSaved || saveMutation.isPending}
            onClick={() => saveMutation.mutate(resolvedTerm)}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition ${
              isSaved
                ? "bg-[var(--emerald-soft)] text-[var(--emerald)]"
                : "bg-[var(--accent2)] text-white hover:opacity-90"
            }`}
          >
            {isSaved ? (
              <>
                <BookmarkCheck className="h-4 w-4" /> 已收入术语本
              </>
            ) : (
              <>
                <BookmarkPlus className="h-4 w-4" /> 存入术语本
              </>
            )}
          </button>
          {sentence && (
            <button
              type="button"
              onClick={onExplainSentence}
              className="rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-xs font-medium hover:border-[var(--accent2)]"
            >
              查看句解
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SentencePanel({
  paper,
  currentPage,
  sentence,
  pageContext,
  sparringMode,
  onLookupTerm,
  onQuoteToNote,
  onClose,
}: {
  paper: PaperDetail;
  currentPage: number;
  sentence: string;
  pageContext: string;
  sparringMode: boolean;
  onLookupTerm: (term: string) => void;
  onQuoteToNote: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [question, setQuestion] = useState("");
  const [copied, setCopied] = useState(false);

  const query = useQuery({
    queryKey: ["explain", paper.id, sentence],
    queryFn: async () => {
      const res = await api.explainSentence(paper.id, sentence, pageContext, currentPage);
      queryClient.invalidateQueries({ queryKey: ["insights"] });
      return res;
    },
  });

  const followupMutation = useMutation({
    mutationFn: (q: string) => api.askFollowup(paper.id, sentence, q, pageContext, currentPage),
    onSuccess: () => {
      setQuestion("");
      queryClient.invalidateQueries({ queryKey: ["explain", paper.id, sentence] });
      queryClient.invalidateQueries({ queryKey: ["insights"] });
    },
  });

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[var(--accent)]">句解</span>
          {sparringMode && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--emerald-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--emerald)]">
              <ShieldCheck className="h-3 w-3" /> 不剧透
            </span>
          )}
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-[var(--dim)] hover:bg-[var(--bg-subtle)]">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        <div className="rounded-xl border-l-3 border-[var(--accent)] bg-[var(--bg-subtle)] px-3.5 py-2.5">
          <blockquote className="serif-en select-text text-xs leading-relaxed">
            {sentence}
          </blockquote>
          <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-[var(--border)]/60 pt-2">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(sentence);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--dim)] hover:text-[var(--text)]"
            >
              {copied ? <Check className="h-3 w-3 text-[var(--emerald)]" /> : <Copy className="h-3 w-3" />}
              {copied ? "已复制" : "复制"}
            </button>
            <button
              type="button"
              onClick={onQuoteToNote}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--emerald)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90"
            >
              <Quote className="h-3 w-3" /> 引用到笔记
            </button>
          </div>
        </div>

        {query.isPending ? (
          <div className="flex items-center gap-2 py-10 text-sm text-[var(--dim)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" /> 解析中…
          </div>
        ) : query.data ? (
          <>
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">翻译</h3>
              <p className="mt-1 text-sm leading-relaxed">{query.data.explanation.translation}</p>
            </div>

            <div className="rounded-2xl bg-[var(--accent2-soft)] p-4">
              <h3 className="text-[11px] font-semibold text-[var(--accent2)]">说明</h3>
              <MathText text={query.data.explanation.plainExplanation} className="mt-1 text-xs" />
            </div>

            {query.data.explanation.structure.parts.length > 0 && (
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                  句子结构 · {query.data.explanation.structure.summary}
                </h3>
                <div className="mt-2 space-y-1.5">
                  {query.data.explanation.structure.parts.map((pt, i) => (
                    <div key={i} className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
                      <span className="mr-2 inline-block rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                        {pt.role}
                      </span>
                      <span className="serif-en">{pt.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {query.data.explanation.terms.length > 0 && (
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                  术语与符号（点击深查）
                </h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  {query.data.explanation.terms.map((t, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onLookupTerm(t.term)}
                      className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-1.5 text-left text-xs transition hover:border-[var(--accent2)] hover:bg-[var(--accent2-soft)]"
                    >
                      <span className="font-semibold text-[var(--accent2)]">{t.term}</span>
                      <span className="mx-1 text-[var(--dim)]">→</span>
                      <span>{t.meaning}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {query.data.explanation.intuitionTip && (
              <div className="rounded-xl border border-[var(--gold)]/30 bg-[var(--gold-soft)] p-3.5 text-xs leading-relaxed">
                <strong className="text-[var(--gold)]">思考：</strong> {query.data.explanation.intuitionTip}
              </div>
            )}

            {query.data.followups.length > 0 && (
              <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
                <h3 className="text-[11px] font-semibold text-[var(--dim)]">追问记录</h3>
                {query.data.followups.map((f) => (
                  <div key={f.id} className="space-y-1.5 rounded-xl bg-[var(--bg-subtle)] p-3 text-xs">
                    <p className="font-semibold text-[var(--accent)]">Q: {f.question}</p>
                    <MathText text={f.answer} />
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-[var(--accent)]">
            {query.error instanceof Error ? query.error.message : "解析失败，请检查 AI 设置。"}
          </p>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim() && !followupMutation.isPending) followupMutation.mutate(question.trim());
        }}
        className="flex items-center gap-2 border-t border-[var(--border)] p-3"
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="继续追问…"
          className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
        />
        <button
          type="submit"
          disabled={!question.trim() || followupMutation.isPending}
          className="rounded-xl bg-[var(--accent)] p-2 text-white disabled:opacity-40"
        >
          {followupMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
}

function AskPanel({
  paper,
  currentPage,
  lastSentence,
  defaultSparring,
  prefill,
  onClose,
}: {
  paper: PaperDetail;
  currentPage: number;
  lastSentence: string | null;
  defaultSparring: boolean;
  prefill?: { mode: AskMode; text: string };
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [askMode, setAskMode] = useState<AskMode>(prefill?.mode ?? (defaultSparring ? "sparring" : "standard"));
  const [input, setInput] = useState(prefill?.text ?? "");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (prefill) {
      setAskMode(prefill.mode);
      setInput(prefill.text);
    }
  }, [prefill]);

  const chatQuery = useQuery({
    queryKey: ["chat", paper.id],
    queryFn: () => api.listPaperChat(paper.id),
  });

  const askMutation = useMutation({
    mutationFn: (q: string) =>
      api.askPaperQuestion(paper.id, {
        question: q,
        page: currentPage,
        selectedSentence: lastSentence,
        mode: askMode,
      }),
    onSuccess: () => {
      setInput("");
      queryClient.invalidateQueries({ queryKey: ["chat", paper.id] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
      setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), 80);
    },
  });

  const messages: ChatMessage[] = chatQuery.data?.messages ?? [];

  const quickPrompts = [
    { label: "解释当前页概念", text: "解释当前页最核心的概念，只基于本页内容，不展开后文。" },
    { label: "整理公式符号", text: "列出当前页出现的主要数学符号及其含义。" },
    { label: "复述检验", text: "我刚读完这一页，准备复述一遍，请检查我是否有遗漏或理解偏差。" },
    { label: "指出方法局限", text: "指出当前页方法或假设中存在的 2 个潜在局限或边界条件。" },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[var(--border)] px-5 py-3">
        <div className="flex items-center justify-between">
          <span className="serif-sc text-sm font-bold">问答</span>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-[var(--dim)] hover:bg-[var(--bg-subtle)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-2.5 grid grid-cols-4 gap-1 rounded-xl bg-[var(--bg-subtle)] p-1 text-[11px]">
          {(
            [
              ["sparring", "不剧透"],
              ["feynman", "复述检验"],
              ["reviewer", "批判评审"],
              ["standard", "常规"],
            ] as [AskMode, string][]
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setAskMode(m)}
              className={`rounded-lg py-1 font-medium transition ${
                askMode === m ? "bg-[var(--surface)] text-[var(--accent)] shadow-xs" : "text-[var(--dim)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="space-y-3 py-6 text-center">
            <p className="text-xs text-[var(--dim)]">
              上下文：第 {currentPage + 1} 页{lastSentence ? " · 含最近选中句" : ""}
            </p>
            <div className="flex flex-wrap justify-center gap-1.5">
              {quickPrompts.map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  onClick={() => askMutation.mutate(qp.text)}
                  className="rounded-full border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  {qp.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="space-y-2">
              <div className="ml-6 whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-[var(--accent)] px-3.5 py-2.5 text-xs leading-relaxed text-white">
                <div className="mb-1 flex items-center justify-between text-[10px] opacity-80">
                  <span>第 {m.page + 1} 页</span>
                  <span>{m.mode}</span>
                </div>
                {m.question}
              </div>
              <div className="mr-4 rounded-2xl rounded-tl-sm border border-[var(--border)] bg-[var(--bg-subtle)] px-3.5 py-3 text-xs">
                <MathText text={m.answer} />
              </div>
            </div>
          ))
        )}
        {askMutation.isPending && (
          <div className="flex items-center gap-2 text-xs text-[var(--dim)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" /> 正在结合第 {currentPage + 1} 页思考…
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim() && !askMutation.isPending) askMutation.mutate(input.trim());
        }}
        className="border-t border-[var(--border)] p-3"
      >
        {lastSentence && (
          <p className="mb-1.5 truncate text-[10px] text-[var(--dim)]">上下文句：{lastSentence}</p>
        )}
        <div className="flex items-center gap-2">
          <textarea
            rows={input.includes("\n") ? 3 : 1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (input.trim() && !askMutation.isPending) askMutation.mutate(input.trim());
              }
            }}
            placeholder={
              askMode === "feynman"
                ? "输入你的复述，检查遗漏或偏差…"
                : askMode === "reviewer"
                  ? "输入方法或想法，检查潜在问题…"
                  : "输入问题…"
            }
            className="flex-1 resize-none rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={!input.trim() || askMutation.isPending}
            className="rounded-xl bg-[var(--accent)] p-2 text-white disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}

function OverviewPanel({
  paper,
  aiConfigured,
  onOpenSettings,
  onClose,
}: {
  paper: PaperDetail;
  aiConfigured: boolean;
  onOpenSettings: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const genMutation = useMutation({
    mutationFn: () => api.generateOverview(paper.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["paper", paper.id] }),
  });

  const ov = paper.overview;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
        <span className="serif-sc text-sm font-bold">导读</span>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-[var(--dim)] hover:bg-[var(--bg-subtle)]">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs leading-relaxed">
        {!ov ? (
          <div className="py-10 text-center">
            <p className="text-[var(--dim)]">暂未生成导读。</p>
            <button
              type="button"
              disabled={genMutation.isPending}
              onClick={() => (aiConfigured ? genMutation.mutate() : onOpenSettings())}
              className="mt-4 rounded-xl bg-[var(--accent2)] px-5 py-2 font-semibold text-white disabled:opacity-50"
            >
              {genMutation.isPending ? "生成中…" : aiConfigured ? "生成导读" : "配置 AI 接口"}
            </button>
          </div>
        ) : (
          <>
            <div className="rounded-xl bg-[var(--accent-soft)] p-3.5">
              <strong className="text-[var(--accent)]">研究问题</strong>
              <p className="mt-1">{ov.problem}</p>
            </div>
            <div className="rounded-xl bg-[var(--accent2-soft)] p-3.5">
              <strong className="text-[var(--accent2)]">方法</strong>
              <p className="mt-1">{ov.method}</p>
            </div>
            <div>
              <strong className="text-[var(--dim)]">主要贡献</strong>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                {ov.contributions.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
            <div>
              <strong className="text-[var(--dim)]">实验结论</strong>
              <p className="mt-1">{ov.experimentFindings}</p>
            </div>
            {ov.watchPoints.length > 0 && (
              <div className="rounded-xl bg-[var(--gold-soft)] p-3.5">
                <strong className="text-[var(--gold)]">注意事项</strong>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {ov.watchPoints.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
