import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Copy,
  Flame,
  Layers,
  Loader2,
  Sigma,
  Target,
} from "lucide-react";
import { api } from "../api";
import {
  buildWrappedMarkdown,
  formatMinutes,
  type PageBottleneckCell,
  type PaperBottleneckReport,
} from "../readingInsights";

/** Fixed editorial palette assigned per chapter/section */
export const SECTION_PALETTE = [
  "#2b5ca8", // 靛蓝
  "#2e6f52", // 松绿
  "#b83b2e", // 朱砂
  "#b07b18", // 琥珀
  "#6d4c9c", // 紫檀
  "#0e7490", // 湖青
  "#c0602b", // 陶土
  "#475569", // 石青灰
];

/** Bar-chart bottleneck distribution: height = friction/dwell density, color = chapter, labeled by chapter below */
export function PageHeatmapStrip({
  pages,
  currentPage,
  onSelectPage,
  compact = false,
}: {
  pages: PageBottleneckCell[];
  currentPage?: number;
  onSelectPage?: (page: number) => void;
  compact?: boolean;
}) {
  const maxScore = useMemo(() => Math.max(0, ...pages.map((p) => p.score)), [pages]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const hovered = hoverIdx !== null ? pages[hoverIdx] : null;

  // Group contiguous pages into chapter segments and assign fixed colors
  const { segments, pageColors } = useMemo(() => {
    const segs: {
      section: string;
      startPage: number;
      endPage: number;
      count: number;
      color: string;
    }[] = [];
    const colorMap = new Map<string, string>();
    let nextColorIdx = 0;
    const getColor = (sec: string) => {
      let c = colorMap.get(sec);
      if (!c) {
        c = SECTION_PALETTE[nextColorIdx % SECTION_PALETTE.length]!;
        colorMap.set(sec, c);
        nextColorIdx++;
      }
      return c;
    };

    const colors: string[] = [];
    for (const cell of pages) {
      const color = getColor(cell.section);
      colors.push(color);
      const last = segs[segs.length - 1];
      if (last && last.section === cell.section) {
        last.endPage = cell.page;
        last.count += 1;
      } else {
        segs.push({
          section: cell.section,
          startPage: cell.page,
          endPage: cell.page,
          count: 1,
          color,
        });
      }
    }
    return { segments: segs, pageColors: colors };
  }, [pages]);

  if (pages.length === 0) return null;

  return (
    <div className="w-full select-none">
      {/* Bar Chart Area */}
      <div
        className={`flex w-full items-end gap-[2px] border-b border-[var(--border)] px-0.5 pt-2 ${
          compact ? "h-12" : "h-24"
        }`}
      >
        {pages.map((cell, idx) => {
          const active = currentPage === cell.page;
          const color = pageColors[idx] ?? SECTION_PALETTE[0]!;
          const hasData = cell.score > 0 && maxScore > 0;
          const heightPct = hasData ? Math.max(16, Math.round((cell.score / maxScore) * 100)) : 0;

          return (
            <button
              key={cell.page}
              type="button"
              aria-label={`跳到第 ${cell.page + 1} 页（${cell.section}）`}
              onMouseEnter={() => setHoverIdx(cell.page)}
              onMouseLeave={() => setHoverIdx(null)}
              onClick={(e) => {
                e.stopPropagation();
                onSelectPage?.(cell.page);
              }}
              title={`第 ${cell.page + 1} 页 · ${cell.section}：查词 ${cell.words} · 句解 ${cell.sentences} · 提问 ${cell.chats}${cell.dwellSeconds > 0 ? ` · 停留 ${formatMinutes(cell.dwellSeconds)}` : ""}`}
              className="group relative flex h-full min-w-[3px] flex-1 cursor-pointer items-end"
            >
              <span
                className={`block w-full rounded-t-[3px] transition-[opacity,transform] duration-150 group-hover:opacity-100 ${
                  active ? "ring-1 ring-[var(--text)] ring-offset-1 ring-offset-[var(--surface)]" : ""
                }`}
                style={{
                  height: hasData ? `${heightPct}%` : "4px",
                  backgroundColor: color,
                  opacity: active ? 1 : hasData ? 0.85 : 0.24,
                }}
              />
            </button>
          );
        })}
      </div>

      {/* Chapter Segment Axis Labels */}
      <div className="mt-1 flex w-full gap-[2px] px-0.5">
        {segments.map((seg, i) => (
          <button
            key={`${seg.section}-${i}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectPage?.(seg.startPage);
            }}
            title={`${seg.section}（p.${seg.startPage + 1}${seg.endPage > seg.startPage ? `–${seg.endPage + 1}` : ""}）`}
            className="min-w-0 text-left transition-opacity hover:opacity-100"
            style={{ flexGrow: seg.count, flexBasis: 0 }}
          >
            <span
              aria-hidden="true"
              className="block h-[2.5px] w-full rounded-full"
              style={{ backgroundColor: seg.color }}
            />
            <span
              className={`mt-1 block truncate font-medium leading-tight ${
                compact ? "text-[9px]" : "text-[10px]"
              }`}
              style={{ color: seg.color }}
            >
              {seg.section}
            </span>
          </button>
        ))}
      </div>

      {/* Hover / Range Readout */}
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--dim)]">
        {hovered ? (
          <span className="truncate">
            <strong className="mono text-[var(--text)]">p.{hovered.page + 1}</strong> · {hovered.section} · 查词{" "}
            {hovered.words} / 句解 {hovered.sentences} / 提问 {hovered.chats}
            {hovered.dwellSeconds > 0 ? ` · 停留 ${formatMinutes(hovered.dwellSeconds)}` : ""}
          </span>
        ) : (
          <span className="mono">p.1</span>
        )}
        <span className="mono shrink-0">p.{pages.length}</span>
      </div>
    </div>
  );
}

/** Compact 12-week activity calendar grid */
export function StreakCalendarGrid({
  calendar,
}: {
  calendar: { day: string; count: number; level: 0 | 1 | 2 | 3 | 4 }[];
}) {
  const levelColors = [
    "var(--bg-subtle)",
    "rgba(35, 122, 87, 0.25)",
    "rgba(35, 122, 87, 0.48)",
    "rgba(35, 122, 87, 0.74)",
    "rgba(35, 122, 87, 0.96)",
  ];

  // Group into 12 columns of 7 days
  const weeks: typeof calendar[] = [];
  for (let i = 0; i < calendar.length; i += 7) {
    weeks.push(calendar.slice(i, i + 7));
  }

  return (
    <div className="flex items-center gap-1 overflow-x-auto py-0.5">
      {weeks.map((week, wIdx) => (
        <div key={wIdx} className="flex flex-col gap-1">
          {week.map((cell) => (
            <div
              key={cell.day}
              title={`${cell.day}：${cell.count} 次阅读记录`}
              className="h-3 w-3 rounded-[3px] border border-[var(--border)]/40 transition-transform hover:scale-125"
              style={{ backgroundColor: levelColors[cell.level] }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

const DAILY_GOAL_KEY = "paper_reader_daily_goal_pages";

function loadDailyGoal(): number {
  const v = Number(localStorage.getItem(DAILY_GOAL_KEY));
  return Number.isFinite(v) && v >= 1 && v <= 50 ? v : 5;
}

export function ReadingReportView({
  onBack,
  onOpenPaper,
}: {
  onBack: () => void;
  onOpenPaper: (id: number, page?: number) => void;
}) {
  const queryClient = useQueryClient();
  const insightsQuery = useQuery({
    queryKey: ["insights"],
    queryFn: api.getReadingInsights,
  });
  const analyticsQuery = useQuery({
    queryKey: ["analytics"],
    queryFn: api.getAnalytics,
  });

  const [period, setPeriod] = useState<"week" | "month">("week");
  const [selectedPaperId, setSelectedPaperId] = useState<number | null>(null);
  const [termScope, setTermScope] = useState<"period" | "all">("period");
  const [domainFilter, setDomainFilter] = useState<string>("ALL");
  const [copied, setCopied] = useState(false);
  const [dailyGoal, setDailyGoal] = useState<number>(loadDailyGoal);

  const toggleMastery = useMutation({
    mutationFn: ({ vocabId, nextStatus }: { vocabId: number; nextStatus: "learning" | "known" }) =>
      api.setVocabStatus(vocabId, nextStatus),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["insights"] });
      queryClient.invalidateQueries({ queryKey: ["vocab"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
    },
  });

  const data = insightsQuery.data;

  const activePaperReport: PaperBottleneckReport | null = useMemo(() => {
    if (!data || data.paperBottlenecks.length === 0) return null;
    if (selectedPaperId !== null) {
      const hit = data.paperBottlenecks.find((p) => p.paperId === selectedPaperId);
      if (hit) return hit;
    }
    // Default to the paper with highest friction, else latest
    const sorted = [...data.paperBottlenecks].sort((a, b) => b.totalFriction - a.totalFriction);
    return sorted[0] ?? data.paperBottlenecks[0] ?? null;
  }, [data, selectedPaperId]);

  const termDomains = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>();
    for (const t of data.unlockedTerms) set.add(t.domain);
    return Array.from(set);
  }, [data]);

  const filteredTerms = useMemo(() => {
    if (!data) return [];
    return data.unlockedTerms.filter((t) => {
      if (termScope === "period") {
        const inPeriod = period === "week" ? t.isThisWeek : t.isThisMonth;
        if (!inPeriod) return false;
      }
      if (domainFilter !== "ALL" && t.domain !== domainFilter) return false;
      return true;
    });
  }, [data, termScope, period, domainFilter]);

  const cycleGoal = () => {
    const steps = [5, 10, 15, 20];
    const next = steps[(steps.indexOf(dailyGoal) + 1) % steps.length]!;
    setDailyGoal(next);
    localStorage.setItem(DAILY_GOAL_KEY, String(next));
  };

  if (insightsQuery.isPending || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-sm text-[var(--dim)]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-[var(--accent)]" /> 正在整理阅读数据…
      </div>
    );
  }

  const wrapped = data.wrapped[period];
  const goalPct = Math.min(100, Math.round((data.streak.todayPages / dailyGoal) * 100));
  const maxHour = Math.max(1, ...wrapped.hourBuckets.map((b) => b.count));
  const maxStuck = Math.max(1, ...wrapped.topStuckTerms.map((t) => t.count));

  const copyMarkdown = async () => {
    const md = buildWrappedMarkdown(wrapped, data.streak, data.unlockedTerms);
    await navigator.clipboard.writeText(md);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const masteredAll = data.unlockedTerms.filter((t) => t.status === "known").length;
  const periodUnlockedCount = data.unlockedTerms.filter((t) =>
    period === "week" ? t.isThisWeek : t.isThisMonth,
  ).length;
  const periodUnit = period === "week" ? "本周" : "本月";

  return (
    <div className="paper-ambient min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Header */}
      <header className="glass-bar sticky top-0 z-30 border-b border-[var(--border)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium transition hover:border-[var(--accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> 返回书架
            </button>
            <div>
              <h1 className="serif-sc text-base font-bold">阅读报告</h1>
              <p className="text-[11px] text-[var(--dim)]">
                {wrapped.label} · {wrapped.rangeText}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 text-xs">
              {(
                [
                  ["week", "周报（7 天）"],
                  ["month", "月报（30 天）"],
                ] as const
              ).map(([pKey, label]) => (
                <button
                  key={pKey}
                  type="button"
                  onClick={() => setPeriod(pKey)}
                  className={`relative z-10 rounded-lg px-3 py-1 font-medium transition-colors ${
                    period === pKey ? "text-[var(--text)]" : "text-[var(--dim)] hover:text-[var(--text)]"
                  }`}
                >
                  {period === pKey && (
                    <motion.span
                      layoutId="reportPeriodPill"
                      transition={{ type: "spring", stiffness: 520, damping: 38 }}
                      className="absolute inset-0 -z-10 rounded-lg bg-[var(--surface)] shadow-xs"
                    />
                  )}
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void copyMarkdown()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--text)] px-3 py-1.5 text-xs font-medium text-[var(--bg)] transition hover:opacity-90"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? `已复制${wrapped.label}` : "复制 Markdown"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-5 py-6">
        {/* Row 1: Streak + 12-week Calendar + Wrapped Summary */}
        <section className="grid gap-5 lg:grid-cols-12">
          {/* Streak & Daily Goal */}
          <div className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)] lg:col-span-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--dim)]">
                  <Flame className="h-4 w-4 text-[var(--accent)]" />
                  <span>连续阅读</span>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="mono text-4xl font-bold tracking-tight">{data.streak.current}</span>
                  <span className="text-sm text-[var(--dim)]">天</span>
                  {data.streak.activeToday ? (
                    <span className="rounded-full bg-[var(--emerald-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--emerald)]">
                      今日已打卡
                    </span>
                  ) : (
                    <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--dim)]">
                      今天还没翻页
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-[var(--dim)]">
                  历史最长 <strong className="mono text-[var(--text)]">{data.streak.longest}</strong> 天 · 累计活跃{" "}
                  <strong className="mono text-[var(--text)]">{data.streak.totalActiveDays}</strong> 天
                </p>
              </div>

              <button
                type="button"
                onClick={cycleGoal}
                title="点击切换每日页数目标"
                className="flex flex-col items-end rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2 text-right transition hover:border-[var(--accent)]"
              >
                <span className="inline-flex items-center gap-1 text-[10px] text-[var(--dim)]">
                  <Target className="h-3 w-3 text-[var(--emerald)]" /> 今日目标
                </span>
                <span className="mono mt-0.5 text-sm font-bold">
                  {data.streak.todayPages} / {dailyGoal} 页
                </span>
                <div className="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-[var(--border)]">
                  <div
                    className="h-full rounded-full bg-[var(--emerald)] transition-[width] duration-300"
                    style={{ width: `${goalPct}%` }}
                  />
                </div>
              </button>
            </div>

            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--dim)]">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3 w-3" /> 近 12 周记录
                </span>
                <span>深浅表示当日查词/翻页/提问量</span>
              </div>
              <StreakCalendarGrid calendar={data.calendar} />
            </div>
          </div>

          {/* Wrapped Key Numbers & Time-of-Day */}
          <div className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)] lg:col-span-7">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="serif-sc text-base font-bold">{wrapped.label}总览</h2>
                <p className="text-xs text-[var(--dim)]">{wrapped.rangeText}</p>
              </div>
              <span className="mono rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1 text-xs text-[var(--dim)]">
                活跃 {wrapped.activeDays} 天
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "读过页数", value: wrapped.pagesRead, sub: `${wrapped.papersTouched} 篇论文` },
                {
                  label: "阅读时长",
                  value: `${wrapped.dwellMinutes + wrapped.focusMinutes}m`,
                  sub: `活跃阅读 ${wrapped.dwellMinutes}m${wrapped.focusMinutes > 0 ? ` · 计时器 ${wrapped.focusMinutes}m` : ""}`,
                },
                {
                  label: "查词次数",
                  value: wrapped.wordsLookedUp,
                  sub: `句解 ${wrapped.sentencesExplained} · 提问 ${wrapped.questionsAsked}`,
                },
                {
                  label: "新记术语",
                  value: wrapped.newTermsCount,
                  sub: `其中已掌握 ${wrapped.masteredTermsCount}`,
                },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-[var(--bg-subtle)] p-3">
                  <div className="text-[11px] text-[var(--dim)]">{item.label}</div>
                  <div className="mono mt-1 text-2xl font-bold">{item.value}</div>
                  <div className="mt-0.5 truncate text-[10px] text-[var(--dim)]">{item.sub}</div>
                </div>
              ))}
            </div>

            {/* Reading time-of-day distribution */}
            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--dim)]">
                  <Clock className="h-3.5 w-3.5" /> 阅读时段分布
                </span>
                <span className="text-[11px] text-[var(--dim)]">按本周期操作时间统计</span>
              </div>
              <div className="grid grid-cols-4 gap-2.5">
                {wrapped.hourBuckets.map((b) => {
                  const pct = Math.round((b.count / maxHour) * 100);
                  return (
                    <div key={b.label} className="rounded-xl bg-[var(--bg-subtle)] px-2.5 py-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--dim)]">{b.label}</span>
                        <span className="mono font-semibold">{b.count}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent2)] transition-[width] duration-300"
                          style={{ width: `${b.count > 0 ? Math.max(8, pct) : 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Row 1.5: 7-Day Trend Charts (consolidated from Home) */}
        {analyticsQuery.data && (
          <section className="grid gap-5 lg:grid-cols-12">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)] lg:col-span-7">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="serif-sc text-sm font-bold">近 7 日阅读互动</h2>
                  <p className="text-[11px] text-[var(--dim)]">查词与句解/提问趋势</p>
                </div>
                <div className="flex items-center gap-2.5 text-[10px] text-[var(--dim)]">
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[var(--accent)]" /> 查词
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[var(--accent2)]" /> 句解/提问
                  </span>
                </div>
              </div>
              <div className="h-40 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={analyticsQuery.data.daily.map((d) => ({ ...d, deep: d.sentences + d.chats }))}
                    margin={{ top: 6, right: 6, left: -24, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="repGradWords" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="var(--accent)" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="var(--accent)" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="repGradDeep" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="var(--accent2)" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="var(--accent2)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--dim)" }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "var(--dim)" }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "10px",
                        fontSize: "12px",
                      }}
                    />
                    <Area type="monotone" dataKey="words" name="查词" stroke="var(--accent)" strokeWidth={2} fill="url(#repGradWords)" />
                    <Area type="monotone" dataKey="deep" name="句解/提问" stroke="var(--accent2)" strokeWidth={2} fill="url(#repGradDeep)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)] lg:col-span-5">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="serif-sc text-sm font-bold">近 7 日阅读时长</h2>
                  <p className="text-[11px] text-[var(--dim)]">活跃阅读自动累计（分钟）</p>
                </div>
                <span className="mono rounded-full bg-[var(--emerald-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--emerald)]">
                  累计 {analyticsQuery.data.totals.focusMinutes} min
                </span>
              </div>
              <div className="h-40 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analyticsQuery.data.daily} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--dim)" }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "var(--dim)" }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "10px",
                        fontSize: "12px",
                      }}
                      formatter={(v: number) => [`${v} 分钟`, "阅读时长"]}
                    />
                    <Bar dataKey="focusMinutes" fill="var(--emerald)" radius={[5, 5, 0, 0]} barSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>
        )}

        {/* Row 2: Top 5 Stuck Terms + Hardest Papers (dwell & friction) */}
        <section className="grid gap-5 lg:grid-cols-12">
          {/* Top 5 Stuck Terms */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)] lg:col-span-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="serif-sc text-base font-bold">最常卡住的词 Top 5</h2>
                <p className="text-xs text-[var(--dim)]">本周期反复查过或尚未掌握的词</p>
              </div>
              <BarChart3 className="h-4 w-4 text-[var(--accent)]" />
            </div>

            {wrapped.topStuckTerms.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--dim)]">
                本周期暂无查词记录，在阅读器中点词查阅后会自动统计。
              </p>
            ) : (
              <div className="space-y-3">
                {wrapped.topStuckTerms.map((item, idx) => (
                  <div key={item.term} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="mono flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-subtle)] text-[11px] font-bold text-[var(--dim)]">
                          {idx + 1}
                        </span>
                        <span className="serif-en font-semibold">{item.term}</span>
                        <span className="truncate text-[11px] text-[var(--dim)]">{item.meaning}</span>
                      </div>
                      <span className="mono shrink-0 font-semibold text-[var(--accent)]">{item.count} 次</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)]/80"
                        style={{ width: `${Math.max(10, Math.round((item.count / maxStuck) * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hardest / Most Time-Consuming Papers */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)] lg:col-span-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="serif-sc text-base font-bold">最花时间的论文</h2>
                <p className="text-xs text-[var(--dim)]">按停留时长与查词提问密度排序</p>
              </div>
              <BookOpen className="h-4 w-4 text-[var(--accent2)]" />
            </div>

            {wrapped.hardestPapers.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--dim)]">
                暂无停留或互动记录，阅读论文时会自动累计每页耗时。
              </p>
            ) : (
              <div className="space-y-2.5">
                {wrapped.hardestPapers.map((hp) => (
                  <div
                    key={hp.paperId}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="serif-en truncate text-xs font-semibold">{hp.title}</p>
                      <p className="mt-0.5 truncate text-[11px] text-[var(--dim)]">
                        停留 <strong className="mono text-[var(--text)]">{hp.dwellMinutes}</strong> 分钟 · 互动{" "}
                        <strong className="mono text-[var(--text)]">{hp.friction}</strong> 次 · 最卡在「{hp.peakSection}
                        」（p.{hp.peakPage + 1}）
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenPaper(hp.paperId, hp.peakPage)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] transition hover:border-[var(--accent)]"
                    >
                      去第 {hp.peakPage + 1} 页 <ArrowUpRight className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Row 3: Bottleneck Heatmap (by page & by section) */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="serif-sc text-base font-bold">卡点热力图</h2>
              <p className="text-xs text-[var(--dim)]">
                把查词、句解、提问与停留按页码和章节画成密度带；颜色越深代表基础越薄弱，点击色块直跳该页
              </p>
            </div>

            {data.paperBottlenecks.length > 0 && (
              <select
                value={activePaperReport?.paperId ?? ""}
                onChange={(e) => setSelectedPaperId(Number(e.target.value))}
                className="max-w-xs rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
              >
                {data.paperBottlenecks.map((pb) => (
                  <option key={pb.paperId} value={pb.paperId}>
                    {pb.title.length > 46 ? `${pb.title.slice(0, 46)}…` : pb.title} ({pb.totalFriction} 处记录)
                  </option>
                ))}
              </select>
            )}
          </div>

          {!activePaperReport ? (
            <p className="py-10 text-center text-xs text-[var(--dim)]">导入论文并开始阅读后，这里会生成逐页卡点密度带。</p>
          ) : (
            <div className="mt-5 space-y-5">
              {/* Per-page density band */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="serif-en font-semibold">{activePaperReport.title}</span>
                  <div className="flex items-center gap-3 text-[11px] text-[var(--dim)]">
                    <span>
                      累计停留 <strong className="mono text-[var(--text)]">{formatMinutes(activePaperReport.totalDwellSeconds)}</strong>
                    </span>
                    {activePaperReport.totalFriction > 0 && (
                      <span>
                        最密页：<strong className="mono text-[var(--accent)]">p.{activePaperReport.peakPage + 1}</strong>（
                        {activePaperReport.peakSection}）
                      </span>
                    )}
                  </div>
                </div>

                <PageHeatmapStrip
                  pages={activePaperReport.pages}
                  onSelectPage={(p) => onOpenPaper(activePaperReport.paperId, p)}
                />
              </div>

              {/* Section-level aggregation */}
              <div>
                <div className="mb-2.5 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--dim)]">
                    <Layers className="h-3.5 w-3.5" /> 按章节汇总（找出薄弱章节）
                  </span>
                  <span className="text-[11px] text-[var(--dim)]">点击任意章节直接跳转</span>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {activePaperReport.sections.map((sec, idx) => {
                    const maxSec = Math.max(1, ...activePaperReport.sections.map((s) => s.score));
                    const ratio = sec.score / maxSec;
                    const isHot = sec.score > 0 && ratio >= 0.7;
                    return (
                      <button
                        key={`${sec.title}-${idx}`}
                        type="button"
                        onClick={() => onOpenPaper(activePaperReport.paperId, sec.startPage)}
                        className={`rounded-xl border p-3 text-left transition hover:border-[var(--accent)] ${
                          isHot
                            ? "border-[var(--accent)]/50 bg-[var(--accent-soft)]/50"
                            : "border-[var(--border)] bg-[var(--bg)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-1 text-xs font-semibold">{sec.title}</span>
                          <span className="mono shrink-0 text-[10px] text-[var(--dim)]">
                            p.{sec.startPage + 1}
                            {sec.endPage > sec.startPage ? `-${sec.endPage + 1}` : ""}
                          </span>
                        </div>
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${sec.score > 0 ? Math.max(10, Math.round(ratio * 100)) : 0}%`,
                              backgroundColor: isHot ? "var(--accent)" : "var(--accent2)",
                            }}
                          />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--dim)]">
                          <span>
                            查词 {sec.words} · 句解 {sec.sentences} · 提问 {sec.chats}
                          </span>
                          {sec.dwellSeconds > 0 && <span className="mono">{formatMinutes(sec.dwellSeconds)}</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Row 4: Period Domain Term Board */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="serif-sc text-base font-bold">{periodUnit}术语</h2>
              <p className="text-xs text-[var(--dim)]">
                从生词本和符号表里筛出的方向相关术语（{periodUnit}新增 {periodUnlockedCount} 个 · 累计已掌握 {masteredAll}/
                {data.unlockedTerms.length}）
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTermScope("period")}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    termScope === "period" ? "bg-[var(--surface)] text-[var(--text)] shadow-xs" : "text-[var(--dim)]"
                  }`}
                >
                  {periodUnit}新增 ({periodUnlockedCount})
                </button>
                <button
                  type="button"
                  onClick={() => setTermScope("all")}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    termScope === "all" ? "bg-[var(--surface)] text-[var(--text)] shadow-xs" : "text-[var(--dim)]"
                  }`}
                >
                  全部 ({data.unlockedTerms.length})
                </button>
              </div>
            </div>
          </div>

          {/* Brick wall progress visualization */}
          {data.unlockedTerms.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5">
              <span className="mr-1 text-[11px] font-medium text-[var(--dim)]">术语积累</span>
              {data.unlockedTerms.slice(0, 36).map((t) => (
                <span
                  key={t.id}
                  title={`${t.term}（${t.status === "known" ? "已掌握" : "在学"}）`}
                  className={`h-3 w-5 rounded-[3px] transition ${
                    t.status === "known" ? "bg-[var(--emerald)]" : "bg-[var(--accent)]/45"
                  }`}
                />
              ))}
              {data.unlockedTerms.length > 36 && (
                <span className="mono text-[10px] text-[var(--dim)]">+{data.unlockedTerms.length - 36}</span>
              )}
              <span className="ml-auto text-[11px] text-[var(--dim)]">
                绿 = 已掌握 · 红 = 在学
              </span>
            </div>
          )}

          {/* Domain filter chips */}
          {termDomains.length > 1 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setDomainFilter("ALL")}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  domainFilter === "ALL"
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : "border border-[var(--border)] bg-[var(--bg)] text-[var(--dim)]"
                }`}
              >
                全部方向
              </button>
              {termDomains.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDomainFilter(d)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    domainFilter === d
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "border border-[var(--border)] bg-[var(--bg)] text-[var(--dim)]"
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          )}

          {filteredTerms.length === 0 ? (
            <p className="py-10 text-center text-xs text-[var(--dim)]">
              {termScope === "period"
                ? `${periodUnit}暂无新存入的专业术语或符号；阅读时把专业词存入生词本，或在笔记栏记下符号即可自动上榜。`
                : "暂无方向相关术语记录。"}
            </p>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredTerms.map((t) => {
                const vocabId = t.source === "vocab" ? Number(t.id.replace("vocab-", "")) : null;
                return (
                  <div
                    key={t.id}
                    className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {t.source === "symbol" && <Sigma className="h-3.5 w-3.5 text-[var(--accent2)]" />}
                          <span className="serif-en text-sm font-bold">{t.term}</span>
                        </div>
                        <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--dim)]">
                          {t.domain}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[var(--dim)]">
                        {t.meaning || "—"}
                      </p>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-2 text-[11px]">
                      <span className="truncate text-[var(--dim)]">
                        {t.lookupCount > 1 ? `查 ${t.lookupCount} 次` : t.source === "symbol" ? "符号表" : "生词本"}
                      </span>
                      {vocabId !== null ? (
                        <button
                          type="button"
                          onClick={() =>
                            toggleMastery.mutate({
                              vocabId,
                              nextStatus: t.status === "known" ? "learning" : "known",
                            })
                          }
                          className={`rounded-lg px-2 py-0.5 text-[11px] font-medium transition ${
                            t.status === "known"
                              ? "bg-[var(--emerald-soft)] text-[var(--emerald)]"
                              : "bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                          }`}
                        >
                          {t.status === "known" ? "已掌握" : "标为掌握"}
                        </button>
                      ) : (
                        <span className="rounded-lg bg-[var(--emerald-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--emerald)]">
                          已记录
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
