import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import katex from "katex";
import {
  getDocument,
  type PDFDocumentProxy,
  type PageViewport,
  type RenderTask,
} from "pdfjs-dist";
import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  EyeOff,
  FastForward,
  Loader2,
  Minus,
  Plus,
  Quote,
  RefreshCw,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { api, type BilingualBlock, type PaperDetail } from "../api";
import { computeBlocksFingerprint, type SourceBlock } from "../bilingual";
import { loadLocalPdfBuffer } from "../localStore";
import {
  buildPlacedParagraphs,
  ensureWorker,
  type PlacedParagraph,
  type RawItem,
} from "../pdfImport";

const ZOOM_LEVELS = [0.75, 0.85, 1, 1.25, 1.5, 2];

interface RenderedPageState {
  viewport: PageViewport;
  paragraphs: PlacedParagraph[];
  cssHeight: number;
}

/** Inline-only KaTeX renderer safe for tight PDF bounding boxes (no vertical block padding). */
function InlinePdfMath({ text }: { text: string }) {
  const parts = useMemo(
    () => text.split(/(\$\$[^$]+?\$\$|\$[^$\n]+?\$)/g),
    [text],
  );
  return (
    <>
      {parts.map((tok, i) => {
        if (tok.startsWith("$$") && tok.endsWith("$$") && tok.length > 4) {
          const html = katex.renderToString(tok.slice(2, -2).trim(), {
            displayMode: false,
            throwOnError: false,
          });
          return (
            <span
              key={i}
              className="mx-0.5 inline-block align-baseline"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        if (tok.startsWith("$") && tok.endsWith("$") && tok.length > 2) {
          const html = katex.renderToString(tok.slice(1, -1), {
            displayMode: false,
            throwOnError: false,
          });
          return (
            <span
              key={i}
              className="mx-0.5 align-baseline"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return <span key={i}>{tok}</span>;
      })}
    </>
  );
}

/**
 * Renders one translated Chinese paragraph inside the exact bounding box of its
 * original English paragraph on the PDF page, auto-fitting font size so it never
 * spills into adjacent columns, figures, or formulas.
 */
function FittedOverlayBlock({
  para,
  zh,
  left,
  top,
  width,
  height,
  scale,
  isSelected,
  isPending,
  onSelect,
}: {
  para: PlacedParagraph;
  zh: string;
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
  isSelected: boolean;
  isPending: boolean;
  onSelect: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);

  const basePx = useMemo(() => {
    const ratio =
      para.kind === "title"
        ? 0.9
        : para.kind === "heading"
          ? 0.94
          : para.kind === "reference"
            ? 0.92
            : 0.93;
    return Math.max(7.5, Math.min(30, para.fontSize * scale * ratio));
  }, [para.fontSize, para.kind, scale]);

  const [fittedPx, setFittedPx] = useState(basePx);
  const [lineHeight, setLineHeight] = useState(para.kind === "title" || para.kind === "heading" ? 1.24 : 1.34);
  const [clipped, setClipped] = useState(false);

  // Synchronously fit Chinese text inside the exact PDF bounding box before paint
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || !zh) return;

    const minPx = Math.max(6.2, basePx * 0.62);
    const startLh = para.kind === "title" || para.kind === "heading" ? 1.24 : 1.34;
    let px = basePx;
    let lh = startLh;

    el.style.fontSize = `${px}px`;
    el.style.lineHeight = String(lh);

    // Step down font size and line-height until content fits within the box height
    let guard = 0;
    while (el.scrollHeight > height + 2 && px > minPx && guard < 18) {
      guard++;
      px = Math.max(minPx, px * 0.92);
      if (guard >= 4 && lh > 1.14) {
        lh = Math.max(1.12, lh - 0.04);
      }
      el.style.fontSize = `${px}px`;
      el.style.lineHeight = String(lh);
    }

    // Final slight line-height tightening if still barely tall
    if (el.scrollHeight > height + 2 && lh > 1.08) {
      lh = 1.08;
      el.style.lineHeight = String(lh);
    }

    setFittedPx(px);
    setLineHeight(lh);
    setClipped(el.scrollHeight > height + 3);
  }, [zh, width, height, basePx, para.kind]);

  if (!zh) {
    // Still translating -> show subtle translucent highlight over original English without erasing it
    if (!isPending) return null;
    return (
      <div
        style={{
          left: `${left}px`,
          top: `${top}px`,
          width: `${width}px`,
          height: `${height}px`,
        }}
        className="pointer-events-none absolute rounded-[2px] bg-amber-400/12 ring-1 ring-amber-500/20 animate-pulse"
      />
    );
  }

  const isHeadingLike = para.kind === "title" || para.kind === "heading";

  return (
    <div
      ref={boxRef}
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      title="点击查看原文与操作"
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        minHeight: `${height}px`,
        height: isSelected && clipped ? "auto" : `${height}px`,
        backgroundColor: "#ffffff",
        color: "#141619",
        zIndex: isSelected ? 25 : 5,
      }}
      className={`absolute cursor-pointer select-text rounded-[2px] px-[1.5px] transition-shadow ${
        isSelected
          ? "overflow-visible shadow-[0_4px_18px_rgba(0,0,0,0.22)] ring-2 ring-[#b83b2e]"
          : clipped
            ? "overflow-hidden hover:z-20 hover:h-auto hover:overflow-visible hover:shadow-[0_3px_14px_rgba(0,0,0,0.16)] hover:ring-1 hover:ring-[#2b4c7e]/50"
            : "overflow-visible hover:ring-1 hover:ring-[#2b4c7e]/45"
      }`}
    >
      <div
        ref={textRef}
        style={{
          fontSize: `${fittedPx}px`,
          lineHeight,
          fontFamily:
            para.kind === "reference"
              ? '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif'
              : '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "PingFang SC", serif',
          fontWeight: isHeadingLike ? 700 : 400,
          textAlign: para.centered ? "center" : isHeadingLike ? "left" : "justify",
          textIndent: para.indented ? "2em" : undefined,
          wordBreak: "break-word",
          overflowWrap: "anywhere",
          letterSpacing: isHeadingLike ? "0.01em" : "0",
        }}
      >
        <InlinePdfMath text={zh} />
      </div>
    </div>
  );
}

export function TranslatedPdfPage({
  paper,
  url,
  pageIdx,
  pdfFilter,
  aiConfigured,
  showZoomBar = true,
  onOpenSettings,
  onExplainBlock,
  onQuoteToNote,
}: {
  paper: PaperDetail;
  url: string;
  pageIdx: number;
  pdfFilter: "none" | "warm" | "dark";
  aiConfigured: boolean;
  showZoomBar?: boolean;
  onOpenSettings: () => void;
  onExplainBlock: (englishText: string) => void;
  onQuoteToNote: (text: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [containerWidth, setContainerWidth] = useState(0);
  const [zoomIdx, setZoomIdx] = useState(2); // 100%
  const zoom = ZOOM_LEVELS[zoomIdx] ?? 1;

  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [docError, setDocError] = useState(false);
  const [pageView, setPageView] = useState<RenderedPageState | null>(null);
  const [pageError, setPageError] = useState(false);

  const [blocks, setBlocks] = useState<BilingualBlock[]>([]);
  const [status, setStatus] = useState<"idle" | "checking" | "translating" | "ready" | "error">("checking");
  const [cachedHit, setCachedHit] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showOverlay, setShowOverlay] = useState(true);

  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [retryingIdx, setRetryingIdx] = useState<number | null>(null);
  const [prefetchState, setPrefetchState] = useState<"idle" | "loading" | "done">("idle");

  const requestTokenRef = useRef(0);

  // Measure container width identically to PdfOverlay so side-by-side pages match 1:1
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const usableWidth = Math.max(0, containerWidth - 16);
  const fitWidth = usableWidth <= 0 ? 0 : Math.min(usableWidth, 1180);
  const renderWidth = Math.round(fitWidth * zoom);

  // Load PDF document once per paper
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
        const loaded = await getDocument({ data: new Uint8Array(buf) }).promise;
        if (!cancelled) setDoc(loaded);
      } catch {
        if (!cancelled) setDocError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  // Render PDF canvas + extract exact PlacedParagraph bounding boxes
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
        setPageView((prev) =>
          prev && Math.abs(prev.cssHeight - cssVp.height) < 2 && prev.paragraphs.length > 0
            ? { ...prev, viewport: cssVp, cssHeight: cssVp.height }
            : { viewport: cssVp, paragraphs: [], cssHeight: cssVp.height },
        );
        const ctx2d = canvas.getContext("2d");
        if (!ctx2d) return;
        task = page.render({ canvasContext: ctx2d, viewport: renderVp });
        try {
          await task.promise;
        } catch {
          if (cancelled) return;
          throw new Error("render failed");
        }
        if (cancelled) return;
        const tc = await page.getTextContent();
        if (cancelled) return;
        const items = (tc.items as unknown as RawItem[]).filter(
          (it) => typeof it.str === "string" && it.str.trim().length > 0,
        );
        const paragraphs = buildPlacedParagraphs(items, base.width, pageIdx === 0);
        setPageView({
          viewport: cssVp,
          paragraphs,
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

  const paragraphs = pageView?.paragraphs ?? [];
  const sourceBlocks: SourceBlock[] = useMemo(
    () =>
      paragraphs.map((p) => ({
        idx: p.idx,
        kind: p.kind,
        label: p.label,
        en: p.text,
      })),
    [paragraphs],
  );
  const fingerprint = useMemo(() => computeBlocksFingerprint(sourceBlocks), [sourceBlocks]);

  // Translate or load cached spatial blocks whenever the page's paragraphs are ready
  const runTranslate = useCallback(
    async (force: boolean) => {
      if (sourceBlocks.length === 0) return;
      const token = ++requestTokenRef.current;
      setErrorMsg(null);
      setSelectedIdx(null);

      if (!force) {
        setStatus("checking");
        try {
          const { translation } = await api.getPageTranslation(paper.id, pageIdx, "pdf2");
          if (requestTokenRef.current !== token) return;
          if (
            translation &&
            translation.fingerprint === fingerprint &&
            translation.blocks.length === sourceBlocks.length &&
            translation.blocks.some((b) => b.zh.trim().length > 0)
          ) {
            setBlocks(translation.blocks);
            setCachedHit(true);
            setStatus("ready");
            return;
          }
        } catch {
          // fall through to translate
        }
      }

      setBlocks(sourceBlocks.map((b) => ({ ...b, zh: "" })));
      setCachedHit(false);

      if (!aiConfigured) {
        setStatus("idle");
        return;
      }

      setStatus("translating");
      try {
        const res = await api.translatePage(paper.id, pageIdx, {
          force,
          paperTitle: paper.title,
          sourceBlocks,
          scope: "pdf2",
          onPartial: (partialBlocks) => {
            if (requestTokenRef.current === token) {
              setBlocks(partialBlocks);
            }
          },
        });
        if (requestTokenRef.current !== token) return;
        setBlocks(res.translation.blocks);
        setCachedHit(res.cached);
        setStatus("ready");
      } catch (err) {
        if (requestTokenRef.current !== token) return;
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setStatus("error");
      }
    },
    [aiConfigured, fingerprint, pageIdx, paper.id, paper.title, sourceBlocks],
  );

  // Reset per-page transient UI on page flip
  useEffect(() => {
    setSelectedIdx(null);
    setPrefetchState("idle");
    setBlocks([]);
    setErrorMsg(null);
    setStatus("checking");
  }, [pageIdx]);

  // Trigger cache load / translation once paragraphs are extracted for this page
  useEffect(() => {
    if (sourceBlocks.length > 0) {
      void runTranslate(false);
    }
  }, [runTranslate, sourceBlocks.length]);

  // Check if next page is already cached under "pdf2" scope
  useEffect(() => {
    const nextPage = pageIdx + 1;
    if (!doc || nextPage >= paper.pageCount) return;
    let alive = true;
    api
      .getPageTranslation(paper.id, nextPage, "pdf2")
      .then(({ translation }) => {
        if (!alive) return;
        if (translation && translation.blocks.some((b) => b.zh.trim().length > 0)) {
          setPrefetchState("done");
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [doc, pageIdx, paper.id, paper.pageCount]);

  const handlePrefetchNext = async () => {
    const nextPage = pageIdx + 1;
    if (!doc || nextPage >= paper.pageCount || prefetchState === "loading") return;
    setPrefetchState("loading");
    try {
      const nextPdfPage = await doc.getPage(nextPage + 1);
      const base = nextPdfPage.getViewport({ scale: 1 });
      const tc = await nextPdfPage.getTextContent();
      const items = (tc.items as unknown as RawItem[]).filter(
        (it) => typeof it.str === "string" && it.str.trim().length > 0,
      );
      const nextParas = buildPlacedParagraphs(items, base.width, nextPage === 0);
      const nextSourceBlocks: SourceBlock[] = nextParas.map((p) => ({
        idx: p.idx,
        kind: p.kind,
        label: p.label,
        en: p.text,
      }));
      if (nextSourceBlocks.length > 0) {
        await api.translatePage(paper.id, nextPage, {
          force: false,
          paperTitle: paper.title,
          sourceBlocks: nextSourceBlocks,
          scope: "pdf2",
        });
      }
      setPrefetchState("done");
    } catch {
      setPrefetchState("idle");
    }
  };

  const handleRetryBlock = async (idx: number) => {
    if (retryingIdx !== null || sourceBlocks.length === 0) return;
    setRetryingIdx(idx);
    try {
      const { translation } = await api.retranslateBlock(paper.id, pageIdx, idx, {
        paperTitle: paper.title,
        sourceBlocks,
        scope: "pdf2",
      });
      setBlocks(translation.blocks);
      setCachedHit(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRetryingIdx(null);
    }
  };

  const handleCopy = (idx: number, text: string) => {
    if (!text) return;
    void navigator.clipboard?.writeText(text);
    setCopiedIdx(idx);
    window.setTimeout(() => {
      setCopiedIdx((cur) => (cur === idx ? null : cur));
    }, 1400);
  };

  const zhByIdx = useMemo(() => {
    const m = new Map<number, string>();
    for (const b of blocks) m.set(b.idx, b.zh);
    return m;
  }, [blocks]);

  const translatedCount = blocks.filter((b) => b.zh.trim().length > 0).length;
  const selectedPara = selectedIdx != null ? paragraphs[selectedIdx] ?? null : null;
  const selectedZh = selectedIdx != null ? zhByIdx.get(selectedIdx) ?? "" : "";

  return (
    <div className="w-full">
      {/* Compact Top Control Bar for In-Place Translated PDF */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-semibold text-[var(--text)]">原版排版中文</span>
          <span className="mono tabular-nums rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--dim)]">
            p.{pageIdx + 1} · {paragraphs.length} 块
          </span>
          {status === "translating" && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)]">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              <span className="mono tabular-nums">
                {translatedCount}/{paragraphs.length}
              </span>
            </span>
          )}
          {status === "ready" && cachedHit && paragraphs.length > 0 && (
            <span className="text-[11px] text-[var(--dim)]">已缓存</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Quick peek original vs Chinese overlay */}
          <button
            type="button"
            onClick={() => setShowOverlay((v) => !v)}
            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
              showOverlay
                ? "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent2)]"
                : "border-[var(--accent2)] bg-[var(--accent2-soft)] text-[var(--accent2)]"
            }`}
          >
            {showOverlay ? (
              <>
                <Eye className="h-3 w-3" aria-hidden="true" /> 译文层开
              </>
            ) : (
              <>
                <EyeOff className="h-3 w-3" aria-hidden="true" /> 透视原文
              </>
            )}
          </button>

          {showZoomBar && (
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5">
              <button
                type="button"
                aria-label="缩小译文页"
                disabled={zoomIdx <= 0}
                onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
                className="rounded p-1 text-[var(--dim)] transition-colors hover:text-[var(--text)] disabled:opacity-35"
              >
                <Minus className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setZoomIdx(2)}
                className="mono tabular-nums px-1.5 text-[11px] text-[var(--text)]"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                aria-label="放大译文页"
                disabled={zoomIdx >= ZOOM_LEVELS.length - 1}
                onClick={() => setZoomIdx((i) => Math.min(ZOOM_LEVELS.length - 1, i + 1))}
                className="rounded p-1 text-[var(--dim)] transition-colors hover:text-[var(--text)] disabled:opacity-35"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          )}

          {aiConfigured && pageIdx < paper.pageCount - 1 && (
            <button
              type="button"
              disabled={prefetchState !== "idle"}
              onClick={() => void handlePrefetchNext()}
              title="后台预译下一页原版排版中文"
              className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                prefetchState === "done"
                  ? "border-[var(--emerald)]/40 bg-[var(--emerald)]/10 text-[var(--emerald)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:border-[var(--accent2)] hover:text-[var(--text)] disabled:opacity-60"
              }`}
            >
              {prefetchState === "loading" ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : prefetchState === "done" ? (
                <Check className="h-3 w-3" aria-hidden="true" />
              ) : (
                <FastForward className="h-3 w-3" aria-hidden="true" />
              )}
              {prefetchState === "done" ? "下页就绪" : "预译下页"}
            </button>
          )}

          {aiConfigured && paragraphs.length > 0 && (
            <button
              type="button"
              disabled={status === "translating"}
              onClick={() => void runTranslate(true)}
              aria-label="重新翻译本页"
              title="重新翻译本页"
              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-medium text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)] disabled:opacity-45"
            >
              <RefreshCw
                className={`h-3 w-3 ${status === "translating" ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              重译
            </button>
          )}
        </div>
      </div>

      {/* Unconfigured AI or error banner */}
      {!aiConfigured && (
        <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--gold-soft)]/50 px-3.5 py-2 text-xs">
          <span className="text-[var(--text)]">配置 AI 接口后，自动在原版 PDF 段落原位替换为中文（图表与公式保持原样）。</span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)]"
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" /> AI 设置
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="mb-2 flex items-start justify-between gap-3 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3.5 py-2 text-xs text-[var(--accent)]">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void runTranslate(true)}
            className="shrink-0 rounded-lg border border-[var(--accent)]/40 bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-white"
          >
            重试
          </button>
        </div>
      )}

      {/* Selected block inspector card (fixed floating at bottom-right so it NEVER shifts PDF alignment) */}
      {selectedPara && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed right-4 bottom-20 z-30 w-[min(460px,calc(100vw-2rem))] rounded-2xl border border-[var(--border)] bg-[var(--surface)]/98 p-3.5 text-xs shadow-[var(--shadow-lg)] backdrop-blur"
        >
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--text)]">
              段落 #{selectedPara.idx + 1} 原文对照
            </span>
            <button
              type="button"
              aria-label="关闭段落对照卡"
              onClick={() => setSelectedIdx(null)}
              className="rounded p-1 text-[var(--dim)] transition-colors hover:text-[var(--text)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <p className="serif-en max-h-24 overflow-y-auto overscroll-contain text-[12px] leading-relaxed text-[var(--dim)]">
            {selectedPara.text}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)]/60 pt-2 text-[11px]">
            {selectedZh && (
              <button
                type="button"
                onClick={() => handleCopy(selectedPara.idx, selectedZh)}
                className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 text-[var(--dim)] transition-colors hover:text-[var(--text)]"
              >
                {copiedIdx === selectedPara.idx ? (
                  <>
                    <Check className="h-3 w-3 text-[var(--emerald)]" aria-hidden="true" /> 已复制
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" /> 复制译文
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => onExplainBlock(selectedPara.text)}
              className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" /> 精讲这段
            </button>
            <button
              type="button"
              onClick={() =>
                onQuoteToNote(
                  selectedZh ? `${selectedPara.text}\n\n【译文】${selectedZh}` : selectedPara.text,
                )
              }
              className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 text-[var(--dim)] transition-colors hover:border-[var(--emerald)] hover:text-[var(--emerald)]"
            >
              <Quote className="h-3 w-3" aria-hidden="true" /> 引用到笔记
            </button>
            {aiConfigured && (
              <button
                type="button"
                disabled={retryingIdx === selectedPara.idx}
                onClick={() => void handleRetryBlock(selectedPara.idx)}
                className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 text-[var(--dim)] transition-colors hover:border-[var(--accent2)] hover:text-[var(--accent2)] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${retryingIdx === selectedPara.idx ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                {retryingIdx === selectedPara.idx ? "重译中…" : "重译本段"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* PDF Canvas + In-Place Chinese Typography Layer (shares exact pdfFilter so warm/dark themes stay consistent) */}
      <div
        ref={scrollRef}
        onClick={() => setSelectedIdx(null)}
        className={`w-full overflow-x-auto pb-2 ${
          pdfFilter === "dark" ? "pdf-filter-dark" : pdfFilter === "warm" ? "pdf-filter-warm" : ""
        }`}
      >
        {docError || pageError ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] py-16 text-center text-xs text-[var(--dim)]">
            原版 PDF 加载失败，请切至「段落列表」模式查看译文。
          </div>
        ) : (
          <div
            style={{
              width: renderWidth > 0 ? `${renderWidth}px` : "100%",
              height: pageView ? `${pageView.cssHeight}px` : undefined,
              minHeight: pageView ? undefined : "520px",
            }}
            className="relative mx-auto overflow-hidden rounded-xl border border-[var(--border)] bg-white shadow-[var(--shadow-md)]"
          >
            <canvas
              ref={canvasRef}
              style={{
                width: renderWidth > 0 ? `${renderWidth}px` : "100%",
                height: pageView ? `${pageView.cssHeight}px` : "auto",
              }}
              className="block"
            />

            {/* In-Place Chinese Overlay Layer */}
            {showOverlay &&
              pageView &&
              pageView.paragraphs.map((para) => {
                const [vx0, vyTop] = pageView.viewport.convertToViewportPoint(para.x0, para.yTop);
                const [vx1, vyBottom] = pageView.viewport.convertToViewportPoint(
                  para.x1,
                  para.yBottom,
                );
                const left = Math.max(0, Math.min(vx0, vx1) - 1.5);
                const top = Math.max(0, Math.min(vyTop, vyBottom) - 1);
                const width = Math.min(
                  pageView.viewport.width - left,
                  Math.abs(vx1 - vx0) + 3,
                );
                const height = Math.min(
                  pageView.viewport.height - top,
                  Math.abs(vyBottom - vyTop) + 2.5,
                );
                if (width < 12 || height < 8) return null;

                return (
                  <FittedOverlayBlock
                    key={para.idx}
                    para={para}
                    zh={zhByIdx.get(para.idx) ?? ""}
                    left={left}
                    top={top}
                    width={width}
                    height={height}
                    scale={pageView.viewport.scale}
                    isSelected={selectedIdx === para.idx}
                    isPending={status === "translating" || retryingIdx === para.idx}
                    onSelect={() =>
                      setSelectedIdx((cur) => (cur === para.idx ? null : para.idx))
                    }
                  />
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
}
