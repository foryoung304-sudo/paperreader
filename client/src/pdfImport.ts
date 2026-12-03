// Client-side PDF text extraction for the import flow.
//
// Uses pdf.js (bundled; the worker code is bundled as a module and
// registered for pdf.js's main-thread mode, so no extra network fetch
// and no Worker construction is needed). The raw
// text items are rebuilt into readable order:
//   - control characters left behind by unmapped glyphs (the epsilon /
//     tilde slots in IEEE fonts) are stripped, never rendered as boxes;
//   - drop caps (a single letter ~3x body height) are re-attached to the
//     word they open instead of landing mid-sentence;
//   - on page 1, everything above the abstract (journal head, title,
//     authors) is single-column front matter and is ordered purely by
//     height, so centered author lines are never split at the gutter;
//   - the page's column gutter is found by scanning for the vertical
//     line near the middle that the fewest text items cross; items are
//     grouped into lines per column (items crossing the gutter are
//     full-width lines) and reading order walks top to bottom, flushing
//     the left column then the right column whenever a full-width line
//     appears;
//   - a smaller-font block sitting at the bottom of a column behind a
//     wide gap is the first-page footnote block (manuscript history,
//     affiliations, funding): it is moved to the end of the page so it
//     cannot wedge itself into the middle of the abstract or intro;
//   - running heads that repeat at the top/bottom of many pages (the
//     "MIN et al.: ..." lines, per-page acceptance notices, page
//     numbers) are removed in a cross-page pass;
//   - lines are joined into paragraphs (hyphenation repaired, paragraph
//     break on a column switch, a large vertical gap, or a heading) and
//     headings — roman-numeral sections, lettered subsections, all-caps
//     titles — are kept as their own paragraphs;
//   - paragraphs are split into sentences with abbreviation guards.
// The result is pages -> paragraphs -> sentences, which is what the
// reader renders as tappable text. Figures, tables and formulas do not
// survive text extraction; the import UI says so.

import { getDocument } from "pdfjs-dist";
// The pdf.js worker is bundled as a real module and registered on
// globalThis (see ensureWorker below) instead of being started as a
// blob-URL module Worker. Desktop browsers refuse module Workers built
// from blob: URLs inside the shell's sandboxed iframe (opaque origin),
// and pdf.js's fallback — dynamically importing that same blob URL for
// its main-thread "fake worker" — is refused too, so every import on
// desktop died before page 1 while the identical file imported fine in
// the tablet webview. With the handler registered up front, pdf.js
// takes its supported main-thread path and no Worker or blob URL is
// ever constructed. Parsing a large file then blocks the UI thread
// briefly (a 160-page survey extracts in a few seconds), which the
// import button's progress label already covers.
// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import { WorkerMessageHandler } from "pdfjs-dist/build/pdf.worker.min.mjs";

let workerReady = false;
export function ensureWorker() {
  if (workerReady) return;
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = {
    WorkerMessageHandler,
  };
  workerReady = true;
}

/**
 * True when base64-encoded bytes begin with the PDF signature
 * "%PDF-" (whose base64 prefix is the fixed string "JVBERi").
 * Phone file pickers frequently report a picked PDF's MIME type as
 * "" or application/octet-stream, so the file's own header — never
 * the OS-reported type — decides whether an upload is a PDF.
 */
export function isPdfBase64(dataBase64: string): boolean {
  return dataBase64.startsWith("JVBERi");
}

export interface RawItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL: boolean;
}

interface LineSeg {
  text: string;
  y: number;
  h: number;
  column: -1 | 0 | 1; // -1 = spans the full width
  group: number; // increments at every column flush; a group change breaks the paragraph
  items: RawItem[]; // the line's items, sorted left to right (overlay geometry)
  prefix: string; // a re-attached drop cap letter, glued to the first word
  prefixItem: RawItem | null;
}

interface RawLine {
  y: number;
  items: RawItem[];
  prefix: string; // a re-attached drop cap letter, glued to the first word
  prefixItem: RawItem | null;
}

export interface ExtractedPaper {
  title: string;
  pageCount: number;
  pages: string[][][];
}

const HEADER_RE =
  /^(IEEE TRANSACTIONS|IEEE INTERNET OF THINGS|IEEE ACCESS|VOL\. \d)/;
const PAGENUM_RE = /^\d{3,5}$/;
const NOISE_RE =
  /Authorized licensed use limited to|Personal use is permitted|ieee\.org\/publications|© \d{4} IEEE|This article has been accepted for publication/;
// Characters pdf.js yields for glyphs the font does not map (epsilon,
// tilde and friends in IEEE body fonts land on C0 control codes).
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function itemX0(it: RawItem): number {
  return it.transform[4] ?? 0;
}
function itemX1(it: RawItem): number {
  return itemX0(it) + it.width;
}
function itemY(it: RawItem): number {
  return it.transform[5] ?? 0;
}

/** Tighten spaces around punctuation: "Min , Member" -> "Min, Member". */
function tighten(text: string): string {
  return text
    .replace(/\s+([,.;:%])(\s|$)/g, "$1$2")
    .replace(/\s+([)\]])/g, "$1")
    .replace(/([(\[])\s+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Find the x of the column gutter: the vertical line in the middle band
 * of the page crossed by the fewest items. Returns null for genuinely
 * single-column pages.
 */
function detectGutter(items: RawItem[], pageWidth: number): number | null {
  if (items.length < 12) return null;
  let bestX: number | null = null;
  let bestCross = Infinity;
  for (let x = pageWidth * 0.35; x <= pageWidth * 0.65; x += 2) {
    let cross = 0;
    for (const it of items) {
      if (itemX0(it) < x - 2 && itemX1(it) > x + 2) cross++;
    }
    if (cross < bestCross) {
      bestCross = cross;
      bestX = x;
    }
  }
  // If more than ~15% of items cross even the best line, the page is not
  // really two-column.
  if (bestX == null || bestCross > items.length * 0.15) return null;
  return bestX;
}

/** The most common item height on the page — the body font size. */
function bodyHeight(items: RawItem[]): number {
  const counts = new Map<number, number>();
  for (const it of items) {
    const h = Math.round((it.height || 0) * 2) / 2;
    if (h > 0) counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  let best = 10;
  let bestCount = 0;
  for (const [h, c] of counts) {
    if (c > bestCount) {
      best = h;
      bestCount = c;
    }
  }
  return best;
}

function joinLineItems(its: RawItem[]): string {
  let text = "";
  let prevEnd = -Infinity;
  let prevH = 10;
  for (const g of its) {
    if (text === "") {
      text = g.str;
    } else {
      // Fragments of one word (letterspaced headings, "k" + "-anonymity")
      // sit almost on top of each other; real word gaps are wider.
      const gap = itemX0(g) - prevEnd;
      text += (gap < prevH * 0.18 ? "" : " ") + g.str;
    }
    prevEnd = itemX1(g);
    prevH = g.height || prevH;
  }
  return tighten(text.replace(CONTROL_RE, ""));
}

function groupIntoLines(items: RawItem[]): RawLine[] {
  const sorted = [...items].sort((a, b) => {
    const dy = itemY(b) - itemY(a);
    if (Math.abs(dy) > 2) return dy;
    return itemX0(a) - itemX0(b);
  });
  const lines: RawLine[] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - itemY(item)) <= 2.5) {
      last.items.push(item);
    } else {
      lines.push({ y: itemY(item), items: [item], prefix: "", prefixItem: null });
    }
  }
  return lines;
}

function buildLines(
  items: RawItem[],
  pageWidth: number,
  isFirstPage: boolean,
): LineSeg[] {
  const gutter = detectGutter(items, pageWidth);
  const bodyH = bodyHeight(items);
  const columnOf = (it: RawItem): -1 | 0 | 1 => {
    if (gutter == null) return -1;
    if (itemX0(it) < gutter - 2 && itemX1(it) > gutter + 2) return -1;
    return (itemX0(it) + itemX1(it)) / 2 < gutter ? 0 : 1;
  };

  // Drop caps: a lone capital letter at ~3x body height. Its baseline
  // sits on the second line of the paragraph it opens, so naive line
  // grouping drops it into the middle of the first sentence.
  const isDropCap = (it: RawItem) =>
    /^[A-Z]$/.test(it.str.trim()) && it.height >= bodyH * 1.5;
  const dropCaps = items.filter(isDropCap);
  const flow = items.filter((it) => !isDropCap(it));

  // Page-1 front matter: everything above the abstract line (journal
  // head, title, authors) is single-column even on two-column pages.
  // Exception: on some layouts the second column's body text already
  // starts beside the title block — a full-width line beginning right
  // at the right column's left edge is body text, not front matter,
  // while centered author-line fragments that spill past the gutter
  // (they start mid-column, short) still belong to the front block.
  let frontItems: RawItem[] = [];
  let rest = flow;
  if (isFirstPage) {
    const abstractItem = flow.find((it) => /^Abstract\b/.test(it.str.trim()));
    if (abstractItem) {
      const ay = itemY(abstractItem);
      const isColumnBody = (it: RawItem) =>
        gutter != null &&
        itemX0(it) >= gutter + 4 &&
        itemX0(it) <= gutter + 24 &&
        it.width > pageWidth * 0.3;
      const isFront = (it: RawItem) =>
        itemY(it) > ay + 2 && !isColumnBody(it);
      frontItems = flow.filter(isFront);
      rest = flow.filter((it) => !isFront(it));
    }
  }

  // Group the remaining items into lines per column, then re-attach
  // each drop cap to the first line above its baseline in its column.
  const byColumn = new Map<-1 | 0 | 1, RawLine[]>();
  const perItem = new Map<RawItem, -1 | 0 | 1>();
  for (const it of rest) perItem.set(it, columnOf(it));
  const colItems = new Map<-1 | 0 | 1, RawItem[]>();
  for (const it of rest) {
    const col = perItem.get(it) ?? -1;
    const list = colItems.get(col) ?? [];
    list.push(it);
    colItems.set(col, list);
  }
  for (const [col, list] of colItems) byColumn.set(col, groupIntoLines(list));
  for (const cap of dropCaps) {
    const list = byColumn.get(columnOf(cap));
    if (!list || list.length === 0) continue;
    // The cap opens the paragraph whose first line is the closest line
    // above the cap's baseline — not the column's top line.
    const above = list.filter((l) => l.y > itemY(cap) + 3);
    const target =
      above.length > 0
        ? above.reduce((a, b) => (b.y < a.y ? b : a))
        : list.reduce((a, b) =>
            Math.abs(b.y - itemY(cap)) < Math.abs(a.y - itemY(cap)) ? b : a,
          );
    if (target && !target.prefix) {
      target.prefix = cap.str.trim();
      target.prefixItem = cap;
    }
  }

  const mkSeg = (line: RawLine, column: -1 | 0 | 1): LineSeg | null => {
    const its = [...line.items].sort((a, b) => itemX0(a) - itemX0(b));
    const text = line.prefix + joinLineItems(its);
    if (!text) return null;
    const first = its[0];
    return {
      text,
      y: line.y,
      h: first?.height || 10,
      column,
      group: 0,
      items: its,
      prefix: line.prefix,
      prefixItem: line.prefixItem,
    };
  };
  const toSegs = (lines: RawLine[] | undefined, col: -1 | 0 | 1): LineSeg[] =>
    (lines ?? [])
      .map((l) => mkSeg(l, col))
      .filter((s): s is LineSeg => s != null)
      .sort((a, b) => b.y - a.y);

  const fullWidth = toSegs(byColumn.get(-1), -1);
  let left = toSegs(byColumn.get(0), 0);
  let right = toSegs(byColumn.get(1), 1);

  // First-page footnotes: a smaller-font suffix of a column, cut off
  // from the body by a wide gap, is the footnote block (manuscript
  // history / affiliations / funding). It belongs at the page end, not
  // wedged between the abstract and the introduction.
  const splitFootnote = (segs: LineSeg[]): [LineSeg[], LineSeg[]] => {
    if (segs.length < 2) return [segs, []];
    // The footnote block is set in one smaller font: walk up from the
    // column bottom while lines share the bottom line's height. (The
    // abstract is also smaller than the body font, so "smaller than
    // body" alone would overshoot into it.)
    const footH = segs[segs.length - 1]?.h ?? 0;
    if (footH >= bodyH - 0.25) return [segs, []];
    let i = segs.length;
    while (i > 1 && Math.abs((segs[i - 1]?.h ?? 99) - footH) < 0.3) i--;
    if (i === segs.length) return [segs, []];
    const above = segs[i - 1];
    const firstFoot = segs[i];
    if (!above || !firstFoot) return [segs, []];
    if (above.y - firstFoot.y <= bodyH * 1.35) return [segs, []];
    return [segs.slice(0, i), segs.slice(i)];
  };
  const [leftMain, leftFoot] = splitFootnote(left);
  const [rightMain, rightFoot] = splitFootnote(right);
  left = leftMain;
  right = rightMain;

  const ordered: LineSeg[] = [];
  let group = 0;

  // Front matter first, in pure height order, as one loose group so the
  // title and author lines stay together as a block.
  if (frontItems.length > 0) {
    group++;
    for (const seg of toSegs(groupIntoLines(frontItems), -1)) {
      ordered.push({ ...seg, group });
    }
  }

  if (gutter == null) {
    group++;
    for (const s of fullWidth) ordered.push({ ...s, group });
  } else {
    // Walk full-width lines top to bottom; between two of them, emit the
    // column lines in that vertical band, left column first.
    let li = 0;
    let ri = 0;
    const emitBand = (aboveY: number) => {
      const leftBand: LineSeg[] = [];
      while (li < left.length && (left[li]?.y ?? -Infinity) > aboveY) {
        const seg = left[li];
        if (seg) leftBand.push(seg);
        li++;
      }
      const rightBand: LineSeg[] = [];
      while (ri < right.length && (right[ri]?.y ?? -Infinity) > aboveY) {
        const seg = right[ri];
        if (seg) rightBand.push(seg);
        ri++;
      }
      if (leftBand.length > 0) {
        group++;
        for (const s of leftBand) ordered.push({ ...s, group });
      }
      if (rightBand.length > 0) {
        group++;
        for (const s of rightBand) ordered.push({ ...s, group });
      }
    };
    for (const fw of fullWidth) {
      emitBand(fw.y);
      group++;
      ordered.push({ ...fw, group });
    }
    emitBand(-Infinity);
  }

  // Footnote blocks close the page.
  for (const foot of [leftFoot, rightFoot]) {
    if (foot.length > 0) {
      group++;
      for (const s of foot) ordered.push({ ...s, group });
    }
  }
  return ordered;
}

/**
 * Cross-page pass: drop segments that sit at the top or bottom of many
 * pages verbatim — running heads ("MIN et al.: ..."), repeated
 * acceptance notices — plus bare page numbers at a page edge.
 */
function filterRunningHeads(pagesSegs: LineSeg[][]): LineSeg[][] {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const counts = new Map<string, number>();
  for (const segs of pagesSegs) {
    const edges = [...segs.slice(0, 2), ...segs.slice(-1)];
    for (const s of edges) {
      const key = norm(s.text);
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const threshold = Math.max(3, Math.ceil(pagesSegs.length * 0.3));
  const bad = new Set(
    [...counts].filter(([, c]) => c >= threshold).map(([k]) => k),
  );
  return pagesSegs.map((segs) =>
    segs.filter((s, idx) => {
      const atEdge = idx <= 1 || idx === segs.length - 1;
      if (!atEdge) return true;
      if (bad.has(norm(s.text))) return false;
      if (/^\d{1,5}$/.test(s.text.trim())) return false;
      return true;
    }),
  );
}

function isHeadingText(text: string): boolean {
  if (text.length >= 90 || /[.!?]["'”’)\]]?$/.test(text)) return false;
  // IV. GEO-INDISTINGUISHABILITY IN THE 3D SPACE
  if (/^[IVX]{1,6}\.\s+\S/.test(text)) return true;
  // 2.1 Method, 3) is a list item, not a heading (guarded by the \s).
  if (/^\d+(\.\d+)*\.?\s+[A-Z]/.test(text)) return true;
  // A. Definition of 3D-GI
  if (/^[A-Z]\.\s+[A-Z]/.test(text)) return true;
  // RELATED WORK / TABLE I / APPENDIX A — all-caps, digits allowed.
  if (/^[A-Z0-9][A-Z0-9 .&'’:-]{3,}$/.test(text) && /[A-Z]{3}/.test(text))
    return true;
  return false;
}

/** Join ordered lines into paragraphs. */
function buildParagraphs(segs: LineSeg[]): string[] {
  // Repair letterspaced section numbers split from their title
  // ("II." + "RELATED WORK" as two lines) by merging them up front.
  const merged: LineSeg[] = [];
  for (const seg of segs) {
    const prevSeg = merged[merged.length - 1];
    if (
      prevSeg &&
      /^[IVX]{1,6}\.$/.test(prevSeg.text) &&
      isHeadingText(seg.text)
    ) {
      merged[merged.length - 1] = {
        ...prevSeg,
        text: `${prevSeg.text} ${seg.text}`,
      };
    } else {
      merged.push(seg);
    }
  }

  const paragraphs: string[] = [];
  let current = "";
  let prev: LineSeg | null = null;
  const pushCurrent = () => {
    const t = current.replace(/\s+/g, " ").trim();
    if (t) paragraphs.push(t);
    current = "";
  };
  for (const seg of merged) {
    // Letterspaced small-caps headings come out as "I. I NTRODUCTION".
    const text = seg.text.replace(
      /^([IVX]{1,6}\.\s+)([A-Z])\s(?=[A-Z]{2,}\b)/,
      "$1$2",
    );
    if (HEADER_RE.test(text) || PAGENUM_RE.test(text) || NOISE_RE.test(text))
      continue;
    const isHeading = isHeadingText(text);
    const gapBreak =
      prev != null && Math.abs(prev.y - seg.y) > Math.max(prev.h, seg.h) * 2.1;
    const groupBreak = prev != null && seg.group !== prev.group;
    if (current && (gapBreak || groupBreak || isHeading)) pushCurrent();
    if (isHeading) {
      paragraphs.push(text);
      prev = seg;
      continue;
    }
    if (!current) {
      current = text;
    } else if (current.endsWith("-") && /^[a-z]/.test(text)) {
      current = current.slice(0, -1) + text;
    } else {
      current = `${current} ${text}`;
    }
    prev = seg;
  }
  pushCurrent();
  return paragraphs;
}

const ABBREV = new Set([
  "fig", "figs", "eq", "eqs", "al", "etc", "vs", "dr", "mr", "mrs", "ms",
  "prof", "approx", "dept", "univ", "inc", "ltd", "no", "vol", "pp",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct",
  "nov", "dec", "e.g", "i.e", "u.s", "u.k",
  "commun", "mag", "proc", "conf", "syst", "netw", "distrib", "res",
  "lett", "symp", "secur", "technol", "intl", "assoc", "acad", "trans",
  "bull", "rev", "ser", "chap", "eds", "st",
]);

export function splitSentences(paragraph: string): string[] {
  const out: string[] = [];
  let start = 0;
  const n = paragraph.length;
  for (let i = 0; i < n; i++) {
    const ch = paragraph[i];
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    // Decimal point inside a number is not a sentence end.
    if (
      ch === "." &&
      i > 0 &&
      i + 1 < n &&
      /\d/.test(paragraph[i - 1] ?? "") &&
      /\d/.test(paragraph[i + 1] ?? "")
    ) {
      continue;
    }
    // Look ahead: optional closing quote/paren, then whitespace, then a
    // capital / digit / opening bracket starts a new sentence.
    let j = i + 1;
    while (j < n && /["'”’)\]]/.test(paragraph[j] ?? "")) j++;
    if (j >= n) break;
    if (!/\s/.test(paragraph[j] ?? "")) continue;
    let k = j;
    while (k < n && /\s/.test(paragraph[k] ?? "")) k++;
    const next = paragraph[k] ?? "";
    if (!/[A-Z0-9"“(\[]/.test(next)) continue;
    // Abbreviation guard: the word right before the punctuation.
    const before = paragraph.slice(start, i);
    const rawWord =
      before.match(/([A-Za-z]+(?:\.[A-Za-z]+)?)$/)?.[1] ?? "";
    if (ABBREV.has(rawWord.toLowerCase())) continue;
    // "Fig. 1." / "Eq. (12)." — a label plus number is not a sentence.
    if (
      /(?:Fig|Figs|Eq|Eqs|Table|Sec|No|Vol|Chap)\.?\s*\(?\d+$/.test(
        before.trimEnd(),
      )
    ) {
      continue;
    }
    // Single capital initial (author names, section numerals) is not a
    // sentence end.
    if (/^[A-Z]$/.test(rawWord)) continue;
    const sentence = paragraph.slice(start, j).trim();
    if (sentence) out.push(sentence);
    start = k;
    i = k - 1;
  }
  const tail = paragraph.slice(start).trim();
  if (tail) out.push(tail);
  return out.filter((s) => s.length > 1);
}

// ---------- placed sentences: the on-layout tap layer ----------
//
// The reader renders the original PDF page itself (canvas) and needs
// tappable words/sentences positioned exactly over the printed glyphs.
// buildPlacedSentences runs the same column-aware line building as the
// text extraction, then mirrors buildParagraphs / splitSentences while
// carrying each word's geometry (PDF user-space boxes; a hyphenated
// word split across lines carries two boxes). Word x-ranges inside one
// text item are estimated proportionally to character position — the
// item's own box is exact, and neighbouring word boxes tile the line,
// so tap targets have no gaps that matter.

export interface WordBox {
  x0: number;
  x1: number;
  y: number; // baseline, PDF user space (origin bottom-left)
  h: number;
}

export interface PlacedWord {
  text: string;
  boxes: WordBox[];
}

export interface PlacedSentence {
  text: string;
  words: PlacedWord[];
}

export interface PlacedParagraph {
  idx: number;
  text: string;
  kind: "title" | "heading" | "abstract" | "caption" | "reference" | "paragraph";
  label?: string;
  /** PDF user-space bounding box (origin bottom-left). */
  x0: number;
  x1: number;
  yBottom: number;
  yTop: number;
  /** Dominant font height in PDF user units. */
  fontSize: number;
  /** True when the original paragraph was centered on the page/column. */
  centered: boolean;
  /** True when the first line was indented relative to the paragraph's left edge. */
  indented: boolean;
  /** Number of source lines merged into this paragraph. */
  lineCount: number;
}

function lineWords(seg: LineSeg): PlacedWord[] {
  const words: PlacedWord[] = [];
  let cur: PlacedWord | null = null;
  const close = () => {
    if (cur && cur.text) words.push(cur);
    cur = null;
  };
  if (seg.prefix && seg.prefixItem) {
    const it = seg.prefixItem;
    cur = {
      text: seg.prefix,
      boxes: [
        { x0: itemX0(it), x1: itemX1(it), y: itemY(it), h: it.height || seg.h },
      ],
    };
  }
  seg.items.forEach((it, ii) => {
    if (ii > 0 && cur) {
      const prevItem = seg.items[ii - 1];
      if (
        prevItem &&
        itemX0(it) - itemX1(prevItem) >= (prevItem.height || 10) * 0.18
      ) {
        close();
      }
    }
    const raw = it.str.replace(CONTROL_RE, "");
    if (!raw) return;
    const len = raw.length;
    const frags = raw.match(/\S+|\s+/g) ?? [];
    let charPos = 0;
    for (const frag of frags) {
      const unit = it.width > 0 ? it.width / len : (it.height || 10) * 0.5;
      const fx0 = itemX0(it) + unit * charPos;
      const fx1 = itemX0(it) + unit * (charPos + frag.length);
      charPos += frag.length;
      if (/^\s+$/.test(frag)) {
        close();
        continue;
      }
      const box: WordBox = {
        x0: fx0,
        x1: fx1,
        y: itemY(it),
        h: it.height || seg.h,
      };
      if (cur) {
        cur.text += frag;
        cur.boxes.push(box);
      } else {
        cur = { text: frag, boxes: [box] };
      }
    }
  });
  close();
  return words;
}

export function buildPlacedSentences(
  items: RawItem[],
  pageWidth: number,
  isFirstPage: boolean,
): PlacedSentence[] {
  const segs = buildLines(items, pageWidth, isFirstPage);

  // Same repair as buildParagraphs: an orphaned roman numeral joins
  // the heading line after it.
  const merged: LineSeg[] = [];
  for (const seg of segs) {
    const prevSeg = merged[merged.length - 1];
    if (
      prevSeg &&
      /^[IVX]{1,6}\.$/.test(prevSeg.text) &&
      isHeadingText(seg.text)
    ) {
      merged[merged.length - 1] = {
        ...prevSeg,
        text: `${prevSeg.text} ${seg.text}`,
        items: [...prevSeg.items, ...seg.items],
      };
    } else {
      merged.push(seg);
    }
  }

  interface Para {
    words: PlacedWord[];
    starts: number[];
    text: string;
  }
  const paras: Para[] = [];
  let cur: Para | null = null;
  const flush = () => {
    if (cur && cur.words.length > 0) paras.push(cur);
    cur = null;
  };
  const appendWord = (w: PlacedWord, hyphen: boolean) => {
    if (!cur) cur = { words: [], starts: [], text: "" };
    if (hyphen && cur.words.length > 0) {
      const last = cur.words[cur.words.length - 1];
      if (last) {
        cur.words[cur.words.length - 1] = {
          text: last.text.slice(0, -1) + w.text,
          boxes: [...last.boxes, ...w.boxes],
        };
        cur.text = cur.text.slice(0, -1) + w.text;
        return;
      }
    }
    cur.starts.push(cur.text === "" ? 0 : cur.text.length + 1);
    cur.words.push(w);
    cur.text = cur.text === "" ? w.text : `${cur.text} ${w.text}`;
  };

  let prev: LineSeg | null = null;
  for (const seg of merged) {
    const text = seg.text.replace(
      /^([IVX]{1,6}\.\s+)([A-Z])\s(?=[A-Z]{2,}\b)/,
      "$1$2",
    );
    if (HEADER_RE.test(text) || PAGENUM_RE.test(text) || NOISE_RE.test(text))
      continue;
    const isHeading = isHeadingText(text);
    const gapBreak =
      prev != null && Math.abs(prev.y - seg.y) > Math.max(prev.h, seg.h) * 2.1;
    const groupBreak = prev != null && seg.group !== prev.group;
    if (cur && (gapBreak || groupBreak || isHeading)) flush();
    const words = lineWords(seg);
    if (isHeading) {
      flush();
      cur = { words: [], starts: [], text: "" };
      for (const w of words) appendWord(w, false);
      flush();
      prev = seg;
      continue;
    }
    let first = true;
    for (const w of words) {
      const hyphen =
        first && cur != null && cur.text.endsWith("-") && /^[a-z]/.test(text);
      appendWord(w, hyphen);
      first = false;
    }
    prev = seg;
  }
  flush();

  const out: PlacedSentence[] = [];
  for (const para of paras) {
    const sentences = splitSentences(para.text);
    let cursor = 0;
    for (const s of sentences) {
      const idx = para.text.indexOf(s, cursor);
      if (idx < 0) continue;
      const end = idx + s.length;
      cursor = end;
      const words = para.words.filter((_, wi) => {
        const start = para.starts[wi] ?? 0;
        return start >= idx && start < end;
      });
      if (words.length > 0) out.push({ text: tighten(s), words });
    }
  }
  return out;
}

const PLACED_CAPTION_RE =
  /^(?:Fig(?:ure)?\.?|TABLE|Table|Algorithm|Listing)\s*(?:[IVXLCDM]+|\d+)(?:\.[A-Za-z0-9]+)?(?:\s*[:.—–-]|\s+[A-Z])/;
const PLACED_REF_RE = /^\[\d{1,4}\]\s+/;
const PLACED_ABSTRACT_RE = /^(?:Abstract|ABSTRACT)\s*[—–:.-]?\s+/;
const PLACED_KEYWORDS_RE = /^(?:Index Terms|Keywords|Key words)\s*[—–:.-]?\s+/i;
const PLACED_BULLET_RE = /^(?:[•●▪▸◦]|(?:\(\d{1,2}\)|\d{1,2}\)))\s+/;
const PLACED_META_SKIP_RE =
  /(?:Manuscript received|Digital Object Identifier|Date of publication|Corresponding author|This work was supported|e-mail:|email:|@[\w.-]+\.\w{2,}|©\s*\d{4})/i;

/** Width-weighted dominant font height of a line so inline subscripts never shrink line height. */
function lineDominantHeight(seg: LineSeg): number {
  if (seg.items.length === 0) return seg.h || 10;
  const buckets = new Map<number, number>();
  for (const it of seg.items) {
    const h = Math.round((it.height || seg.h || 10) * 2) / 2;
    const w = Math.max(1, it.width || it.str.length * 4);
    buckets.set(h, (buckets.get(h) ?? 0) + w);
  }
  let bestH = seg.h || 10;
  let bestW = -1;
  for (const [h, w] of buckets) {
    if (w > bestW) {
      bestW = w;
      bestH = h;
    }
  }
  return bestH;
}

function lineBounds(seg: LineSeg): { x0: number; x1: number; yBottom: number; yTop: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let yBottom = Infinity;
  let yTop = -Infinity;
  const all = seg.prefixItem ? [seg.prefixItem, ...seg.items] : seg.items;
  for (const it of all) {
    const ix0 = itemX0(it);
    const ix1 = itemX1(it);
    const iy = itemY(it);
    const ih = it.height || seg.h || 10;
    if (ix0 < x0) x0 = ix0;
    if (ix1 > x1) x1 = ix1;
    if (iy - ih * 0.28 < yBottom) yBottom = iy - ih * 0.28;
    if (iy + ih * 1.04 > yTop) yTop = iy + ih * 1.04;
  }
  if (!Number.isFinite(x0)) {
    return { x0: 0, x1: 0, yBottom: seg.y, yTop: seg.y + seg.h };
  }
  return { x0, x1, yBottom, yTop };
}

function hasWideTableGaps(seg: LineSeg, bodyH: number): boolean {
  if (seg.items.length < 3) return false;
  let wideGaps = 0;
  for (let i = 1; i < seg.items.length; i++) {
    const prev = seg.items[i - 1]!;
    const cur = seg.items[i]!;
    const gap = itemX0(cur) - itemX1(prev);
    if (gap > bodyH * 2.4) wideGaps++;
  }
  return wideGaps >= 2;
}

function isPlacedFormulaText(text: string): boolean {
  if (text.length > 260) return false;
  const hasEqNum = /\(\d{1,3}[a-z]?\)\s*$/.test(text);
  const mathOps = (text.match(/[=+−×÷≤≥∈∉∑∏∫∂∇≈≠^_\\{}<>|]/g) ?? []).length;
  const proseWords = (text.match(/\b[A-Za-z]{4,}\b/g) ?? []).length;
  if (hasEqNum && mathOps >= 1 && proseWords <= 8) return true;
  if (mathOps >= 3 && proseWords <= 5 && text.length <= 160) return true;
  return false;
}

/**
 * Extract layout-anchored translatable paragraphs directly from a PDF page's
 * text items. Preserves exact PDF user-space bounding boxes so translated
 * Chinese can replace English text in-place while leaving figures, tables,
 * equations, and author blocks untouched.
 */
export function buildPlacedParagraphs(
  items: RawItem[],
  pageWidth: number,
  isFirstPage: boolean,
): PlacedParagraph[] {
  if (items.length === 0) return [];
  const gutter = detectGutter(items, pageWidth);
  const bodyH = bodyHeight(items);
  const segs = buildLines(items, pageWidth, isFirstPage);
  if (segs.length === 0) return [];

  // Repair split roman-numeral heading lines ("II." + "RELATED WORK")
  const merged: LineSeg[] = [];
  for (const seg of segs) {
    const prevSeg = merged[merged.length - 1];
    if (
      prevSeg &&
      /^[IVX]{1,6}\.$/.test(prevSeg.text) &&
      isHeadingText(seg.text)
    ) {
      merged[merged.length - 1] = {
        ...prevSeg,
        text: `${prevSeg.text} ${seg.text}`,
        items: [...prevSeg.items, ...seg.items],
      };
    } else {
      merged.push(seg);
    }
  }

  // Estimate per-column left/right margins from body-sized lines so we can
  // detect paragraph first-line indents and centered headings accurately.
  const colLefts = new Map<-1 | 0 | 1, number>();
  const colRights = new Map<-1 | 0 | 1, number>();
  for (const seg of merged) {
    const domH = lineDominantHeight(seg);
    if (Math.abs(domH - bodyH) > bodyH * 0.35) continue;
    const b = lineBounds(seg);
    if (b.x1 - b.x0 < pageWidth * 0.2) continue;
    const curL = colLefts.get(seg.column);
    const curR = colRights.get(seg.column);
    if (curL === undefined || b.x0 < curL) colLefts.set(seg.column, b.x0);
    if (curR === undefined || b.x1 > curR) colRights.set(seg.column, b.x1);
  }

  // Locate Abstract y on page 1 so we know what sits in the front-matter band
  const abstractSeg = isFirstPage
    ? merged.find((s) => PLACED_ABSTRACT_RE.test(s.text) || /^Abstract$/i.test(s.text.trim()))
    : undefined;
  const abstractY = abstractSeg ? abstractSeg.y : -Infinity;

  interface DraftPara {
    segs: LineSeg[];
    text: string;
    isHeading: boolean;
    isFrontMatter: boolean;
    isBullet: boolean;
  }

  const drafts: DraftPara[] = [];
  let cur: DraftPara | null = null;
  let prev: LineSeg | null = null;
  let prevBounds: ReturnType<typeof lineBounds> | null = null;
  let prevH = bodyH;

  const flush = () => {
    if (cur && cur.segs.length > 0) {
      const cleaned = cur.text.replace(/\s+/g, " ").trim();
      if (cleaned) drafts.push({ ...cur, text: cleaned });
    }
    cur = null;
  };

  for (const seg of merged) {
    const text = seg.text.replace(
      /^([IVX]{1,6}\.\s+)([A-Z])\s(?=[A-Z]{2,}\b)/,
      "$1$2",
    );
    if (HEADER_RE.test(text) || PAGENUM_RE.test(text) || NOISE_RE.test(text)) {
      continue;
    }

    const bounds = lineBounds(seg);
    const domH = lineDominantHeight(seg);
    const isFront = isFirstPage && abstractSeg != null && seg.y > abstractY + 2;
    const isHeading = !isFront && isHeadingText(text);
    const startsBullet = !isFront && PLACED_BULLET_RE.test(text);
    const startsSpecial =
      startsBullet ||
      PLACED_CAPTION_RE.test(text) ||
      PLACED_REF_RE.test(text) ||
      PLACED_ABSTRACT_RE.test(text) ||
      PLACED_KEYWORDS_RE.test(text);

    // Table row guard: keep table lines out of prose paragraphs so tables remain untouched
    if (!isFront && !isHeading && hasWideTableGaps(seg, bodyH)) {
      flush();
      prev = seg;
      prevBounds = bounds;
      prevH = domH;
      continue;
    }

    const colL = colLefts.get(seg.column) ?? bounds.x0;
    const colR = colRights.get(seg.column) ?? bounds.x1;
    const prevTrim = prev ? prev.text.trim() : "";
    const prevEndsHyphen = prevTrim.endsWith("-");
    const prevEndsPunct = /[.!?:;\]"”]\s*$/.test(prevTrim);
    const prevWasShort =
      prevBounds != null && colR - colL > 80 && prevBounds.x1 < colR - bodyH * 2.1;

    const gapBreak =
      prev != null && Math.abs(prev.y - seg.y) > Math.max(prevH, domH) * 1.95;
    const groupBreak = prev != null && seg.group !== prev.group;
    // Only split on font size change when not mid-hyphen and either previous sentence ended or jump is large
    const fontBreak =
      prev != null &&
      !prevEndsHyphen &&
      Math.abs(prevH - domH) > Math.max(prevH, domH) * 0.28 &&
      (prevEndsPunct || Math.abs(prevH - domH) > Math.max(prevH, domH) * 0.42);

    // IEEE justified-column paragraph end: a noticeably short line ending in sentence punctuation
    const shortPrevLineEnd =
      !isFront &&
      prev != null &&
      !prevEndsHyphen &&
      seg.column === prev.column &&
      prevWasShort &&
      prevEndsPunct;

    // IEEE first-line indent break: never splits hanging-indent bullet continuations or mid-sentence lines
    const indentBreak =
      !isFront &&
      prev != null &&
      prevBounds != null &&
      !prevEndsHyphen &&
      prevEndsPunct &&
      seg.column === prev.column &&
      !seg.prefixItem &&
      !(cur?.isBullet && !prevWasShort) &&
      bounds.x0 > colL + bodyH * 0.55 &&
      (bounds.x0 > prevBounds.x0 + bodyH * 0.4 || prevWasShort);

    // Exit bullet block when returning to flush-left body text after sentence end
    const exitBulletBreak =
      !isFront &&
      Boolean(cur?.isBullet) &&
      !startsBullet &&
      !prevEndsHyphen &&
      prevEndsPunct &&
      bounds.x0 <= colL + bodyH * 0.45;

    if (
      cur &&
      (gapBreak ||
        groupBreak ||
        fontBreak ||
        isHeading ||
        startsSpecial ||
        shortPrevLineEnd ||
        indentBreak ||
        exitBulletBreak ||
        cur.isFrontMatter !== isFront)
    ) {
      flush();
    }

    if (isHeading) {
      flush();
      drafts.push({
        segs: [seg],
        text,
        isHeading: true,
        isFrontMatter: false,
        isBullet: false,
      });
      prev = seg;
      prevBounds = bounds;
      prevH = domH;
      continue;
    }

    if (!cur) {
      cur = {
        segs: [seg],
        text,
        isHeading: false,
        isFrontMatter: isFront,
        isBullet: startsBullet,
      };
    } else {
      cur.segs.push(seg);
      if (cur.text.endsWith("-") && /^[a-z]/.test(text)) {
        cur.text = cur.text.slice(0, -1) + text;
      } else {
        cur.text = `${cur.text} ${text}`;
      }
    }
    prev = seg;
    prevBounds = bounds;
    prevH = domH;
  }
  flush();

  const out: PlacedParagraph[] = [];
  const defaultColW = gutter != null ? pageWidth * 0.42 : pageWidth * 0.78;

  for (const d of drafts) {
    const text = d.text;
    if (!text) continue;

    // Aggregate bounding box & dominant font height
    let x0 = Infinity;
    let x1 = -Infinity;
    let yBottom = Infinity;
    let yTop = -Infinity;
    let hSum = 0;
    const firstBounds = lineBounds(d.segs[0]!);
    for (const seg of d.segs) {
      const b = lineBounds(seg);
      if (b.x0 < x0) x0 = b.x0;
      if (b.x1 > x1) x1 = b.x1;
      if (b.yBottom < yBottom) yBottom = b.yBottom;
      if (b.yTop > yTop) yTop = b.yTop;
      hSum += lineDominantHeight(seg);
    }
    const fontSize = hSum / Math.max(1, d.segs.length);
    const boxW = x1 - x0;
    const col = d.segs[0]!.column;
    const colL = colLefts.get(col) ?? (col === 1 && gutter ? gutter + 8 : pageWidth * 0.07);
    const colR = colRights.get(col) ?? (col === 0 && gutter ? gutter - 8 : pageWidth * 0.93);
    const colW = Math.max(80, colR - colL || defaultColW);

    const words = text.match(/[A-Za-z]{2,}/g) ?? [];
    if (words.length === 0) continue;

    // Front matter on page 1: translate ONLY the main title (large font), skip authors/affiliations
    if (d.isFrontMatter) {
      if (fontSize < bodyH * 1.25 || words.length < 2) continue;
      if (PLACED_META_SKIP_RE.test(text)) continue;
      const centered = Math.abs((x0 + x1) / 2 - pageWidth / 2) < pageWidth * 0.1;
      out.push({
        idx: out.length,
        text,
        kind: "title",
        label: "标题",
        x0,
        x1,
        yBottom,
        yTop,
        fontSize,
        centered,
        indented: false,
        lineCount: d.segs.length,
      });
      continue;
    }

    // Skip footnotes with emails / DOI / manuscript dates / grants
    if (PLACED_META_SKIP_RE.test(text)) continue;

    // Skip display equations so vector math remains 100% original
    if (!d.isHeading && isPlacedFormulaText(text)) continue;

    // Classify kind
    let kind: PlacedParagraph["kind"] = "paragraph";
    let label: string | undefined;
    if (PLACED_REF_RE.test(text)) {
      kind = "reference";
    } else if (PLACED_CAPTION_RE.test(text)) {
      kind = "caption";
      const m = text.match(
        /^(Fig(?:ure)?\.?\s*\d+[a-z]?|TABLE\s*[IVXLCDM\d]+|Table\s*[IVXLCDM\d]+|Algorithm\s*\d+)/i,
      );
      label = m ? m[1] : undefined;
    } else if (PLACED_ABSTRACT_RE.test(text)) {
      kind = "abstract";
      label = "摘要";
    } else if (PLACED_KEYWORDS_RE.test(text)) {
      kind = "abstract";
      label = "关键词";
    } else if (d.isHeading) {
      kind = "heading";
    }

    // Protect diagram / figure labels & narrow table cells from being overwritten:
    // Normal body paragraphs must have real prose length and reasonable width.
    if (kind === "paragraph") {
      if (words.length < 4 || text.length < 22) continue;
      if (d.segs.length === 1 && boxW < colW * 0.48 && words.length < 7) continue;
      // Smaller-than-body isolated narrow label (likely inside a figure)
      if (fontSize < bodyH * 0.82 && boxW < colW * 0.72) continue;
    }
    if (kind === "heading") {
      // Skip tiny 1-token figure labels mistaken for all-caps headings (e.g. "CONV", "MLP")
      if (text.length < 4 || (words.length === 1 && !/^(?:Abstract|Introduction|Method|Results?|Discussion|Conclusions?|References|Appendix)$/i.test(text))) {
        continue;
      }
    }

    const colCenter = (colL + colR) / 2;
    const centered =
      (kind === "heading" || kind === "caption") &&
      d.segs.length <= 2 &&
      boxW < colW * 0.86 &&
      Math.abs((x0 + x1) / 2 - colCenter) < colW * 0.12;
    const indented =
      kind === "paragraph" &&
      d.segs.length >= 2 &&
      firstBounds.x0 > x0 + fontSize * 0.55;

    out.push({
      idx: out.length,
      text,
      kind,
      label,
      x0,
      x1,
      yBottom,
      yTop,
      fontSize,
      centered,
      indented,
      lineCount: d.segs.length,
    });
  }

  return out;
}

export async function extractPdf(file: File): Promise<ExtractedPaper> {
  ensureWorker();
  const buffer = await file.arrayBuffer();
  const doc = await getDocument({ data: new Uint8Array(buffer) }).promise;
  const meta = await doc.getMetadata().catch(() => null);
  const metaTitle =
    meta && typeof meta.info === "object" && meta.info && "Title" in meta.info
      ? String((meta.info as { Title?: unknown }).Title ?? "").trim()
      : "";

  const pagesSegs: LineSeg[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items = (tc.items as unknown as RawItem[]).filter(
      (it) => typeof it.str === "string" && it.str.trim().length > 0,
    );
    pagesSegs.push(buildLines(items, viewport.width, p === 1));
  }

  const pages: string[][][] = filterRunningHeads(pagesSegs).map((segs) =>
    buildParagraphs(segs)
      .map((para) => splitSentences(para))
      .filter((sentences) => sentences.length > 0),
  );

  const firstPageText = (pages[0] ?? []).flat().join(" ");
  const fallbackTitle =
    firstPageText.length > 10
      ? firstPageText.slice(0, 120)
      : file.name.replace(/\.pdf$/i, "");
  return {
    title: metaTitle.length > 8 ? metaTitle : fallbackTitle,
    pageCount: doc.numPages,
    pages,
  };
}
