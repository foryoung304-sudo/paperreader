import { useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3, Hash, X } from "lucide-react";
import type { PaperDetail } from "../api";

const STOPWORDS = new Set([
  "the", "and", "for", "that", "with", "this", "from", "are", "was", "were", "can", "will", "have", "has", "not",
  "but", "they", "their", "which", "such", "also", "into", "more", "than", "between", "based", "using", "used",
  "paper", "proposed", "method", "approach", "results", "show", "shown", "table", "figure", "section", "where",
  "when", "while", "each", "both", "these", "those", "other", "over", "under", "through", "during", "only", "most",
  "some", "many", "different", "however", "therefore", "moreover", "thus", "first", "second", "then", "further",
  "been", "being", "may", "might", "could", "would", "should", "about", "after", "before", "above", "below",
  "within", "without", "across", "among", "against", "between", "following", "given", "well", "high", "large",
  "two", "three", "one", "all", "its", "our", "we", "et", "al", "ieee", "vol", "pp", "proc", "conf", "trans",
]);

export function PaperAnatomyModal({
  open,
  paper,
  currentPage,
  onJumpPage,
  onClose,
}: {
  open: boolean;
  paper: PaperDetail;
  currentPage: number;
  onJumpPage: (pageIdx: number) => void;
  onClose: () => void;
}) {
  const { pageDensity, topKeywords, totalWords, estMinutes } = useMemo(() => {
    const freq = new Map<string, number>();
    let words = 0;

    const density = paper.pages.map((paras, idx) => {
      let pageWords = 0;
      let pageSentences = 0;
      for (const para of paras) {
        pageSentences += para.length;
        for (const sent of para) {
          const toks = sent.match(/[A-Za-z][A-Za-z-]{3,}/g) ?? [];
          pageWords += toks.length;
          for (const t of toks) {
            const low = t.toLowerCase();
            if (!STOPWORDS.has(low) && !/^\d+$/.test(low)) {
              freq.set(low, (freq.get(low) ?? 0) + 1);
            }
          }
        }
      }
      words += pageWords;
      return { page: idx + 1, pageIdx: idx, words: pageWords, sentences: pageSentences };
    });

    const keywords = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([word, count]) => ({ word, count }));

    return {
      pageDensity: density,
      topKeywords: keywords,
      totalWords: words,
      estMinutes: Math.max(5, Math.round(words / 180)),
    };
  }, [paper]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent2-soft)] text-[var(--accent2)]">
                  <BarChart3 className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="serif-sc text-base font-bold">文档统计</h2>
                  <p className="text-xs text-[var(--dim)]">
                    约 {totalWords.toLocaleString()} 词 · 预计阅读 {estMinutes} 分钟 · 点击柱条跳页
                  </p>
                </div>
              </div>
              <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-[var(--dim)] hover:bg-[var(--bg-subtle)]">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[76vh] space-y-6 overflow-y-auto p-6">
              {/* Page Density Chart */}
              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold">各页词数分布</span>
                  <span className="text-[var(--dim)]">当前：第 {currentPage + 1} 页</span>
                </div>
                <div className="h-48 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={pageDensity} margin={{ top: 4, right: 6, left: -18, bottom: 0 }}>
                      <XAxis dataKey="page" tick={{ fontSize: 10, fill: "var(--dim)" }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 10, fill: "var(--dim)" }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          background: "var(--surface)",
                          border: "1px solid var(--border)",
                          borderRadius: "10px",
                          fontSize: "12px",
                        }}
                        formatter={(val: number) => [`${val} 词`, "正文密度"]}
                        labelFormatter={(p) => `第 ${p} 页（点击跳转）`}
                      />
                      <Bar
                        dataKey="words"
                        radius={[4, 4, 0, 0]}
                        className="cursor-pointer"
                        onClick={(data) => {
                          if (data && typeof data.pageIdx === "number") {
                            onJumpPage(data.pageIdx);
                            onClose();
                          }
                        }}
                      >
                        {pageDensity.map((entry) => (
                          <Cell
                            key={entry.page}
                            fill={entry.pageIdx === currentPage ? "var(--accent)" : "var(--accent2)"}
                            fillOpacity={entry.pageIdx === currentPage ? 1 : 0.72}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Top Academic Keywords */}
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
                  <Hash className="h-3.5 w-3.5 text-[var(--accent)]" />
                  高频词 Top 12
                </div>
                <div className="h-52 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={topKeywords} layout="vertical" margin={{ top: 0, right: 16, left: 26, bottom: 0 }}>
                      <XAxis type="number" tick={{ fontSize: 10, fill: "var(--dim)" }} axisLine={false} tickLine={false} />
                      <YAxis
                        type="category"
                        dataKey="word"
                        width={92}
                        tick={{ fontSize: 11, fill: "var(--text)" }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "var(--surface)",
                          border: "1px solid var(--border)",
                          borderRadius: "10px",
                          fontSize: "12px",
                        }}
                        formatter={(val: number) => [`${val} 次`, "出现频次"]}
                      />
                      <Bar dataKey="count" fill="var(--accent)" radius={[0, 6, 6, 0]} barSize={13} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
