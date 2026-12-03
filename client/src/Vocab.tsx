import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, CheckCircle2, RotateCw, Search, Sparkles, Trash2 } from "lucide-react";
import { api, type VocabEntry } from "./api";

type Filter = "all" | "learning" | "known";

export function Vocab({ onBack }: { onBack: () => void }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [reviewing, setReviewing] = useState(false);

  const query = useQuery({
    queryKey: ["vocab", filter],
    queryFn: () => api.listVocab(filter),
  });

  const entries = useMemo(() => {
    const raw = query.data?.entries ?? [];
    if (!search.trim()) return raw;
    const q = search.trim().toLowerCase();
    return raw.filter(
      (e) =>
        e.word.toLowerCase().includes(q) ||
        e.contextMeaning.toLowerCase().includes(q) ||
        e.commonMeanings.some((m) => m.toLowerCase().includes(q)),
    );
  }, [query.data, search]);

  return (
    <div className="paper-ambient min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="glass-bar sticky top-0 z-20 border-b border-[var(--border)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium transition hover:border-[var(--accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> 返回
            </button>
            <h1 className="serif-sc text-lg font-bold">生词本</h1>
          </div>

          {!reviewing && entries.length > 0 && (
            <button
              type="button"
              onClick={() => setReviewing(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[var(--accent-hover)]"
            >
              <Sparkles className="h-3.5 w-3.5" /> 闪卡复习 ({entries.length})
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-6">
        {reviewing ? (
          <FlashcardReview entries={entries} onExit={() => setReviewing(false)} />
        ) : (
          <>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1">
                {(
                  [
                    ["all", "全部"],
                    ["learning", "学习中"],
                    ["known", "已掌握"],
                  ] as [Filter, string][]
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setFilter(val)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                      filter === val
                        ? "bg-[var(--text)] text-[var(--bg)]"
                        : "text-[var(--dim)] hover:text-[var(--text)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--dim)]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索英文术语或释义…"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2 pr-3 pl-9 text-xs outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            {entries.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] py-16 text-center text-sm text-[var(--dim)]">
                <p>暂无匹配的生词记录。</p>
                <p className="mt-1 text-xs">在论文原版页面开启「查词」模式，点词后点击「存入生词本」即可收录。</p>
              </div>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {entries.map((entry) => (
                  <VocabCard key={entry.id} entry={entry} />
                ))}
              </ul>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function VocabCard({ entry }: { entry: VocabEntry }) {
  const queryClient = useQueryClient();
  const statusMutation = useMutation({
    mutationFn: (status: "learning" | "known") => api.setVocabStatus(entry.id, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vocab"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
  const deleteMutation = useMutation({
    mutationFn: () => api.deleteVocab(entry.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vocab"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
    },
  });

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]"
    >
      <div>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="serif-en text-xl font-bold">{entry.word}</span>
          <span className="mono text-xs text-[var(--dim)]">{entry.phonetic}</span>
          <span className="text-xs italic text-[var(--dim)]">{entry.partOfSpeech}</span>
          <span
            className={`ml-auto rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              entry.status === "known"
                ? "bg-[var(--emerald-soft)] text-[var(--emerald)]"
                : "bg-[var(--accent-soft)] text-[var(--accent)]"
            }`}
          >
            {entry.status === "known" ? "已掌握" : "学习中"}
          </span>
        </div>
        <p className="mt-2 text-sm font-medium">{entry.commonMeanings.join("；")}</p>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">本句义：{entry.contextMeaning}</p>
        {entry.memoryTip && (
          <p className="mt-1.5 rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--accent2)]">
            记忆提示：{entry.memoryTip}
          </p>
        )}
        <p className="serif-en mt-2.5 line-clamp-2 text-xs italic leading-relaxed text-[var(--dim)]">
          “{entry.sentence}”
        </p>
        <p className="mt-1 truncate text-[11px] text-[var(--dim)]">出自《{entry.paperTitle}》</p>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3">
        <button
          type="button"
          onClick={() => statusMutation.mutate(entry.status === "known" ? "learning" : "known")}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium transition hover:border-[var(--emerald)]"
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-[var(--emerald)]" />
          {entry.status === "known" ? "移回学习中" : "标为已掌握"}
        </button>
        <button
          type="button"
          onClick={() => deleteMutation.mutate()}
          className="inline-flex items-center gap-1 text-xs text-[var(--dim)] hover:text-[var(--accent)]"
        >
          <Trash2 className="h-3.5 w-3.5" /> 删除
        </button>
      </div>
    </motion.li>
  );
}

function FlashcardReview({ entries, onExit }: { entries: VocabEntry[]; onExit: () => void }) {
  const queryClient = useQueryClient();
  const queue = useMemo(
    () => [...entries].sort((a, b) => (a.status === b.status ? 0 : a.status === "learning" ? -1 : 1)),
    [entries],
  );
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);

  const statusMutation = useMutation({
    mutationFn: (args: { id: number; status: "learning" | "known" }) => api.setVocabStatus(args.id, args.status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["vocab"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
    },
  });

  const current = queue[idx];

  const mark = (status: "learning" | "known") => {
    if (!current) return;
    statusMutation.mutate({ id: current.id, status });
    setFlipped(false);
    setIdx((n) => n + 1);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && e.key === "1") {
        mark("learning");
      } else if (flipped && e.key === "2") {
        mark("known");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!current) {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="mx-auto max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center shadow-[var(--shadow-md)]"
      >
        <Sparkles className="mx-auto h-10 w-10 text-[var(--gold)]" />
        <h2 className="serif-sc mt-3 text-xl font-bold">复习完成</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">共复习 {queue.length} 词</p>
        <button
          type="button"
          onClick={onExit}
          className="mt-6 rounded-xl bg-[var(--accent)] px-6 py-2.5 text-xs font-semibold text-white"
        >
          返回生词列表
        </button>
      </motion.div>
    );
  }

  return (
    <div className="mx-auto max-w-xl py-4">
      <div className="mb-4 flex items-center justify-between text-xs text-[var(--dim)]">
        <span className="mono">
          {idx + 1} / {queue.length}
        </span>
        <span>快捷键：空格翻面 · 1 仍需巩固 · 2 已掌握</span>
        <button type="button" onClick={onExit} className="hover:text-[var(--text)]">
          退出复习
        </button>
      </div>

      {/* 3D Flip Card */}
      <div className="perspective-1200 cursor-pointer" onClick={() => setFlipped((f) => !f)}>
        <motion.div
          animate={{ rotateY: flipped ? 180 : 0 }}
          transition={{ type: "spring", stiffness: 260, damping: 24 }}
          className="preserve-3d relative min-h-[320px] w-full"
        >
          {/* Front */}
          <div className="backface-hidden absolute inset-0 flex flex-col items-center justify-center rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center shadow-[var(--shadow-md)]">
            <span className="rounded-full bg-[var(--bg-subtle)] px-3 py-1 text-[11px] text-[var(--dim)]">
              {current.partOfSpeech}
            </span>
            <h2 className="serif-en mt-4 text-4xl font-bold">{current.word}</h2>
            <p className="mono mt-2 text-sm text-[var(--dim)]">{current.phonetic}</p>
            <p className="serif-en mt-6 max-w-md text-sm italic leading-relaxed text-[var(--dim)]">
              “{current.sentence}”
            </p>
            <span className="mt-6 inline-flex items-center gap-1.5 text-xs text-[var(--accent)]">
              <RotateCw className="h-3.5 w-3.5" /> 点击或按空格翻转看释义
            </span>
          </div>

          {/* Back */}
          <div className="backface-hidden rotate-y-180 absolute inset-0 flex flex-col justify-between rounded-3xl border border-[var(--accent)] bg-[var(--surface)] p-8 shadow-[var(--shadow-md)]">
            <div>
              <div className="flex items-baseline justify-between">
                <h3 className="serif-en text-2xl font-bold">{current.word}</h3>
                <span className="text-xs text-[var(--dim)]">出自《{current.paperTitle.slice(0, 28)}》</span>
              </div>
              <p className="mt-4 text-base font-semibold">{current.commonMeanings.join("；")}</p>
              <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">语境：{current.contextMeaning}</p>
              {current.memoryTip && (
                <div className="mt-4 rounded-xl bg-[var(--accent2-soft)] px-4 py-3 text-xs leading-relaxed text-[var(--accent2)]">
                  <strong>说明：</strong> {current.memoryTip}
                </div>
              )}
            </div>
            <p className="text-center text-xs text-[var(--dim)]">选择下方掌握状态进入下一张</p>
          </div>
        </motion.div>
      </div>

      <AnimatePresence>
        {flipped && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="mt-5 grid grid-cols-2 gap-3"
          >
            <button
              type="button"
              onClick={() => mark("learning")}
              className="rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] py-3 text-sm font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white"
            >
              1 · 还不太熟（继续学）
            </button>
            <button
              type="button"
              onClick={() => mark("known")}
              className="rounded-xl bg-[var(--emerald)] py-3 text-sm font-semibold text-white shadow-sm transition hover:opacity-90"
            >
              2 · 已经记住（标为掌握）
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
