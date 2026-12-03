import { isHeadingParagraph } from "./readingInsights";

export type BilingualBlockKind =
  | "title"
  | "heading"
  | "abstract"
  | "caption"
  | "formula"
  | "reference"
  | "paragraph";

export interface SourceBlock {
  idx: number;
  kind: BilingualBlockKind;
  label?: string;
  en: string;
}

const CAPTION_RE =
  /^(?:Fig(?:ure)?\.?|TABLE|Table|Algorithm|Listing)\s*(?:[IVXLCDM]+|\d+)(?:\.[A-Za-z0-9]+)?(?:\s*[:.—–-]|\s+[A-Z])/;
const REFERENCE_RE = /^\[\d{1,4}\]\s+/;
const ABSTRACT_RE = /^(?:Abstract|ABSTRACT)\s*[—–:.-]?\s+/;
const KEYWORDS_RE = /^(?:Index Terms|Keywords|Key words)\s*[—–:.-]?\s+/i;
const SECTION_EXACT_RE =
  /^(?:Abstract|Introduction|Related Work|Background|Preliminaries|Method|Methodology|System Model|Problem Formulation|Threat Model|Experiments?|Evaluation|Results?|Discussion|Conclusions?|References|Acknowledgments?|Appendix)\b/i;

function isFormulaBlock(text: string): boolean {
  if (text.length > 260) return false;
  const hasEqNum = /\(\d{1,3}[a-z]?\)\s*$/.test(text);
  const mathOps = (text.match(/[=+−×÷≤≥∈∉∑∏∫∂∇≈≠^_\\{}<>|]/g) ?? []).length;
  const proseWords = (text.match(/\b[A-Za-z]{4,}\b/g) ?? []).length;
  if (hasEqNum && mathOps >= 1 && proseWords <= 8) return true;
  if (mathOps >= 3 && proseWords <= 5 && text.length <= 160) return true;
  return false;
}

/**
 * Deterministically segment a single PDF page (`string[][]`, paragraphs -> sentences)
 * into ordered, typed structural blocks.
 *
 * Keeping block order, kinds, and English text 100% deterministic in code ensures
 * LLM translation can never merge paragraphs, drop headings, or scramble layout.
 */
export function segmentPageBlocks(
  pageParas: string[][] | undefined,
  pageIdx: number,
  paperTitle?: string,
): SourceBlock[] {
  if (!pageParas || pageParas.length === 0) return [];

  const blocks: SourceBlock[] = [];
  const normTitle = (paperTitle ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  let seenAbstractOrBody = false;

  for (const para of pageParas) {
    const en = para
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!en) continue;

    let kind: BilingualBlockKind = "paragraph";
    let label: string | undefined;

    if (REFERENCE_RE.test(en)) {
      kind = "reference";
      seenAbstractOrBody = true;
    } else if (CAPTION_RE.test(en)) {
      kind = "caption";
      const m = en.match(/^(Fig(?:ure)?\.?\s*\d+[a-z]?|TABLE\s*[IVXLCDM\d]+|Table\s*[IVXLCDM\d]+|Algorithm\s*\d+)/i);
      label = m ? m[1] : undefined;
      seenAbstractOrBody = true;
    } else if (ABSTRACT_RE.test(en)) {
      kind = "abstract";
      label = "摘要";
      seenAbstractOrBody = true;
    } else if (KEYWORDS_RE.test(en)) {
      kind = "abstract";
      label = "关键词";
      seenAbstractOrBody = true;
    } else if (
      pageIdx === 0 &&
      !seenAbstractOrBody &&
      blocks.length <= 2 &&
      en.length >= 12 &&
      en.length <= 220 &&
      (blocks.length === 0 || (normTitle.length >= 10 && en.toLowerCase().replace(/[^a-z0-9]+/g, "").includes(normTitle.slice(0, 20))))
    ) {
      kind = "title";
      label = "标题";
    } else if (isHeadingParagraph(para) || (en.length <= 42 && SECTION_EXACT_RE.test(en) && !/[.!?]$/.test(en))) {
      kind = "heading";
      seenAbstractOrBody = true;
    } else if (isFormulaBlock(en)) {
      kind = "formula";
      seenAbstractOrBody = true;
    } else {
      kind = "paragraph";
      seenAbstractOrBody = true;
    }

    blocks.push({
      idx: blocks.length,
      kind,
      label,
      en,
    });
  }

  return blocks;
}

/** Fast fingerprint for cache invalidation if source blocks change. */
export function computeBlocksFingerprint(blocks: SourceBlock[]): string {
  const joined = blocks.map((b) => `${b.kind}:${b.en}`).join("\n");
  let h = 2166136261;
  for (let i = 0; i < joined.length; i++) {
    h ^= joined.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${blocks.length}_${(h >>> 0).toString(36)}`;
}
