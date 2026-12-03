import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ArrowRight,
  BookOpen,
  Command,
  Download,
  FileUp,
  Flame,
  LayoutGrid,
  Loader2,
  Moon,
  ScrollText,
  Settings,
  Sigma,
  Sun,
  Timer,
  Trash2,
  Trees,
  Upload,
} from "lucide-react";
import { api, fileToBase64, type PaperSummary, type ThemeId } from "./api";
import { extractPdf, isPdfBase64 } from "./pdfImport";
import { DEPTH_META } from "./paperAnalyzer";
import { Reader } from "./Reader";
import { Vocab } from "./Vocab";
import { SettingsModal } from "./components/SettingsModal";
import { CommandPalette } from "./components/CommandPalette";
import { LiteratureMatrix } from "./components/LiteratureMatrix";
import { ReadingReportView } from "./components/ReadingReportView";

const THEME_COLORS: Record<ThemeId, string> = {
  paper: "#faf8f3",
  sepia: "#f4ecdc",
  jade: "#eef4ef",
  midnight: "#0e1117",
};

type View =
  | { name: "home" }
  | { name: "reader"; id: number; page?: number }
  | { name: "vocab" }
  | { name: "matrix" }
  | { name: "report" };

export function App() {
  const [view, setView] = useState<View>({ name: "home" });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [dirFilter, setDirFilter] = useState<string>("ALL");
  const [sortBy, setSortBy] = useState<"recent" | "depth">("recent");
  const [importState, setImportState] = useState<
    | { phase: "idle" }
    | { phase: "extracting"; fileName: string; done?: number; total?: number }
    | { phase: "notice"; message: string }
    | { phase: "error"; message: string }
  >({ phase: "idle" });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: api.getSettings });
  const papersQuery = useQuery({ queryKey: ["papers"], queryFn: api.listPapers });
  const vocabQuery = useQuery({ queryKey: ["vocab", "all"], queryFn: () => api.listVocab("all") });
  const analyticsQuery = useQuery({ queryKey: ["analytics"], queryFn: api.getAnalytics });
  const insightsQuery = useQuery({ queryKey: ["insights"], queryFn: api.getReadingInsights });

  const theme: ThemeId = settingsQuery.data?.theme ?? "paper";

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLORS[theme]);
  }, [theme]);

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const changeTheme = async (next: ThemeId) => {
    document.documentElement.setAttribute("data-theme", next);
    await api.saveSettings({ theme: next });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter(
      (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"),
    );
    if (files.length === 0) return;

    const importedIds: number[] = [];
    const duplicateIds: number[] = [];
    const duplicateNames: string[] = [];
    const errors: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i]!;
      setImportState({
        phase: "extracting",
        fileName: file.name,
        done: i + 1,
        total: files.length,
      });
      try {
        const extracted = await extractPdf(file);
        const totalSentences = extracted.pages.reduce(
          (n, page) => n + page.reduce((m, para) => m + para.length, 0),
          0,
        );
        if (totalSentences === 0) {
          errors.push(`${file.name}（未提取出文字，可能为纯扫描件）`);
          continue;
        }
        let pdfBase64: string | undefined;
        try {
          const encoded = await fileToBase64(file);
          if (encoded.mimeType === "application/pdf" || isPdfBase64(encoded.dataBase64)) {
            pdfBase64 = encoded.dataBase64;
          }
        } catch {
          pdfBase64 = undefined;
        }
        const saved = await api.importPaper({
          title: extracted.title,
          fileName: file.name,
          pageCount: extracted.pageCount,
          pages: extracted.pages,
          pdfBase64,
        });
        if (saved.duplicate) {
          duplicateIds.push(saved.id);
          duplicateNames.push(extracted.title || file.name);
        } else {
          importedIds.push(saved.id);
        }
      } catch (err) {
        const detail = err instanceof Error && err.message ? err.message : "解析失败";
        errors.push(`${file.name}（${detail}）`);
      }
    }

    queryClient.invalidateQueries({ queryKey: ["papers"] });
    queryClient.invalidateQueries({ queryKey: ["analytics"] });
    queryClient.invalidateQueries({ queryKey: ["matrix"] });
    queryClient.invalidateQueries({ queryKey: ["insights"] });

    if (errors.length > 0) {
      const dupText = duplicateIds.length > 0 ? `；跳过重复 ${duplicateIds.length} 篇` : "";
      setImportState({
        phase: "error",
        message: `成功导入 ${importedIds.length} 篇${dupText}；失败 ${errors.length} 篇：${errors.join("；")}`,
      });
    } else if (duplicateIds.length > 0 && importedIds.length === 0) {
      setImportState({
        phase: "notice",
        message: `《${duplicateNames[0]}》${duplicateNames.length > 1 ? ` 等 ${duplicateNames.length} 篇` : ""}已在书库中，已跳过重复导入。`,
      });
    } else if (duplicateIds.length > 0) {
      setImportState({
        phase: "notice",
        message: `成功导入 ${importedIds.length} 篇，跳过 ${duplicateIds.length} 篇重复文献。`,
      });
    } else {
      setImportState({ phase: "idle" });
      if (files.length === 1 && importedIds[0]) {
        setView({ name: "reader", id: importedIds[0] });
      } else if (importedIds.length > 1) {
        setView({ name: "matrix" });
      }
    }
  };

  const papers = papersQuery.data?.papers ?? [];
  const vocabEntries = vocabQuery.data?.entries ?? [];

  const globalModals = (
    <>
      <SettingsModal
        open={settingsOpen}
        settings={settingsQuery.data}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => {
          queryClient.invalidateQueries({ queryKey: ["settings"] });
          queryClient.invalidateQueries({ queryKey: ["word"] });
          queryClient.invalidateQueries({ queryKey: ["explain"] });
        }}
      />
      <CommandPalette
        open={paletteOpen}
        papers={papers}
        vocab={vocabEntries}
        onClose={() => setPaletteOpen(false)}
        onOpenPaper={(id) => setView({ name: "reader", id })}
        onOpenVocab={() => setView({ name: "vocab" })}
        onOpenMatrix={() => setView({ name: "matrix" })}
        onOpenSettings={() => setSettingsOpen(true)}
        onChangeTheme={changeTheme}
      />
    </>
  );

  if (view.name === "reader") {
    return (
      <>
        <Reader
          paperId={view.id}
          initialPage={view.page}
          theme={theme}
          sparringMode={settingsQuery.data?.sparringMode ?? true}
          aiConfigured={settingsQuery.data?.configured ?? false}
          onBack={() => {
            queryClient.invalidateQueries({ queryKey: ["papers"] });
            queryClient.invalidateQueries({ queryKey: ["analytics"] });
            queryClient.invalidateQueries({ queryKey: ["insights"] });
            setView({ name: "home" });
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          onChangeTheme={changeTheme}
        />
        {globalModals}
      </>
    );
  }

  if (view.name === "report") {
    return (
      <>
        <ReadingReportView
          onBack={() => setView({ name: "home" })}
          onOpenPaper={(id, page) => setView({ name: "reader", id, page })}
        />
        {globalModals}
      </>
    );
  }

  if (view.name === "vocab") {
    return (
      <>
        <Vocab onBack={() => setView({ name: "home" })} />
        {globalModals}
      </>
    );
  }

  if (view.name === "matrix") {
    return (
      <>
        <LiteratureMatrix
          aiConfigured={settingsQuery.data?.configured ?? false}
          onBack={() => setView({ name: "home" })}
          onOpenPaper={(id) => setView({ name: "reader", id })}
          onOpenSettings={() => setSettingsOpen(true)}
        />
        {globalModals}
      </>
    );
  }

  const learningCount = vocabEntries.filter((e) => e.status === "learning").length;
  const knownCount = vocabEntries.filter((e) => e.status === "known").length;
  const analytics = analyticsQuery.data;
  const insights = insightsQuery.data;
  const streak = insights?.streak;
  const latestPaper = papers[0] ?? null;
  const latestPct = latestPaper
    ? Math.min(100, Math.round(((latestPaper.lastPage + 1) / Math.max(1, latestPaper.pageCount)) * 100))
    : 0;

  return (
    <div className="paper-ambient min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Top Studio Header */}
      <header className="glass-bar sticky top-0 z-30 border-b border-[var(--border)]">
        <div className="mx-auto flex min-h-[56px] max-w-6xl items-center justify-between gap-3 px-5">
          <div className="flex items-center gap-3 py-2">
            <svg
              viewBox="0 0 64 64"
              fill="none"
              aria-hidden="true"
              className="h-9 w-9 shrink-0 drop-shadow-xs"
            >
              <rect x="4" y="4" width="56" height="56" rx="15" fill="var(--text)" />
              <path
                d="M21 17C21 15.8954 21.8954 15 23 15H36.5L45 23.5V47C45 48.1046 44.1046 49 43 49H23C21.8954 49 21 48.1046 21 47V17Z"
                fill="var(--bg)"
              />
              <path
                d="M36.5 15V21.5C36.5 22.6046 37.3954 23.5 38.5 23.5H45L36.5 15Z"
                fill="var(--border)"
              />
              <rect x="26" y="27" width="13" height="3" rx="1.5" fill="var(--accent)" />
              <rect x="26" y="34" width="13" height="2.6" rx="1.3" fill="var(--text)" fillOpacity="0.65" />
              <rect x="26" y="40" width="9" height="2.6" rx="1.3" fill="var(--text)" fillOpacity="0.38" />
            </svg>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight">Paper Reader</h1>
              </div>
              <p className="text-[11px] text-[var(--dim)]">本地 PDF 文献阅读与笔记</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Global Ctrl+K Spotlight trigger */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)] md:inline-flex"
            >
              <Command className="h-3.5 w-3.5" aria-hidden="true" />
              <span>全局速查</span>
              <kbd className="mono rounded border border-[var(--border)] bg-[var(--surface)] px-1 text-[10px]">
                Ctrl+K
              </kbd>
            </button>

            {/* 4-Theme Switcher */}
            <div className="hidden items-center rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 lg:flex">
              {(
                [
                  ["paper", "宣纸", Sun],
                  ["sepia", "羊皮", ScrollText],
                  ["jade", "竹青", Trees],
                  ["midnight", "深夜", Moon],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => void changeTheme(id)}
                  className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors ${
                    theme === id
                      ? "bg-[var(--surface)] text-[var(--text)] shadow-xs"
                      : "text-[var(--dim)] hover:text-[var(--text)]"
                  }`}
                >
                  <Icon className="h-3 w-3" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            {/* Pure-text Navigation Tabs (>=44px tap target height) */}
            <nav aria-label="主导航" className="flex items-stretch gap-1 px-1">
              <button
                type="button"
                aria-current="page"
                onClick={() => setView({ name: "home" })}
                className="relative inline-flex min-h-[44px] items-center px-2.5 text-xs font-semibold text-[var(--text)] transition-colors"
              >
                书架
                <span
                  aria-hidden="true"
                  className="absolute right-2 bottom-0 left-2 h-[2px] rounded-full bg-[var(--accent)]"
                />
              </button>

              <button
                type="button"
                onClick={() => setView({ name: "report" })}
                className="relative inline-flex min-h-[44px] items-center gap-1 px-2.5 text-xs font-medium text-[var(--dim)] transition-colors hover:text-[var(--text)]"
              >
                阅读报告
                {(insightsQuery.data?.streak.current ?? 0) > 0 && (
                  <span className="mono text-[10px] font-semibold text-[var(--accent)]">
                    {insightsQuery.data!.streak.current}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setView({ name: "matrix" })}
                className="relative inline-flex min-h-[44px] items-center px-2.5 text-xs font-medium text-[var(--dim)] transition-colors hover:text-[var(--text)]"
              >
                文献矩阵
              </button>

              <button
                type="button"
                onClick={() => setView({ name: "vocab" })}
                className="relative inline-flex min-h-[44px] items-center gap-1 px-2.5 text-xs font-medium text-[var(--dim)] transition-colors hover:text-[var(--text)]"
              >
                生词本
                {vocabEntries.length > 0 && (
                  <span className="mono text-[10px] text-[var(--dim)]">
                    {vocabEntries.length}
                  </span>
                )}
              </button>
            </nav>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium transition-colors hover:border-[var(--accent2)]"
            >
              <Settings className="h-3.5 w-3.5 text-[var(--accent2)]" aria-hidden="true" />
              <span className="hidden sm:inline">AI 设置</span>
              <span
                className={`h-2 w-2 rounded-full ${
                  settingsQuery.data?.configured ? "bg-[var(--emerald)]" : "bg-[var(--gold)]"
                }`}
              />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-5 py-6">
        {/* Compact Top Desk: Continue Reading + Dropzone */}
        <section className={`grid gap-4 ${latestPaper ? "lg:grid-cols-12" : ""}`}>
          {latestPaper && (
            <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 pl-6 shadow-[var(--shadow-sm)] lg:col-span-8">
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 w-1.5 bg-[var(--accent)]"
              />
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--dim)]">
                    <span className="font-medium text-[var(--accent)]">继续阅读</span>
                    {latestPaper.direction && latestPaper.direction !== "未分类" && (
                      <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text)]">
                        {latestPaper.direction}
                      </span>
                    )}
                    <span className="mono text-[11px]">
                      第 {latestPaper.lastPage + 1} / {latestPaper.pageCount} 页
                    </span>
                  </div>
                  <h2 className="serif-en mt-2 line-clamp-2 text-lg font-bold leading-snug tracking-tight">
                    {latestPaper.title}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => setView({ name: "reader", id: latestPaper.id })}
                  className="group inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                >
                  继续阅读
                  <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-4 flex items-center gap-3">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(((latestPaper.lastPage + 1) / Math.max(1, latestPaper.pageCount)) * 100),
                      )}%`,
                    }}
                  />
                </div>
                <span className="mono text-xs font-semibold text-[var(--dim)]">
                  {Math.min(
                    100,
                    Math.round(((latestPaper.lastPage + 1) / Math.max(1, latestPaper.pageCount)) * 100),
                  )}
                  %
                </span>
              </div>
            </div>
          )}

          {/* Tactile PDF Import Dropzone */}
          <div
            role="button"
            tabIndex={0}
            aria-label="导入论文 PDF（支持点击或拖拽）"
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && importState.phase !== "extracting") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files?.length) void handleFiles(e.dataTransfer.files);
            }}
            onClick={() => importState.phase !== "extracting" && fileInputRef.current?.click()}
            className={`group flex cursor-pointer flex-col justify-between rounded-2xl border-2 border-dashed p-5 transition-[border-color,background-color,box-shadow] duration-150 ${
              latestPaper ? "lg:col-span-4" : "py-8"
            } ${
              dragOver
                ? "border-[var(--accent)] bg-[var(--accent-soft)] shadow-[var(--shadow-md)]"
                : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const fs = e.target.files;
                if (fs?.length) void handleFiles(fs);
                e.target.value = "";
              }}
            />

            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="serif-sc text-base font-bold tracking-tight">
                  {importState.phase === "extracting"
                    ? importState.total && importState.total > 1
                      ? `批量导入 (${importState.done}/${importState.total})`
                      : "正在解析 PDF…"
                    : "导入论文 PDF"}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                  {importState.phase === "extracting"
                    ? importState.fileName
                    : "支持拖入单篇或多篇 PDF；批量拖入自动分方向与排序"}
                </p>
              </div>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--accent)] transition-colors group-hover:bg-[var(--accent)] group-hover:text-white">
                {importState.phase === "extracting" ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Upload className="h-5 w-5" aria-hidden="true" />
                )}
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--dim)]">
              <span>{settingsQuery.data?.configured ? "AI 已就绪" : "离线词典可用"}</span>
              <span className="mono">Ctrl+K 速查</span>
            </div>
          </div>
        </section>

        {/* Live Import Feedback Banner */}
        {(importState.phase === "error" || importState.phase === "notice") && (
          <div
            role="status"
            aria-live="polite"
            className={`whitespace-pre-wrap break-words rounded-xl border px-4 py-2.5 text-xs leading-relaxed font-medium ${
              importState.phase === "error"
                ? "border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]"
                : "border-[var(--gold)]/30 bg-[var(--gold-soft)] text-[var(--gold)]"
            }`}
          >
            {importState.message}
          </div>
        )}

        {/* Quiet Single-Line Reading Summary Ribbon (full charts live in Reading Report) */}
        <section
          aria-label="阅读摘要"
          className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-y border-[var(--border)] py-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[var(--dim)]">
            <span className="inline-flex items-center gap-1.5">
              <Flame className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              连续 <strong className="mono text-[var(--text)]">{streak?.current ?? 0}</strong> 天
            </span>
            <span className="inline-flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-[var(--accent2)]" aria-hidden="true" />
              今日 <strong className="mono text-[var(--text)]">{streak?.todayPages ?? 0}</strong> 页
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Timer className="h-3.5 w-3.5 text-[var(--emerald)]" aria-hidden="true" />
              阅读 <strong className="mono text-[var(--text)]">{analytics?.totals.focusMinutes ?? 0}</strong> 分
            </span>
            <span className="inline-flex items-center gap-1.5">
              生词 <strong className="mono text-[var(--emerald)]">{knownCount}</strong> 掌握 /{" "}
              <strong className="mono text-[var(--accent)]">{learningCount}</strong> 在学
            </span>
          </div>

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setView({ name: "vocab" })}
              className="font-medium text-[var(--dim)] transition-colors hover:text-[var(--text)]"
            >
              生词复习 ›
            </button>
            <button
              type="button"
              onClick={() => setView({ name: "report" })}
              className="font-semibold text-[var(--accent)] transition-opacity hover:opacity-80"
            >
              完整阅读报告与热力图 ›
            </button>
          </div>
        </section>

        {/* Paper Shelf — Primary Focal Point Above the Fold */}
        <section aria-label="文献书架">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="serif-sc text-xl font-bold tracking-tight">文献书架</h2>
              <span className="mono rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-xs text-[var(--dim)]">
                {papers.length}
              </span>
            </div>

            {papers.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs">
                  {(
                    [
                      ["recent", "最新导入"],
                      ["depth", "由浅入深"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSortBy(key)}
                      className={`relative z-10 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                        sortBy === key ? "text-[var(--bg)]" : "text-[var(--dim)] hover:text-[var(--text)]"
                      }`}
                    >
                      {sortBy === key && (
                        <motion.span
                          layoutId="homeSortPill"
                          transition={{ type: "spring", stiffness: 520, damping: 38 }}
                          className="absolute inset-0 -z-10 rounded-lg bg-[var(--text)]"
                        />
                      )}
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setView({ name: "matrix" })}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--accent2)] transition-colors hover:border-[var(--accent2)]"
                >
                  <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" /> 路线与对比矩阵 ›
                </button>
              </div>
            )}
          </div>

          {(() => {
            const dirs = Array.from(new Set(papers.map((p) => p.direction).filter(Boolean) as string[]));
            if (dirs.length <= 1) return null;
            return (
              <div className="mb-4 flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setDirFilter("ALL")}
                  className={`rounded-full px-3 py-1 font-medium transition-colors ${
                    dirFilter === "ALL"
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]"
                  }`}
                >
                  全部 ({papers.length})
                </button>
                {dirs.map((d) => {
                  const cnt = papers.filter((p) => p.direction === d).length;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDirFilter(d)}
                      className={`rounded-full px-3 py-1 font-medium transition-colors ${
                        dirFilter === d
                          ? "bg-[var(--accent2)] text-white"
                          : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]"
                      }`}
                    >
                      {d} ({cnt})
                    </button>
                  );
                })}
              </div>
            );
          })()}

          {papersQuery.isPending ? (
            <div className="flex items-center justify-center py-16 text-sm text-[var(--dim)]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载中…
            </div>
          ) : papers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-6 py-14 text-center">
              <FileUp className="mx-auto h-10 w-10 text-[var(--dim)] opacity-55" aria-hidden="true" />
              <p className="serif-sc mt-3 text-base font-semibold">书架还是空的</p>
              <p className="mt-1 text-sm text-[var(--dim)]">
                将单篇或多篇 PDF 拖入上方区域，导入后即可点词查义、记笔记与排阅读路线。
              </p>
            </div>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[...papers]
                .filter((p) => dirFilter === "ALL" || p.direction === dirFilter)
                .sort((a, b) => {
                  if (sortBy === "depth") {
                    const la = (a.depthLevel ?? 2) * 100 + (a.depthScore ?? 50);
                    const lb = (b.depthLevel ?? 2) * 100 + (b.depthScore ?? 50);
                    return la - lb;
                  }
                  return b.id - a.id;
                })
                .map((paper) => (
                  <PaperCard
                    key={paper.id}
                    paper={paper}
                    onOpen={() => setView({ name: "reader", id: paper.id })}
                  />
                ))}
            </ul>
          )}
        </section>
      </main>

      {globalModals}
    </div>
  );
}

function PaperCard({ paper, onOpen }: { paper: PaperSummary; onOpen: () => void }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const deleteMutation = useMutation({
    mutationFn: () => api.deletePaper(paper.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["papers"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
      queryClient.invalidateQueries({ queryKey: ["matrix"] });
      queryClient.invalidateQueries({ queryKey: ["insights"] });
    },
  });

  const pct = Math.min(100, Math.round(((paper.lastPage + 1) / Math.max(1, paper.pageCount)) * 100));
  const r = 16;
  const circ = 2 * Math.PI * r;
  const spineColor = paper.depthLevel ? DEPTH_META[paper.depthLevel].color : "var(--border)";

  return (
    <li className="book-card group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 pl-6 shadow-[var(--shadow-sm)] hover:border-[var(--accent)]/60">
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-1 transition-opacity group-hover:opacity-100"
        style={{ backgroundColor: spineColor, opacity: 0.78 }}
      />
      <button type="button" onClick={onOpen} className="w-full text-left">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {paper.depthLevel && (
              <span
                className="mono rounded-md px-2 py-0.5 text-[10px] font-bold"
                style={{
                  backgroundColor: DEPTH_META[paper.depthLevel].bg,
                  color: DEPTH_META[paper.depthLevel].color,
                }}
              >
                {DEPTH_META[paper.depthLevel].short} · {DEPTH_META[paper.depthLevel].label}
              </span>
            )}
            {paper.direction && paper.direction !== "未分类" && (
              <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text)]">
                {paper.direction}
              </span>
            )}
            {paper.hasNotes && (
              <span className="rounded-md bg-[var(--emerald-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--emerald)]">
                有笔记
              </span>
            )}
            {(paper.symbolCount ?? 0) > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--accent2-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent2)]">
                <Sigma className="h-2.5 w-2.5" aria-hidden="true" /> {paper.symbolCount}
              </span>
            )}
          </div>

          {/* Circular Progress Ring */}
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center" aria-label={`阅读进度 ${pct}%`}>
            <svg width="40" height="40" viewBox="0 0 40 40" className="-rotate-90" aria-hidden="true">
              <circle cx="20" cy="20" r={r} fill="none" stroke="var(--bg-subtle)" strokeWidth="3.5" />
              <circle
                cx="20"
                cy="20"
                r={r}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="3.5"
                strokeDasharray={circ}
                strokeDashoffset={circ * (1 - pct / 100)}
                strokeLinecap="round"
              />
            </svg>
            <span className="mono absolute text-[9px] font-bold text-[var(--dim)]">{pct}%</span>
          </div>
        </div>

        <h3 className="serif-en mt-2 line-clamp-2 text-base font-bold leading-snug transition-colors group-hover:text-[var(--accent)]">
          {paper.title}
        </h3>
        <p className="mono mt-1.5 text-xs text-[var(--dim)]">
          {paper.pageCount} 页 · 读至第 {paper.lastPage + 1} 页
        </p>

        {paper.tags && paper.tags.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {paper.tags.slice(0, 4).map((t) => (
              <span key={t} className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] text-[var(--dim)]">
                #{t}
              </span>
            ))}
          </div>
        )}
      </button>

      <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-xs">
        <button
          type="button"
          onClick={() => void api.downloadPaperMarkdown(paper.id, paper.title)}
          className="inline-flex items-center gap-1 text-[var(--dim)] transition-colors hover:text-[var(--accent2)]"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" /> 导出 MD
        </button>

        {confirming ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => deleteMutation.mutate()}
              className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white"
            >
              确认删除
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="px-2 py-1 text-[11px] text-[var(--dim)]"
            >
              取消
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="inline-flex items-center gap-1 text-[var(--dim)] transition-colors hover:text-[var(--accent)]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> 删除
          </button>
        )}
      </div>
    </li>
  );
}
