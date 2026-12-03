import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import katex from "katex";
import { ArrowUpRight, Eye, EyeOff, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { api, type GuideBlock, type PaperDetail } from "./api";

type Pass = 1 | 2 | 3;

const PASS_META: Record<Pass, { label: string; tip: string }> = {
  1: {
    label: "第一遍 · 概览",
    tip: "高亮标题、摘要、引言与结论，其余段落弱化显示。",
  },
  2: {
    label: "第二遍 · 方法与实验",
    tip: "显示问题建模、核心方法与实验部分，跳过推导细节。",
  },
  3: {
    label: "第三遍 · 全文",
    tip: "完整显示全部段落与注释。",
  },
};

export function Companion({
  paper,
  aiConfigured,
  onOpenSettings,
  onJumpToPage,
}: {
  paper: PaperDetail;
  aiConfigured: boolean;
  onOpenSettings: () => void;
  onJumpToPage: (pageIdx: number) => void;
}) {
  const queryClient = useQueryClient();
  const [pass, setPass] = useState<Pass>(1);
  const [hideSkipped, setHideSkipped] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const runRef = useRef(0);

  const runGeneration = useCallback(
    async (force: boolean) => {
      if (!aiConfigured) {
        onOpenSettings();
        return;
      }
      const runId = ++runRef.current;
      setErrorMsg(null);
      try {
        const status = await api.startGuide(paper.id, force);
        if (runRef.current !== runId) return;
        if (status.state === "ready") {
          setProgress(null);
          await queryClient.invalidateQueries({ queryKey: ["paper", paper.id] });
          return;
        }
        setProgress({ done: status.done, total: status.total });
        for (let idx = 0; idx < status.total; idx++) {
          if (runRef.current !== runId) return;
          const s = await api.generateGuideChunk(paper.id, idx);
          if (runRef.current !== runId) return;
          setProgress({ done: s.done, total: s.total });
        }
        setProgress(null);
        await queryClient.invalidateQueries({ queryKey: ["paper", paper.id] });
      } catch (err) {
        if (runRef.current === runId) {
          setProgress(null);
          setErrorMsg(err instanceof Error ? err.message : "生成失败，请检查 AI 配置后重试。");
        }
      }
    },
    [aiConfigured, onOpenSettings, paper.id, queryClient],
  );

  const guide = paper.guide;

  if (!guide) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center shadow-[var(--shadow-md)]"
        >
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--gold-soft)] text-[var(--gold)]">
            <Sparkles className="h-6 w-6" />
          </span>
          <h2 className="serif-sc mt-4 text-xl font-bold">三遍伴读</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--dim)]">
            按三遍阅读法分层标注全文：左侧为原文与关键句高亮，右侧为中文说明与公式排版。
          </p>

          {progress ? (
            <div className="mx-auto mt-6 max-w-md">
              <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
                  style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }}
                />
              </div>
              <p className="mt-2.5 flex items-center justify-center gap-2 text-xs text-[var(--dim)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                正在分块生成伴读… {progress.done} / {progress.total}
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void runGeneration(false)}
              className="mt-6 rounded-xl bg-[var(--accent)] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[var(--accent-hover)]"
            >
              {aiConfigured ? "生成伴读" : "配置 AI 接口"}
            </button>
          )}
          {errorMsg && <p className="mt-3 text-xs text-[var(--accent)]">{errorMsg}</p>}
        </motion.div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
      {/* Three-pass switcher bar */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {([1, 2, 3] as Pass[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPass(p)}
                className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                  pass === p
                    ? "bg-[var(--accent)] text-white shadow-xs"
                    : "bg-[var(--bg-subtle)] text-[var(--dim)] hover:text-[var(--text)]"
                }`}
              >
                {PASS_META[p].label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHideSkipped((h) => !h)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--dim)] hover:text-[var(--text)]"
            >
              {hideSkipped ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {hideSkipped ? "显示跳过段落" : "折叠跳过段落"}
            </button>
            <button
              type="button"
              onClick={() => void runGeneration(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--dim)] hover:text-[var(--accent)]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> 重新生成
            </button>
          </div>
        </div>
        <p className="mt-2.5 text-xs text-[var(--dim)]">{PASS_META[pass].tip}</p>
      </div>

      {/* Sections */}
      {guide.sections.map((sec, sIdx) => (
        <section key={sIdx} className="space-y-3">
          <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-2">
            <h3 className="serif-sc text-lg font-bold">{sec.title}</h3>
            <span className="rounded-full bg-[var(--accent2-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent2)]">
              {sec.priority}
            </span>
          </div>

          <div className="space-y-4">
            {sec.blocks.map((block, bIdx) => {
              const active = block.pass <= pass;
              if (!active && hideSkipped) return null;
              return (
                <GuideRow
                  key={bIdx}
                  block={block}
                  dimmed={!active}
                  onJumpToPage={onJumpToPage}
                />
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function GuideRow({
  block,
  dimmed,
  onJumpToPage,
}: {
  block: GuideBlock;
  dimmed: boolean;
  onJumpToPage: (pageIdx: number) => void;
}) {
  const highlighted = useMemo(() => highlightOriginal(block.original, block.keySentences, block.keyNumbers), [block]);

  return (
    <div
      className={`grid gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 transition-opacity lg:grid-cols-12 ${
        dimmed ? "opacity-40 hover:opacity-80" : "shadow-[var(--shadow-sm)]"
      }`}
    >
      {/* Left: Original */}
      <div className="space-y-3 lg:col-span-7">
        <p className="serif-en text-[15px] leading-7">{highlighted}</p>
        {block.formula && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3.5">
            {block.formula.latex ? (
              <div
                className="overflow-x-auto text-center"
                dangerouslySetInnerHTML={{
                  __html: katex.renderToString(block.formula.latex, { displayMode: true, throwOnError: false }),
                }}
              />
            ) : (
              <p className="text-xs text-[var(--dim)]">该公式结构复杂，建议直接回看原版 PDF 页面</p>
            )}
            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-[var(--dim)]">
              <span>{block.formula.note}</span>
              {block.formula.page && (
                <button
                  type="button"
                  onClick={() => onJumpToPage(Math.max(0, block.formula!.page! - 1))}
                  className="inline-flex shrink-0 items-center gap-0.5 font-medium text-[var(--accent)] hover:underline"
                >
                  第 {block.formula.page} 页原稿 <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Right: Coach card */}
      <div className="space-y-2.5 rounded-xl bg-[var(--bg-subtle)] p-4 text-xs leading-relaxed lg:col-span-5">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--accent)]">说明</span>
          <span className="rounded bg-[var(--surface)] px-2 py-0.5 text-[10px] text-[var(--dim)]">
            第 {block.pass} 遍
          </span>
        </div>
        <p className="text-[var(--text)]">{block.plain}</p>
        {block.howToRead && (
          <div className="border-t border-[var(--border)] pt-2">
            <span className="font-semibold text-[var(--accent2)]">阅读建议：</span>
            <span className="text-[var(--dim)]">{block.howToRead}</span>
          </div>
        )}
        {block.pitfall && (
          <div className="border-t border-[var(--border)] pt-2">
            <span className="font-semibold text-[var(--gold)]">注意：</span>
            <span className="text-[var(--dim)]">{block.pitfall}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function highlightOriginal(text: string, keySentences: string[], keyNumbers: string[]): ReactNode {
  const ranges: { start: number; end: number; kind: "sent" | "num" }[] = [];
  for (const s of keySentences) {
    const idx = text.indexOf(s);
    if (idx >= 0) ranges.push({ start: idx, end: idx + s.length, kind: "sent" });
  }
  for (const n of keyNumbers) {
    const idx = text.indexOf(n);
    if (idx >= 0) ranges.push({ start: idx, end: idx + n.length, kind: "num" });
  }
  ranges.sort((a, b) => a.start - b.start);
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.start < cursor) continue;
    if (r.start > cursor) nodes.push(text.slice(cursor, r.start));
    nodes.push(
      <mark
        key={r.start}
        className={
          r.kind === "sent"
            ? "rounded bg-[var(--gold-soft)] px-0.5 text-[var(--text)]"
            : "rounded bg-[var(--accent2-soft)] px-1 font-semibold text-[var(--accent2)]"
        }
      >
        {text.slice(r.start, r.end)}
      </mark>,
    );
    cursor = r.end;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}
