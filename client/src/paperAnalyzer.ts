import type {
  DepthLevel,
  LibrarySynthesis,
  PaperDetail,
  PaperMeta,
  PaperRelation,
} from "./api";
import { callClientLLM } from "./localAi";
import { isLocalAIConfigured, loadLocalSettings } from "./localStore";

export const DEPTH_META: Record<
  DepthLevel,
  { short: string; label: string; desc: string; color: string; bg: string }
> = {
  1: {
    short: "L1",
    label: "入门 / 综述",
    desc: "建立全局地图与基础术语，建议最先阅读",
    color: "#237a57",
    bg: "rgba(35, 122, 87, 0.12)",
  },
  2: {
    short: "L2",
    label: "基础框架",
    desc: "代表性经典架构与基线方法，承上启下",
    color: "#2b5ca8",
    bg: "rgba(43, 92, 168, 0.12)",
  },
  3: {
    short: "L3",
    label: "进阶方法",
    desc: "针对特定痛点做结构或机制改进",
    color: "#b07b18",
    bg: "rgba(176, 123, 24, 0.14)",
  },
  4: {
    short: "L4",
    label: "前沿 / 理论",
    desc: "强理论推导、边界证明或复杂多约束前沿工作",
    color: "#b83b2e",
    bg: "rgba(184, 59, 46, 0.12)",
  },
};

export const DIRECTION_PALETTE = [
  { color: "#2b5ca8", bg: "rgba(43, 92, 168, 0.12)", border: "rgba(43, 92, 168, 0.35)" },
  { color: "#237a57", bg: "rgba(35, 122, 87, 0.12)", border: "rgba(35, 122, 87, 0.35)" },
  { color: "#b83b2e", bg: "rgba(184, 59, 46, 0.12)", border: "rgba(184, 59, 46, 0.35)" },
  { color: "#9a6b16", bg: "rgba(176, 137, 56, 0.15)", border: "rgba(176, 137, 56, 0.4)" },
  { color: "#6d4c9c", bg: "rgba(109, 76, 156, 0.13)", border: "rgba(109, 76, 156, 0.36)" },
  { color: "#0e7490", bg: "rgba(14, 116, 144, 0.12)", border: "rgba(14, 116, 144, 0.35)" },
];

export function directionStyle(direction: string, allDirections: string[]) {
  const idx = Math.max(0, allDirections.indexOf(direction));
  return DIRECTION_PALETTE[idx % DIRECTION_PALETTE.length]!;
}

const KNOWN_DATASETS = [
  "CIFAR-10",
  "CIFAR-100",
  "ImageNet",
  "Tiny-ImageNet",
  "MNIST",
  "Fashion-MNIST",
  "CelebA",
  "Kodak",
  "DIV2K",
  "Cityscapes",
  "Europarl",
  "COCO",
  "MS-COCO",
  "STL-10",
  "SVHN",
  "LFW",
  "Caltech-101",
  "CUB-200",
  "VOC",
  "Flickr",
  "LibriSpeech",
  "SST-2",
  "AG News",
  "UCI",
  "MIMIC",
];

const KNOWN_METRICS = [
  "PSNR",
  "SSIM",
  "MS-SSIM",
  "LPIPS",
  "FID",
  "BLEU",
  "METEOR",
  "WER",
  "Acc",
  "Accuracy",
  "mAP",
  "F1",
  "AUC",
  "ASR",
  "MSE",
  "NMSE",
  "BER",
  "SER",
  "SNR",
  "BPP",
  "CBR",
];

const KNOWN_ARCH_HINTS = [
  "AWGN",
  "Rayleigh",
  "Rician",
  "OFDM",
  "MIMO",
  "ResNet",
  "VGG",
  "ViT",
  "Swin",
  "Transformer",
  "UNet",
  "GAN",
  "Diffusion",
  "Autoencoder",
  "JSCC",
  "DeepJSCC",
  "Adam",
  "SGD",
  "PyTorch",
];

const DIRECTION_RULES: { name: string; keywords: RegExp }[] = [
  {
    name: "差分隐私与隐私保护",
    keywords: /\b(differential privacy|dp-sgd|laplace|gaussian mechanism|privacy budget|local differential|privacy-preserving|information bottleneck)\b/i,
  },
  {
    name: "对抗攻击与模型反演",
    keywords: /\b(model inversion|membership inference|eavesdropper|adversarial|wiretap|poisoning|backdoor|gradient leakage|attack)\b/i,
  },
  {
    name: "可解释与特征归因",
    keywords: /\b(shapley|grad-cam|attribution|feature importance|saliency|interpretability|explainable|pruning)\b/i,
  },
  {
    name: "任务导向语义通信",
    keywords: /\b(task-oriented|goal-oriented|semantic communication|semcom|deepjscc|jscc|semantic encoder|semantic extraction)\b/i,
  },
  {
    name: "联邦与分布式学习",
    keywords: /\b(federated learning|fedavg|non-iid|edge intelligence|split learning|distributed)\b/i,
  },
];

function flattenPaperText(pages: string[][][]): string {
  return pages.map((pg) => pg.map((p) => p.join(" ")).join("\n")).join("\n\n");
}

function samplePaperForLLM(paper: { title: string; pages: string[][][] }): string {
  const n = paper.pages.length;
  const picks = Array.from(
    new Set([
      0,
      1,
      2,
      Math.floor(n * 0.35),
      Math.floor(n * 0.65),
      Math.max(0, n - 3),
      Math.max(0, n - 2),
      Math.max(0, n - 1),
    ]),
  )
    .filter((i) => i >= 0 && i < n)
    .sort((a, b) => a - b);

  return picks
    .map((idx) => `[Page ${idx + 1}]\n${(paper.pages[idx] ?? []).map((p) => p.join(" ")).join("\n")}`)
    .join("\n\n")
    .slice(0, 7200);
}

/** Fast zero-AI local heuristic extractor (Papers2Dataset baseline). */
export function heuristicExtractPaper(paper: {
  id: number;
  title: string;
  pageCount: number;
  pages: string[][][];
}): PaperMeta {
  const fullText = flattenPaperText(paper.pages);
  const headText = flattenPaperText(paper.pages.slice(0, 3));

  // 1. Venue & Year
  const yearMatch = headText.match(/\b(201[89]|202[0-9])\b/);
  const venueMatch = headText.match(
    /\b(IEEE\s+(?:JSAC|TWC|TCOM|TIFS|TMC|TVT|IOTJ|Access|Trans\.?\s*[A-Za-z. ]{2,24})|CVPR|ICCV|ECCV|NeurIPS|ICLR|ICML|AAAI|INFOCOM|GLOBECOM|ICC|CCS|NDSS|arXiv)\b/i,
  );
  const venueYear = [yearMatch?.[1], venueMatch?.[1]?.replace(/\s+/g, " ").trim()]
    .filter(Boolean)
    .join(" · ") || "—";

  // 2. Datasets
  const datasets = KNOWN_DATASETS.filter((d) =>
    new RegExp(`\\b${d.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")}\\b`, "i").test(fullText),
  ).slice(0, 6);

  // 3. Metrics & numeric hints
  const metrics = KNOWN_METRICS.filter((m) =>
    new RegExp(`\\b${m}\\b`, m.length <= 3 ? "" : "i").test(fullText),
  ).slice(0, 6);
  const snrMatch = fullText.match(/SNR[^.\n]{0,36}(?:dB)/i);
  const epsMatch = fullText.match(/(?:epsilon|ε|privacy budget)[^.\n]{0,28}\d+(?:\.\d+)?/i);
  const benchmarkParts = [
    metrics.length > 0 ? `指标: ${metrics.join(", ")}` : "",
    snrMatch ? snrMatch[0].replace(/\s+/g, " ").trim() : "",
    epsMatch ? epsMatch[0].replace(/\s+/g, " ").trim() : "",
  ].filter(Boolean);

  // 4. Hyperparams / setup
  const archs = KNOWN_ARCH_HINTS.filter((a) => new RegExp(`\\b${a}\\b`, "i").test(fullText)).slice(0, 6);
  const lrMatch = fullText.match(/(?:learning rate|lr)\s*(?:=|is|of)?\s*[\d.eE×x^-]+/i);
  const bsMatch = fullText.match(/batch size\s*(?:=|is|of)?\s*\d+/i);
  const hyperParts = [
    archs.join(", "),
    lrMatch ? lrMatch[0].replace(/\s+/g, " ").trim() : "",
    bsMatch ? bsMatch[0].replace(/\s+/g, " ").trim() : "",
  ].filter(Boolean);

  // 5. Direction classification
  let bestDir = "未分类";
  let bestHits = 0;
  for (const rule of DIRECTION_RULES) {
    const matches = fullText.match(new RegExp(rule.keywords.source, "gi"));
    const score = (matches?.length ?? 0) + (rule.keywords.test(paper.title) ? 15 : 0);
    if (score > bestHits) {
      bestHits = score;
      bestDir = rule.name;
    }
  }

  // 6. Depth level & score
  const isSurvey = /\b(survey|review|tutorial|overview|comprehensive study|primer)\b/i.test(paper.title);
  const theoremHits = (fullText.match(/\b(theorem|lemma|proposition|corollary|proof|convergence|upper bound|lower bound)\b/gi) ?? []).length;
  const ablationHits = (fullText.match(/\b(ablation|baseline|outperforms|trade-off|tradeoff)\b/gi) ?? []).length;

  let depthLevel: DepthLevel = 2;
  let depthScore = 45;
  if (isSurvey) {
    depthLevel = 1;
    depthScore = Math.min(28, 12 + Math.round(paper.pageCount / 12));
  } else if (theoremHits >= 12) {
    depthLevel = 4;
    depthScore = Math.min(96, 80 + Math.min(16, Math.round(theoremHits / 3)));
  } else if (ablationHits >= 6 || paper.pageCount >= 11) {
    depthLevel = 3;
    depthScore = Math.min(78, 58 + Math.min(20, ablationHits + Math.round(theoremHits / 2)));
  } else {
    depthLevel = 2;
    depthScore = Math.min(54, 34 + Math.min(20, theoremHits * 2 + ablationHits));
  }

  // 7. Abstract snippet for coreProblem / coreMethod fallback
  const abstractSents = (paper.pages[0] ?? [])
    .flat()
    .filter((s) => s.length > 45 && !/^(abstract|index terms|keywords)/i.test(s));
  const coreProblem = abstractSents[0]?.slice(0, 140) ?? "";
  const coreMethod = abstractSents[1]?.slice(0, 140) ?? "";

  return {
    paperId: paper.id,
    direction: bestDir,
    depthLevel,
    depthScore,
    venueYear,
    datasets: datasets.join(", "),
    benchmarks: benchmarkParts.join(" · "),
    hyperparams: hyperParts.join(" · "),
    coreProblem,
    coreMethod,
    keyDifference: "",
    prereqIds: [],
    updatedAt: Date.now(),
  };
}

/** Heuristic cross-paper relation builder (zero-AI fallback). */
export function heuristicBuildRelations(
  papers: { id: number; title: string }[],
  metas: Record<number, PaperMeta>,
): LibrarySynthesis {
  const directions = Array.from(
    new Set(
      papers
        .map((p) => metas[p.id]?.direction || "未分类")
        .filter(Boolean),
    ),
  );
  const relations: PaperRelation[] = [];
  const sorted = [...papers].sort((a, b) => {
    const ma = metas[a.id];
    const mb = metas[b.id];
    const la = (ma?.depthLevel ?? 2) * 100 + (ma?.depthScore ?? 50);
    const lb = (mb?.depthLevel ?? 2) * 100 + (mb?.depthScore ?? 50);
    return la - lb;
  });

  const surveys = sorted.filter((p) => (metas[p.id]?.depthLevel ?? 2) === 1);
  for (const s of surveys) {
    for (const other of sorted) {
      if (other.id === s.id) continue;
      if (metas[other.id]?.direction === metas[s.id]?.direction || surveys.length === 1) {
        relations.push({
          id: `rel-surv-${s.id}-${other.id}`,
          fromId: s.id,
          toId: other.id,
          kind: "survey_covers",
          label: "综述背景 -> 细分工作",
        });
      }
    }
  }

  // Group by direction and link ascending depth steps
  for (const dir of directions) {
    const group = sorted.filter(
      (p) => (metas[p.id]?.direction || "未分类") === dir && (metas[p.id]?.depthLevel ?? 2) > 1,
    );
    for (let i = 0; i < group.length - 1; i++) {
      const a = group[i]!;
      const b = group[i + 1]!;
      const da = metas[a.id]?.depthLevel ?? 2;
      const db = metas[b.id]?.depthLevel ?? 2;
      relations.push({
        id: `rel-dir-${a.id}-${b.id}`,
        fromId: a.id,
        toId: b.id,
        kind: db > da ? "prerequisite" : "compares",
        label: db > da ? `${dir}：由浅入深衔接` : `${dir}：同层方案对比`,
      });
    }
  }

  // Shared dataset comparison links across directions (cap to avoid clutter)
  for (let i = 0; i < sorted.length && relations.length < 32; i++) {
    for (let j = i + 1; j < sorted.length && relations.length < 32; j++) {
      const a = sorted[i]!;
      const b = sorted[j]!;
      if (relations.some((r) => (r.fromId === a.id && r.toId === b.id) || (r.fromId === b.id && r.toId === a.id))) {
        continue;
      }
      const dsA = (metas[a.id]?.datasets || "").split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      const dsB = new Set((metas[b.id]?.datasets || "").split(/[,，]/).map((s) => s.trim()).filter(Boolean));
      const shared = dsA.filter((d) => dsB.has(d));
      if (shared.length > 0 && metas[a.id]?.direction === metas[b.id]?.direction) {
        relations.push({
          id: `rel-ds-${a.id}-${b.id}`,
          fromId: a.id,
          toId: b.id,
          kind: "compares",
          label: `同基准对比 (${shared.slice(0, 2).join("/")})`,
        });
      }
    }
  }

  return {
    directions: directions.length > 0 ? directions : ["未分类"],
    relations,
    summaryNote:
      papers.length > 1
        ? `已按主题与深度将 ${papers.length} 篇文献分为 ${directions.length} 个方向，按 L1→L4 排好推荐阅读顺序。`
        : "继续导入同方向论文（支持一次拖入 10–20 篇），自动生成对比矩阵与阅读脉络。",
    updatedAt: Date.now(),
  };
}

function parseJsonLoose<T>(raw: string): T {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  return JSON.parse(s >= 0 && e > s ? cleaned.slice(s, e + 1) : cleaned) as T;
}

/** AI Papers2Dataset structured extraction for one paper. */
export async function aiExtractPaperMeta(
  paper: PaperDetail,
  existing?: PaperMeta,
  existingDirections: string[] = [],
): Promise<PaperMeta> {
  const base = existing ?? heuristicExtractPaper(paper);
  const settings = loadLocalSettings();
  if (!isLocalAIConfigured(settings)) return base;

  const sample = samplePaperForLLM(paper);
  const dirHint =
    existingDirections.length > 0
      ? `已有研究方向列表（尽量归入已有方向，若明显不符再新建简洁中文方向名）：${existingDirections.join("、")}`
      : "请给出简洁的中文研究方向名（4-8字，如：任务语义通信、差分隐私保护、模型反演攻防、特征归因压缩）";

  const raw = await callClientLLM(
    [
      {
        role: "system",
        content: `你是严谨的科研文献结构化抽取引擎（Papers2Dataset 模式）。基于所给论文摘录，严格返回 JSON 对象：
{
  "direction": "所属研究方向（简洁中文，4-8字）",
  "depthLevel": 1 | 2 | 3 | 4 (1=综述/入门概览, 2=基础框架/经典方法, 3=针对痛点的进阶改进, 4=强理论推导或复杂前沿),
  "depthScore": 1到100的整数（越小越适合先读）,
  "venueYear": "年份与期刊/会议，如 2025 · IEEE TWC 或 2024 · arXiv",
  "coreProblem": "一句话研究问题（中文，<=40字）",
  "coreMethod": "一句话核心方法机制（中文，<=50字）",
  "datasets": "实验数据集列表，逗号分隔，未提及写—",
  "benchmarks": "核心评估指标与关键量化结果（如 PSNR/SSIM/ACC/ε 等具体数值），未提及写—",
  "hyperparams": "核心模型骨架、信道假设与超参数（如 ResNet-18, AWGN, lr=1e-3, batch=64），未提及写—",
  "keyDifference": "最鲜明的技术特色或与常规做法的区别（中文，<=45字）"
}
严禁编造论文中未出现的数字或数据集。${dirHint}`,
      },
      {
        role: "user",
        content: `论文标题：${paper.title}\n页数：${paper.pageCount}\n摘录：\n${sample}`,
      },
    ],
    { jsonMode: true, temperature: 0.15 },
  );

  const p = parseJsonLoose<Partial<PaperMeta>>(raw);
  const level = p.depthLevel === 1 || p.depthLevel === 2 || p.depthLevel === 3 || p.depthLevel === 4 ? p.depthLevel : base.depthLevel;
  return {
    ...base,
    direction: existing?.manualOverride ? existing.direction : p.direction?.trim() || base.direction,
    depthLevel: existing?.manualOverride ? existing.depthLevel : level,
    depthScore:
      existing?.manualOverride
        ? existing.depthScore
        : typeof p.depthScore === "number"
          ? Math.max(1, Math.min(100, Math.round(p.depthScore)))
          : base.depthScore,
    venueYear: p.venueYear?.trim() || base.venueYear,
    coreProblem: p.coreProblem?.trim() || base.coreProblem,
    coreMethod: p.coreMethod?.trim() || base.coreMethod,
    datasets: p.datasets?.trim() || base.datasets,
    benchmarks: p.benchmarks?.trim() || base.benchmarks,
    hyperparams: p.hyperparams?.trim() || base.hyperparams,
    keyDifference: p.keyDifference?.trim() || base.keyDifference,
    updatedAt: Date.now(),
  };
}

/** AI cross-paper clustering, relative depth ordering, and relation graph synthesis. */
export async function aiSynthesizeLibrary(
  papers: { id: number; title: string; pageCount: number }[],
  metas: Record<number, PaperMeta>,
): Promise<{ metas: Record<number, PaperMeta>; synthesis: LibrarySynthesis }> {
  const settings = loadLocalSettings();
  if (!isLocalAIConfigured(settings) || papers.length < 2) {
    return { metas, synthesis: heuristicBuildRelations(papers, metas) };
  }

  const catalog = papers.map((p) => {
    const m = metas[p.id];
    return {
      id: p.id,
      title: p.title,
      pages: p.pageCount,
      direction: m?.direction || "未分类",
      depthLevel: m?.depthLevel ?? 2,
      manualOverride: Boolean(m?.manualOverride),
      problem: m?.coreProblem || "",
      method: m?.coreMethod || "",
      datasets: m?.datasets || "",
      benchmarks: m?.benchmarks || "",
    };
  });

  const raw = await callClientLLM(
    [
      {
        role: "system",
        content: `你是文献综述与阅读路径规划引擎。给你一组论文的结构化信息，请：
1. 统一相近的研究方向名（控制在 2-5 个清晰中文方向；manualOverride=true 的论文保持原方向与原深度）；
2. 对所有论文按「由浅入深（先综述/基础框架，再进阶改进，最后理论前沿）」重新校准 depthLevel (1-4) 与 depthScore (1-100) 及先修依赖 prereqIds；
3. 为每篇论文写一句与本库其他论文的 keyDifference（核心区别，<=45字）；
4. 输出论文间的关联边 relations（kind 取值：prerequisite / extends / compares / survey_covers，label <=16字）。
严格返回 JSON：
{
  "directions": ["方向1", "方向2"],
  "summaryNote": "2-3句简明梳理这批论文的脉络与阅读主线",
  "papers": [
    { "id": 1, "direction": "...", "depthLevel": 1, "depthScore": 15, "prereqIds": [], "keyDifference": "..." }
  ],
  "relations": [
    { "fromId": 1, "toId": 2, "kind": "prerequisite", "label": "..." }
  ]
}`,
      },
      { role: "user", content: JSON.stringify(catalog) },
    ],
    { jsonMode: true, temperature: 0.2 },
  );

  interface SynthResp {
    directions?: string[];
    summaryNote?: string;
    papers?: {
      id: number;
      direction?: string;
      depthLevel?: DepthLevel;
      depthScore?: number;
      prereqIds?: number[];
      keyDifference?: string;
    }[];
    relations?: {
      fromId: number;
      toId: number;
      kind?: PaperRelation["kind"];
      label?: string;
    }[];
  }

  const parsed = parseJsonLoose<SynthResp>(raw);
  const validIds = new Set(papers.map((p) => p.id));
  const nextMetas: Record<number, PaperMeta> = { ...metas };

  for (const item of parsed.papers ?? []) {
    const prev = nextMetas[item.id];
    if (!prev) continue;
    const validLevel =
      item.depthLevel === 1 || item.depthLevel === 2 || item.depthLevel === 3 || item.depthLevel === 4
        ? item.depthLevel
        : prev.depthLevel;
    nextMetas[item.id] = {
      ...prev,
      direction: prev.manualOverride ? prev.direction : item.direction?.trim() || prev.direction,
      depthLevel: prev.manualOverride ? prev.depthLevel : validLevel,
      depthScore: prev.manualOverride
        ? prev.depthScore
        : typeof item.depthScore === "number"
          ? Math.max(1, Math.min(100, Math.round(item.depthScore)))
          : prev.depthScore,
      prereqIds: Array.isArray(item.prereqIds)
        ? item.prereqIds.filter((id) => validIds.has(id) && id !== item.id)
        : prev.prereqIds,
      keyDifference: item.keyDifference?.trim() || prev.keyDifference,
      updatedAt: Date.now(),
    };
  }

  const validKinds = new Set<PaperRelation["kind"]>([
    "prerequisite",
    "extends",
    "compares",
    "survey_covers",
  ]);
  const relations: PaperRelation[] = (parsed.relations ?? [])
    .filter((r) => validIds.has(r.fromId) && validIds.has(r.toId) && r.fromId !== r.toId)
    .map((r, i) => ({
      id: `rel-ai-${r.fromId}-${r.toId}-${i}`,
      fromId: r.fromId,
      toId: r.toId,
      kind: r.kind && validKinds.has(r.kind) ? r.kind : "compares",
      label: r.label?.trim() || "相关对比",
    }));

  const directions = Array.from(
    new Set([
      ...(parsed.directions ?? []),
      ...Object.values(nextMetas).map((m) => m.direction).filter(Boolean),
    ]),
  );

  return {
    metas: nextMetas,
    synthesis: {
      directions: directions.length > 0 ? directions : ["未分类"],
      relations,
      summaryNote: parsed.summaryNote?.trim() || "",
      updatedAt: Date.now(),
    },
  };
}

/** Resolve effective reading status: manual override takes priority over page progress. */
export function resolveReadStatus(r: {
  pageCount: number;
  lastPage: number;
  meta: PaperMeta;
}): "unread" | "reading" | "done" | "skipped" {
  if (r.meta.readStatus) return r.meta.readStatus;
  const pct =
    r.pageCount <= 1 ? (r.lastPage > 0 ? 1 : 0) : r.lastPage / Math.max(1, r.pageCount - 1);
  if (pct >= 0.85) return "done";
  if (r.lastPage > 0) return "reading";
  return "unread";
}

/** Compute the recommended next paper based on depth ordering, prerequisites, and reading progress. */
export function recommendNextPaper<
  T extends { id: number; title: string; pageCount: number; lastPage: number; meta: PaperMeta },
>(
  rows: T[],
  tempSkippedIds?: Set<number>,
): { current: T | null; next: T | null; reason: string; totalCandidates: number } {
  if (rows.length === 0) return { current: null, next: null, reason: "", totalCandidates: 0 };

  const sorted = [...rows].sort((a, b) => {
    if (a.meta.depthLevel !== b.meta.depthLevel) return a.meta.depthLevel - b.meta.depthLevel;
    return a.meta.depthScore - b.meta.depthScore;
  });

  const statusMap = new Map(sorted.map((r) => [r.id, resolveReadStatus(r)]));
  const inProgress = sorted.filter((r) => statusMap.get(r.id) === "reading");
  const touchedIds = new Set(
    sorted
      .filter((r) => {
        const st = statusMap.get(r.id);
        return st === "done" || st === "reading";
      })
      .map((r) => r.id),
  );
  const current = inProgress[0] ?? null;

  // Candidates not done, not permanently skipped, and not the currently-reading one
  const normTitle = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
  const currentTitle = current ? normTitle(current.title) : null;
  const baseCandidates = sorted.filter((r) => {
    const st = statusMap.get(r.id);
    if (st === "done" || st === "skipped") return false;
    if (r.id === current?.id) return false;
    if (currentTitle && normTitle(r.title) === currentTitle) return false;
    return true;
  });

  if (baseCandidates.length === 0) {
    return {
      current,
      next: null,
      reason: current ? "当前库内仅剩此篇在读，其余均已读完或暂不读。" : "全部文献已读完或标为暂不读。",
      totalCandidates: 0,
    };
  }

  // Filter out temporarily cycled ("换一篇") items; if all were cycled, fall back to full candidate list
  const activePool =
    tempSkippedIds && tempSkippedIds.size > 0
      ? baseCandidates.filter((r) => !tempSkippedIds.has(r.id))
      : baseCandidates;
  const candidates = activePool.length > 0 ? activePool : baseCandidates;

  // Prefer candidate whose prerequisites are met & shares current direction
  const scoreCandidate = (r: T) => {
    let score = r.meta.depthLevel * 100 + r.meta.depthScore;
    if (current && r.meta.direction === current.meta.direction) score -= 45;
    if (r.meta.prereqIds.length > 0) {
      const unmet = r.meta.prereqIds.filter((pid) => !touchedIds.has(pid)).length;
      score += unmet * 120;
    }
    if (current && r.meta.prereqIds.includes(current.id)) score -= 60;
    return score;
  };

  candidates.sort((a, b) => scoreCandidate(a) - scoreCandidate(b));
  const best = candidates[0]!;

  let reason = `深度 ${DEPTH_META[best.meta.depthLevel].short}（${DEPTH_META[best.meta.depthLevel].label}）· 适合作为下一站`;
  if (current && best.meta.prereqIds.includes(current.id)) {
    reason = `直接承接当前在读的《${current.title.slice(0, 26)}…》，深度进阶顺滑`;
  } else if (current && best.meta.direction === current.meta.direction) {
    reason = `与当前在读同属「${best.meta.direction}」方向，按由浅入深排在下一位`;
  } else if (best.meta.depthLevel === 1) {
    reason = `入门综述级文献（L1），先读它能最快建立方向全局地图`;
  }

  return { current, next: best, reason, totalCandidates: baseCandidates.length };
}
