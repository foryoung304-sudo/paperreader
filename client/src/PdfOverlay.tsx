// The primary reading surface: the paper's own PDF page, rendered as
// the publisher laid it out (two columns, figures, formulas — all in
// place), with a transparent tap layer laid exactly over the printed
// words. In 查词 mode a tap on a word opens the dictionary card; in
// 句解 mode a tap anywhere on a sentence opens its AI explanation.
// The layer's geometry comes from buildPlacedSentences in pdfImport,
// which reconstructs reading order and sentence boundaries from the
// page's own text items, so taps resolve to the same sentences the
// text extraction produces.
//
// Zoom: the page normally fits the container width (100%). The − / +
// controls step the render width through ZOOM_LEVELS; the page sits
// in a horizontal scroller so a zoomed page is panned by swiping
// sideways, and the tap layer scales with the render because every
// rect derives from the viewport of the current render width.
//
// Orientation: in landscape on a tall-enough screen (a tablet held
// sideways), fit-width would stretch the page far beyond the viewport
// height, so the 100% fit switches to fit-by-height — the whole page
// visible at once, centered. Zoom steps multiply that fit width, and
// rotating back to portrait returns to fit-by-width automatically.
// Short landscape screens (phones sideways) keep fit-by-width: a
// height-fitted page there would be too small to read.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  getDocument,
  TextLayer,
  type PDFDocumentProxy,
  type PageViewport,
  type RenderTask,
} from "pdfjs-dist";
import type { TextContent } from "pdfjs-dist/types/src/display/api";
import { Highlighter, Underline, X, ArrowUpRight, MessageSquarePlus } from "lucide-react";
import {
  buildPlacedSentences,
  ensureWorker,
  type PlacedSentence,
  type RawItem,
  type WordBox,
} from "./pdfImport";
import { loadLocalPdfBuffer } from "./localStore";
import { parseCitationNumbers, type PaperReference } from "./paperIndexes";
import type {
  FreeNoteItem,
  InkPoint,
  InkStroke,
  NoteAnchorRect,
  NoteColor,
  NoteMarkStyle,
} from "./api";
export type { InkStroke };

const NOTE_PALETTE: Record<
  NoteColor,
  {
    label: string;
    fill: string;
    fillActive: string;
    line: string;
    dot: string;
    badgeBg: string;
    badgeText: string;
  }
> = {
  gold: {
    label: "藤黄",
    fill: "rgba(253, 224, 71, 0.32)",
    fillActive: "rgba(250, 204, 21, 0.44)",
    line: "#c48b12",
    dot: "#d49b1a",
    badgeBg: "#fdf3d1",
    badgeText: "#8a5f06",
  },
  blue: {
    label: "群青",
    fill: "rgba(147, 197, 253, 0.28)",
    fillActive: "rgba(96, 165, 250, 0.38)",
    line: "#2b5ca8",
    dot: "#3469bd",
    badgeBg: "#e8f0fc",
    badgeText: "#1f4785",
  },
  emerald: {
    label: "竹青",
    fill: "rgba(110, 231, 183, 0.28)",
    fillActive: "rgba(52, 211, 153, 0.38)",
    line: "#237a57",
    dot: "#2a8f65",
    badgeBg: "#e5f6ee",
    badgeText: "#195c41",
  },
  red: {
    label: "朱砂",
    fill: "rgba(252, 165, 165, 0.26)",
    fillActive: "rgba(248, 113, 113, 0.36)",
    line: "#b83b2e",
    dot: "#c84335",
    badgeBg: "#fceae8",
    badgeText: "#8f271d",
  },
};

const COLOR_ORDER: NoteColor[] = ["gold", "blue", "emerald", "red"];

/** Merge raw client rects on the same line without bridging across two-column gutters. */
function mergeNormalizedRects(raw: NoteAnchorRect[]): NoteAnchorRect[] {
  if (raw.length === 0) return [];
  const sorted = [...raw].sort((a, b) =>
    Math.abs(a.y - b.y) > 0.008 ? a.y - b.y : a.x - b.x,
  );
  const merged: NoteAnchorRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) <= Math.max(0.008, prev.h * 0.55) &&
      r.x <= prev.x + prev.w + 0.032 &&
      r.x >= prev.x - 0.02
    ) {
      const x0 = Math.min(prev.x, r.x);
      const y0 = Math.min(prev.y, r.y);
      const x1 = Math.max(prev.x + prev.w, r.x + r.w);
      const y1 = Math.max(prev.y + prev.h, r.y + r.h);
      prev.x = x0;
      prev.y = y0;
      prev.w = x1 - x0;
      prev.h = y1 - y0;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

/** Fallback: match a quoted sentence to PDF WordBoxes so even unanchored notes highlight cleanly. */
function matchQuoteRects(
  quote: string,
  sentences: PlacedSentence[],
  vp: PageViewport,
): NoteAnchorRect[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const qNorm = norm(quote);
  if (qNorm.length < 8) return [];
  const hit = sentences.find((s) => {
    const sNorm = norm(s.text);
    return sNorm.includes(qNorm) || (sNorm.length >= 16 && qNorm.includes(sNorm));
  });
  if (!hit) return [];
  const scale = vp.scale;
  const raw: NoteAnchorRect[] = [];
  for (const w of hit.words) {
    for (const box of w.boxes) {
      const [vx, vy] = vp.convertToViewportPoint(box.x0, box.y);
      const left = vx;
      const top = vy - box.h * scale * 0.92;
      const width = Math.max((box.x1 - box.x0) * scale, 4);
      const height = box.h * scale * 1.25;
      raw.push({
        x: Math.max(0, left / vp.width),
        y: Math.max(0, top / vp.height),
        w: Math.min(1, width / vp.width),
        h: Math.min(1, height / vp.height),
      });
    }
  }
  return mergeNormalizedRects(raw);
}

function cleanWord(text: string): string {
  return text
    .replace(/^[^A-Za-z]+/, "")
    .replace(/[^A-Za-z'’-]+$/, "");
}

/** Match an inflected PDF word (e.g. "alleviating", "occlusions", "studied") against saved lemma forms ("alleviate", "occlusion", "study"). */
function matchesSavedWord(rawWord: string, savedSet: Set<string>): boolean {
  if (!rawWord || savedSet.size === 0) return false;
  const w = rawWord.toLowerCase();
  if (savedSet.has(w)) return true;
  if (w.length < 4) return false;

  // -s / -es / -ies
  if (w.endsWith("ies") && w.length > 4 && savedSet.has(`${w.slice(0, -3)}y`)) return true;
  if (w.endsWith("es") && w.length > 4 && savedSet.has(w.slice(0, -2))) return true;
  if (w.endsWith("s") && !w.endsWith("ss") && savedSet.has(w.slice(0, -1))) return true;

  // -ing (alleviating -> alleviate, running -> run, lying -> lie, learning -> learn)
  if (w.endsWith("ing") && w.length > 5) {
    const stem = w.slice(0, -3);
    if (savedSet.has(stem) || savedSet.has(`${stem}e`)) return true;
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && savedSet.has(stem.slice(0, -1))) {
      return true;
    }
    if (w.endsWith("ying") && savedSet.has(`${w.slice(0, -4)}ie`)) return true;
  }

  // -ed (alleviated -> alleviate, studied -> study, stopped -> stop, learned -> learn)
  if (w.endsWith("ed") && w.length > 4) {
    const stem = w.slice(0, -2);
    if (savedSet.has(stem) || savedSet.has(`${stem}e`)) return true;
    if (w.endsWith("ied") && w.length > 4 && savedSet.has(`${w.slice(0, -3)}y`)) return true;
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && savedSet.has(stem.slice(0, -1))) {
      return true;
    }
  }

  // -er / -est / -ly
  if (w.endsWith("er") && w.length > 4) {
    const stem = w.slice(0, -2);
    if (savedSet.has(stem) || savedSet.has(`${stem}e`)) return true;
    if (w.endsWith("ier") && savedSet.has(`${w.slice(0, -3)}y`)) return true;
  }
  if (w.endsWith("est") && w.length > 5) {
    const stem = w.slice(0, -3);
    if (savedSet.has(stem) || savedSet.has(`${stem}e`)) return true;
    if (w.endsWith("iest") && savedSet.has(`${w.slice(0, -4)}y`)) return true;
  }
  if (w.endsWith("ly") && w.length > 5) {
    if (savedSet.has(w.slice(0, -2))) return true;
    if (w.endsWith("ily") && savedSet.has(`${w.slice(0, -3)}y`)) return true;
  }

  return false;
}

interface PageView {
  viewport: PageViewport;
  sentences: PlacedSentence[];
  textContent: TextContent | null;
  cssHeight: number;
}

/**
 * One handwritten pen stroke. Points are [x, y] pairs in PDF
 * user-space coordinates; `width` is the pen width in CSS px at the
 * 100% fit, scaled with the render like everything else on the page.
 */
export type InkTool = "pen" | "eraser";

/** Round normalized coordinates tightly to keep vector storage compact (4 decimals ≈ 0.1px on a 1000px page). */
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Distance from point (px, py) to line segment (ax, ay)-(bx, by). */
function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Zoom steps as a multiple of the base fit width. */
const ZOOM_LEVELS = [0.75, 0.9, 1, 1.25, 1.5, 1.75, 2, 2.5];

export function PdfOverlay({
  url,
  pageIdx,
  mode,
  savedWords,
  wordSelection,
  sentenceSelection,
  ariaLabel,
  ink,
  inkTool,
  inkColor,
  inkWidth,
  inkIsHighlighter = false,
  inkPenOnly = true,
  strokes,
  pageNotes = [],
  activeNoteId,
  referencesMap,
  onJumpToPage,
  onCommitStroke,
  onEraseStroke,
  onWord,
  onSentence,
  onQuoteToNote,
  onQuickAddNote,
  onUpdateNoteStyle,
  onOpenNoteInSidebar,
  onAskSelection,
  onLookupTerm,
}: {
  url: string;
  pageIdx: number;
  mode: "word" | "sentence" | "select";
  savedWords: Set<string>;
  wordSelection: { word: string; sentence: string } | null;
  sentenceSelection: string | null;
  ariaLabel: string;
  /** 批注 mode: the pen layer is live and the tap layer is inert. */
  ink: boolean;
  inkTool: InkTool;
  inkColor: string;
  inkWidth: number;
  inkIsHighlighter?: boolean;
  /** Palm rejection: when true, touch pointers scroll/zoom while pen (and mouse) draws. */
  inkPenOnly?: boolean;
  strokes: InkStroke[];
  pageNotes?: FreeNoteItem[];
  activeNoteId?: string | null;
  referencesMap?: Map<number, PaperReference>;
  onJumpToPage?: (page: number) => void;
  onCommitStroke: (stroke: InkStroke) => void;
  onEraseStroke: (index: number) => void;
  onWord: (word: string, sentence: string) => void;
  onSentence: (sentence: string) => void;
  onQuoteToNote?: (text: string, rects?: NoteAnchorRect[]) => void;
  onQuickAddNote?: (payload: {
    quote: string;
    content: string;
    rects: NoteAnchorRect[];
    markStyle: NoteMarkStyle;
    color: NoteColor;
  }) => void;
  onUpdateNoteStyle?: (noteId: string, patch: { markStyle?: NoteMarkStyle; color?: NoteColor }) => void;
  onOpenNoteInSidebar?: (noteId: string) => void;
  onAskSelection?: (text: string) => void;
  onLookupTerm?: (term: string, sentence: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageBoxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement>(null);
  const markRefs = useRef<Record<string, HTMLDivElement | null>>({});
  // The stroke currently being drawn, plus the just-committed stroke
  // kept on screen until the saved-strokes prop catches up with it
  // (avoids a one-frame blink between pointer-up and the re-render).
  const draftRef = useRef<InkPoint[] | null>(null);
  const ghostRef = useRef<InkStroke | null>(null);
  const strokesRef = useRef<InkStroke[]>(strokes);
  strokesRef.current = strokes;
  const activePointerIdRef = useRef<number | null>(null);
  const strokeMetaRef = useRef<{
    lastTime: number;
    lastX: number;
    lastY: number;
    lastP: number;
    hasHwPressure: boolean;
  }>({ lastTime: 0, lastX: 0, lastY: 0, lastP: 0.55, hasHwPressure: false });
  const inkRef = useRef(ink);
  inkRef.current = ink;
  const inkPenOnlyRef = useRef(inkPenOnly);
  inkPenOnlyRef.current = inkPenOnly;
  const [containerWidth, setContainerWidth] = useState(0);
  const [winSize, setWinSize] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 0,
    h: typeof window !== "undefined" ? window.innerHeight : 0,
  }));
  const [zoomIdx, setZoomIdx] = useState(2); // 100%
  const [fitMode, setFitMode] = useState<"width" | "page">("width");
  const zoom = ZOOM_LEVELS[zoomIdx] ?? 1;
  // Horizontal view anchor: where the viewport sits within the
  // scrollable range (0 = left edge, 1 = right edge). Kept across
  // zoom steps so the passage on screen stays on screen when the
  // scale changes, instead of jumping back to the left margin.
  const anchorRef = useRef(0);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [docError, setDocError] = useState(false);
  const [pageView, setPageView] = useState<PageView | null>(null);
  const [pageError, setPageError] = useState(false);
  const [selectedText, setSelectedText] = useState("");
  const [selectedRects, setSelectedRects] = useState<NoteAnchorRect[]>([]);
  const [copiedBanner, setCopiedBanner] = useState(false);
  const [inlineComposerOpen, setInlineComposerOpen] = useState(false);
  const [openCite, setOpenCite] = useState<{ nums: number[]; left: number; top: number } | null>(null);
  const [copiedCite, setCopiedCite] = useState<number | null>(null);
  const [inlineContent, setInlineContent] = useState("");
  const [inlineStyle, setInlineStyle] = useState<NoteMarkStyle>("highlight");
  const [inlineColor, setInlineColor] = useState<NoteColor>("gold");
  const [openPinId, setOpenPinId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedText("");
    setSelectedRects([]);
    setInlineComposerOpen(false);
    setInlineContent("");
    setOpenPinId(null);
    setOpenCite(null);
  }, [pageIdx, mode]);

  useEffect(() => {
    if (!activeNoteId) return;
    setOpenPinId(activeNoteId);
    const timer = window.setTimeout(() => {
      const el = markRefs.current[activeNoteId];
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [activeNoteId, pageView]);

  const captureSelection = () => {
    if (mode !== "select" || ink) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const container = textLayerRef.current;
    if (container && sel.anchorNode && !container.contains(sel.anchorNode)) return;
    const raw = sel.toString();
    const normalized = raw
      .replace(/-\s*\r?\n\s*/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (normalized.length > 0) {
      setSelectedText(normalized);
      const box = pageBoxRef.current?.getBoundingClientRect();
      if (box && box.width > 0 && box.height > 0) {
        const range = sel.getRangeAt(0);
        const rawRects: NoteAnchorRect[] = [];
        for (const r of Array.from(range.getClientRects())) {
          if (r.width < 2 || r.height < 3) continue;
          const x = (r.left - box.left) / box.width;
          const y = (r.top - box.top) / box.height;
          const w = r.width / box.width;
          const h = r.height / box.height;
          if (x >= -0.01 && y >= -0.01 && x + w <= 1.02 && y + h <= 1.02 && h < 0.12) {
            rawRects.push({
              x: Math.max(0, x),
              y: Math.max(0, y),
              w: Math.min(1 - Math.max(0, x), w),
              h: Math.min(1 - Math.max(0, y), h),
            });
          }
        }
        setSelectedRects(mergeNormalizedRects(rawRects));
      }
    }
  };

  useEffect(() => {
    let selTimer: number | null = null;
    const onPointerDone = () => {
      textLayerRef.current?.classList.remove("selecting");
      captureSelection();
    };
    const onSelectionChange = () => {
      if (mode !== "select" || ink) return;
      if (selTimer) window.clearTimeout(selTimer);
      selTimer = window.setTimeout(() => {
        captureSelection();
      }, 120);
    };
    window.addEventListener("mouseup", onPointerDone);
    window.addEventListener("touchend", onPointerDone);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      if (selTimer) window.clearTimeout(selTimer);
      window.removeEventListener("mouseup", onPointerDone);
      window.removeEventListener("touchend", onPointerDone);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  });

  // Adaptive page width:
  // - "width" (default): fills the available center viewport width (soft-capped
  //   at 1180px at 100% for comfortable reading on ultrawide monitors) and
  //   auto-shrinks smoothly whenever left/right drawers open.
  // - "page": fits the entire page height within the viewport.
  const pageAspect = pageView
    ? pageView.viewport.width / pageView.viewport.height
    : null;
  const fitByHeight =
    fitMode === "page" && winSize.h >= 460 && pageAspect != null;
  const usableWidth = Math.max(0, containerWidth - 16);
  const fitWidth =
    usableWidth <= 0
      ? 0
      : fitByHeight
        ? Math.min(
            usableWidth,
            Math.max(320, Math.floor((winSize.h - 190) * (pageAspect ?? 1))),
          )
        : Math.min(usableWidth, 1180);
  const renderWidth = Math.round(fitWidth * zoom);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Track the window size so rotating the device re-fits the page:
  // portrait fits by width, landscape (tall enough) fits by height.
  useEffect(() => {
    const onResize = () =>
      setWinSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);

  // A new page starts at its left edge.
  useEffect(() => {
    anchorRef.current = 0;
    const sc = scrollRef.current;
    if (sc) sc.scrollLeft = 0;
  }, [pageIdx]);

  // After a zoom step changes the page width, restore the anchored
  // horizontal position at the new scale.
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const max = sc.scrollWidth - sc.clientWidth;
    if (max > 0) sc.scrollLeft = anchorRef.current * max;
  }, [renderWidth]);

  useEffect(() => {
    let cancelled = false;
    ensureWorker();
    setDoc(null);
    setDocError(false);
    (async () => {
      try {
        let buf: ArrayBuffer;
        if (url.startsWith("idb-pdf://")) {
          const pid = Number(url.slice("idb-pdf://".length));
          const stored = await loadLocalPdfBuffer(pid);
          if (!stored) throw new Error("pdf not found");
          buf = stored;
        } else {
          const res = await fetch(url);
          if (!res.ok) throw new Error("fetch failed");
          buf = await res.arrayBuffer();
        }
        const loaded = await getDocument({ data: new Uint8Array(buf) })
          .promise;
        if (!cancelled) setDoc(loaded);
      } catch {
        if (!cancelled) setDocError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    if (!doc || renderWidth <= 0) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    setPageError(false);
    (async () => {
      try {
        const page = await doc.getPage(pageIdx + 1);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const scale = renderWidth / base.width;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const renderVp = page.getViewport({ scale: scale * dpr });
        const cssVp = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.floor(renderVp.width);
        canvas.height = Math.floor(renderVp.height);
        setPageView({ viewport: cssVp, sentences: [], textContent: null, cssHeight: cssVp.height });
        const ctx2d = canvas.getContext("2d");
        if (!ctx2d) return;
        task = page.render({ canvasContext: ctx2d, viewport: renderVp });
        try {
          await task.promise;
        } catch {
          // A cancelled render (page flipped mid-draw) lands here.
          if (cancelled) return;
          throw new Error("render failed");
        }
        if (cancelled) return;
        const tc = await page.getTextContent();
        if (cancelled) return;
        const items = (tc.items as unknown as RawItem[]).filter(
          (it) => typeof it.str === "string" && it.str.trim().length > 0,
        );
        setPageView({
          viewport: cssVp,
          sentences: buildPlacedSentences(items, base.width, pageIdx === 0),
          textContent: tc,
          cssHeight: cssVp.height,
        });
      } catch {
        if (!cancelled) setPageError(true);
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageIdx, renderWidth]);

  // Official PDF.js TextLayer for exact glyph-aligned text selection
  useEffect(() => {
    const container = textLayerRef.current;
    if (!container) return;
    container.innerHTML = "";
    if (mode !== "select" || ink || !pageView?.textContent) return;

    let cancelled = false;
    container.style.setProperty("--scale-factor", String(pageView.viewport.scale));
    const tl = new TextLayer({
      textContentSource: pageView.textContent,
      container,
      viewport: pageView.viewport,
    });
    tl.render()
      .then(() => {
        if (cancelled) return;
        const end = document.createElement("div");
        end.className = "endOfContent";
        container.appendChild(end);
      })
      .catch(() => {
        // cancelled mid-render
      });

    return () => {
      cancelled = true;
      tl.cancel();
      container.innerHTML = "";
    };
  }, [pageView, mode, ink]);

  // ---- handwritten ink layer ----
  // Ink lives on its own transparent canvas above the PDF page.
  // New strokes are stored in normalized 0..1 page coordinates `[nx, ny, pressure]`
  // (legacy strokes without `coordSpace: "norm"` remain readable via convertToViewportPoint).
  // Drawing writes only to the ink canvas via refs — never triggering PDF re-renders.
  const projectStrokePoints = (
    s: InkStroke,
    viewport: PageViewport,
  ): { x: number; y: number; p: number }[] => {
    const isNorm = s.coordSpace === "norm";
    return s.points.map((pt) => {
      const p = pt.length >= 3 && typeof pt[2] === "number" ? pt[2] : 0.55;
      if (isNorm) {
        return { x: pt[0] * viewport.width, y: pt[1] * viewport.height, p };
      }
      const [vx, vy] = viewport.convertToViewportPoint(pt[0], pt[1]);
      return { x: vx, y: vy, p };
    });
  };

  const drawInk = () => {
    const canvas = inkCanvasRef.current;
    const pv = pageView;
    if (!canvas || !pv) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.floor(pv.viewport.width * dpr);
    const h = Math.floor(pv.viewport.height * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx2d.clearRect(0, 0, pv.viewport.width, pv.viewport.height);

    const drawStroke = (s: InkStroke) => {
      if (s.points.length === 0) return;
      const pts = projectStrokePoints(s, pv.viewport);
      const isNorm = s.coordSpace === "norm";
      // Normalized strokes scale width directly with current page CSS width (1000px reference);
      // legacy strokes keep original fitWidth ratio.
      const baseWidth = isNorm
        ? Math.max(0.8, (s.width * pv.viewport.width) / 1000)
        : Math.max(0.8, (s.width * renderWidth) / Math.max(fitWidth, 1));
      const isHl = s.tool === "highlighter" || (s.color.length === 9 && s.width >= 10);

      ctx2d.strokeStyle = s.color;
      ctx2d.fillStyle = s.color;
      ctx2d.lineCap = "round";
      ctx2d.lineJoin = "round";

      const p0 = pts[0]!;
      if (pts.length === 1) {
        const dotR = isHl ? baseWidth / 2 : (baseWidth * (0.45 + 0.95 * p0.p)) / 2;
        ctx2d.beginPath();
        ctx2d.arc(p0.x, p0.y, Math.max(0.5, dotR), 0, Math.PI * 2);
        ctx2d.fill();
        return;
      }

      // Highlighter: single continuous quadratic Bezier path with uniform width so joints never double-darken
      if (isHl) {
        ctx2d.lineWidth = baseWidth;
        ctx2d.beginPath();
        ctx2d.moveTo(p0.x, p0.y);
        if (pts.length === 2) {
          ctx2d.lineTo(pts[1]!.x, pts[1]!.y);
        } else {
          for (let i = 1; i < pts.length - 1; i++) {
            const cur = pts[i]!;
            const next = pts[i + 1]!;
            const mx = (cur.x + next.x) * 0.5;
            const my = (cur.y + next.y) * 0.5;
            ctx2d.quadraticCurveTo(cur.x, cur.y, mx, my);
          }
          const last = pts[pts.length - 1]!;
          ctx2d.lineTo(last.x, last.y);
        }
        ctx2d.stroke();
        return;
      }

      // Pen: smooth variable-width quadratic Bezier segments driven by pressure (or velocity fallback)
      const widthFor = (p: number) => Math.max(0.6, baseWidth * (0.42 + 1.0 * p));
      if (pts.length === 2) {
        const p1 = pts[1]!;
        ctx2d.lineWidth = widthFor((p0.p + p1.p) * 0.5);
        ctx2d.beginPath();
        ctx2d.moveTo(p0.x, p0.y);
        ctx2d.lineTo(p1.x, p1.y);
        ctx2d.stroke();
        return;
      }

      let prevMx = p0.x;
      let prevMy = p0.y;
      for (let i = 1; i < pts.length - 1; i++) {
        const cur = pts[i]!;
        const next = pts[i + 1]!;
        const mx = (cur.x + next.x) * 0.5;
        const my = (cur.y + next.y) * 0.5;
        ctx2d.lineWidth = widthFor(cur.p);
        ctx2d.beginPath();
        ctx2d.moveTo(prevMx, prevMy);
        ctx2d.quadraticCurveTo(cur.x, cur.y, mx, my);
        ctx2d.stroke();
        prevMx = mx;
        prevMy = my;
      }
      const last = pts[pts.length - 1]!;
      ctx2d.lineWidth = widthFor(last.p);
      ctx2d.beginPath();
      ctx2d.moveTo(prevMx, prevMy);
      ctx2d.lineTo(last.x, last.y);
      ctx2d.stroke();
    };

    for (const s of strokesRef.current) drawStroke(s);
    if (ghostRef.current) drawStroke(ghostRef.current);
    if (draftRef.current && draftRef.current.length > 0) {
      drawStroke({
        color: inkColor,
        width: inkWidth,
        tool: inkIsHighlighter ? "highlighter" : "pen",
        coordSpace: "norm",
        points: draftRef.current,
      });
    }
  };

  // Redraw the ink whenever the page render or the saved strokes
  // change; the ghost stroke has been absorbed into the saved list
  // by then, so it can retire.
  useEffect(() => {
    ghostRef.current = null;
    drawInk();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageView, strokes, renderWidth]);

  // Native non-passive touch listener on ink canvas:
  // Blocks scroll/bounce ONLY when stylus (Apple Pencil / S-Pen) touches down or when palm-rejection is turned off.
  // Normal finger touches pass straight through for smooth scrolling & two-finger pinch-zoom!
  useEffect(() => {
    const canvas = inkCanvasRef.current;
    if (!canvas) return;
    const onNativeTouch = (ev: TouchEvent) => {
      if (!inkRef.current) return;
      const hasStylus = Array.from(ev.touches).some(
        (t) => (t as Touch & { touchType?: string }).touchType === "stylus",
      );
      if (hasStylus || !inkPenOnlyRef.current) {
        ev.preventDefault();
      }
    };
    canvas.addEventListener("touchstart", onNativeTouch, { passive: false });
    canvas.addEventListener("touchmove", onNativeTouch, { passive: false });
    return () => {
      canvas.removeEventListener("touchstart", onNativeTouch);
      canvas.removeEventListener("touchmove", onNativeTouch);
    };
  }, [pageView]);

  const toNormInkPoint = (
    clientX: number,
    clientY: number,
    pointerType: string,
    rawPressure: number,
    timeStamp: number,
    isStart: boolean,
  ): InkPoint | null => {
    const canvas = inkCanvasRef.current;
    if (!canvas || !pageView) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));

    const meta = strokeMetaRef.current;
    let p = 0.55;
    // Detect real hardware pressure (stylus reporting pressure != 0 and != constant 0.5)
    const hwValid =
      pointerType === "pen" &&
      Number.isFinite(rawPressure) &&
      rawPressure > 0 &&
      (meta.hasHwPressure || Math.abs(rawPressure - 0.5) > 0.002);
    if (hwValid) {
      meta.hasHwPressure = true;
      const clamped = Math.max(0.12, Math.min(1, rawPressure));
      p = isStart ? clamped : meta.lastP * 0.35 + clamped * 0.65;
    } else if (isStart) {
      p = 0.55;
    } else {
      // Smooth velocity-based fallback when hardware pressure is unavailable (mouse / passive stylus)
      const dt = Math.max(4, timeStamp - meta.lastTime);
      const distPx = Math.hypot((nx - meta.lastX) * rect.width, (ny - meta.lastY) * rect.height);
      const speed = distPx / dt; // px/ms
      const velP = Math.max(0.25, Math.min(0.82, 0.75 - speed * 0.28));
      p = meta.lastP * 0.72 + velP * 0.28;
    }

    meta.lastTime = timeStamp;
    meta.lastX = nx;
    meta.lastY = ny;
    meta.lastP = p;
    return [round4(nx), round4(ny), round3(p)];
  };

  const eraseAtViewport = (vx: number, vy: number) => {
    if (!pageView) return;
    const list = strokesRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i]!;
      if (s.points.length === 0) continue;
      const pts = projectStrokePoints(s, pageView.viewport);
      const strokeW =
        s.coordSpace === "norm"
          ? (s.width * pageView.viewport.width) / 1000
          : (s.width * renderWidth) / Math.max(fitWidth, 1);
      const hitRadius = Math.max(14, strokeW * 0.6 + 10);
      if (pts.length === 1) {
        if (Math.hypot(pts[0]!.x - vx, pts[0]!.y - vy) <= hitRadius) {
          onEraseStroke(i);
          return;
        }
        continue;
      }
      for (let j = 0; j < pts.length - 1; j++) {
        const a = pts[j]!;
        const b = pts[j + 1]!;
        if (distToSegment(vx, vy, a.x, a.y, b.x, b.y) <= hitRadius) {
          onEraseStroke(i);
          return;
        }
      }
    }
  };

  const onInkPointerDown = (e: ReactPointerEvent) => {
    if (!ink || !pageView) return;
    // Palm & finger rejection: in pen-only mode, touch pointers never draw so finger scrolling/pinching works naturally
    if (inkPenOnly && e.pointerType === "touch") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Ignore secondary pointers while a stylus stroke is already in progress
    if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) return;

    const canvas = inkCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }

    if (inkTool === "eraser") {
      eraseAtViewport(e.clientX - rect.left, e.clientY - rect.top);
      return;
    }

    strokeMetaRef.current = {
      lastTime: e.timeStamp,
      lastX: 0,
      lastY: 0,
      lastP: 0.55,
      hasHwPressure: false,
    };
    const pt = toNormInkPoint(e.clientX, e.clientY, e.pointerType, e.pressure, e.timeStamp, true);
    if (!pt) return;
    draftRef.current = [pt];
    drawInk();
  };

  const onInkPointerMove = (e: ReactPointerEvent) => {
    if (!ink || !pageView) return;
    if (inkPenOnly && e.pointerType === "touch") return;
    if (activePointerIdRef.current !== e.pointerId) return;
    if (e.buttons === 0 && e.pointerType !== "pen") return;

    const canvas = inkCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();

    // Use high-frequency coalesced samples when available (120Hz Apple Pencil / S-Pen)
    const native = e.nativeEvent as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] };
    const samples =
      typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    const events: { clientX: number; clientY: number; pressure: number; timeStamp: number }[] =
      samples.length > 0 ? samples : [e];

    if (inkTool === "eraser") {
      for (const ev of events) {
        eraseAtViewport(ev.clientX - rect.left, ev.clientY - rect.top);
      }
      return;
    }

    const draft = draftRef.current;
    if (!draft || draft.length === 0) return;

    let pushed = false;
    for (const ev of events) {
      const pt = toNormInkPoint(
        ev.clientX,
        ev.clientY,
        e.pointerType,
        ev.pressure,
        ev.timeStamp,
        false,
      );
      if (!pt) continue;
      const last = draft[draft.length - 1]!;
      const distPx = Math.hypot((pt[0] - last[0]) * rect.width, (pt[1] - last[1]) * rect.height);
      if (distPx < 1.3) continue;
      draft.push(pt);
      pushed = true;
    }
    if (draft.length > 3500) draft.splice(0, draft.length - 3500);
    if (pushed) drawInk();
  };

  const endInkStroke = (e?: ReactPointerEvent) => {
    if (e && activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
      return;
    }
    activePointerIdRef.current = null;
    if (inkTool === "eraser") return;
    const draft = draftRef.current;
    draftRef.current = null;
    if (!draft || draft.length === 0) {
      drawInk();
      return;
    }
    const stroke: InkStroke = {
      color: inkColor,
      width: inkWidth,
      tool: inkIsHighlighter ? "highlighter" : "pen",
      coordSpace: "norm",
      points: draft,
    };
    ghostRef.current = stroke;
    drawInk();
    onCommitStroke(stroke);
  };

  const vp = pageView?.viewport;
  const scale = vp?.scale ?? 1;

  // Resolve visual anchor rects + collision-free margin pin positions for notes on this page
  const anchoredNotes = useMemo(() => {
    if (!vp || !pageView) return [];
    const list: {
      note: FreeNoteItem;
      index: number;
      rects: NoteAnchorRect[];
      pinY: number;
    }[] = [];
    pageNotes.forEach((note, idx) => {
      const rects =
        note.rects && note.rects.length > 0
          ? note.rects
          : note.quote
            ? matchQuoteRects(note.quote, pageView.sentences, vp)
            : [];
      if (rects.length > 0) {
        list.push({
          note,
          index: idx + 1,
          rects,
          pinY: rects[0]!.y,
        });
      }
    });
    list.sort((a, b) => a.pinY - b.pinY);
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1]!;
      const cur = list[i]!;
      if (cur.pinY - prev.pinY < 0.034) {
        cur.pinY = Math.min(0.95, prev.pinY + 0.034);
      }
    }
    return list;
  }, [pageNotes, pageView, vp]);

  if (docError) {
    return (
      <p className="py-16 text-center leading-relaxed text-[var(--dim)]">
        原稿打开失败，稍后再试。
        <br />
        <span className="text-sm">反复失败的话，把这篇删掉重新导入一次。</span>
      </p>
    );
  }

  const toRect = (box: WordBox, extendToX?: number) => {
    const [vx, vy] = vp!.convertToViewportPoint(box.x0, box.y);
    return {
      left: vx,
      top: vy - box.h * scale * 0.95,
      width: Math.max(((extendToX ?? box.x1) - box.x0) * scale, 4),
      height: box.h * scale * 1.35,
    };
  };

  return (
    <div className="w-full">
      <div
        role="group"
        aria-label="原稿缩放"
        className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1"
      >
        <div className="flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setFitMode("width");
              setZoomIdx(2);
            }}
            className={`rounded-full px-3 py-1 font-medium transition ${
              fitMode === "width"
                ? "bg-[var(--accent)] text-white"
                : "text-[var(--dim)] hover:text-[var(--text)]"
            }`}
          >
            自适应页宽
          </button>
          <button
            type="button"
            onClick={() => {
              setFitMode("page");
              setZoomIdx(2);
            }}
            className={`rounded-full px-3 py-1 font-medium transition ${
              fitMode === "page"
                ? "bg-[var(--accent)] text-white"
                : "text-[var(--dim)] hover:text-[var(--text)]"
            }`}
          >
            整页预览
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="缩小原稿"
            disabled={zoomIdx <= 0}
            onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
            className="h-8 w-8 rounded-full border border-[var(--border)] bg-[var(--surface)] text-lg leading-none transition hover:border-[var(--accent)] disabled:opacity-35"
          >
            −
          </button>
          <button
            type="button"
            aria-label="恢复适宽 100%"
            onClick={() => setZoomIdx(2)}
            className="h-8 min-w-16 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-semibold tabular-nums transition hover:border-[var(--accent)]"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            aria-label="放大原稿"
            disabled={zoomIdx >= ZOOM_LEVELS.length - 1}
            onClick={() =>
              setZoomIdx((i) => Math.min(ZOOM_LEVELS.length - 1, i + 1))
            }
            className="h-8 w-8 rounded-full border border-[var(--border)] bg-[var(--surface)] text-lg leading-none transition hover:border-[var(--accent)] disabled:opacity-35"
          >
            +
          </button>
        </div>
      </div>
      <div
        ref={scrollRef}
        onScroll={() => {
          const sc = scrollRef.current;
          if (!sc) return;
          const max = sc.scrollWidth - sc.clientWidth;
          anchorRef.current = max > 0 ? sc.scrollLeft / max : 0;
        }}
        className="w-full overflow-x-auto pb-2"
      >
        <div
          className={`w-fit overflow-hidden rounded-xl border border-[var(--border)] bg-white shadow-[var(--shadow-md)] ${renderWidth <= usableWidth ? "mx-auto" : "mx-2"}`}
        >
        <div
          ref={pageBoxRef}
          className={`relative ${mode === "select" && !ink ? "select-text" : "select-none"}`}
          style={
            renderWidth > 0
              ? { width: renderWidth, height: pageView?.cssHeight || undefined }
              : undefined
          }
          onMouseDown={() => {
            if (mode === "select" && !ink) {
              textLayerRef.current?.classList.add("selecting");
            }
          }}
        >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={ariaLabel}
          className="block h-full w-full bg-white"
        />
        {/* Anchored Sentence Highlights / Underlines (multiply keeps PDF black ink 100% crisp) */}
        {vp && anchoredNotes.length > 0 && (
          <div
            className="pointer-events-none absolute inset-0 z-[1]"
            style={{ mixBlendMode: "multiply" }}
          >
            {anchoredNotes.map(({ note, rects }) => {
              const pal = NOTE_PALETTE[note.color ?? "gold"];
              const style = note.markStyle ?? "highlight";
              const isFocused = activeNoteId === note.id || openPinId === note.id;
              return rects.map((r, ri) => (
                <div
                  key={`${note.id}-r-${ri}`}
                  ref={
                    ri === 0
                      ? (el) => {
                          markRefs.current[note.id] = el;
                        }
                      : undefined
                  }
                  className={`absolute transition-colors duration-200 ${
                    style === "highlight" ? "rounded-[3px]" : ""
                  } ${isFocused && style === "highlight" ? "note-anchor-pulse" : ""}`}
                  style={{
                    left: `${r.x * 100}%`,
                    top: `${r.y * 100}%`,
                    width: `${r.w * 100}%`,
                    height:
                      style === "underline"
                        ? `calc(${r.h * 100}% + 1.5px)`
                        : `${r.h * 100}%`,
                    background:
                      style === "highlight"
                        ? isFocused
                          ? pal.fillActive
                          : pal.fill
                        : "transparent",
                    borderBottom:
                      style === "underline"
                        ? isFocused
                          ? `2px solid ${pal.line}`
                          : `1.5px solid ${pal.line}cc`
                        : "none",
                  }}
                />
              ));
            })}
          </div>
        )}
        {vp && mode === "select" && !ink && (
          <div ref={textLayerRef} className="textLayer" />
        )}
        {vp && mode !== "select" && (
          <div
            className="absolute inset-0"
            aria-hidden={false}
            style={ink ? { pointerEvents: "none" } : undefined}
          >
            {pageView.sentences.map((sentence, si) => {
              const entries = sentence.words.flatMap((w, wi) =>
                w.boxes.map((box, bi) => ({ w, wi, box, bi })),
              );
              return entries.map(({ w, wi, box, bi }, ei) => {
                const word = cleanWord(w.text);
                const citeNums =
                  referencesMap && referencesMap.size > 0
                    ? parseCitationNumbers(w.text, sentence.text)
                    : [];
                const isCite = citeNums.length > 0;
                if (mode === "word" && !word && !isCite) return null;
                const next = entries[ei + 1];
                const extendToX =
                  mode === "sentence" &&
                  !isCite &&
                  next &&
                  Math.abs(next.box.y - box.y) <= 2.5 &&
                  next.box.x0 >= box.x0
                    ? next.box.x0
                    : undefined;
                const rect = toRect(box, extendToX);
                const isWordSelected =
                  mode === "word" &&
                  !isCite &&
                  wordSelection != null &&
                  wordSelection.sentence === sentence.text &&
                  wordSelection.word.toLowerCase() === word.toLowerCase();
                const isSentenceSelected =
                  mode === "sentence" && !isCite && sentenceSelection === sentence.text;
                const isSaved =
                  mode === "word" &&
                  !isCite &&
                  word !== "" &&
                  matchesSavedWord(word, savedWords);
                return (
                  <button
                    key={`${si}-${wi}-${bi}`}
                    type="button"
                    aria-label={
                      isCite
                        ? `查看引用 [${citeNums.join(", ")}]`
                        : mode === "word"
                          ? `查词 ${word}`
                          : `解释句子：${sentence.text.slice(0, 60)}`
                    }
                    onClick={(e) => {
                      if (isCite) {
                        e.stopPropagation();
                        setOpenCite({
                          nums: citeNums,
                          left: rect.left + rect.width / 2,
                          top: rect.top,
                        });
                        return;
                      }
                      setOpenCite(null);
                      if (mode === "word") onWord(word, sentence.text);
                      else onSentence(sentence.text);
                    }}
                    className={`absolute min-h-0 cursor-pointer rounded-[2px] p-0 transition-colors ${
                      isCite ? "hover:bg-[var(--accent2-soft)]" : "hover:bg-[var(--accent-soft)]"
                    }`}
                    style={{
                      left: rect.left,
                      top: rect.top,
                      width: rect.width,
                      height: rect.height,
                      background:
                        isWordSelected || isSentenceSelected
                          ? mode === "word"
                            ? "var(--accent-soft)"
                            : "var(--accent2-soft)"
                          : undefined,
                      borderBottom: isCite
                        ? "1.5px dotted var(--accent2)"
                        : isSaved
                          ? "2px dotted var(--accent)"
                          : undefined,
                    }}
                  />
                );
              });
            })}
          </div>
        )}
        {vp && (
          <canvas
            ref={inkCanvasRef}
            aria-hidden="true"
            className="absolute inset-0 h-full w-full"
            style={{
              mixBlendMode: "multiply",
              touchAction: ink ? (inkPenOnly ? "pan-x pan-y pinch-zoom" : "none") : undefined,
              pointerEvents: ink ? "auto" : "none",
              cursor: ink
                ? inkTool === "eraser"
                  ? "cell"
                  : "crosshair"
                : undefined,
            }}
            onPointerDown={onInkPointerDown}
            onPointerMove={onInkPointerMove}
            onPointerUp={(e) => endInkStroke(e)}
            onPointerCancel={(e) => endInkStroke(e)}
          />
        )}
        {/* Interactive Margin Anchor Pins & Floating Marginalia Card */}
        {vp && !ink && anchoredNotes.length > 0 && (
          <div className="pointer-events-none absolute inset-0 z-20">
            {anchoredNotes.map(({ note, index, pinY }) => {
              const pal = NOTE_PALETTE[note.color ?? "gold"];
              const isOpen = openPinId === note.id;
              const style = note.markStyle ?? "highlight";
              const openUpward = pinY > 0.68;
              return (
                <div
                  key={`pin-${note.id}`}
                  className="pointer-events-auto absolute right-1.5"
                  style={{ top: `${pinY * 100}%` }}
                >
                  <button
                    type="button"
                    title={note.title || note.content || "查看旁注"}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenPinId(isOpen ? null : note.id);
                    }}
                    className={`mono flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold shadow-sm transition-transform hover:scale-110 ${
                      isOpen ? "scale-110 ring-2 ring-[var(--text)]/25" : ""
                    }`}
                    style={{
                      backgroundColor: pal.badgeBg,
                      color: pal.badgeText,
                      border: `1.5px solid ${pal.line}`,
                    }}
                  >
                    {index}
                  </button>

                  {isOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`glass-bar absolute right-7 z-30 w-72 max-w-[78vw] rounded-2xl border border-[var(--border)] p-3.5 text-left text-xs text-[var(--text)] shadow-[var(--shadow-lg)] ${
                        openUpward ? "bottom-0" : "top-0"
                      }`}
                      style={{ borderLeft: `3.5px solid ${pal.line}` }}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className="mono inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold"
                            style={{ backgroundColor: pal.badgeBg, color: pal.badgeText }}
                          >
                            {index}
                          </span>
                          <span className="truncate font-semibold">
                            {note.title || "句旁批注"}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setOpenPinId(null)}
                          className="rounded p-0.5 text-[var(--dim)] hover:text-[var(--text)]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {note.content ? (
                        <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--text)]">
                          {note.content}
                        </p>
                      ) : (
                        <p className="text-[11px] italic text-[var(--dim)]">仅高亮标记（点击下方可补充笔记）</p>
                      )}

                      {note.quote && (
                        <p className="serif-en mt-2 line-clamp-2 border-l-2 border-[var(--border)] pl-2 text-[11px] italic text-[var(--dim)]">
                          “{note.quote}”
                        </p>
                      )}

                      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2">
                        {onUpdateNoteStyle ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              title={style === "highlight" ? "切换为下划线" : "切换为荧光笔"}
                              onClick={() =>
                                onUpdateNoteStyle(note.id, {
                                  markStyle: style === "highlight" ? "underline" : "highlight",
                                })
                              }
                              className="inline-flex items-center gap-0.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] text-[var(--dim)] hover:text-[var(--text)]"
                            >
                              {style === "highlight" ? (
                                <>
                                  <Highlighter className="h-2.5 w-2.5" /> 荧光
                                </>
                              ) : (
                                <>
                                  <Underline className="h-2.5 w-2.5" /> 划线
                                </>
                              )}
                            </button>
                            <div className="flex items-center gap-1">
                              {COLOR_ORDER.map((c) => (
                                <button
                                  key={c}
                                  type="button"
                                  title={NOTE_PALETTE[c].label}
                                  onClick={() => onUpdateNoteStyle(note.id, { color: c })}
                                  className={`h-3 w-3 rounded-full transition ${
                                    (note.color ?? "gold") === c ? "scale-125 ring-1 ring-[var(--text)]" : "opacity-65 hover:opacity-100"
                                  }`}
                                  style={{ backgroundColor: NOTE_PALETTE[c].dot }}
                                />
                              ))}
                            </div>
                          </div>
                        ) : (
                          <span />
                        )}

                        {onOpenNoteInSidebar && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpenPinId(null);
                              onOpenNoteInSidebar(note.id);
                            }}
                            className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--accent2)] hover:underline"
                          >
                            去侧栏编辑 <ArrowUpRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {/* Floating Selection Popover anchored directly above the selected sentence */}
        {vp && mode === "select" && !ink && selectedText && (() => {
          const r0 = selectedRects[0] ?? { x: 0.15, y: 0.25, w: 0.7, h: 0.03 };
          const rLast = selectedRects[selectedRects.length - 1] ?? r0;
          const placeBelow = r0.y < 0.16;
          const centerX = (r0.x + r0.w / 2) * renderWidth;
          const popWidth = Math.min(inlineComposerOpen ? 390 : 350, Math.max(240, renderWidth - 20));
          const leftPx = Math.max(10, Math.min(centerX - popWidth / 2, renderWidth - popWidth - 10));
          const topPx = placeBelow
            ? Math.min((rLast.y + rLast.h) * pageView.cssHeight + 10, pageView.cssHeight - 60)
            : Math.max(8, r0.y * pageView.cssHeight - 10);

          const commitInline = (overrideColor?: NoteColor, emptyOnly = false) => {
            if (!onQuickAddNote) return;
            onQuickAddNote({
              quote: selectedText,
              content: emptyOnly ? "" : inlineContent.trim(),
              rects: selectedRects,
              markStyle: inlineStyle,
              color: overrideColor ?? inlineColor,
            });
            setSelectedText("");
            setSelectedRects([]);
            setInlineContent("");
            setInlineComposerOpen(false);
            window.getSelection()?.removeAllRanges();
          };

          return (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="glass-bar absolute z-40 overflow-hidden rounded-2xl border border-[var(--border)] text-xs text-[var(--text)] shadow-[var(--shadow-lg)]"
              style={{
                left: leftPx,
                top: topPx,
                width: popWidth,
                transform: placeBelow ? undefined : "translateY(-100%)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-2">
                {onQuickAddNote && (
                  <div className="flex items-center gap-1.5">
                    {COLOR_ORDER.map((c) => (
                      <button
                        key={c}
                        type="button"
                        title={`一键${NOTE_PALETTE[c].label}高亮`}
                        onClick={() => commitInline(c, true)}
                        className="h-4 w-4 rounded-full border border-black/15 transition-transform hover:scale-125"
                        style={{ backgroundColor: NOTE_PALETTE[c].dot }}
                      />
                    ))}
                    <span className="mx-0.5 h-3.5 w-px bg-[var(--border)]" />
                    <button
                      type="button"
                      onClick={() => setInlineComposerOpen((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--emerald)] px-2 py-1 text-[11px] font-semibold text-white transition hover:opacity-90"
                    >
                      <MessageSquarePlus className="h-3 w-3" /> 批注
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(selectedText);
                      setCopiedBanner(true);
                      window.setTimeout(() => setCopiedBanner(false), 1600);
                    }}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-medium hover:border-[var(--accent2)]"
                  >
                    {copiedBanner ? "已复制" : "复制"}
                  </button>
                  {onQuoteToNote && (
                    <button
                      type="button"
                      onClick={() => {
                        onQuoteToNote(selectedText, selectedRects);
                        setSelectedText("");
                        setSelectedRects([]);
                        setInlineComposerOpen(false);
                        window.getSelection()?.removeAllRanges();
                      }}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-medium hover:border-[var(--emerald)] hover:text-[var(--emerald)]"
                    >
                      侧栏
                    </button>
                  )}
                  {onLookupTerm && (
                    <button
                      type="button"
                      onClick={() => {
                        const normSel = selectedText.trim().replace(/\s+/g, " ");
                        const selLower = normSel.toLowerCase();
                        const matched =
                          pageView?.sentences.find((s) =>
                            s.text.replace(/\s+/g, " ").toLowerCase().includes(selLower),
                          )?.text ?? normSel;
                        onLookupTerm(normSel, matched);
                        setSelectedText("");
                        setSelectedRects([]);
                        setInlineComposerOpen(false);
                        window.getSelection()?.removeAllRanges();
                      }}
                      className="rounded-lg bg-[var(--accent2)] px-2 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                    >
                      查术语
                    </button>
                  )}
                  {onAskSelection && (
                    <button
                      type="button"
                      onClick={() => {
                        onAskSelection(selectedText);
                        setSelectedText("");
                        setSelectedRects([]);
                        setInlineComposerOpen(false);
                      }}
                      className="rounded-lg bg-[var(--accent)] px-2 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                    >
                      提问
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedText("");
                      setSelectedRects([]);
                      setInlineComposerOpen(false);
                      window.getSelection()?.removeAllRanges();
                    }}
                    className="px-1 py-0.5 text-[var(--dim)] hover:text-[var(--text)]"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {inlineComposerOpen && onQuickAddNote && (
                <div className="border-t border-[var(--border)] bg-[var(--bg-subtle)]/85 px-3 py-2.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5">
                      <button
                        type="button"
                        onClick={() => setInlineStyle("highlight")}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                          inlineStyle === "highlight"
                            ? "bg-[var(--text)] text-[var(--bg)]"
                            : "text-[var(--dim)] hover:text-[var(--text)]"
                        }`}
                      >
                        <Highlighter className="h-3 w-3" /> 荧光笔
                      </button>
                      <button
                        type="button"
                        onClick={() => setInlineStyle("underline")}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                          inlineStyle === "underline"
                            ? "bg-[var(--text)] text-[var(--bg)]"
                            : "text-[var(--dim)] hover:text-[var(--text)]"
                        }`}
                      >
                        <Underline className="h-3 w-3" /> 下划线
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {COLOR_ORDER.map((c) => (
                        <button
                          key={c}
                          type="button"
                          title={NOTE_PALETTE[c].label}
                          onClick={() => setInlineColor(c)}
                          className={`h-4 w-4 rounded-full border-2 transition ${
                            inlineColor === c ? "scale-125 border-[var(--text)]" : "border-transparent opacity-75 hover:opacity-100"
                          }`}
                          style={{ backgroundColor: NOTE_PALETTE[c].dot }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <textarea
                      rows={2}
                      autoFocus
                      value={inlineContent}
                      onChange={(e) => setInlineContent(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                          e.preventDefault();
                          commitInline();
                        }
                      }}
                      placeholder="写下对这句话的思考（Ctrl+Enter 保存）…"
                      className="flex-1 resize-none rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs leading-relaxed outline-none focus:border-[var(--emerald)]"
                    />
                    <button
                      type="button"
                      onClick={() => commitInline()}
                      className="self-end rounded-xl bg-[var(--emerald)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90"
                    >
                      保存
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
        {/* Floating Citation Quick-View Popover */}
        {vp && openCite && referencesMap && (() => {
          const popW = Math.min(390, Math.max(250, renderWidth - 20));
          const leftPx = Math.max(10, Math.min(openCite.left - popW / 2, renderWidth - popW - 10));
          const placeBelow = openCite.top < 170;
          const topPx = placeBelow ? openCite.top + 22 : Math.max(10, openCite.top - 10);
          return (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="glass-bar absolute z-40 max-h-[320px] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border)] p-3.5 text-xs text-[var(--text)] shadow-[var(--shadow-lg)]"
              style={{
                left: leftPx,
                top: topPx,
                width: popW,
                transform: placeBelow ? undefined : "translateY(-100%)",
              }}
            >
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--border)] pb-1.5">
                <span className="mono text-[11px] font-bold text-[var(--accent2)]">
                  引用 [{openCite.nums.join(", ")}]
                </span>
                <button
                  type="button"
                  aria-label="关闭引用预览"
                  onClick={() => setOpenCite(null)}
                  className="rounded-md px-1.5 py-0.5 text-[11px] text-[var(--dim)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text)]"
                >
                  ×
                </button>
              </div>
              <div className="space-y-2.5">
                {openCite.nums.map((num) => {
                  const ref = referencesMap.get(num);
                  if (!ref) {
                    return (
                      <div key={num} className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-[11px] text-[var(--dim)]">
                        [{num}] 未在参考文献区匹配到该编号
                      </div>
                    );
                  }
                  return (
                    <div key={num} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="serif-en font-semibold leading-snug text-[var(--text)]">
                          <span className="mono mr-1 text-[var(--accent2)]">[{ref.num}]</span>
                          {ref.title}
                        </p>
                      </div>
                      {ref.authors && (
                        <p className="mt-1 line-clamp-2 text-[11px] text-[var(--dim)]">{ref.authors}</p>
                      )}
                      {ref.venueYear && (
                        <p className="mono mt-0.5 text-[10px] text-[var(--dim)]">{ref.venueYear}</p>
                      )}
                      <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-1.5">
                        {onJumpToPage && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpenCite(null);
                              onJumpToPage(ref.page);
                            }}
                            className="font-medium text-[var(--accent2)] hover:underline"
                          >
                            跳到参考文献 p.{ref.page + 1} ›
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(`[${ref.num}] ${ref.raw}`);
                            setCopiedCite(ref.num);
                            window.setTimeout(() => setCopiedCite(null), 1500);
                          }}
                          className="text-[11px] text-[var(--dim)] hover:text-[var(--text)]"
                        >
                          {copiedCite === ref.num ? "已复制" : "复制条目"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {!doc && (
          <p className="absolute inset-x-0 top-16 text-center text-[var(--dim)]">
            加载中…
          </p>
        )}
        </div>
        </div>
      </div>
      {pageError && (
        <p className="pt-3 text-center text-sm text-[var(--accent)]">
          该页渲染失败，请切换页面重试。
        </p>
      )}
      {doc && pageView && pageView.sentences.length === 0 && !pageError && (
        <p className="pt-3 text-center text-xs text-[var(--dim)]">
          当前页未检测到可选文本。
        </p>
      )}
    </div>
  );
}
