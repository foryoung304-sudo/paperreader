import type {
  AppSettings,
  BilingualBlock,
  GuideFormula,
  GuideSection,
  PaperOverview,
  SentenceExplanation,
  TermEntry,
  WordEntry,
} from "./api";
import type { SourceBlock } from "./bilingual";
import { isLocalAIConfigured, loadLocalSettings } from "./localStore";

const ACADEMIC_GLOSSARY: Record<string, Omit<WordEntry, "contextMeaning">> = {
  semantic: {
    word: "semantic",
    phonetic: "/sɪˈmæntɪk/",
    partOfSpeech: "adj.",
    commonMeanings: ["语义的", "含义相关的"],
    memoryTip: "词根 sema（意义），关注传输内容的意思而非比特本身。",
  },
  syntactic: {
    word: "syntactic",
    phonetic: "/sɪnˈtæktɪk/",
    partOfSpeech: "adj.",
    commonMeanings: ["句法的", "符号层的"],
    memoryTip: "香农三层通信第一层：只关注符号/比特传输准确度。",
  },
  pragmatic: {
    word: "pragmatic",
    phonetic: "/præɡˈmætɪk/",
    partOfSpeech: "adj.",
    commonMeanings: ["语用的", "面向任务效果的"],
    memoryTip: "香农第三层：关注接收信息是否有效支持目标任务完成。",
  },
  differential: {
    word: "differential",
    phonetic: "/ˌdɪfəˈrenʃl/",
    partOfSpeech: "adj. / n.",
    commonMeanings: ["差分的", "微分的"],
    memoryTip: "Differential Privacy (DP)：相邻数据集输出分布几乎不可区分。",
  },
  perturbation: {
    word: "perturbation",
    phonetic: "/ˌpɜːtɜːˈbeɪʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["扰动", "加噪干扰"],
    memoryTip: "向输入、特征或梯度注入可控噪声。",
  },
  adversarial: {
    word: "adversarial",
    phonetic: "/ˌædvɜːˈseəriəl/",
    partOfSpeech: "adj.",
    commonMeanings: ["对抗性的", "敌手的"],
    memoryTip: "源于 adversary（对手），用于对抗攻击或对抗训练。",
  },
  eavesdropper: {
    word: "eavesdropper",
    phonetic: "/ˈiːvzdrɒpə(r)/",
    partOfSpeech: "n.",
    commonMeanings: ["窃听者"],
    memoryTip: "物理层安全经典通信模型中的窃听节点 Eve。",
  },
  inversion: {
    word: "inversion",
    phonetic: "/ɪnˈvɜːʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["反演", "逆向重建"],
    memoryTip: "Model Inversion：从中间特征或梯度反向还原原始输入。",
  },
  inference: {
    word: "inference",
    phonetic: "/ˈɪnfərəns/",
    partOfSpeech: "n.",
    commonMeanings: ["推理", "推断"],
    memoryTip: "可指模型前向推理，也可指成员推理攻击。",
  },
  redundant: {
    word: "redundant",
    phonetic: "/rɪˈdʌndənt/",
    partOfSpeech: "adj.",
    commonMeanings: ["冗余的", "多余的"],
    memoryTip: "语义通信中常指与下游任务无关的多余信息。",
  },
  mitigate: {
    word: "mitigate",
    phonetic: "/ˈmɪtɪɡeɪt/",
    partOfSpeech: "v.",
    commonMeanings: ["缓解", "减轻"],
    memoryTip: "常见搭配：mitigate privacy leakage / mitigate noise。",
  },
  confidentiality: {
    word: "confidentiality",
    phonetic: "/ˌkɒnfɪˌdenʃiˈæləti/",
    partOfSpeech: "n.",
    commonMeanings: ["机密性", "保密性"],
    memoryTip: "信息安全 CIA 三要素之一。",
  },
  integrity: {
    word: "integrity",
    phonetic: "/ɪnˈteɡrəti/",
    partOfSpeech: "n.",
    commonMeanings: ["完整性", "未篡改性"],
    memoryTip: "确保数据或参数在传输中未被篡改。",
  },
  availability: {
    word: "availability",
    phonetic: "/əˌveɪləˈbɪləti/",
    partOfSpeech: "n.",
    commonMeanings: ["可用性"],
    memoryTip: "对抗干扰与阻塞，保证系统正常服务。",
  },
  fidelity: {
    word: "fidelity",
    phonetic: "/fɪˈdeləti/",
    partOfSpeech: "n.",
    commonMeanings: ["保真度"],
    memoryTip: "语义保真度 / 重建保真度，越高越接近原始信号。",
  },
  gradient: {
    word: "gradient",
    phonetic: "/ˈɡreɪdiənt/",
    partOfSpeech: "n.",
    commonMeanings: ["梯度"],
    memoryTip: "反向传播核心量；梯度共享可能引起梯度泄露。",
  },
  ablation: {
    word: "ablation",
    phonetic: "/æˈbleɪʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["消融实验"],
    memoryTip: "逐个移除模块以验证各部分贡献。",
  },
  heterogeneous: {
    word: "heterogeneous",
    phonetic: "/ˌhetərəˈdʒiːniəs/",
    partOfSpeech: "adj.",
    commonMeanings: ["异构的", "非均匀的"],
    memoryTip: "设备算力或数据分布（Non-IID）不一致。",
  },
  robustness: {
    word: "robustness",
    phonetic: "/rəʊˈbʌstnəs/",
    partOfSpeech: "n.",
    commonMeanings: ["鲁棒性", "抗干扰性"],
    memoryTip: "面对低 SNR、衰落或扰动时保持性能的能力。",
  },
  pruning: {
    word: "pruning",
    phonetic: "/ˈpruːnɪŋ/",
    partOfSpeech: "n.",
    commonMeanings: ["剪枝"],
    memoryTip: "裁掉冗余参数或通道以降低开销。",
  },
  quantization: {
    word: "quantization",
    phonetic: "/ˌkwɒntaɪˈzeɪʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["量化"],
    memoryTip: "降低数值位宽以压缩带宽或模型体积。",
  },
  distillation: {
    word: "distillation",
    phonetic: "/ˌdɪstɪˈleɪʃn/",
    partOfSpeech: "n.",
    commonMeanings: ["蒸馏"],
    memoryTip: "将大模型知识迁移到轻量化小模型。",
  },
  homomorphic: {
    word: "homomorphic",
    phonetic: "/ˌhɒməˈmɔːfɪk/",
    partOfSpeech: "adj.",
    commonMeanings: ["同态的"],
    memoryTip: "同态加密支持直接在密文上运算。",
  },
  jamming: {
    word: "jamming",
    phonetic: "/ˈdʒæmɪŋ/",
    partOfSpeech: "n.",
    commonMeanings: ["干扰", "阻塞"],
    memoryTip: "无线信道恶意压制干扰。",
  },
  shapley: {
    word: "Shapley",
    phonetic: "/ˈʃæpli/",
    partOfSpeech: "n.",
    commonMeanings: ["沙普利值"],
    memoryTip: "博弈论边际贡献度量，常用于特征重要性归因。",
  },
};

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

export async function callClientLLM(
  messages: { role: "system" | "user" | "assistant"; content: string }[],
  opts?: { jsonMode?: boolean; temperature?: number; settingsOverride?: AppSettings },
): Promise<string> {
  const s = opts?.settingsOverride ?? loadLocalSettings();
  if (!isLocalAIConfigured(s)) {
    throw new Error("未配置 API Key");
  }

  const baseUrl = s.baseUrl.replace(/\/+$/, "");
  const isLocalEndpoint =
    baseUrl.includes("127.0.0.1") || baseUrl.includes("localhost");

  const payload = {
    baseUrl,
    apiKey: s.apiKey.trim(),
    model: s.model,
    messages,
    temperature: opts?.temperature ?? 0.3,
    jsonMode: Boolean(opts?.jsonMode),
  };

  // 1. Prefer same-origin stateless serverless proxy (/api/llm) on Vercel / Cloudflare Pages
  //    to bypass browser CORS cleanly without storing keys on any server.
  if (!isLocalEndpoint) {
    try {
      const proxyRes = await fetch("/api/llm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (proxyRes.status !== 404 && proxyRes.status !== 405) {
        if (!proxyRes.ok) {
          const err = (await proxyRes.json().catch(() => ({ error: `HTTP ${proxyRes.status}` }))) as {
            error?: string;
          };
          throw new Error(err.error || `HTTP ${proxyRes.status}`);
        }
        const data = (await proxyRes.json()) as { content?: string };
        if (!data.content) throw new Error("模型返回空内容");
        return data.content;
      }
    } catch (e) {
      // Only fall back to direct fetch when /api/llm route is absent; rethrow real upstream errors
      if (e instanceof Error && !/404|405|Failed to fetch/i.test(e.message)) {
        throw e;
      }
    }
  }

  // 2. Fallback: direct browser request (works for CORS-enabled APIs like DeepSeek / SiliconFlow / Gemini / local Ollama)
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (s.apiKey.trim()) headers.Authorization = `Bearer ${s.apiKey.trim()}`;
  const body: Record<string, unknown> = {
    model: s.model,
    messages,
    temperature: opts?.temperature ?? 0.3,
  };
  if (opts?.jsonMode) body.response_format = { type: "json_object" };

  let res: Response;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(
      isLocalEndpoint
        ? `无法连接本地地址 (${baseUrl})：公网页面无法访问未开启的本机 Ollama，请切换云端 API（如 DeepSeek / 硅基流动 / Gemini）。`
        : "请求失败（网络不通或目标接口未开启浏览器跨域）。建议使用 DeepSeek / 硅基流动 / Gemini 或通过 Vercel/Cloudflare 代理部署。",
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 180)}`);
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("模型返回空内容");
  return text;
}

export async function localLookupWord(word: string, sentence: string): Promise<WordEntry> {
  const lower = word.toLowerCase().replace(/[^a-z-]/g, "");
  const settings = loadLocalSettings();

  if (isLocalAIConfigured(settings)) {
    const raw = await callClientLLM(
      [
        {
          role: "system",
          content:
            "你是英文学术论文词典助手。严格返回 JSON 对象，字段：word (原型拼写), phonetic (IPA音标), partOfSpeech (词性), commonMeanings (2-4个常见中文释义数组), contextMeaning (结合原句的中文语境义，1句话), memoryTip (词根或专业说明，1句话)。",
        },
        { role: "user", content: `单词：${word}\n所在原句：${sentence}` },
      ],
      { jsonMode: true, temperature: 0.2 },
    );
    const parsed = parseJsonFromLLM<Partial<WordEntry>>(raw);
    return {
      word: parsed.word || word,
      phonetic: parsed.phonetic || "",
      partOfSpeech: parsed.partOfSpeech || "n./v.",
      commonMeanings:
        Array.isArray(parsed.commonMeanings) && parsed.commonMeanings.length > 0
          ? parsed.commonMeanings
          : ["暂无释义"],
      contextMeaning: parsed.contextMeaning || "请结合上下文理解。",
      memoryTip: parsed.memoryTip || "",
    };
  }

  const hit = ACADEMIC_GLOSSARY[lower];
  if (hit) {
    return {
      ...hit,
      contextMeaning: `语境参考：「${hit.commonMeanings[0]}」（配置 AI 接口后可获取逐句语境释义）。`,
    };
  }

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
        commonMeanings: defs.length > 0 ? defs : ["未查到释义"],
        contextMeaning: "免费英英词典结果；在「AI 设置」配置 Key 后可返回中文语境释义。",
        memoryTip: "",
      };
    }
  } catch {
    // ignore offline failure
  }

  return {
    word,
    phonetic: "",
    partOfSpeech: "term",
    commonMeanings: ["离线词库未收录"],
    contextMeaning: "在右上角「AI 设置」配置 API Key 即可查询完整中文释义。",
    memoryTip: "",
  };
}

const TERM_GLOSSARY: Record<string, Omit<TermEntry, "contextRole">> = {
  "differential privacy": {
    term: "Differential Privacy (DP)",
    zhName: "差分隐私",
    domain: "隐私保护 / 安全",
    definition: "通过向查询结果或梯度注入可控随机噪声，使任意单条样本的增删对输出分布的影响不超过预设隐私预算 ε。",
    intuition: "把每个人的真实数据藏进“适度雾气”里：宏观统计依然准确，但攻击者看不出某个人到底在不在数据集里。",
    formulaHint: "$\\Pr[\\mathcal{M}(D) \\in S] \\le e^{\\epsilon}\\Pr[\\mathcal{M}(D') \\in S] + \\delta$",
    relatedTerms: ["Privacy Budget", "Laplace Mechanism", "Membership Inference"],
  },
  "information bottleneck": {
    term: "Information Bottleneck (IB)",
    zhName: "信息瓶颈",
    domain: "信息论 / 表征学习",
    definition: "在压缩输入 X 得到紧凑表征 Z（最小化 I(X;Z)）的同时，最大化表征对目标任务 Y 的互信息 I(Z;Y)。",
    intuition: "像过安检只带必需品：扔掉与任务无关的冗余细节，只保留对预测最有用的语义精华。",
    formulaHint: "$\\min I(X;Z) - \\beta I(Z;Y)$",
    relatedTerms: ["Mutual Information", "Rate-Distortion", "Semantic Communication"],
  },
  "semantic communication": {
    term: "Semantic Communication",
    zhName: "语义通信",
    domain: "无线通信 / 6G",
    definition: "突破传统比特级精确传输范式，仅提取并传输与接收端任务直接相关的语义信息，大幅降低带宽开销。",
    intuition: "传“画的是什么意思”而不是逐像素无损传整张图，在低信噪比下也能保住任务效果。",
    relatedTerms: ["Information Bottleneck", "Joint Source-Channel Coding", "Task-Oriented Communication"],
  },
  "mutual information": {
    term: "Mutual Information (MI)",
    zhName: "互信息",
    domain: "信息论",
    definition: "度量两个随机变量之间共享信息量的非负指标，表示已知一个变量后另一个变量不确定性的减少量。",
    intuition: "两个变量之间的“默契度”：彼此完全独立时为 0，相关性越强互信息越大。",
    formulaHint: "$I(X;Y) = \\sum_{x,y} p(x,y)\\log\\frac{p(x,y)}{p(x)p(y)}$",
    relatedTerms: ["KL Divergence", "Shannon Entropy", "Information Bottleneck"],
  },
  "rate-distortion": {
    term: "Rate-Distortion Theory",
    zhName: "率失真理论",
    domain: "信息论 / 有损压缩",
    definition: "刻画在给定允许失真度 D 的前提下，信源编码所需的理论最小码率 R(D) 之间的权衡边界。",
    intuition: "压得越狠（码率越低）画质损失越大（失真越高），率失真函数给出了不可逾越的物理极限。",
    formulaHint: "$R(D) = \\min_{p(\\hat{x}|x):\\,\\mathbb{E}[d(X,\\hat{X})]\\le D} I(X;\\hat{X})$",
    relatedTerms: ["Information Bottleneck", "Mutual Information", "Channel Capacity"],
  },
  "model inversion": {
    term: "Model Inversion Attack",
    zhName: "模型反演攻击",
    domain: "AI 安全 / 隐私保护",
    definition: "攻击者利用模型输出、置信度或中间层特征反向重构出敏感训练输入数据的隐私攻击方式。",
    intuition: "只看模型输出的“影子”或中间特征，倒推出原始人脸或敏感图像长什么样。",
    relatedTerms: ["Membership Inference", "Gradient Leakage", "Differential Privacy"],
  },
  "membership inference": {
    term: "Membership Inference Attack (MIA)",
    zhName: "成员推理攻击",
    domain: "AI 安全 / 隐私保护",
    definition: "给定一条数据样本与目标模型的黑盒/白盒访问权限，判断该样本是否曾被用于训练该模型。",
    intuition: "因为模型对见过的训练样本通常更“自信”，攻击者据此猜出某人的数据是否参与了训练。",
    relatedTerms: ["Differential Privacy", "Model Inversion", "Overfitting"],
  },
  "kl divergence": {
    term: "Kullback-Leibler (KL) Divergence",
    zhName: "KL 散度 / 相对熵",
    domain: "信息论 / 概率统计",
    definition: "衡量用近似分布 Q 去拟合真实分布 P 时产生的额外信息损失，非负但不对称。",
    intuition: "两个概率分布之间的“方向性距离”，常用于 VAE 与知识蒸馏的分布对齐约束。",
    formulaHint: "$D_{\\mathrm{KL}}(P\\|Q) = \\sum_x P(x)\\log\\frac{P(x)}{Q(x)}$",
    relatedTerms: ["Cross-Entropy", "Mutual Information", "Variational Autoencoder"],
  },
};

export async function localLookupTerm(
  term: string,
  sentence: string,
  paperTitle?: string,
): Promise<TermEntry> {
  const clean = term.trim().replace(/\s+/g, " ");
  const settings = loadLocalSettings();

  if (isLocalAIConfigured(settings)) {
    const raw = await callClientLLM(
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

  const key = clean.toLowerCase();
  const exact = TERM_GLOSSARY[key];
  const fuzzy =
    exact ??
    Object.entries(TERM_GLOSSARY).find(([k, v]) => key.includes(k) || k.includes(key) || v.term.toLowerCase().includes(key))?.[1];

  if (fuzzy) {
    return {
      ...fuzzy,
      contextRole: sentence
        ? `当前处于离线模式，已匹配内置术语库；在右上角「AI 设置」配置 Key 后可结合本句生成论文语境精解。`
        : `内置科研术语参考；配置 AI Key 后支持任意学科术语与上下文精解。`,
    };
  }

  return {
    term: clean,
    zhName: "离线术语库未收录",
    domain: "未配置 AI",
    definition: "当前离线模式仅内置常见通信/信息论/隐私术语。",
    intuition: "配置 AI 接口后，可对任意多词专业术语、缩写和数学概念生成中英定义、直觉类比、公式与本文语境作用。",
    contextRole: "请在右上角「AI 设置」填入 DeepSeek / Gemini / OpenAI 或本地 Ollama Key 解锁全量术语查询。",
    relatedTerms: [],
  };
}

export async function localExplainSentence(
  sentence: string,
  pageContext: string,
  paperTitle: string,
): Promise<SentenceExplanation> {
  const settings = loadLocalSettings();

  if (!isLocalAIConfigured(settings)) {
    const clauses = sentence
      .split(/([,;:]|\b(?:which|that|where|while|although|because|whereas|thereby|however)\b)/i)
      .map((s) => s.trim())
      .filter(Boolean);
    const parts = clauses.slice(0, 6).map((text, i) => ({
      text,
      role: i === 0 ? "主句/起始部分" : "分句/修饰",
    }));
    const foundTerms = Object.keys(ACADEMIC_GLOSSARY)
      .filter((k) => new RegExp(`\\b${k}\\b`, "i").test(sentence))
      .slice(0, 5)
      .map((k) => ({
        term: ACADEMIC_GLOSSARY[k]!.word,
        meaning: ACADEMIC_GLOSSARY[k]!.commonMeanings.join("；"),
      }));
    return {
      translation: "未配置 AI 接口，当前仅显示本地句式切分与内置术语匹配。",
      plainExplanation: "点击右上角「AI 设置」填入 API Key（如 DeepSeek / 硅基流动 / Gemini）即可启用完整句解。",
      structure: {
        summary: `全句 ${sentence.split(/\s+/).length} 词，切分为 ${parts.length} 个片段。`,
        parts,
      },
      terms: foundTerms,
    };
  }

  const rule = settings.sparringMode
    ? "仅针对该句本身解释含义、物理/工程直觉与符号定义，不提前剧透后文内容；intuitionTip 给出一句自检思考问题。"
    : "准确翻译并拆解句子结构与专业术语。";

  const raw = await callClientLLM(
    [
      {
        role: "system",
        content: `你是学术论文阅读助手。${rule}
严格返回 JSON 对象：
- translation: 中文翻译
- plainExplanation: 简明直觉说明（2-4句）
- structure: { summary: 一句话概括结构, parts: [{ text: 原句片段, role: 成分 }] }
- terms: [{ term: 术语或符号, meaning: 含义 }]
- intuitionTip: 一句话思考题或注意点`,
      },
      {
        role: "user",
        content: `论文：《${paperTitle}》\n当前页上下文（仅消歧）：\n${pageContext.slice(0, 1200)}\n\n原句：\n${sentence}`,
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

export async function localAskPaperQuestion(args: {
  paperTitle: string;
  pageNumber: number;
  pageText: string;
  selectedSentence?: string | null;
  question: string;
  history: { question: string; answer: string }[];
  mode: "sparring" | "feynman" | "reviewer" | "standard";
}): Promise<string> {
  const settings = loadLocalSettings();
  if (!isLocalAIConfigured(settings)) {
    return "尚未配置 AI 接口。请点击顶部「AI 设置」填入 DeepSeek / 硅基流动 / Gemini 的 API Key。";
  }

  const modePrompt: Record<typeof args.mode, string> = {
    sparring:
      "只围绕当前页与选中句子解释直觉与符号物理意义，不总结全文、不剧透未读章节。公式用 $...$ 或 $$...$$ 输出。",
    feynman:
      "检验用户的复述理解。按【准确之处】、【遗漏/模糊处】、【1-2个追问】三部分反馈，不直接替用户重写总结。",
    reviewer:
      "以 IEEE 审稿人视角指出思路或方法中最关键的 2-3 个薄弱点（假设、权衡、复杂度、基线公平性），只指问题不代写方案。",
    standard:
      "基于当前页上下文简洁准确地回答问题，公式用标准 LaTeX ($...$ / $$...$$) 表示。",
  };

  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: modePrompt[args.mode] },
    {
      role: "user",
      content: `论文：《${args.paperTitle}》第 ${args.pageNumber} 页\n当前页原文：\n${args.pageText.slice(0, 2200)}${args.selectedSentence ? `\n\n聚焦句子：\n${args.selectedSentence}` : ""}`,
    },
    { role: "assistant", content: "已读取当前页上下文，请提问。" },
  ];

  for (const h of args.history.slice(-4)) {
    messages.push({ role: "user", content: h.question });
    messages.push({ role: "assistant", content: h.answer });
  }
  messages.push({ role: "user", content: args.question });

  return callClientLLM(messages, { temperature: 0.35 });
}

export async function localGenerateOverview(paperTitle: string, sampleText: string): Promise<PaperOverview> {
  const raw = await callClientLLM(
    [
      {
        role: "system",
        content:
          "生成论文导读 JSON：problem (研究问题), method (核心方法), contributions (3-4条贡献数组), experimentFindings (实验结论), watchPoints (2-3条阅读注意点)。",
      },
      { role: "user", content: `论文：《${paperTitle}》\n关键摘录：\n${sampleText.slice(0, 6000)}` },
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

export async function localGenerateGuideChunk(
  paperTitle: string,
  paras: { idx: number; page: number; text: string }[],
): Promise<GuideSection[]> {
  const numbered = paras.map((p) => `[P${p.idx} | 第${p.page + 1}页] ${p.text}`).join("\n\n");
  const raw = await callClientLLM(
    [
      {
        role: "system",
        content: `按三遍阅读法将段落整理为 JSON：{ "sections": [{ "title": "小节名", "priority": "第一遍 / 第二遍 / 第三遍", "blocks": [{ "from": 起始P编号, "to": 结束P编号, "pass": 1或2或3, "keySentences": ["原文关键句片段"], "keyNumbers": ["原文关键数值"], "plain": "中文说明", "howToRead": "阅读建议", "pitfall": "注意点", "formula": null 或 { "latex": "LaTeX字符串", "note": "说明", "page": 页码整数 } }] }] }。`,
      },
      { role: "user", content: `论文：《${paperTitle}》\n段落：\n${numbered}` },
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

function buildTranslationBatches(blocks: SourceBlock[], maxItems = 8, maxChars = 2800): SourceBlock[][] {
  const batches: SourceBlock[][] = [];
  let cur: SourceBlock[] = [];
  let chars = 0;
  for (const b of blocks) {
    const len = b.en.length;
    if (cur.length > 0 && (cur.length >= maxItems || chars + len > maxChars)) {
      batches.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(b);
    chars += len;
  }
  if (cur.length > 0) batches.push(cur);
  return batches;
}

export async function localTranslatePageBlocks(args: {
  paperTitle: string;
  pageNumber: number;
  blocks: SourceBlock[];
  onPartial?: (zhByIdx: Record<number, string>) => void;
}): Promise<BilingualBlock[]> {
  const settings = loadLocalSettings();
  if (!isLocalAIConfigured(settings)) {
    throw new Error("尚未配置 AI 接口。请点击顶部设置填入 API Key 后再进行对照翻译。");
  }
  if (args.blocks.length === 0) return [];

  const zhMap: Record<number, string> = {};
  const batches = buildTranslationBatches(args.blocks);

  for (const batch of batches) {
    const expectedKeys = batch.map((b) => `b${b.idx}`);
    const batchIdxSet = new Set(batch.map((b) => b.idx));
    const inputObj: Record<string, string> = {};
    for (const b of batch) {
      inputObj[`b${b.idx}`] = b.en;
    }

    const raw = await callClientLLM(
      [
        {
          role: "system",
          content: `你是学术论文原版排版中英翻译助手。用户会提供一个 JSON 对象，键名为 b0、b1...，值为对应位置的英文段落。
请返回**键名完全一致**的 JSON 对象，将每个键对应的英文忠实翻译为准确、流畅、克制的学术中文。
严禁规则：
1. 绝对不能合并相邻键的内容，绝对不能顺延错位，绝对不能遗漏或重复复制其他键的译文。每个键 bN 只翻译输入中 bN 自己的英文。
2. 保留所有引用编号（如 [12]、[5]–[8]）、图表编号（Fig. 1 -> 图 1，Table II -> 表 II）、章节编号（如 II. / A.）、列表符号（• 保留为 • ）、公式编号与数学变量符号（行内数学符号可用 $...$ 保持清晰，绝不篡改公式或数字）。
3. 准确翻译专业术语，必要时保留关键缩写（如 MM-IBAL、V2X、CAV、RSU、RGB、BEV），不添加额外解释、评论或总结。
4. 标题译为精炼中文标题并保留原序号；参考文献保留 [编号]、作者、会议/期刊与年份原貌，仅简洁译出题名。
5. 只输出一个合法 JSON 对象，例如：{ "${expectedKeys[0]}": "对应译文" }。`,
        },
        {
          role: "user",
          content: `论文：《${args.paperTitle}》第 ${args.pageNumber} 页\n请严格按键名一一对应翻译以下 JSON（共 ${batch.length} 个键：${expectedKeys.join(", ")}）：\n${JSON.stringify(inputObj, null, 2)}`,
        },
      ],
      { jsonMode: true, temperature: 0.15 },
    );

    const parsed = parseJsonFromLLM<Record<string, unknown>>(raw);

    // 1. Primary path: exact string keys "b0", "b1", ... (strictly scoped to this batch)
    let matched = 0;
    for (const b of batch) {
      const k = `b${b.idx}`;
      const val = parsed[k] ?? parsed[String(b.idx)];
      if (typeof val === "string" && val.trim().length > 0) {
        zhMap[b.idx] = val.trim();
        matched++;
      }
    }

    // 2. Defensive fallback if model wrapped in { items: [...] } or { translations: [...] }
    if (matched === 0 && Array.isArray(parsed.items)) {
      const items = parsed.items as { idx?: number; id?: string; zh?: string }[];
      for (const item of items) {
        const idx =
          typeof item.idx === "number"
            ? item.idx
            : typeof item.id === "string" && /^b?\d+$/.test(item.id)
              ? Number(item.id.replace(/^b/, ""))
              : -1;
        if (batchIdxSet.has(idx) && typeof item.zh === "string" && item.zh.trim()) {
          zhMap[idx] = item.zh.trim();
          matched++;
        }
      }
      if (matched === 0 && items.length === batch.length) {
        batch.forEach((b, pos) => {
          const z = items[pos]?.zh;
          if (typeof z === "string" && z.trim()) zhMap[b.idx] = z.trim();
        });
      }
    } else if (matched === 0 && Array.isArray(parsed.translations)) {
      const arr = parsed.translations as unknown[];
      batch.forEach((b, pos) => {
        const z = arr[pos];
        if (typeof z === "string" && z.trim()) zhMap[b.idx] = z.trim();
      });
    }

    args.onPartial?.({ ...zhMap });
  }

  // Duplicate-hallucination guard: if two blocks with very different English got identical Chinese,
  // re-translate the later duplicated block individually so shifted/repeated text never sticks.
  const seenZh = new Map<string, SourceBlock>();
  const suspicious: SourceBlock[] = [];
  for (const b of args.blocks) {
    const z = (zhMap[b.idx] ?? "").trim();
    if (z.length >= 18) {
      const prev = seenZh.get(z);
      if (prev && prev.en.toLowerCase() !== b.en.toLowerCase()) {
        suspicious.push(b);
      } else {
        seenZh.set(z, b);
      }
    }
  }
  for (const b of suspicious.slice(0, 4)) {
    try {
      const fixed = await localTranslateSingleBlock({
        paperTitle: args.paperTitle,
        pageNumber: args.pageNumber,
        block: b,
      });
      if (fixed.trim()) {
        zhMap[b.idx] = fixed.trim();
        args.onPartial?.({ ...zhMap });
      }
    } catch {
      // keep best-effort
    }
  }

  return args.blocks.map((b) => ({
    idx: b.idx,
    kind: b.kind,
    label: b.label,
    en: b.en,
    zh: zhMap[b.idx] ?? "",
  }));
}

export async function localTranslateSingleBlock(args: {
  paperTitle: string;
  pageNumber: number;
  block: SourceBlock;
}): Promise<string> {
  const settings = loadLocalSettings();
  if (!isLocalAIConfigured(settings)) {
    throw new Error("尚未配置 AI 接口。请点击顶部设置填入 API Key。");
  }
  const raw = await callClientLLM(
    [
      {
        role: "system",
        content:
          '将给定学术论文英文段落忠实翻译为准确流畅的学术中文。保留引用编号 [N]、图/表号、章节号、列表符号 • 与数学符号（可用 $...$），不添加解释。输出严格 JSON：{ "zh": "中文译文" }。',
      },
      {
        role: "user",
        content: `论文：《${args.paperTitle}》第 ${args.pageNumber} 页\n原文：\n${args.block.en}`,
      },
    ],
    { jsonMode: true, temperature: 0.15 },
  );
  const parsed = parseJsonFromLLM<{ zh?: string }>(raw);
  return (parsed.zh ?? "").trim();
}
