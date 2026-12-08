import { loadSettings, type AppSettings } from "./db";

export interface WordEntry {
  word: string;
  phonetic: string;
  partOfSpeech: string;
  commonMeanings: string[];
  contextMeaning: string;
  memoryTip: string;
}

export interface TermEntry {
  term: string;
  zhName: string;
  domain: string;
  definition: string;
  intuition: string;
  contextRole: string;
  formulaHint?: string;
  relatedTerms: string[];
}

export interface SentenceExplanation {
  translation: string;
  plainExplanation: string;
  structure: {
    summary: string;
    parts: { text: string; role: string }[];
  };
  terms: { term: string; meaning: string }[];
  intuitionTip?: string;
}

export interface PaperOverview {
  problem: string;
  method: string;
  contributions: string[];
  experimentFindings: string;
  watchPoints: string[];
}

export interface GuideFormula {
  latex: string | null;
  note: string;
  page: number | null;
}

export interface GuideBlock {
  original: string;
  keySentences: string[];
  keyNumbers: string[];
  plain: string;
  howToRead: string;
  pitfall: string;
  pass: 1 | 2 | 3;
  formula: GuideFormula | null;
}

export interface GuideSection {
  title: string;
  priority: string;
  blocks: GuideBlock[];
}

export interface PaperGuide {
  sections: GuideSection[];
}

/** Curated offline academic + SemCom/Privacy/ML glossary so lookups feel instant even without an API key. */
const ACADEMIC_GLOSSARY: Record<string, Omit<WordEntry, "contextMeaning">> = {
  semantic: {
    word: "semantic",
    phonetic: "/sɪˈmæntɪk/",
    partOfSpeech: "adj.",
    commonMeanings: ["语义的", "含义相关的"],
    memoryTip: "希腊词根 sema（记号/意义）-> 关注“意思”而非“比特”。",
  },
  syntactic: {
    word: "syntactic",
    phonetic: "/sɪnˈtæktɪk/",
    partOfSpeech: "adj.",
    commonMeanings: ["句法的", "语法层面的", "符号层的"],
    memoryTip: "香农三层通信中的第一层：只管准确传符号/比特，不管意思。",
  },
  pragmatic: {
    word: "pragmatic",
    phonetic: "/præɡˈmætɪk/",
    partOfSpeech: "adj.",
    commonMeanings: ["语用的", "务实的", "面向任务效果的"],
    memoryTip: "香农第三层：关注收到的信息是否真正帮接收端完成了目标任务。",
  },
  differential: {
    word: "differential",
    phonetic: "/ˌdɪfəˈrenʃl/",
    partOfSpeech: "adj. / n.",
    commonMeanings: ["差分的", "微分的", "差别的"],
    memoryTip: "Differential Privacy (DP)：相邻数据集仅差一条记录时输出分布几乎无差别。",
  },
  perturbation: {
    word: "perturbation",
    phonetic: "/ˌpɜːtɜːˈbeɪʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["扰动", "微扰", "加噪干扰"],
    memoryTip: "per-（彻底）+ turb（搅动）-> 往输入/特征/梯度里注入可控噪声。",
  },
  adversarial: {
    word: "adversarial",
    phonetic: "/ˌædvɜːˈseəriəl/",
    partOfSpeech: "adj.",
    commonMeanings: ["对抗性的", "敌手的"],
    memoryTip: "adversary（对手）-> 攻防博弈中的攻击者或对抗训练。",
  },
  eavesdropper: {
    word: "eavesdropper",
    phonetic: "/ˈiːvzdrɒpə(r)/",
    partOfSpeech: "n.",
    commonMeanings: ["窃听者", "无线信道偷听节点"],
    memoryTip: "原意“躲在屋檐滴水处偷听的人”-> 无线通信物理层安全经典角色 Eve。",
  },
  inversion: {
    word: "inversion",
    phonetic: "/ɪnˈvɜːʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["反演", "逆向重建", "倒置"],
    memoryTip: "Model Inversion Attack：攻击者拿到语义特征或梯度，反向还原原始隐私图像。",
  },
  inference: {
    word: "inference",
    phonetic: "/ˈɪnfərəns/",
    partOfSpeech: "n.",
    commonMeanings: ["推理", "推断"],
    memoryTip: "既指模型在线前向推理，也指隐私攻击中的成员推理 (Membership Inference)。",
  },
  redundant: {
    word: "redundant",
    phonetic: "/rɪˈdʌndənt/",
    partOfSpeech: "adj.",
    commonMeanings: ["冗余的", "多余的"],
    memoryTip: "语义通信的核心动机就是滤掉与任务无关的 redundant 信息。",
  },
  mitigate: {
    word: "mitigate",
    phonetic: "/ˈmɪtɪɡeɪt/",
    partOfSpeech: "v.",
    commonMeanings: ["缓解", "减轻（威胁/误差）"],
    memoryTip: "论文高频动词：mitigate privacy leakage / mitigate channel noise。",
  },
  confidentiality: {
    word: "confidentiality",
    phonetic: "/ˌkɒnfɪˌdenʃiˈæləti/",
    partOfSpeech: "n.",
    commonMeanings: ["机密性", "保密性"],
    memoryTip: "信息安全 CIA 三要素之 C：不让未授权者读懂敏感内容。",
  },
  integrity: {
    word: "integrity",
    phonetic: "/ɪnˈteɡrəti/",
    partOfSpeech: "n.",
    commonMeanings: ["完整性", "未被篡改性"],
    memoryTip: "CIA 三要素之 I：确保语义特征或模型参数在传输中没被偷偷篡改。",
  },
  availability: {
    word: "availability",
    phonetic: "/əˌveɪləˈbɪləti/",
    partOfSpeech: "n.",
    commonMeanings: ["可用性", "可访问性"],
    memoryTip: "CIA 三要素之 A：对抗阻塞、DoS 与恶意干扰，保证正常通信。",
  },
  fidelity: {
    word: "fidelity",
    phonetic: "/fɪˈdeləti/",
    partOfSpeech: "n.",
    commonMeanings: ["保真度", "还原准确度"],
    memoryTip: "语义保真度 (semantic fidelity) / 重建保真度，越高说明还原越贴近原意。",
  },
  gradient: {
    word: "gradient",
    phonetic: "/ˈɡreɪdiənt/",
    partOfSpeech: "n.",
    commonMeanings: ["梯度", "变化率向量"],
    memoryTip: "反向传播的核心载体；共享梯度可能引发梯度泄露 (Gradient Leakage)。",
  },
  ablation: {
    word: "ablation",
    phonetic: "/æˈbleɪʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["消融（实验）", "模块切除验证"],
    memoryTip: "医学原意“切除手术”-> 论文中逐个去掉模块证明每个设计都有贡献。",
  },
  heterogeneous: {
    word: "heterogeneous",
    phonetic: "/ˌhetərəˈdʒiːniəs/",
    partOfSpeech: "adj.",
    commonMeanings: ["异构的", "非均匀分布的"],
    memoryTip: "hetero-（不同）-> 端边云设备算力不同、客户端数据分布 Non-IID。",
  },
  robustness: {
    word: "robustness",
    phonetic: "/rəʊˈbʌstnəs/",
    partOfSpeech: "n.",
    commonMeanings: ["鲁棒性", "抗干扰稳定性"],
    memoryTip: "面对低 SNR、信道衰落或对抗扰动时，性能不崩盘的能力。",
  },
  pruning: {
    word: "pruning",
    phonetic: "/ˈpruːnɪŋ/",
    partOfSpeech: "n.",
    commonMeanings: ["剪枝", "模型裁剪"],
    memoryTip: "园艺原意“修剪枝叶”-> 去掉冗余神经元，既减通信开销又能防反演。",
  },
  quantization: {
    word: "quantization",
    phonetic: "/ˌkwɒntaɪˈzeɪʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["量化", "低比特离散化"],
    memoryTip: "把 32 位浮点压成 8 位甚至更低比特，省带宽但引入量化误差。",
  },
  distillation: {
    word: "distillation",
    phonetic: "/ˌdɪstɪˈleɪʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["蒸馏", "知识提纯迁移"],
    memoryTip: "大模型（Teacher）教小模型（Student），让端侧设备也能跑语义编码。",
  },
  homomorphic: {
    word: "homomorphic",
    phonetic: "/ˌhɒməˈmɔːfɪk/",
    partOfSpeech: "adj.",
    commonMeanings: ["同态的"],
    memoryTip: "同态加密 (HE)：允许直接对密文做加乘运算，解密后等于对明文运算。",
  },
  jamming: {
    word: "jamming",
    phonetic: "/ˈdʒæmɪŋ/",
    partOfSpeech: "n.",
    commonMeanings: ["恶意干扰", "阻塞压制"],
    memoryTip: "发射干扰信号让接收端解不出正确语义，破坏可用性。",
  },
  shapley: {
    word: "Shapley",
    phonetic: "/ˈʃæpli/",
    partOfSpeech: "n. (prop.)",
    commonMeanings: ["沙普利值（博弈论边际贡献度量）"],
    memoryTip: "衡量每个特征/通道对任务输出的公平边际贡献 -> 指导动态分配隐私噪声。",
  },
};

export function hasConfiguredAI(settings: AppSettings = loadSettings()): boolean {
  if (!settings.baseUrl) return false;
  // Local Ollama does not require a real API key
  if (settings.provider === "ollama" || settings.baseUrl.includes("11434") || settings.baseUrl.includes("localhost")) {
    return true;
  }
  return settings.apiKey.trim().length > 0;
}

export async function callLLM(
  messages: { role: "system" | "user" | "assistant"; content: string }[],
  opts?: { jsonMode?: boolean; temperature?: number; settingsOverride?: AppSettings },
): Promise<string> {
  const s = opts?.settingsOverride ?? loadSettings();
  if (!hasConfiguredAI(s)) {
    throw new Error("NO_API_KEY");
  }
  const url = `${s.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (s.apiKey.trim()) {
    headers.Authorization = `Bearer ${s.apiKey.trim()}`;
  }
  const body: Record<string, unknown> = {
    model: s.model,
    messages,
    temperature: opts?.temperature ?? 0.3,
  };
  if (opts?.jsonMode) {
    body.response_format = { type: "json_object" };
  }

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("LLM returned empty content");
  return text;
}

function parseJsonFromLLM<T>(raw: string): T {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const slice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(slice) as T;
}

export async function aiLookupWord(word: string, sentence: string): Promise<WordEntry> {
  const lower = word.toLowerCase().replace(/[^a-z-]/g, "");
  const settings = loadSettings();

  if (hasConfiguredAI(settings)) {
    const raw = await callLLM(
      [
        {
          role: "system",
          content:
            "你是严谨的英文学术论文词典助手（尤其擅长电子信息、语义通信、隐私保护与机器学习领域）。请严格返回 JSON 对象，字段：word (原型/规范拼写), phonetic (IPA音标), partOfSpeech (词性), commonMeanings (字符串数组，2-4个常见中文释义), contextMeaning (结合所给原句的精准中文语境义，1句话), memoryTip (词根或学术直觉记忆法，1句话)。",
        },
        {
          role: "user",
          content: `单词：${word}\n所在原句：${sentence}`,
        },
      ],
      { jsonMode: true, temperature: 0.2 },
    );
    const parsed = parseJsonFromLLM<Partial<WordEntry>>(raw);
    return {
      word: parsed.word || word,
      phonetic: parsed.phonetic || "",
      partOfSpeech: parsed.partOfSpeech || "n./v.",
      commonMeanings: Array.isArray(parsed.commonMeanings) && parsed.commonMeanings.length > 0
        ? parsed.commonMeanings
        : ["（暂无常见释义）"],
      contextMeaning: parsed.contextMeaning || "请结合上下文理解。",
      memoryTip: parsed.memoryTip || "结合所在学术句式记忆。",
    };
  }

  // Offline / Free Dictionary fallback
  const hit = ACADEMIC_GLOSSARY[lower];
  if (hit) {
    return {
      ...hit,
      contextMeaning: `在当前句中表示「${hit.commonMeanings[0]}」（配置 AI API Key 后可生成逐句语境精解）。`,
    };
  }

  // Try free dictionaryapi.dev gracefully
  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(lower)}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        phonetic?: string;
        meanings?: { partOfSpeech?: string; definitions?: { definition?: string }[] }[];
      }[];
      const first = json[0];
      const meaning = first?.meanings?.[0];
      const defs = (meaning?.definitions ?? [])
        .slice(0, 3)
        .map((d) => d.definition || "")
        .filter(Boolean);
      return {
        word: lower || word,
        phonetic: first?.phonetic || "",
        partOfSpeech: meaning?.partOfSpeech || "word",
        commonMeanings: defs.length > 0 ? defs : ["未查到离线释义"],
        contextMeaning: "已通过免费英文词典查询；点击右上角「AI 设置」配置 Key 可获得中文学术语境精解。",
        memoryTip: "点「存入生词本」即可加入 3D 闪卡复习队列。",
      };
    }
  } catch {
    // offline fallback
  }

  return {
    word,
    phonetic: "",
    partOfSpeech: "term",
    commonMeanings: ["离线内置词库暂未收录该词"],
    contextMeaning: "请在右上角「AI 设置」填入 DeepSeek / Gemini / OpenAI 或本地 Ollama 地址以解锁全量学术语境查词。",
    memoryTip: "配置好 AI 后，查过的词会自动缓存在本地 SQLite，重复点击零延迟。",
  };
}

export async function aiLookupTerm(
  term: string,
  sentence: string,
  paperTitle?: string,
): Promise<TermEntry> {
  const clean = term.trim().replace(/\s+/g, " ");
  const settings = loadSettings();

  if (hasConfiguredAI(settings)) {
    const raw = await callLLM(
      [
        {
          role: "system",
          content: `你是资深科研论文术语词典助手，擅长电子信息、人工智能、通信、隐私安全、数学与计算机等学科。
请针对用户选中的英文专业术语/短语/缩写，结合所在原句与论文标题，严格返回 JSON 对象，字段如下：
- term: 规范英文术语（若输入是缩写如 IB/DP/ELBO，请尽量展开为 "Full Name (ABBR)"）
- zhName: 中文标准学术译名（简洁准确，2-12字）
- domain: 所属学科或子领域标签（如 "信息论 / 表征学习"）
- definition: 一句话学术定义（严谨准确，30-70字）
- intuition: 大白话直觉或类比解释（帮研究者秒懂核心思想，30-70字）
- contextRole: 结合所给原句与论文主题，说明该术语在当前语境中的具体作用（1-2句话）
- formulaHint: 可选核心公式字符串（使用规范 $...$ LaTeX，若该术语无标志性公式则返回空字符串 ""）
- relatedTerms: 字符串数组，2-3个高度相关或常拿来对比的英文专业术语`,
        },
        {
          role: "user",
          content: `术语：${clean}${paperTitle ? `\n论文：《${paperTitle}》` : ""}${sentence ? `\n所在原句：${sentence}` : ""}`,
        },
      ],
      { jsonMode: true, temperature: 0.2 },
    );
    const parsed = parseJsonFromLLM<Partial<TermEntry>>(raw);
    return {
      term: parsed.term?.trim() || clean,
      zhName: parsed.zhName?.trim() || "专业术语",
      domain: parsed.domain?.trim() || "学术术语",
      definition: parsed.definition?.trim() || "暂无定义。",
      intuition: parsed.intuition?.trim() || "",
      contextRole: parsed.contextRole?.trim() || "请结合所在段落上下文理解其作用。",
      formulaHint: parsed.formulaHint?.trim() || undefined,
      relatedTerms: Array.isArray(parsed.relatedTerms)
        ? parsed.relatedTerms.map((x) => String(x).trim()).filter(Boolean).slice(0, 4)
        : [],
    };
  }

  return {
    term: clean,
    zhName: "离线模式未收录",
    domain: "未配置 AI",
    definition: "请在右上角「AI 设置」配置模型接口以查询任意学科专业术语。",
    intuition: "配置后将自动生成中英定义、直觉类比、核心公式与本文语境作用，并永久缓存到本地 SQLite。",
    contextRole: "请在右上角「AI 设置」填入 DeepSeek / Gemini / OpenAI 或本地 Ollama 地址。",
    relatedTerms: [],
  };
}

export async function aiExplainSentence(
  sentence: string,
  pageContext: string,
  paperTitle: string,
): Promise<SentenceExplanation> {
  const settings = loadSettings();

  if (!hasConfiguredAI(settings)) {
    // Graceful local heuristic breakdown so UI never crashes without a key
    const clauses = sentence
      .split(/([,;:]|\b(?:which|that|where|while|although|because|whereas|thereby|however)\b)/i)
      .map((s) => s.trim())
      .filter(Boolean);
    const parts: { text: string; role: string }[] = [];
    for (let i = 0; i < Math.min(clauses.length, 6); i++) {
      parts.push({
        text: clauses[i]!,
        role: i === 0 ? "主干/起始分句" : "修饰/从句切片",
      });
    }
    const foundTerms = Object.keys(ACADEMIC_GLOSSARY)
      .filter((k) => new RegExp(`\\b${k}\\b`, "i").test(sentence))
      .slice(0, 5)
      .map((k) => ({
        term: ACADEMIC_GLOSSARY[k]!.word,
        meaning: ACADEMIC_GLOSSARY[k]!.commonMeanings.join("；"),
      }));
    return {
      translation: "【离线预览模式】点击右上角「AI 设置」配置 API Key（如 DeepSeek / Gemini / 本地 Ollama）即可解锁深度逐句翻译与物理直觉拆解。",
      plainExplanation:
        "当前处于离线模式，已为你自动切分长难句主干并匹配内置通信/隐私术语表。配置模型后，每次句解都会永久缓存到本地 SQLite 数据库。",
      structure: {
        summary: `全句共 ${sentence.split(/\s+/).length} 词，已按标点与关联词切分为 ${parts.length} 个意群。`,
        parts,
      },
      terms: foundTerms,
      intuitionTip: "提示：若开启「防剧透陪练模式」，AI 将只讲本句的物理/工程直觉，绝不提前剧透后文方法。",
    };
  }

  const sparringInstruction = settings.sparringMode
    ? "【防剧透陪练原则】只针对这一句本身讲清物理/工程直觉、数学符号含义和通信/图像类比，绝不提前剧透后文尚未读到的算法或实验结论！并在 intuitionTip 中给出一句引导读者自检的短问题。"
    : "【标准精读原则】准确翻译并拆解语法结构与专业术语，让零基础研一/大四学生一眼看懂。";

  const raw = await callLLM(
    [
      {
        role: "system",
        content: `你是资深电子信息/通信与 AI 学术论文阅读教练。${sparringInstruction}
请严格返回 JSON 对象，包含字段：
- translation: 准确流畅的中文翻译
- plainExplanation: 剥离黑话后的大白话直觉与类比（2-4句）
- structure: { summary: 一句话概括句型结构, parts: [{ text: 原句片段, role: 语法成分/逻辑角色 }] }
- terms: [{ term: 专业术语或数学符号, meaning: 物理或工程含义 }]
- intuitionTip: 一句话自检小问题或避坑提醒`,
      },
      {
        role: "user",
        content: `论文标题：《${paperTitle}》\n当前页上下文参考（仅供消歧，勿剧透）：\n${pageContext.slice(0, 1200)}\n\n需要解析的原句：\n${sentence}`,
      },
    ],
    { jsonMode: true, temperature: 0.25 },
  );

  const parsed = parseJsonFromLLM<Partial<SentenceExplanation>>(raw);
  return {
    translation: parsed.translation || "",
    plainExplanation: parsed.plainExplanation || "",
    structure: {
      summary: parsed.structure?.summary || "",
      parts: Array.isArray(parsed.structure?.parts) ? parsed.structure!.parts : [],
    },
    terms: Array.isArray(parsed.terms) ? parsed.terms : [],
    intuitionTip: parsed.intuitionTip,
  };
}

export async function aiAskPaperQuestion(args: {
  paperTitle: string;
  pageNumber: number;
  pageText: string;
  selectedSentence?: string | null;
  question: string;
  history: { question: string; answer: string }[];
  mode: "sparring" | "feynman" | "reviewer" | "standard";
}): Promise<string> {
  const settings = loadSettings();
  if (!hasConfiguredAI(settings)) {
    return "【尚未配置 AI 接口】\n\n请点击顶部「AI 设置」填入你的 DeepSeek / Gemini / OpenAI Key，或直接连接本地 Ollama (`http://127.0.0.1:11434/v1`)。\n\n配置完成后，你可以在这里随时进行：\n- **定点破卡**：只讲当前段落/公式的物理直觉，不剧透后文\n- **费曼检验**：把你的理解发给我，逐点核对并追问盲区\n- **审稿人挑刺**：用 IEEE 审稿人视角拷打你的毕设思路";
  }

  const modePrompt: Record<typeof args.mode, string> = {
    sparring:
      "你是防剧透学术陪练。只围绕当前页与用户选中的句子/公式，用大白话+通信/图像处理类比讲清直觉与符号物理意义。绝不替用户总结整篇论文，绝不剧透未读章节。数学公式请用 $...$ 或 $$...$$ 标准 LaTeX 输出。",
    feynman:
      "你是费曼学习法检验官。用户正在用自己的话复述论文理解。请严格按三部分反馈：【抓准了什么】、【模糊/跳步处】、【1-2个精准追问】，不要直接甩标准答案，逼出用户自己的思考。",
    reviewer:
      "你是严厉但有建设性的 IEEE Transactions 审稿人与博导。针对用户的思路/实验设想，聚焦 2-3 个最致命的问题进行拷打（威胁模型假设、隐私-效用权衡、计算复杂度、基线公平性），只指漏洞不代写方案。",
    standard:
      "你是严谨的科研论文助手，基于当前页上下文精准、简洁地回答用户问题，公式用标准 LaTeX ($...$ / $$...$$) 表达。",
  };

  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: modePrompt[args.mode] },
    {
      role: "user",
      content: `论文：《${args.paperTitle}》 第 ${args.pageNumber} 页\n当前页原文摘录：\n${args.pageText.slice(0, 2200)}${args.selectedSentence ? `\n\n用户当前聚焦句子：\n${args.selectedSentence}` : ""}`,
    },
    { role: "assistant", content: "已定位当前页上下文，请提出你的问题或复述你的理解。" },
  ];

  for (const h of args.history.slice(-4)) {
    messages.push({ role: "user", content: h.question });
    messages.push({ role: "assistant", content: h.answer });
  }
  messages.push({ role: "user", content: args.question });

  return callLLM(messages, { temperature: 0.35 });
}

export async function aiGenerateOverview(paperTitle: string, sampleText: string): Promise<PaperOverview> {
  const settings = loadSettings();
  if (!hasConfiguredAI(settings)) {
    throw new Error("请先在右上角「AI 设置」中配置 API Key 或本地 Ollama。");
  }
  const raw = await callLLM(
    [
      {
        role: "system",
        content:
          "请为论文生成极简骨架导读（JSON 格式）：problem (核心痛点), method (核心方法路线), contributions (3-4条贡献数组), experimentFindings (核心实验发现), watchPoints (2-3条新手精读时重点观察的图表或假设)。",
      },
      {
        role: "user",
        content: `论文标题：《${paperTitle}》\n首尾及关键页摘录：\n${sampleText.slice(0, 6000)}`,
      },
    ],
    { jsonMode: true, temperature: 0.25 },
  );
  const p = parseJsonFromLLM<Partial<PaperOverview>>(raw);
  return {
    problem: p.problem || "",
    method: p.method || "",
    contributions: Array.isArray(p.contributions) ? p.contributions : [],
    experimentFindings: p.experimentFindings || "",
    watchPoints: Array.isArray(p.watchPoints) ? p.watchPoints : [],
  };
}

export async function aiGenerateGuideChunk(
  paperTitle: string,
  paras: { idx: number; page: number; text: string }[],
): Promise<GuideSection[]> {
  const settings = loadSettings();
  if (!hasConfiguredAI(settings)) {
    throw new Error("NO_API_KEY");
  }
  const numbered = paras.map((p) => `[P${p.idx} | 第${p.page + 1}页] ${p.text}`).join("\n\n");
  const raw = await callLLM(
    [
      {
        role: "system",
        content: `你是三遍阅读法（Keshav Three-Pass）科研伴读教练。请将给定的连续段落组织成 JSON：{ "sections": [{ "title": "小节名", "priority": "第一遍必读 · 2分钟 / 第二遍抓核心 / 第三遍精读", "blocks": [{ "from": 起始P编号, "to": 结束P编号, "pass": 1或2或3, "keySentences": ["原文中逐字出现的关键句片段"], "keyNumbers": ["原文中出现的关键数值"], "plain": "大白话直觉解读", "howToRead": "这段该怎么读/看什么", "pitfall": "新手常见误区或挑刺点", "formula": null 或 { "latex": "规范LaTeX字符串", "note": "公式物理意义", "page": 页码整数 } }] }] }。必须严格覆盖所有段落编号。`,
      },
      {
        role: "user",
        content: `论文：《${paperTitle}》\n段落片段：\n${numbered}`,
      },
    ],
    { jsonMode: true, temperature: 0.25 },
  );

  interface RawChunk {
    sections?: {
      title?: string;
      priority?: string;
      blocks?: {
        from?: number;
        to?: number;
        pass?: 1 | 2 | 3;
        keySentences?: string[];
        keyNumbers?: string[];
        plain?: string;
        howToRead?: string;
        pitfall?: string;
        formula?: GuideFormula | null;
      }[];
    }[];
  }
  const parsed = parseJsonFromLLM<RawChunk>(raw);
  const byIdx = new Map(paras.map((p) => [p.idx, p]));

  return (parsed.sections ?? []).map((sec) => ({
    title: sec.title || "阅读片段",
    priority: sec.priority || "按需阅读",
    blocks: (sec.blocks ?? []).map((b) => {
      const from = b.from ?? paras[0]!.idx;
      const to = b.to ?? from;
      const joined: string[] = [];
      let firstPage = paras[0]!.page + 1;
      for (let i = from; i <= to; i++) {
        const hit = byIdx.get(i);
        if (hit) {
          if (joined.length === 0) firstPage = hit.page + 1;
          joined.push(hit.text);
        }
      }
      const original = joined.join(" ") || paras[0]!.text;
      return {
        original,
        keySentences: (b.keySentences ?? []).filter((s) => s && original.includes(s)),
        keyNumbers: (b.keyNumbers ?? []).filter((n) => n && original.includes(n)),
        plain: b.plain || "",
        howToRead: b.howToRead || "",
        pitfall: b.pitfall || "",
        pass: b.pass === 1 || b.pass === 2 || b.pass === 3 ? b.pass : 2,
        formula: b.formula
          ? {
              latex: b.formula.latex ?? null,
              note: b.formula.note || "",
              page: b.formula.page ?? firstPage,
            }
          : null,
      };
    }),
  }));
}
