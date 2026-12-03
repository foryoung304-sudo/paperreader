export interface PaperReference {
  num: number;
  raw: string;
  authors: string;
  title: string;
  venueYear: string;
  page: number; // 0-indexed
}

export interface PaperFigureItem {
  id: string;
  kind: "figure" | "table";
  label: string;
  caption: string;
  page: number; // 0-indexed
}

/**
 * Parse citation numbers from a clicked token or surrounding snippet,
 * e.g. "[23]", "[12, 15]", "[12-14]", "[12–14]", "23]".
 */
export function parseCitationNumbers(token: string, sentence?: string): number[] {
  const clean = token.trim();
  const extractFromBracket = (chunk: string): number[] => {
    const out: number[] = [];
    const inner = chunk.replace(/^\[|\]$/g, "");
    for (const part of inner.split(/[,;]+/)) {
      const p = part.trim();
      const range = p.match(/^(\d{1,4})\s*[-–—]\s*(\d{1,4})$/);
      if (range) {
        const a = Number(range[1]);
        const b = Number(range[2]);
        if (a > 0 && b >= a && b - a <= 12) {
          for (let n = a; n <= b; n++) out.push(n);
        }
        continue;
      }
      const single = p.match(/^(\d{1,4})$/);
      if (single) {
        const n = Number(single[1]);
        if (n > 0 && n <= 2000) out.push(n);
      }
    }
    return out;
  };

  // Direct bracketed token like "[23]" or "[12,15]" or "[12-14]"
  if (/^\[[\d,\s;–—-]+\][.,;:)]*$/.test(clean)) {
    const nums = extractFromBracket(clean.replace(/[.,;:)]+$/, ""));
    if (nums.length > 0) return Array.from(new Set(nums));
  }

  // Partial bracket token like "[12," or "23]" or "15," inside a multi-citation group
  const numMatch = clean.match(/^\[?(\d{1,4})[,;\]]?[.,;:)]*$/);
  if (numMatch && (clean.includes("[") || clean.includes("]"))) {
    const targetNum = Number(numMatch[1]);
    if (sentence) {
      // Find the enclosing [...] in sentence containing this number
      const brackets = sentence.match(/\[[\d,\s;–—-]+\]/g) ?? [];
      for (const br of brackets) {
        const nums = extractFromBracket(br);
        if (nums.includes(targetNum)) return Array.from(new Set(nums));
      }
    }
    if (targetNum > 0 && targetNum <= 2000) return [targetNum];
  }

  return [];
}

function parseReferenceFields(num: number, raw: string, page: number): PaperReference {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  // Extract year (prefer 1980..2035)
  const yearMatches = cleaned.match(/\b(19[89]\d|20[0-3]\d)\b/g);
  const year = yearMatches ? yearMatches[yearMatches.length - 1]! : "";

  let authors = "";
  let title = "";
  let venueYear = year;

  // Pattern 1: IEEE quoted title: Authors, "Title," Venue, Year.
  const quoted = cleaned.match(/^(.+?)[,.]?\s*[“"]([^”"]{8,260})[”"][,.]?\s*(.*)$/);
  if (quoted) {
    authors = quoted[1]!.replace(/,\s*$/, "").trim();
    title = quoted[2]!.replace(/[,.]\s*$/, "").trim();
    venueYear = quoted[3]!.trim() || year;
  } else {
    // Pattern 2: Period-separated (ACM / Springer / arXiv): Authors. Title. Venue, Year.
    // Split on ". " where next char is uppercase, ignoring initials like "A. B."
    const parts = cleaned.split(/(?<![A-Z])\.\s+(?=[A-Z0-9“"])/);
    if (parts.length >= 2) {
      authors = parts[0]!.trim();
      title = parts[1]!.replace(/^[“"]|[”"]$/g, "").trim();
      venueYear = parts.slice(2).join(". ").trim() || year;
    } else {
      title = cleaned;
    }
  }

  return {
    num,
    raw: cleaned,
    authors: authors.slice(0, 140),
    title: title || cleaned.slice(0, 160),
    venueYear: venueYear.slice(0, 120),
    page,
  };
}

/**
 * Extract numbered references from the paper's References / Bibliography section.
 * Works locally in milliseconds without any LLM call.
 */
export function extractReferences(pages: string[][][]): PaperReference[] {
  if (pages.length === 0) return [];

  // 1. Locate the start page of References / Bibliography
  let refStartPage = -1;
  for (let p = Math.floor(pages.length * 0.35); p < pages.length; p++) {
    for (const para of pages[p] ?? []) {
      const text = para.join(" ").trim();
      if (/^(?:[IVXLC\d.]+\s+)?(?:REFERENCES|References|BIBLIOGRAPHY|Bibliography)\b/.test(text) && text.length < 48) {
        refStartPage = p;
        break;
      }
    }
    if (refStartPage >= 0) break;
  }

  // Fallback: detect first page in second half with "[1]" at start of a line/paragraph
  if (refStartPage < 0) {
    for (let p = Math.floor(pages.length * 0.45); p < pages.length; p++) {
      const joined = (pages[p] ?? []).map((para) => para.join(" ")).join("\n");
      if (/(?:^|\n)\s*\[1\]\s+[A-Z]/.test(joined) && /\[2\]\s+[A-Z]/.test(joined)) {
        refStartPage = p;
        break;
      }
    }
  }

  if (refStartPage < 0) return [];

  // 2. Collect text chunks with their source page from refStartPage onward
  const entries = new Map<number, { text: string; page: number }>();
  let currentNum: number | null = null;
  let currentText = "";
  let currentPage = refStartPage;

  const flush = () => {
    if (currentNum !== null && currentText.trim().length > 8) {
      if (!entries.has(currentNum)) {
        entries.set(currentNum, { text: currentText.trim(), page: currentPage });
      }
    }
    currentNum = null;
    currentText = "";
  };

  for (let p = refStartPage; p < pages.length; p++) {
    const paras = pages[p] ?? [];
    for (const para of paras) {
      const line = para.join(" ").replace(/\s+/g, " ").trim();
      if (!line) continue;
      if (/^(?:[IVXLC\d.]+\s+)?(?:REFERENCES|References|BIBLIOGRAPHY|Bibliography)\b/i.test(line) && line.length < 40) {
        continue;
      }
      // Split paragraphs that contain multiple inline "[N] " entries
      const segments = line.split(/(?=\[\d{1,4}\]\s+)/);
      for (const seg of segments) {
        const s = seg.trim();
        if (!s) continue;
        const mBracket = s.match(/^\[(\d{1,4})\]\s+(.+)$/);
        if (mBracket) {
          const n = Number(mBracket[1]);
          if (n > 0 && n <= 2000) {
            flush();
            currentNum = n;
            currentText = mBracket[2]!;
            currentPage = p;
            continue;
          }
        }
        // Also support "1. Author..." when no bracket style found yet
        const mDot = s.match(/^(\d{1,4})\.\s+([A-Z].{12,})$/);
        if (mDot && entries.size === 0 && currentNum === null) {
          const n = Number(mDot[1]);
          if (n === 1) {
            currentNum = n;
            currentText = mDot[2]!;
            currentPage = p;
            continue;
          }
        } else if (mDot && currentNum !== null) {
          const n = Number(mDot[1]);
          if (n === currentNum + 1) {
            flush();
            currentNum = n;
            currentText = mDot[2]!;
            currentPage = p;
            continue;
          }
        }
        // Continuation of current reference entry
        if (currentNum !== null && currentText.length < 900) {
          currentText += " " + s;
        }
      }
    }
  }
  flush();

  return Array.from(entries.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([num, info]) => parseReferenceFields(num, info.text, info.page));
}

/**
 * Lightweight Figure & Table caption index (no image cropping — lists label + caption + page).
 */
export function extractFigures(pages: string[][][]): PaperFigureItem[] {
  const results: PaperFigureItem[] = [];
  const seen = new Set<string>();

  for (let p = 0; p < pages.length; p++) {
    for (const para of pages[p] ?? []) {
      const full = para.join(" ").replace(/\s+/g, " ").trim();
      if (full.length < 10) continue;

      // Match caption at start of paragraph: "Fig. 1:", "Figure 2.", "TABLE I:", "Table 3 —"
      const m = full.match(
        /^(Fig\.|Figure|FIGURE|Table|TABLE)\s*(\d+(?:\.\d+)?|[IVXLC]{1,5})\s*(?:[:.\-–—]|(?=\s+[A-Z]))\s*(.+)$/,
      );
      if (!m) continue;

      const rawType = m[1]!.toLowerCase();
      const kind: "figure" | "table" = rawType.startsWith("tab") ? "table" : "figure";
      const numStr = m[2]!;
      const caption = m[3]!.trim();
      // Filter out false positives like short running text or sentence fragments starting with "Figure 1 shows..."
      if (caption.length < 6) continue;
      if (/^(?:shows|illustrates|presents|depicts|compares|summarizes|lists|is|are|was|were|can|also)\b/i.test(caption)) {
        continue;
      }

      const key = `${kind}:${numStr.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      results.push({
        id: `${key}-${p}`,
        kind,
        label: `${kind === "figure" ? "Fig." : "Table"} ${numStr}`,
        caption: caption.slice(0, 220),
        page: p,
      });
    }
  }

  return results;
}
