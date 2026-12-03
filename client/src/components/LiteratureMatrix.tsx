import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Columns2,
  Compass,
  Copy,
  Download,
  FileSpreadsheet,
  GitBranch,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  api,
  fileToBase64,
  type DepthLevel,
  type LibrarySynthesis,
  type MatrixRow,
  type PaperMeta,
  type PaperRelation,
  type ReadStatus,
} from "../api";
import { extractPdf, isPdfBase64 } from "../pdfImport";
import {
  DEPTH_META,
  directionStyle,
  recommendNextPaper,
  resolveReadStatus,
} from "../paperAnalyzer";

type HubTab = "roadmap" | "matrix" | "graph" | "compare";

const RELATION_STYLE: Record<
  PaperRelation["kind"],
  { label: string; color: string; dash?: string }
> = {
  prerequisite: { label: "先修基础", color: "#2b5ca8" },
  extends: { label: "方法改进", color: "#237a57" },
  compares: { label: "横向对比", color: "#b07b18", dash: "5 4" },
  survey_covers: { label: "综述覆盖", color: "#8c877d", dash: "3 3" },
};

export function LiteratureMatrix({
  aiConfigured = false,
  onBack,
  onOpenPaper,
  onOpenSettings,
}: {
  aiConfigured?: boolean;
  onBack: () => void;
  onOpenPaper: (id: number) => void;
  onOpenSettings?: () => void;
}) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["matrix"], queryFn: api.getMatrix });
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<HubTab>("roadmap");
  const [dirFilter, setDirFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"depth" | "direction" | "progress">("depth");
  const [copied, setCopied] = useState(false);
  const [tempSkippedIds, setTempSkippedIds] = useState<number[]>([]);

  // Direction creator & editor
  const [addingDir, setAddingDir] = useState(false);
  const [newDirName, setNewDirName] = useState("");
  const [editingDir, setEditingDir] = useState<string | null>(null);
  const [editingDirValue, setEditingDirValue] = useState("");

  // Batch import & AI extraction state
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
    stage: string;
  } | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Compare selection (2-3 paper IDs)
  const [compareIds, setCompareIds] = useState<number[]>([]);

  // Graph selection & manual relation creator
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [relTargetId, setRelTargetId] = useState<number | "">("");
  const [relKind, setRelKind] = useState<PaperRelation["kind"]>("extends");
  const [relLabel, setRelLabel] = useState("");

  const rows = query.data?.rows ?? [];
  const synthesis: LibrarySynthesis = query.data?.synthesis ?? {
    directions: [],
    relations: [],
    summaryNote: "",
    updatedAt: 0,
  };

  const allDirections = useMemo(() => {
    const set = new Set<string>(synthesis.directions);
    for (const r of rows) {
      if (r.meta.direction) set.add(r.meta.direction);
    }
    return Array.from(set);
  }, [rows, synthesis.directions]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...rows]
      .filter((r) => dirFilter === "ALL" || r.meta.direction === dirFilter)
      .filter((r) => {
        if (!q) return true;
        return (
          r.title.toLowerCase().includes(q) ||
          r.meta.direction.toLowerCase().includes(q) ||
          r.meta.datasets.toLowerCase().includes(q) ||
          r.meta.benchmarks.toLowerCase().includes(q) ||
          r.meta.hyperparams.toLowerCase().includes(q) ||
          r.problem.toLowerCase().includes(q) ||
          r.method.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === "direction") {
          const cmp = a.meta.direction.localeCompare(b.meta.direction, "zh-CN");
          if (cmp !== 0) return cmp;
        } else if (sortBy === "progress") {
          const pa = a.lastPage / Math.max(1, a.pageCount - 1);
          const pb = b.lastPage / Math.max(1, b.pageCount - 1);
          if (pb !== pa) return pb - pa;
        }
        if (a.meta.depthLevel !== b.meta.depthLevel) return a.meta.depthLevel - b.meta.depthLevel;
        return a.meta.depthScore - b.meta.depthScore;
      });
  }, [rows, dirFilter, search, sortBy]);

  const rec = useMemo(
    () => recommendNextPaper(filteredRows, new Set(tempSkippedIds)),
    [filteredRows, tempSkippedIds],
  );

  const cycleRecommendation = () => {
    if (!rec.next) return;
    setTempSkippedIds((prev) => {
      const nextList = prev.includes(rec.next!.id) ? prev : [...prev, rec.next!.id];
      // If we've cycled through every candidate, wrap around to start fresh
      if (nextList.length >= rec.totalCandidates) return [];
      return nextList;
    });
  };

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ["matrix"] });
    queryClient.invalidateQueries({ queryKey: ["papers"] });
    queryClient.invalidateQueries({ queryKey: ["analytics"] });
  };

  const updateMeta = async (paperId: number, patch: Partial<PaperMeta>) => {
    await api.savePaperMeta(paperId, patch);
    refreshAll();
  };

  const handleBatchImport = async (files: FileList) => {
    const pdfs = Array.from(files).filter(
      (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"),
    );
    if (pdfs.length === 0) return;

    let okCount = 0;
    let dupCount = 0;
    for (let i = 0; i < pdfs.length; i++) {
      const f = pdfs[i]!;
      setBatchProgress({ done: i, total: pdfs.length, stage: `导入 ${f.name}` });
      try {
        const extracted = await extractPdf(f);
        const totalSent = extracted.pages.reduce(
          (n, pg) => n + pg.reduce((m, p) => m + p.length, 0),
          0,
        );
        if (totalSent === 0) continue;
        let pdfBase64: string | undefined;
        try {
          const enc = await fileToBase64(f);
          if (enc.mimeType === "application/pdf" || isPdfBase64(enc.dataBase64)) {
            pdfBase64 = enc.dataBase64;
          }
        } catch {
          pdfBase64 = undefined;
        }
        const res = await api.importPaper({
          title: extracted.title,
          fileName: f.name,
          pageCount: extracted.pageCount,
          pages: extracted.pages,
          pdfBase64,
        });
        if (res.duplicate) dupCount++;
        else okCount++;
      } catch {
        // skip unreadable file
      }
    }
    setBatchProgress(null);
    refreshAll();
    setStatusNotice(
      dupCount > 0
        ? `已导入 ${okCount} 篇 PDF，跳过 ${dupCount} 篇重复文献。`
        : `已导入 ${okCount} 篇 PDF，已自动完成初步分方向与指标提取。`,
    );
  };

  const runAnalysis = async (mode: "heuristic" | "ai") => {
    if (rows.length === 0) return;
    if (mode === "ai" && !aiConfigured) {
      onOpenSettings?.();
      return;
    }
    setStatusNotice(null);
    try {
      const res = await api.runBatchAnalysis({
        mode,
        onProgress: (info) => setBatchProgress(info),
      });
      refreshAll();
      setStatusNotice(
        res.usedAI
          ? `已完成 ${res.analyzed} 篇论文的 AI 结构化抽取、方向聚类与阅读排序。`
          : `已完成 ${res.analyzed} 篇论文的本地规则抽取与深度排序。`,
      );
    } catch (err) {
      setStatusNotice(err instanceof Error ? `整理失败：${err.message}` : "整理失败，请检查 AI 配置。");
    } finally {
      setBatchProgress(null);
    }
  };

  const handleAddDirection = async () => {
    const clean = newDirName.trim();
    if (!clean) return;
    try {
      await api.addDirection(clean);
      setNewDirName("");
      setAddingDir(false);
      await queryClient.refetchQueries({ queryKey: ["matrix"] });
      refreshAll();
      setStatusNotice(`已添加方向「${clean}」`);
    } catch (err) {
      setStatusNotice(err instanceof Error ? `新建方向失败：${err.message}` : "新建方向失败");
    }
  };

  const handleRenameDirection = async (oldName: string) => {
    const next = editingDirValue.trim();
    if (!next || next === oldName) {
      setEditingDir(null);
      return;
    }
    try {
      await api.renameDirection(oldName, next);
      if (dirFilter === oldName) setDirFilter(next);
      setEditingDir(null);
      await queryClient.refetchQueries({ queryKey: ["matrix"] });
      refreshAll();
      setStatusNotice(`已将方向「${oldName}」重命名为「${next}」`);
    } catch (err) {
      setStatusNotice(err instanceof Error ? `重命名失败：${err.message}` : "重命名失败");
    }
  };

  const handleDeleteDirection = async (dir: string) => {
    try {
      await api.deleteDirection(dir);
      if (dirFilter === dir) setDirFilter("ALL");
      await queryClient.refetchQueries({ queryKey: ["matrix"] });
      refreshAll();
      setStatusNotice(`已删除方向「${dir}」（原论文已归入未分类）`);
    } catch (err) {
      setStatusNotice(err instanceof Error ? `删除方向失败：${err.message}` : "删除方向失败");
    }
  };

  const toggleCompare = (id: number) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const toMarkdownTable = () => {
    const header =
      "| 顺序 | 论文标题 | 方向 | 深度 | 年份/来源 | 研究问题 | 核心方法 | 数据集 | 关键指标/基准 | 超参数/设置 | 区别与局限 |\n|---|---|---|---|---|---|---|---|---|---|---|";
    const esc = (s: string) => (s || "—").replace(/\r?\n/g, " ").replace(/\|/g, "\\|").slice(0, 140);
    const body = filteredRows.map(
      (r, idx) =>
        `| ${idx + 1} | ${esc(r.title)} | ${esc(r.meta.direction)} | ${DEPTH_META[r.meta.depthLevel].short} | ${esc(r.meta.venueYear)} | ${esc(r.problem)} | ${esc(r.method)} | ${esc(r.meta.datasets)} | ${esc(r.metrics)} | ${esc(r.meta.hyperparams)} | ${esc(r.limitations || r.meta.keyDifference)} |`,
    );
    return [header, ...body].join("\n");
  };

  const downloadCsv = () => {
    const csvEsc = (s: string) => `"${(s || "").replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
    const headers = [
      "阅读顺序",
      "论文标题",
      "研究方向",
      "深度分级",
      "年份/来源",
      "阅读进度",
      "研究问题",
      "核心方法",
      "数据集",
      "关键指标与基准",
      "超参数与设置",
      "核心区别与局限",
    ];
    const lines = [
      headers.map(csvEsc).join(","),
      ...filteredRows.map((r, i) =>
        [
          String(i + 1),
          r.title,
          r.meta.direction,
          `${DEPTH_META[r.meta.depthLevel].short} ${DEPTH_META[r.meta.depthLevel].label}`,
          r.meta.venueYear,
          `${r.lastPage + 1}/${r.pageCount}`,
          r.problem,
          r.method,
          r.meta.datasets,
          r.metrics,
          r.meta.hyperparams,
          r.limitations || r.meta.keyDifference,
        ]
          .map(csvEsc)
          .join(","),
      ),
    ];
    // UTF-8 BOM so Excel displays Chinese cleanly
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `papers2dataset-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadMd = () => {
    const blob = new Blob([`# 文献对比矩阵\n\n${toMarkdownTable()}\n`], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `literature-matrix-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyMd = async () => {
    await navigator.clipboard.writeText(toMarkdownTable());
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  // Active comparison list (default to first 2-3 rows if user hasn't picked yet)
  const effectiveCompareRows = useMemo(() => {
    const picked = compareIds
      .map((id) => rows.find((r) => r.id === id))
      .filter(Boolean) as MatrixRow[];
    if (picked.length >= 2) return picked;
    return filteredRows.slice(0, Math.min(3, filteredRows.length));
  }, [compareIds, rows, filteredRows]);

  return (
    <div className="paper-ambient min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Sticky Top Header */}
      <header className="glass-bar sticky top-0 z-30 border-b border-[var(--border)]">
        <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium transition hover:border-[var(--accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> 返回
            </button>
            <div>
              <h1 className="serif-sc text-base font-bold">文献脉络与对比矩阵</h1>
              <p className="text-[11px] text-[var(--dim)]">
                {rows.length} 篇文献 · {allDirections.length} 个方向 · {synthesis.relations.length} 条关联
              </p>
            </div>
          </div>

          {/* 4-View Switcher */}
          <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 text-xs">
            {(
              [
                ["roadmap", "阅读路线", Compass],
                ["matrix", "对比矩阵", Table2],
                ["graph", "关联图谱", GitBranch],
                ["compare", "两两对比", Columns2],
              ] as [HubTab, string, typeof Compass][]
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                  tab === id
                    ? "bg-[var(--surface)] text-[var(--text)] shadow-xs"
                    : "text-[var(--dim)] hover:text-[var(--text)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void handleBatchImport(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              disabled={Boolean(batchProgress)}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium transition hover:border-[var(--accent)] disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" /> 批量导入
            </button>

            <button
              type="button"
              disabled={Boolean(batchProgress) || rows.length === 0}
              onClick={() => void runAnalysis(aiConfigured ? "ai" : "heuristic")}
              title={aiConfigured ? "使用 AI 批量抽取指标/超参数、聚类方向并梳理阅读脉络" : "本地规则快速抽取与排序（配置 AI 可获得高精度表格与脉络）"}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-45"
            >
              {batchProgress ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {aiConfigured ? "AI 批量抽取与排序" : "自动整理与排序"}
            </button>

            {rows.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={downloadCsv}
                  title="导出 CSV（Excel 直接打开）"
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--dim)] hover:border-[var(--emerald)] hover:text-[var(--emerald)]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> CSV
                </button>
                <button
                  type="button"
                  onClick={() => void copyMd()}
                  title="复制 Markdown 对比表"
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--dim)] hover:border-[var(--accent2)] hover:text-[var(--accent2)]"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-[var(--emerald)]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "已复制" : "MD"}
                </button>
                <button
                  type="button"
                  onClick={downloadMd}
                  title="下载 Markdown"
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--dim)] hover:text-[var(--text)]"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Live Batch Progress Bar */}
        {batchProgress && (
          <div className="border-t border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-2">
            <div className="mx-auto flex max-w-[1480px] items-center gap-3 text-xs">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
              <span className="font-medium">{batchProgress.stage}</span>
              <span className="mono text-[var(--dim)]">
                {batchProgress.done} / {batchProgress.total}
              </span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--border)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
                  style={{
                    width: `${Math.round(((batchProgress.done + 0.3) / Math.max(1, batchProgress.total)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[1480px] space-y-5 px-5 py-6">
        {/* Direction Filter Bar + Custom Direction Adder */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setDirFilter("ALL")}
              className={`rounded-full px-3 py-1 font-medium transition ${
                dirFilter === "ALL"
                  ? "bg-[var(--text)] text-[var(--bg)]"
                  : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]"
              }`}
            >
              全部方向 ({rows.length})
            </button>
            {allDirections.map((dir) => {
              const st = directionStyle(dir, allDirections);
              const cnt = rows.filter((r) => r.meta.direction === dir).length;
              const active = dirFilter === dir;
              if (editingDir === dir) {
                return (
                  <form
                    key={dir}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleRenameDirection(dir);
                    }}
                    className="inline-flex items-center gap-1"
                  >
                    <input
                      autoFocus
                      value={editingDirValue}
                      onChange={(e) => setEditingDirValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingDir(null);
                      }}
                      className="w-28 rounded-full border border-[var(--accent2)] bg-[var(--surface)] px-2.5 py-1 text-xs outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-full bg-[var(--accent2)] px-2 py-1 text-[11px] font-medium text-white"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDir(null)}
                      className="p-0.5 text-[var(--dim)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </form>
                );
              }
              return (
                <div
                  key={dir}
                  className="group inline-flex items-center gap-1 rounded-full border px-3 py-1 font-medium transition"
                  style={
                    active
                      ? { backgroundColor: st.color, borderColor: st.color, color: "#fff" }
                      : { backgroundColor: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }
                  }
                >
                  <button
                    type="button"
                    onClick={() => setDirFilter(dir)}
                    className="inline-flex items-center gap-1.5"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: active ? "#fff" : st.color }}
                    />
                    <span>
                      {dir} ({cnt})
                    </span>
                  </button>
                  {dir !== "未分类" && (
                    <span className="ml-0.5 inline-flex items-center gap-0.5 opacity-60 transition group-hover:opacity-100">
                      <button
                        type="button"
                        title="重命名方向"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingDir(dir);
                          setEditingDirValue(dir);
                        }}
                        className="rounded p-0.5 hover:bg-black/10"
                      >
                        <Pencil className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        title="删除方向"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteDirection(dir);
                        }}
                        className="rounded p-0.5 hover:bg-black/10"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                </div>
              );
            })}

            {addingDir ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAddDirection();
                }}
                className="inline-flex items-center gap-1"
              >
                <input
                  autoFocus
                  value={newDirName}
                  onChange={(e) => setNewDirName(e.target.value)}
                  placeholder="输入方向名…"
                  className="w-32 rounded-full border border-[var(--accent2)] bg-[var(--surface)] px-2.5 py-1 text-xs outline-none"
                />
                <button
                  type="submit"
                  className="rounded-full bg-[var(--accent2)] px-2.5 py-1 text-[11px] font-medium text-white"
                >
                  确定
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingDir(false);
                    setNewDirName("");
                  }}
                  className="p-1 text-[var(--dim)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAddingDir(true)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--dim)] transition hover:border-[var(--accent2)] hover:text-[var(--accent2)]"
              >
                <Plus className="h-3 w-3" /> 新建方向
              </button>
            )}
          </div>

          {statusNotice && (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--dim)]">
              <span>{statusNotice}</span>
              <button type="button" onClick={() => setStatusNotice(null)}>
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        {synthesis.summaryNote && rows.length > 1 && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-xs leading-relaxed text-[var(--dim)] shadow-[var(--shadow-sm)]">
            <span className="mr-2 font-semibold text-[var(--text)]">脉络概览</span>
            {synthesis.summaryNote}
          </div>
        )}

        {query.isPending ? (
          <div className="flex items-center justify-center py-24 text-sm text-[var(--dim)]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载中…
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface)] py-20 text-center">
            <Upload className="mx-auto h-9 w-9 text-[var(--dim)] opacity-60" />
            <p className="serif-sc mt-3 text-base font-semibold">暂未导入文献</p>
            <p className="mt-1 text-xs text-[var(--dim)]">
              点击右上角「批量导入」，一次性选入 10–20 篇同方向 PDF 即可生成对比矩阵与阅读路线。
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 rounded-xl bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white"
            >
              批量选择 PDF
            </button>
          </div>
        ) : (
          <>
            {/* ==================== TAB 1: READING ROADMAP ==================== */}
            {tab === "roadmap" && (
              <div className="space-y-6">
                {/* Recommendation Hero Strip */}
                <div className="grid gap-4 lg:grid-cols-12">
                  {rec.next && (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="flex flex-col justify-between rounded-2xl border border-[var(--accent)]/40 bg-[var(--surface)] p-5 shadow-[var(--shadow-md)] lg:col-span-7"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                            推荐下一篇读
                          </span>
                          <span
                            className="mono rounded-md px-2 py-0.5 text-[11px] font-bold"
                            style={{
                              backgroundColor: DEPTH_META[rec.next.meta.depthLevel].bg,
                              color: DEPTH_META[rec.next.meta.depthLevel].color,
                            }}
                          >
                            {DEPTH_META[rec.next.meta.depthLevel].short} · {DEPTH_META[rec.next.meta.depthLevel].label}
                          </span>
                          <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--dim)]">
                            {rec.next.meta.direction}
                          </span>
                          {rec.next.meta.venueYear && rec.next.meta.venueYear !== "—" && (
                            <span className="mono text-[11px] text-[var(--dim)]">{rec.next.meta.venueYear}</span>
                          )}
                        </div>

                        <h2 className="serif-en mt-3 text-lg font-bold leading-snug">{rec.next.title}</h2>
                        <p className="mt-1.5 text-xs text-[var(--accent2)]">{rec.reason}</p>
                        {rec.next.problem && (
                          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--dim)]">
                            {rec.next.problem}
                          </p>
                        )}
                      </div>

                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                        <div className="flex flex-wrap gap-1.5 text-[11px] text-[var(--dim)]">
                          {rec.next.meta.datasets && rec.next.meta.datasets !== "—" && (
                            <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5">
                              数据集：{rec.next.meta.datasets}
                            </span>
                          )}
                          <span className="mono rounded-md bg-[var(--bg-subtle)] px-2 py-0.5">
                            {rec.next.pageCount} 页
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {rec.totalCandidates > 1 && (
                            <button
                              type="button"
                              onClick={cycleRecommendation}
                              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs font-medium text-[var(--dim)] transition-colors hover:border-[var(--accent2)] hover:text-[var(--text)]"
                            >
                              换一篇
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void updateMeta(rec.next!.id, { readStatus: "skipped" })}
                            className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs font-medium text-[var(--dim)] transition-colors hover:border-[var(--text)] hover:text-[var(--text)]"
                          >
                            暂不读
                          </button>
                          <button
                            type="button"
                            onClick={() => void updateMeta(rec.next!.id, { readStatus: "done" })}
                            className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs font-medium text-[var(--emerald)] transition-colors hover:border-[var(--emerald)]"
                          >
                            标为已读
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenPaper(rec.next!.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                          >
                            开始阅读 <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {/* Right: Currently reading + Depth Distribution */}
                  <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)] lg:col-span-5">
                    {rec.current ? (
                      <div>
                        <div className="flex items-center justify-between gap-2 text-xs text-[var(--dim)]">
                          <span className="font-semibold text-[var(--emerald)]">当前在读</span>
                          <div className="flex items-center gap-2">
                            <span className="mono">
                              第 {rec.current.lastPage + 1} / {rec.current.pageCount} 页
                            </span>
                            <button
                              type="button"
                              onClick={() => void updateMeta(rec.current!.id, { readStatus: "done" })}
                              className="rounded-md border border-[var(--emerald)]/35 bg-[var(--emerald-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--emerald)] transition-colors hover:bg-[var(--emerald)] hover:text-white"
                            >
                              标为已读
                            </button>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenPaper(rec.current!.id)}
                          className="serif-en mt-1.5 line-clamp-2 text-left text-sm font-bold hover:text-[var(--accent)]"
                        >
                          {rec.current.title}
                        </button>
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className="h-full rounded-full bg-[var(--emerald)]"
                            style={{
                              width: `${Math.min(100, Math.round(((rec.current.lastPage + 1) / Math.max(1, rec.current.pageCount)) * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-[var(--dim)]">
                        按 L1 → L4 从浅入深阅读，每篇卡片上可直接手动调整所属方向与深度。
                      </div>
                    )}

                    <div className="grid grid-cols-4 gap-2 border-t border-[var(--border)] pt-3 text-center">
                      {([1, 2, 3, 4] as DepthLevel[]).map((lvl) => {
                        const cnt = filteredRows.filter((r) => r.meta.depthLevel === lvl).length;
                        return (
                          <div key={lvl} className="rounded-xl bg-[var(--bg-subtle)] px-2 py-2">
                            <div
                              className="mono text-base font-bold"
                              style={{ color: DEPTH_META[lvl].color }}
                            >
                              {cnt}
                            </div>
                            <div className="text-[10px] text-[var(--dim)]">{DEPTH_META[lvl].short}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Depth Ladder L1 -> L4 */}
                <div className="space-y-5">
                  {([1, 2, 3, 4] as DepthLevel[]).map((lvl) => {
                    const group = filteredRows.filter((r) => r.meta.depthLevel === lvl);
                    if (group.length === 0) return null;
                    const dm = DEPTH_META[lvl];
                    return (
                      <section key={lvl} className="space-y-3">
                        <div className="flex flex-wrap items-baseline gap-2.5 border-b border-[var(--border)] pb-2">
                          <span
                            className="mono rounded-lg px-2.5 py-0.5 text-xs font-bold"
                            style={{ backgroundColor: dm.bg, color: dm.color }}
                          >
                            {dm.short} · {dm.label}
                          </span>
                          <span className="text-xs text-[var(--dim)]">{dm.desc}</span>
                          <span className="mono ml-auto text-xs text-[var(--dim)]">{group.length} 篇</span>
                        </div>

                        <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                          {group.map((r) => {
                            const dirSt = directionStyle(r.meta.direction, allDirections);
                            const pct = Math.min(
                              100,
                              Math.round(((r.lastPage + 1) / Math.max(1, r.pageCount)) * 100),
                            );
                            const rels = synthesis.relations.filter(
                              (e) => e.fromId === r.id || e.toId === r.id,
                            );
                            const isCompared = compareIds.includes(r.id);
                            const readStatus = resolveReadStatus(r);

                            return (
                              <div
                                key={r.id}
                                className={`flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)] transition-colors hover:border-[var(--accent2)] ${
                                  readStatus === "skipped" ? "opacity-65" : ""
                                }`}
                                style={{ borderTop: `3px solid ${dirSt.color}` }}
                              >
                                <div>
                                  {/* Top selectors: manual Direction + Depth + ReadStatus */}
                                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                                    <select
                                      value={r.meta.direction}
                                      onChange={(e) =>
                                        void updateMeta(r.id, {
                                          direction: e.target.value,
                                          manualOverride: true,
                                        })
                                      }
                                      title="切换研究方向"
                                      className="max-w-[140px] truncate rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 text-[11px] font-medium outline-none"
                                      style={{ color: dirSt.color }}
                                    >
                                      {allDirections.map((d) => (
                                        <option key={d} value={d}>
                                          {d}
                                        </option>
                                      ))}
                                    </select>

                                    <div className="flex items-center gap-1">
                                      <select
                                        value={r.meta.depthLevel}
                                        onChange={(e) =>
                                          void updateMeta(r.id, {
                                            depthLevel: Number(e.target.value) as DepthLevel,
                                            manualOverride: true,
                                          })
                                        }
                                        title="调整内容深度层级"
                                        className="mono rounded-md border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-[10px] font-semibold outline-none"
                                      >
                                        <option value={1}>L1 综述</option>
                                        <option value={2}>L2 框架</option>
                                        <option value={3}>L3 进阶</option>
                                        <option value={4}>L4 前沿</option>
                                      </select>
                                      <select
                                        value={readStatus}
                                        onChange={(e) =>
                                          void updateMeta(r.id, {
                                            readStatus: e.target.value as ReadStatus,
                                          })
                                        }
                                        title="切换阅读状态"
                                        className={`rounded-md border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-[10px] font-semibold outline-none ${
                                          readStatus === "done"
                                            ? "text-[var(--emerald)]"
                                            : readStatus === "reading"
                                              ? "text-[var(--accent2)]"
                                              : "text-[var(--dim)]"
                                        }`}
                                      >
                                        <option value="unread">未读</option>
                                        <option value="reading">在读</option>
                                        <option value="done">已读完</option>
                                        <option value="skipped">暂不读</option>
                                      </select>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => onOpenPaper(r.id)}
                                    className="serif-en mt-2.5 line-clamp-2 text-left text-sm font-bold leading-snug transition hover:text-[var(--accent)]"
                                  >
                                    {r.title}
                                  </button>

                                  {r.method && (
                                    <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[var(--dim)]">
                                      {r.method}
                                    </p>
                                  )}

                                  {r.meta.keyDifference && (
                                    <p className="mt-1.5 rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--text)]">
                                      <span className="font-semibold text-[var(--accent2)]">差异：</span>
                                      {r.meta.keyDifference}
                                    </p>
                                  )}

                                  {(r.meta.datasets || r.metrics) && (
                                    <div className="mt-2 flex flex-wrap gap-1 text-[10px] text-[var(--dim)]">
                                      {r.meta.datasets && r.meta.datasets !== "—" && (
                                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5">
                                          数据: {r.meta.datasets.slice(0, 38)}
                                        </span>
                                      )}
                                      {r.metrics && r.metrics !== "—" && (
                                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5">
                                          {r.metrics.slice(0, 42)}
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  {rels.length > 0 && (
                                    <div className="mt-2 space-y-1 border-t border-[var(--border)]/60 pt-2 text-[10px] text-[var(--dim)]">
                                      {rels.slice(0, 2).map((rel) => {
                                        const isOut = rel.fromId === r.id;
                                        const peer = rows.find((x) => x.id === (isOut ? rel.toId : rel.fromId));
                                        if (!peer) return null;
                                        return (
                                          <div key={rel.id} className="truncate">
                                            <span style={{ color: RELATION_STYLE[rel.kind].color }}>
                                              {isOut ? "→" : "←"} {RELATION_STYLE[rel.kind].label}
                                            </span>
                                            ：{peer.title.slice(0, 28)}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>

                                <div className="mt-3 flex items-center justify-between border-t border-[var(--border)] pt-2.5 text-xs">
                                  <div className="flex items-center gap-2 text-[11px] text-[var(--dim)]">
                                    <div className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                                      <div
                                        className="h-full rounded-full bg-[var(--accent)]"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                    <span className="mono text-[10px]">
                                      p.{r.lastPage + 1}/{r.pageCount}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        toggleCompare(r.id);
                                      }}
                                      className={`rounded-lg border px-2 py-1 text-[11px] transition ${
                                        isCompared
                                          ? "border-[var(--accent2)] bg-[var(--accent2-soft)] font-semibold text-[var(--accent2)]"
                                          : "border-[var(--border)] text-[var(--dim)] hover:text-[var(--text)]"
                                      }`}
                                    >
                                      {isCompared ? "已选对比" : "+ 对比"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onOpenPaper(r.id)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text)] transition hover:bg-[var(--accent)] hover:text-white"
                                    >
                                      <BookOpen className="h-3 w-3" /> 阅读
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ==================== TAB 2: PAPERS2DATASET MATRIX ==================== */}
            {tab === "matrix" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative w-full sm:w-72">
                    <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[var(--dim)]" />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="筛选标题、数据集、指标、超参数…"
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] py-1.5 pr-3 pl-8 text-xs outline-none focus:border-[var(--accent2)]"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="text-[var(--dim)]">排序：</span>
                    {(
                      [
                        ["depth", "由浅入深"],
                        ["direction", "按方向"],
                        ["progress", "按进度"],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setSortBy(k)}
                        className={`rounded-lg px-2.5 py-1 font-medium ${
                          sortBy === k
                            ? "bg-[var(--text)] text-[var(--bg)]"
                            : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-sm)]">
                  <table className="w-full min-w-[1180px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border)] bg-[var(--bg-subtle)] text-[11px] font-semibold text-[var(--dim)]">
                        <th className="w-[17%] px-3.5 py-3">论文 / 进度</th>
                        <th className="w-[11%] px-3 py-3">方向 & 深度</th>
                        <th className="w-[13%] px-3 py-3">研究问题</th>
                        <th className="w-[14%] px-3 py-3">核心方法</th>
                        <th className="w-[11%] px-3 py-3">数据集</th>
                        <th className="w-[12%] px-3 py-3">指标与基准</th>
                        <th className="w-[11%] px-3 py-3">超参数 / 设置</th>
                        <th className="w-[11%] px-3 py-3">区别与局限</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {filteredRows.map((r, idx) => {
                        const dirSt = directionStyle(r.meta.direction, allDirections);
                        return (
                          <tr key={r.id} className="align-top transition hover:bg-[var(--bg-subtle)]/40">
                            <td className="px-3.5 py-3">
                              <div className="flex items-start gap-1.5">
                                <span className="mono mt-0.5 text-[10px] text-[var(--dim)]">{idx + 1}.</span>
                                <button
                                  type="button"
                                  onClick={() => onOpenPaper(r.id)}
                                  className="serif-en group inline-flex items-start gap-1 text-left font-bold leading-snug hover:text-[var(--accent)]"
                                >
                                  <span className="line-clamp-2">{r.title}</span>
                                  <ArrowUpRight className="mt-0.5 h-3 w-3 shrink-0 opacity-45 group-hover:opacity-100" />
                                </button>
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-4 text-[10px] text-[var(--dim)]">
                                <span className="mono">p.{r.lastPage + 1}/{r.pageCount}</span>
                                {r.meta.venueYear && r.meta.venueYear !== "—" && (
                                  <span>{r.meta.venueYear}</span>
                                )}
                              </div>
                            </td>

                            <td className="space-y-1.5 px-3 py-3">
                              <select
                                value={r.meta.direction}
                                onChange={(e) =>
                                  void updateMeta(r.id, {
                                    direction: e.target.value,
                                    manualOverride: true,
                                  })
                                }
                                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-1.5 py-1 text-[11px] font-medium outline-none"
                                style={{ color: dirSt.color }}
                              >
                                {allDirections.map((d) => (
                                  <option key={d} value={d}>
                                    {d}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={r.meta.depthLevel}
                                onChange={(e) =>
                                  void updateMeta(r.id, {
                                    depthLevel: Number(e.target.value) as DepthLevel,
                                    manualOverride: true,
                                  })
                                }
                                className="mono w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-[10px] font-semibold outline-none"
                              >
                                <option value={1}>L1 入门综述</option>
                                <option value={2}>L2 基础框架</option>
                                <option value={3}>L3 进阶方法</option>
                                <option value={4}>L4 前沿理论</option>
                              </select>
                            </td>

                            <EditableCell
                              value={r.problem}
                              onSave={(v) => void updateMeta(r.id, { coreProblem: v })}
                            />
                            <EditableCell
                              value={r.method}
                              onSave={(v) => void updateMeta(r.id, { coreMethod: v })}
                            />
                            <EditableCell
                              value={r.meta.datasets}
                              mono
                              onSave={(v) => void updateMeta(r.id, { datasets: v })}
                            />
                            <EditableCell
                              value={r.metrics}
                              onSave={(v) => void updateMeta(r.id, { benchmarks: v })}
                            />
                            <EditableCell
                              value={r.meta.hyperparams}
                              mono
                              onSave={(v) => void updateMeta(r.id, { hyperparams: v })}
                            />
                            <EditableCell
                              value={r.limitations || r.meta.keyDifference}
                              accent
                              onSave={(v) => void updateMeta(r.id, { keyDifference: v })}
                            />
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] text-[var(--dim)]">
                  提示：点击表格任意单元格可直接编辑并自动保存；导出 CSV 可直接用 Excel / WPS 打开。
                </p>
              </div>
            )}

            {/* ==================== TAB 3: INTERACTIVE RELATION GRAPH ==================== */}
            {tab === "graph" && (
              <RelationGraphView
                rows={filteredRows}
                allDirections={allDirections}
                relations={synthesis.relations}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                onOpenPaper={onOpenPaper}
                relTargetId={relTargetId}
                setRelTargetId={setRelTargetId}
                relKind={relKind}
                setRelKind={setRelKind}
                relLabel={relLabel}
                setRelLabel={setRelLabel}
                onAddRelation={async (fromId) => {
                  if (!relTargetId || relTargetId === fromId) return;
                  await api.addRelation({
                    fromId,
                    toId: Number(relTargetId),
                    kind: relKind,
                    label: relLabel.trim() || RELATION_STYLE[relKind].label,
                  });
                  setRelTargetId("");
                  setRelLabel("");
                  refreshAll();
                }}
                onRemoveRelation={async (relId) => {
                  await api.removeRelation(relId);
                  refreshAll();
                }}
              />
            )}

            {/* ==================== TAB 4: SIDE-BY-SIDE COMPARE ==================== */}
            {tab === "compare" && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)]">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-semibold">选择 2–3 篇论文进行横向细节对比</span>
                    <span className="text-[var(--dim)]">已选 {effectiveCompareRows.length} 篇</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {filteredRows.map((r) => {
                      const active = effectiveCompareRows.some((x) => x.id === r.id);
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => toggleCompare(r.id)}
                          className={`max-w-[260px] truncate rounded-full border px-3 py-1 text-xs transition ${
                            active
                              ? "border-[var(--accent2)] bg-[var(--accent2)] font-medium text-white"
                              : "border-[var(--border)] bg-[var(--bg)] text-[var(--dim)] hover:text-[var(--text)]"
                          }`}
                        >
                          {DEPTH_META[r.meta.depthLevel].short} · {r.title}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {effectiveCompareRows.length < 2 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] py-16 text-center text-xs text-[var(--dim)]">
                    至少需要 2 篇论文才能并排对比。
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-sm)]">
                    <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--border)] bg-[var(--bg-subtle)]">
                          <th className="w-32 px-4 py-3 text-[11px] font-semibold text-[var(--dim)]">对比维度</th>
                          {effectiveCompareRows.map((r) => (
                            <th key={r.id} className="px-4 py-3 align-top">
                              <button
                                type="button"
                                onClick={() => onOpenPaper(r.id)}
                                className="serif-en text-left text-sm font-bold hover:text-[var(--accent)]"
                              >
                                {r.title}
                              </button>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {(
                          [
                            ["方向与深度", (r: MatrixRow) => `${r.meta.direction} · ${DEPTH_META[r.meta.depthLevel].short} (${DEPTH_META[r.meta.depthLevel].label})`],
                            ["年份 / 来源", (r: MatrixRow) => r.meta.venueYear || "—"],
                            ["研究问题", (r: MatrixRow) => r.problem || "—"],
                            ["核心方法", (r: MatrixRow) => r.method || "—"],
                            ["实验数据集", (r: MatrixRow) => r.meta.datasets || "—"],
                            ["指标与基准", (r: MatrixRow) => r.metrics || "—"],
                            ["超参数 / 设置", (r: MatrixRow) => r.meta.hyperparams || "—"],
                            ["核心区别", (r: MatrixRow) => r.meta.keyDifference || "—"],
                            ["局限与笔记", (r: MatrixRow) => r.limitations || "—"],
                          ] as [string, (r: MatrixRow) => string][]
                        ).map(([label, getter]) => (
                          <tr key={label} className="align-top">
                            <td className="bg-[var(--bg-subtle)]/40 px-4 py-3 font-semibold text-[var(--dim)]">
                              {label}
                            </td>
                            {effectiveCompareRows.map((r) => (
                              <td key={r.id} className="px-4 py-3 leading-relaxed">
                                {getter(r)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

/* ==================== Inline Editable Table Cell ==================== */

function EditableCell({
  value,
  mono,
  accent,
  onSave,
}: {
  value: string;
  mono?: boolean;
  accent?: boolean;
  onSave: (next: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  if (editing) {
    return (
      <td className="px-2.5 py-2">
        <textarea
          autoFocus
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setEditing(false);
            if (draft !== value) onSave(draft.trim());
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDraft(value);
              setEditing(false);
            } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              setEditing(false);
              if (draft !== value) onSave(draft.trim());
            }
          }}
          className="w-full rounded-lg border border-[var(--accent2)] bg-[var(--bg)] p-1.5 text-xs leading-relaxed outline-none"
        />
      </td>
    );
  }

  return (
    <td
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
      title="点击编辑"
      className={`cursor-text px-3 py-3 leading-relaxed transition hover:bg-[var(--accent2-soft)]/40 ${
        mono ? "mono text-[11px]" : ""
      } ${accent ? "text-[var(--accent)]" : "text-[var(--text)]"}`}
    >
      {value ? (
        <span className="line-clamp-4">{value}</span>
      ) : (
        <span className="text-[var(--dim)] opacity-60">—</span>
      )}
    </td>
  );
}

/* ==================== Interactive SVG Relation Graph ==================== */

function RelationGraphView({
  rows,
  allDirections,
  relations,
  selectedNodeId,
  onSelectNode,
  onOpenPaper,
  relTargetId,
  setRelTargetId,
  relKind,
  setRelKind,
  relLabel,
  setRelLabel,
  onAddRelation,
  onRemoveRelation,
}: {
  rows: MatrixRow[];
  allDirections: string[];
  relations: PaperRelation[];
  selectedNodeId: number | null;
  onSelectNode: (id: number | null) => void;
  onOpenPaper: (id: number) => void;
  relTargetId: number | "";
  setRelTargetId: (v: number | "") => void;
  relKind: PaperRelation["kind"];
  setRelKind: (v: PaperRelation["kind"]) => void;
  relLabel: string;
  setRelLabel: (v: string) => void;
  onAddRelation: (fromId: number) => Promise<void>;
  onRemoveRelation: (relId: string) => Promise<void>;
}) {
  const width = 940;
  const laneX: Record<DepthLevel, number> = { 1: 125, 2: 355, 3: 585, 4: 815 };

  // Deterministic, collision-free node positions grouped by depth lane + direction
  const { nodes, height } = useMemo(() => {
    const byLane: Record<DepthLevel, MatrixRow[]> = { 1: [], 2: [], 3: [], 4: [] };
    for (const r of rows) {
      byLane[r.meta.depthLevel].push(r);
    }
    const maxPerLane = Math.max(
      2,
      byLane[1].length,
      byLane[2].length,
      byLane[3].length,
      byLane[4].length,
    );
    const h = Math.max(460, 120 + maxPerLane * 112);

    const positioned: { row: MatrixRow; x: number; y: number }[] = [];
    ([1, 2, 3, 4] as DepthLevel[]).forEach((lvl) => {
      const list = [...byLane[lvl]].sort((a, b) => {
        const da = allDirections.indexOf(a.meta.direction);
        const db = allDirections.indexOf(b.meta.direction);
        return da !== db ? da - db : a.meta.depthScore - b.meta.depthScore;
      });
      const span = h - 130;
      const step = span / Math.max(1, list.length);
      list.forEach((row, i) => {
        const y = 84 + step * i + step * 0.45;
        const x = laneX[lvl];
        positioned.push({ row, x, y });
      });
    });

    return { nodes: positioned, height: h };
  }, [rows, allDirections]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.row.id, n])), [nodes]);
  const visibleRelations = useMemo(
    () => relations.filter((r) => nodeMap.has(r.fromId) && nodeMap.has(r.toId)),
    [relations, nodeMap],
  );

  const activeNode = selectedNodeId ? nodeMap.get(selectedNodeId)?.row ?? null : rows[0] ?? null;
  const connectedIds = useMemo(() => {
    if (!activeNode) return new Set<number>();
    const s = new Set<number>([activeNode.id]);
    for (const e of visibleRelations) {
      if (e.fromId === activeNode.id) s.add(e.toId);
      if (e.toId === activeNode.id) s.add(e.fromId);
    }
    return s;
  }, [activeNode, visibleRelations]);

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* SVG Canvas */}
      <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)] lg:col-span-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--dim)]">
          <span>横轴：内容深度（L1 入门 → L4 前沿）· 点击节点查看关联详情</span>
          <div className="flex flex-wrap items-center gap-3">
            {(Object.entries(RELATION_STYLE) as [PaperRelation["kind"], (typeof RELATION_STYLE)["extends"]][]).map(
              ([k, st]) => (
                <span key={k} className="inline-flex items-center gap-1">
                  <span
                    className="inline-block h-0.5 w-4"
                    style={{
                      backgroundColor: st.color,
                      borderTop: st.dash ? `2px dashed ${st.color}` : undefined,
                    }}
                  />
                  {st.label}
                </span>
              ),
            )}
          </div>
        </div>

        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[740px] rounded-xl border border-[var(--border)] bg-[var(--bg)]"
        >
          <defs>
            <pattern id="dotGrid" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="1.5" cy="1.5" r="1" fill="var(--border)" />
            </pattern>
            {(Object.entries(RELATION_STYLE) as [PaperRelation["kind"], (typeof RELATION_STYLE)["extends"]][]).map(
              ([k, st]) => (
                <marker
                  key={k}
                  id={`arrow-${k}`}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={st.color} />
                </marker>
              ),
            )}
          </defs>

          <rect width={width} height={height} fill="url(#dotGrid)" />

          {/* 4 Depth Lane Guides */}
          {([1, 2, 3, 4] as DepthLevel[]).map((lvl) => {
            const x = laneX[lvl];
            return (
              <g key={lvl}>
                <line
                  x1={x}
                  y1={42}
                  x2={x}
                  y2={height - 16}
                  stroke="var(--border)"
                  strokeDasharray="4 4"
                />
                <rect
                  x={x - 54}
                  y={12}
                  width={108}
                  height={24}
                  rx={12}
                  fill={DEPTH_META[lvl].bg}
                />
                <text
                  x={x}
                  y={28}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fill={DEPTH_META[lvl].color}
                >
                  {DEPTH_META[lvl].short} · {DEPTH_META[lvl].label}
                </text>
              </g>
            );
          })}

          {/* Curved Edges */}
          {visibleRelations.map((rel) => {
            const from = nodeMap.get(rel.fromId);
            const to = nodeMap.get(rel.toId);
            if (!from || !to) return null;
            const st = RELATION_STYLE[rel.kind];
            const isHighlighted =
              !activeNode || rel.fromId === activeNode.id || rel.toId === activeNode.id;

            const startX = from.x === to.x ? from.x + 88 : from.x < to.x ? from.x + 88 : from.x - 88;
            const endX = from.x === to.x ? to.x + 88 : from.x < to.x ? to.x - 92 : to.x + 92;
            const dx = Math.max(46, Math.abs(endX - startX) * 0.45);
            const c1x = from.x === to.x ? startX + 48 : from.x < to.x ? startX + dx : startX - dx;
            const c2x = from.x === to.x ? endX + 48 : from.x < to.x ? endX - dx : endX + dx;
            const d = `M ${startX} ${from.y} C ${c1x} ${from.y}, ${c2x} ${to.y}, ${endX} ${to.y}`;

            return (
              <g key={rel.id} opacity={isHighlighted ? 0.92 : 0.16}>
                <path
                  d={d}
                  fill="none"
                  stroke={st.color}
                  strokeWidth={isHighlighted ? 2 : 1.2}
                  strokeDasharray={st.dash}
                  markerEnd={`url(#arrow-${rel.kind})`}
                />
              </g>
            );
          })}

          {/* Paper Nodes */}
          {nodes.map(({ row, x, y }) => {
            const dirSt = directionStyle(row.meta.direction, allDirections);
            const isSelected = activeNode?.id === row.id;
            const isDimmed = activeNode && !connectedIds.has(row.id);
            const shortTitle =
              row.title.length > 26 ? `${row.title.slice(0, 26)}…` : row.title;
            const pct = Math.min(
              100,
              Math.round(((row.lastPage + 1) / Math.max(1, row.pageCount)) * 100),
            );

            return (
              <g
                key={row.id}
                transform={`translate(${x - 88}, ${y - 34})`}
                onClick={() => onSelectNode(row.id)}
                onDoubleClick={() => onOpenPaper(row.id)}
                className="cursor-pointer"
                opacity={isDimmed ? 0.35 : 1}
              >
                <rect
                  width={176}
                  height={68}
                  rx={12}
                  fill="var(--surface)"
                  stroke={isSelected ? dirSt.color : "var(--border)"}
                  strokeWidth={isSelected ? 2.4 : 1.2}
                />
                <rect width={5} height={68} rx={2.5} fill={dirSt.color} />
                <text x={14} y={20} fontSize="10" fontWeight="600" fill={dirSt.color}>
                  {row.meta.direction.slice(0, 10)}
                </text>
                <text x={164} y={20} textAnchor="end" fontSize="9.5" fill="var(--dim)">
                  {pct}%
                </text>
                <text x={14} y={39} fontSize="11" fontWeight="700" fill="var(--text)">
                  {shortTitle}
                </text>
                <text x={14} y={56} fontSize="9.5" fill="var(--dim)">
                  {(row.meta.datasets || row.meta.venueYear || `${row.pageCount}页`).slice(0, 22)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Right Inspector & Manual Relation Builder */}
      <div className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-xs shadow-[var(--shadow-sm)] lg:col-span-4">
        {activeNode ? (
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span
                  className="mono rounded-md px-2 py-0.5 text-[10px] font-bold"
                  style={{
                    backgroundColor: DEPTH_META[activeNode.meta.depthLevel].bg,
                    color: DEPTH_META[activeNode.meta.depthLevel].color,
                  }}
                >
                  {DEPTH_META[activeNode.meta.depthLevel].short} · {activeNode.meta.direction}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenPaper(activeNode.id)}
                  className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline"
                >
                  打开阅读 <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <h3 className="serif-en mt-2 text-sm font-bold leading-snug">{activeNode.title}</h3>
              {activeNode.meta.keyDifference && (
                <p className="mt-2 rounded-xl bg-[var(--bg-subtle)] p-2.5 leading-relaxed text-[var(--text)]">
                  {activeNode.meta.keyDifference}
                </p>
              )}
              <div className="mt-2.5 space-y-1 text-[11px] text-[var(--dim)]">
                <div>
                  <strong>数据集：</strong>
                  {activeNode.meta.datasets || "—"}
                </div>
                <div>
                  <strong>指标：</strong>
                  {activeNode.metrics || "—"}
                </div>
                <div>
                  <strong>超参数：</strong>
                  {activeNode.meta.hyperparams || "—"}
                </div>
              </div>
            </div>

            {/* Connected Relations List */}
            <div className="border-t border-[var(--border)] pt-3">
              <div className="mb-2 flex items-center gap-1.5 font-semibold">
                <Link2 className="h-3.5 w-3.5 text-[var(--accent2)]" />
                关联脉络
              </div>
              <div className="max-h-40 space-y-1.5 overflow-y-auto">
                {visibleRelations
                  .filter((e) => e.fromId === activeNode.id || e.toId === activeNode.id)
                  .map((e) => {
                    const isOut = e.fromId === activeNode.id;
                    const peer = rows.find((x) => x.id === (isOut ? e.toId : e.fromId));
                    if (!peer) return null;
                    return (
                      <div
                        key={e.id}
                        className="flex items-start justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2"
                      >
                        <div className="min-w-0">
                          <span
                            className="text-[10px] font-semibold"
                            style={{ color: RELATION_STYLE[e.kind].color }}
                          >
                            {isOut ? "→ " : "← "}
                            {RELATION_STYLE[e.kind].label}
                          </span>
                          <button
                            type="button"
                            onClick={() => onSelectNode(peer.id)}
                            className="serif-en block truncate text-left font-medium hover:text-[var(--accent)]"
                          >
                            {peer.title}
                          </button>
                          {e.label && <p className="text-[10px] text-[var(--dim)]">{e.label}</p>}
                        </div>
                        <button
                          type="button"
                          onClick={() => void onRemoveRelation(e.id)}
                          title="删除关联"
                          className="shrink-0 p-1 text-[var(--dim)] hover:text-[var(--accent)]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                {visibleRelations.filter((e) => e.fromId === activeNode.id || e.toId === activeNode.id).length === 0 && (
                  <p className="text-[11px] text-[var(--dim)]">暂无关联，可在下方手动添加或点顶栏「AI 批量抽取与排序」。</p>
                )}
              </div>
            </div>

            {/* Manual Add Relation */}
            {rows.length > 1 && (
              <div className="space-y-2 border-t border-[var(--border)] pt-3">
                <div className="font-semibold">手动添加关联（从当前论文出发）</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={relKind}
                    onChange={(e) => setRelKind(e.target.value as PaperRelation["kind"])}
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs outline-none"
                  >
                    <option value="prerequisite">先修基础 →</option>
                    <option value="extends">方法改进 →</option>
                    <option value="compares">横向对比 ↔</option>
                    <option value="survey_covers">综述覆盖 →</option>
                  </select>
                  <select
                    value={relTargetId}
                    onChange={(e) => setRelTargetId(e.target.value ? Number(e.target.value) : "")}
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs outline-none"
                  >
                    <option value="">选择目标论文…</option>
                    {rows
                      .filter((r) => r.id !== activeNode.id)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.title.slice(0, 32)}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={relLabel}
                    onChange={(e) => setRelLabel(e.target.value)}
                    placeholder="简短说明关系或区别（可选）…"
                    className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs outline-none"
                  />
                  <button
                    type="button"
                    disabled={!relTargetId}
                    onClick={() => void onAddRelation(activeNode.id)}
                    className="rounded-lg bg-[var(--accent2)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    添加
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-[var(--dim)]">点击左侧任意论文节点查看详情。</p>
        )}
      </div>
    </div>
  );
}
