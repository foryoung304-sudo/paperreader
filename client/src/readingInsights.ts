export interface PaperSectionSpan {
  title: string;
  startPage: number; // 0-indexed
  endPage: number; // 0-indexed inclusive
}

export interface PageBottleneckCell {
  page: number; // 0-indexed
  section: string;
  words: number;
  sentences: number;
  chats: number;
  dwellSeconds: number;
  score: number; // weighted bottleneck density
}

export interface SectionBottleneck {
  title: string;
  startPage: number;
  endPage: number;
  words: number;
  sentences: number;
  chats: number;
  dwellSeconds: number;
  score: number;
}

export interface PaperBottleneckReport {
  paperId: number;
  title: string;
  direction: string;
  pageCount: number;
  totalDwellSeconds: number;
  totalFriction: number;
  peakPage: number;
  peakSection: string;
  pages: PageBottleneckCell[];
  sections: SectionBottleneck[];
}

export interface UnlockedTermItem {
  id: string;
  term: string;
  meaning: string;
  domain: string;
  source: "vocab" | "symbol";
  status: "learning" | "known";
  paperId: number | null;
  paperTitle: string;
  lookupCount: number;
  createdAt: number;
  isThisWeek: boolean;
  isThisMonth: boolean;
}

export interface StuckTermItem {
  term: string;
  meaning: string;
  count: number;
  status: "learning" | "known" | "unlisted";
  paperTitle: string;
}

export interface WrappedPeriodStats {
  period: "week" | "month";
  label: string;
  rangeText: string;
  pagesRead: number;
  papersTouched: number;
  wordsLookedUp: number;
  sentencesExplained: number;
  questionsAsked: number;
  focusMinutes: number;
  dwellMinutes: number;
  activeDays: number;
  newTermsCount: number;
  masteredTermsCount: number;
  topStuckTerms: StuckTermItem[];
  hardestPapers: {
    paperId: number;
    title: string;
    dwellMinutes: number;
    friction: number;
    peakPage: number;
    peakSection: string;
  }[];
  hourBuckets: { label: string; count: number }[];
}

export interface ReadingInsightsData {
  streak: {
    current: number;
    longest: number;
    activeToday: boolean;
    totalActiveDays: number;
    todayPages: number;
    todayMinutes: number;
  };
  calendar: {
    day: string;
    count: number;
    level: 0 | 1 | 2 | 3 | 4;
  }[];
  paperBottlenecks: PaperBottleneckReport[];
  unlockedTerms: UnlockedTermItem[];
  wrapped: {
    week: WrappedPeriodStats;
    month: WrappedPeriodStats;
  };
}

export function isHeadingParagraph(para: string[]): boolean {
  const full = para.join(" ").trim().replace(/\s+/g, " ");
  if (!full || full.length < 4 || full.length > 90) return false;
  // Reject full sentences ending in terminal punctuation
  if (/[.!?]["'”’)\]]?$/.test(full)) return false;
  // Reject math / formula fragments (operators, superscripts, Greek/math symbols, minus signs)
  if (/[=+−×÷≤≥∈∉∑∏∫∂∇≈≠^_\\{}<>|]/.test(full)) return false;
  // Must contain at least one real word (>= 3 letters) or >= 2 CJK characters
  const hasRealWord = /[A-Za-z]{3,}/.test(full) || /[\u4e00-\u9fa5]{2,}/.test(full);
  if (!hasRealWord) return false;
  // Reject lines dominated by isolated single-letter math tokens like "2 T T -1" or "A x y z"
  const tokens = full.split(/\s+/).filter(Boolean);
  const singleCharTokens = tokens.filter((t) => t.length === 1 && !/^\d$/.test(t)).length;
  if (tokens.length >= 2 && singleCharTokens / tokens.length > 0.35) return false;
  // Require reasonable alphabetic/CJK density
  const letterCount = (full.match(/[A-Za-z\u4e00-\u9fa5]/g) ?? []).length;
  if (letterCount / full.replace(/\s+/g, "").length < 0.55) return false;

  if (/^(?:[IVXLC]{1,6}|[A-Z]|\d+(?:\.\d+)*)\.?\s+[A-Z][A-Za-z]{2,}/.test(full)) return true;
  if (/^(?:Abstract|Introduction|Related Work|Background|Preliminaries|Method|Methodology|Proposed|System Model|Problem Formulation|Threat Model|Experiments?|Evaluation|Results?|Discussion|Conclusion|Conclusions|References|Acknowledgments?|Appendix)\b/i.test(full)) {
    return true;
  }
  return false;
}

export function extractPaperSections(pages: string[][][]): PaperSectionSpan[] {
  const pageCount = pages.length;
  if (pageCount === 0) return [];
  const raw: { title: string; page: number }[] = [];
  pages.forEach((paras, pIdx) => {
    for (const para of paras) {
      if (isHeadingParagraph(para)) {
        const title = para.join(" ").trim().replace(/\s+/g, " ");
        if (!raw.some((x) => x.page === pIdx && x.title === title)) {
          raw.push({ title, page: pIdx });
          break; // keep primary heading per page for clean spans
        }
      }
    }
  });

  if (raw.length === 0) {
    return [{ title: "正文", startPage: 0, endPage: pageCount - 1 }];
  }

  const spans: PaperSectionSpan[] = [];
  if (raw[0]!.page > 0) {
    spans.push({ title: "开头 / 摘要", startPage: 0, endPage: raw[0]!.page - 1 });
  }
  for (let i = 0; i < raw.length; i++) {
    const cur = raw[i]!;
    const next = raw[i + 1];
    const endPage = next ? Math.max(cur.page, next.page - 1) : pageCount - 1;
    spans.push({ title: cur.title, startPage: cur.page, endPage });
  }
  return spans;
}

export function findSectionForPage(spans: PaperSectionSpan[], page: number): string {
  for (let i = spans.length - 1; i >= 0; i--) {
    const s = spans[i]!;
    if (page >= s.startPage && page <= s.endPage) return s.title;
  }
  return `第 ${page + 1} 页`;
}

const DOMAIN_BUCKETS: { name: string; re: RegExp }[] = [
  {
    name: "隐私与安全",
    re: /privacy|differential|laplace|gaussian|budget|perturb|adversar|attack|membership|leakage|dp\b|epsilon|delta|anonym|encrypt|隐私|差分|扰动|对抗|攻击|泄露|加密|预算/i,
  },
  {
    name: "通信与信道",
    re: /semantic|channel|jscc|snr|awgn|rayleigh|mimo|ofdm|modulation|bandwidth|codec|transmission|wireless|fading|beamform|语义|信道|通信|带宽|调制|编码|传输|无线|信噪比/i,
  },
  {
    name: "模型与算法",
    re: /transformer|attention|encoder|decoder|latent|embedding|diffusion|resnet|gradient|loss|backprop|distill|quantiz|prun|token|fine-tun|pretrain|vit|gnn|cnn|vae|gan|注意力|编码器|解码器|潜空间|嵌入|梯度|损失|蒸馏|量化|微调|特征/i,
  },
  {
    name: "数学与理论",
    re: /theorem|lemma|bound|converg|divergence|entropy|mutual information|markov|convex|hessian|jacobian|eigen|matrix|manifold|stochastic|shapley|posterior|prior|kl\b|定理|引理|上界|下界|收敛|散度|熵|互信息|凸|矩阵|流形|后验|先验/i,
  },
  {
    name: "实验与指标",
    re: /psnr|ssim|lpips|fid|bleu|rouge|accuracy|f1|auc|ablation|baseline|benchmark|throughput|latency|pareto|消融|基线|基准|指标|吞吐|时延/i,
  },
];

const TECHNICAL_HINT_RE =
  /^[A-Z]{2,6}$|[-_]|\\|[\u0370-\u03ff]|算法|模型|框架|机制|网络|分布|方程|函数|空间|向量|矩阵|张量|信道|隐私|噪声|特征|参数|指标|约束|边界|概率|估计|优化|编码|解码|采样|权重|误差|损失|收敛|映射|通信|语义|量子|博弈|梯度|正则/;

export function classifyDomainTerm(input: {
  word: string;
  meaning: string;
  tip?: string;
  paperDirection?: string;
}): { isDomain: boolean; domain: string } {
  const hay = `${input.word} ${input.meaning} ${input.tip ?? ""}`;
  for (const b of DOMAIN_BUCKETS) {
    if (b.re.test(hay)) {
      return {
        isDomain: true,
        domain:
          input.paperDirection && input.paperDirection !== "未分类"
            ? input.paperDirection
            : b.name,
      };
    }
  }
  if (TECHNICAL_HINT_RE.test(hay)) {
    return {
      isDomain: true,
      domain:
        input.paperDirection && input.paperDirection !== "未分类"
          ? input.paperDirection
          : "专业术语",
    };
  }
  return { isDomain: false, domain: "通用词汇" };
}

export function formatMinutes(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins < 1) return seconds > 0 ? "<1 分钟" : "0 分钟";
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export function buildWrappedMarkdown(
  period: WrappedPeriodStats,
  streak: ReadingInsightsData["streak"],
  terms: UnlockedTermItem[],
): string {
  const lines: string[] = [
    `# 阅读${period.label}（${period.rangeText}）`,
    "",
    `- **阅读页数**：${period.pagesRead} 页（涉及 ${period.papersTouched} 篇论文）`,
    `- **累计投入**：阅读停留 ${period.dwellMinutes} 分钟 / 番茄专注 ${period.focusMinutes} 分钟`,
    `- **查阅与互动**：查词 ${period.wordsLookedUp} 次 · 句解 ${period.sentencesExplained} 次 · 提问 ${period.questionsAsked} 次`,
    `- **连续阅读**：当前连续 ${streak.current} 天（历史最长 ${streak.longest} 天，本周期活跃 ${period.activeDays} 天）`,
    "",
  ];

  if (period.topStuckTerms.length > 0) {
    lines.push("## 最常卡住的术语 Top 5", "");
    period.topStuckTerms.forEach((t, i) => {
      lines.push(`${i + 1}. **${t.term}**（查 ${t.count} 次）— ${t.meaning || "待补充释义"}`);
    });
    lines.push("");
  }

  if (period.hardestPapers.length > 0) {
    lines.push("## 最花时间 / 卡点最密论文", "");
    for (const p of period.hardestPapers) {
      lines.push(
        `- **${p.title}**：停留 ${p.dwellMinutes} 分钟，卡点集中在「${p.peakSection}」（第 ${p.peakPage + 1} 页）`,
      );
    }
    lines.push("");
  }

  const recentTerms = terms.filter((t) => (period.period === "week" ? t.isThisWeek : true)).slice(0, 12);
  if (recentTerms.length > 0) {
    lines.push("## 新积累的专业术语", "");
    for (const t of recentTerms) {
      const mark = t.status === "known" ? "已掌握" : "在学";
      lines.push(`- \`${t.term}\` [${t.domain} · ${mark}]：${t.meaning}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
