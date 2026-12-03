import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  FastForward,
  Loader2,
  Quote,
  RefreshCw,
  Settings,
  Sparkles,
} from "lucide-react";
import { api, type BilingualBlock, type PaperDetail } from "../api";
import { computeBlocksFingerprint, segmentPageBlocks } from "../bilingual";
import { MathText } from "./MathText";

type DisplayMode = "zh-only" | "en-zh";

const DISPLAY_MODE_KEY = "paper_reader_bilingual_mode_v1";

function loadDisplayMode(): DisplayMode {
  try {
    const v = localStorage.getItem(DISPLAY_MODE_KEY);
    return v === "en-zh" ? "en-zh" : "zh-only";
  } catch {
    return "zh-only";
  }
}

export function BilingualPane({
  paper,
  currentPage,
  aiConfigured,
  onOpenSettings,
  onExplainBlock,
  onQuoteToNote,
}: {
  paper: PaperDetail;
  currentPage: number;
  aiConfigured: boolean;
  onOpenSettings: () => void;
  onExplainBlock: (englishText: string) => void;
  onQuoteToNote: (text: string) => void;
}) {
  const [displayMode, setDisplayMode] = useState<DisplayMode>(loadDisplayMode);
  const [blocks, setBlocks] = useState<BilingualBlock[]>([]);
  const [status, setStatus] = useState<"idle" | "checking" | "translating" | "ready" | "error">("checking");
  const [cachedHit, setCachedHit] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [retryingIdx, setRetryingIdx] = useState<number | null>(null);
  const [prefetchState, setPrefetchState] = useState<"idle" | "loading" | "done">("idle");

  const scrollRef = useRef<HTMLDivElement>(null);
  const requestTokenRef = useRef(0);

  const pageParas = paper.pages[currentPage];
  const sourceBlocks = useMemo(
    () => segmentPageBlocks(pageParas, currentPage, paper.title),
    [pageParas, currentPage, paper.title],
  );
  const fingerprint = useMemo(() => computeBlocksFingerprint(sourceBlocks), [sourceBlocks]);

  const setModePersist = (next: DisplayMode) => {
    setDisplayMode(next);
    try {
      localStorage.setItem(DISPLAY_MODE_KEY, next);
    } catch {
      // ignore storage quota errors
    }
  };

  const runTranslate = useCallback(
    async (force: boolean) => {
      const token = ++requestTokenRef.current;
      setErrorMsg(null);
      setActiveIdx(null);

      if (sourceBlocks.length === 0) {
        setBlocks([]);
        setStatus("ready");
        setCachedHit(true);
        return;
      }

      // 1. Always check local IndexedDB cache first when not forced
      if (!force) {
        setStatus("checking");
        try {
          const { translation } = await api.getPageTranslation(paper.id, currentPage);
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

      // Render deterministic English blocks immediately so structure never jumps
      setBlocks(sourceBlocks.map((b) => ({ ...b, zh: "" })));
      setCachedHit(false);

      if (!aiConfigured) {
        setStatus("idle");
        return;
      }

      setStatus("translating");
      try {
        const res = await api.translatePage(paper.id, currentPage, {
          force,
          paperTitle: paper.title,
          pageParas,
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
    [aiConfigured, currentPage, fingerprint, pageParas, paper.id, paper.title, sourceBlocks],
  );

  // Sync page switch -> scroll top + load cached or auto-translate
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setPrefetchState("idle");
    void runTranslate(false);
  }, [runTranslate]);

  // Check if next page is already cached so the prefetch button reflects reality
  useEffect(() => {
    const nextPage = currentPage + 1;
    if (nextPage >= paper.pageCount) return;
    let alive = true;
    const nextParas = paper.pages[nextPage];
    const nextBlocks = segmentPageBlocks(nextParas, nextPage, paper.title);
    const nextFp = computeBlocksFingerprint(nextBlocks);
    if (nextBlocks.length === 0) return;
    api
      .getPageTranslation(paper.id, nextPage)
      .then(({ translation }) => {
        if (!alive) return;
        if (
          translation &&
          translation.fingerprint === nextFp &&
          translation.blocks.some((b) => b.zh.trim().length > 0)
        ) {
          setPrefetchState("done");
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [currentPage, paper.id, paper.pageCount, paper.pages, paper.title]);

  const handlePrefetchNext = async () => {
    const nextPage = currentPage + 1;
    if (nextPage >= paper.pageCount || prefetchState === "loading") return;
    setPrefetchState("loading");
    try {
      await api.translatePage(paper.id, nextPage, {
        force: false,
        paperTitle: paper.title,
        pageParas: paper.pages[nextPage],
      });
      setPrefetchState("done");
    } catch {
      setPrefetchState("idle");
    }
  };

  const handleRetryBlock = async (idx: number) => {
    if (retryingIdx !== null) return;
    setRetryingIdx(idx);
    try {
      const { translation } = await api.retranslateBlock(paper.id, currentPage, idx, {
        paperTitle: paper.title,
        pageParas,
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

  const translatedCount = blocks.filter((b) => b.zh.trim().length > 0).length;

  return (
    <section
      aria-label={`第 ${currentPage + 1} 页中英对照`}
      className="flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-sm)] lg:sticky lg:top-[64px] lg:h-[calc(100vh-80px)]"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-semibold text-[var(--text)]">中文对照</span>
          <span className="mono tabular-nums rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--dim)]">
            p.{currentPage + 1} · {sourceBlocks.length} 段
          </span>
          {status === "translating" && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)]">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              <span className="mono tabular-nums">
                {translatedCount}/{sourceBlocks.length}
              </span>
            </span>
          )}
          {status === "ready" && cachedHit && sourceBlocks.length > 0 && (
            <span className="text-[11px] text-[var(--dim)]">已缓存</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Display mode switcher */}
          <div className="flex rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setModePersist("zh-only")}
              className={`min-h-[30px] rounded-md px-2 py-1 font-medium transition-colors ${
                displayMode === "zh-only"
                  ? "bg-[var(--surface)] text-[var(--text)] shadow-xs"
                  : "text-[var(--dim)] hover:text-[var(--text)]"
              }`}
            >
              仅看译文
            </button>
            <button
              type="button"
              onClick={() => setModePersist("en-zh")}
              className={`min-h-[30px] rounded-md px-2 py-1 font-medium transition-colors ${
                displayMode === "en-zh"
                  ? "bg-[var(--surface)] text-[var(--text)] shadow-xs"
                  : "text-[var(--dim)] hover:text-[var(--text)]"
              }`}
            >
              逐段中英
            </button>
          </div>

          {/* Prefetch next page */}
          {aiConfigured && currentPage < paper.pageCount - 1 && (
            <button
              type="button"
              disabled={prefetchState !== "idle"}
              onClick={() => void handlePrefetchNext()}
              title="后台预译下一页并缓存"
              className={`inline-flex min-h-[32px] items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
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

          {/* Force re-translate */}
          {aiConfigured && sourceBlocks.length > 0 && (
            <button
              type="button"
              disabled={status === "translating"}
              onClick={() => void runTranslate(true)}
              aria-label="重新翻译本页"
              title="重新翻译本页"
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-medium text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)] disabled:opacity-45"
            >
              <RefreshCw className={`h-3 w-3 ${status === "translating" ? "animate-spin" : ""}`} aria-hidden="true" />
              重译
            </button>
          )}
        </div>
      </div>

      {/* Notices (AI not configured or error) */}
      {!aiConfigured && sourceBlocks.length > 0 && (
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--gold-soft)]/50 px-4 py-2.5 text-xs">
          <span className="text-[var(--text)]">当前已按原结构分段；配置 AI 接口后自动生成中文对照。</span>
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
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--accent-soft)] px-4 py-2.5 text-xs text-[var(--accent)]">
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

      {/* Structured Block Stream */}
      <div
        ref={scrollRef}
        className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 pb-24 sm:px-5"
      >
        {sourceBlocks.length === 0 ? (
          <div className="py-16 text-center text-xs text-[var(--dim)]">
            本页未提取到正文文本（可能为纯图表页或扫描页）。
          </div>
        ) : (
          blocks.map((block) => {
            const isActive = activeIdx === block.idx;
            const isRetrying = retryingIdx === block.idx;
            const hasZh = block.zh.trim().length > 0;
            const showEnglish = displayMode === "en-zh" || !aiConfigured || isActive;

            const containerClass =
              block.kind === "title"
                ? "border-b border-[var(--border)] pb-3"
                : block.kind === "heading"
                  ? "pt-2 pb-1.5 border-b border-[var(--border)]/80"
                  : block.kind === "abstract"
                    ? "rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/65 p-3.5"
                    : block.kind === "caption"
                      ? "rounded-xl border-l-2 border-[var(--accent2)] bg-[var(--bg-subtle)]/55 px-3.5 py-2.5"
                      : block.kind === "formula"
                        ? "rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/45 px-3.5 py-2.5"
                        : block.kind === "reference"
                          ? "border-b border-[var(--border)]/50 py-1.5"
                          : "rounded-xl px-2.5 py-2 -mx-2.5 transition-colors hover:bg-[var(--bg-subtle)]/45";

            return (
              <article
                key={block.idx}
                onClick={() => setActiveIdx((cur) => (cur === block.idx ? null : block.idx))}
                className={`group relative cursor-pointer ${containerClass} ${
                  isActive && block.kind === "paragraph" ? "bg-[var(--bg-subtle)]/70 ring-1 ring-[var(--border)]" : ""
                }`}
              >
                {/* Kind badge for abstract / caption / formula */}
                {(block.label || block.kind === "formula") && (
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="mono rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent2)]">
                      {block.label ?? "公式"}
                    </span>
                    <span className="mono tabular-nums text-[10px] text-[var(--dim)] opacity-0 transition-opacity group-hover:opacity-100">
                      #{block.idx + 1}
                    </span>
                  </div>
                )}

                {/* English source (shown in 逐段中英 mode, when AI unconfigured, or when block clicked to inspect) */}
                {showEnglish && (
                  <p
                    className={`serif-en break-words ${
                      block.kind === "title"
                        ? "text-[14px] font-semibold leading-snug text-[var(--dim)]"
                        : block.kind === "heading"
                          ? "text-[12.5px] font-semibold leading-snug text-[var(--dim)]"
                          : block.kind === "formula"
                            ? "mono text-[12px] leading-relaxed text-[var(--dim)]"
                            : block.kind === "reference"
                              ? "text-[11.5px] leading-relaxed text-[var(--dim)]"
                              : "text-[12.5px] leading-relaxed text-[var(--dim)]"
                    } ${hasZh ? "mb-2 border-b border-dashed border-[var(--border)]/70 pb-2" : ""}`}
                  >
                    {block.en}
                  </p>
                )}

                {/* Chinese translation */}
                {hasZh ? (
                  block.kind === "title" ? (
                    <h2 className="serif-sc text-[17px] font-bold leading-snug text-[var(--text)]">
                      {block.zh}
                    </h2>
                  ) : block.kind === "heading" ? (
                    <h3 className="serif-sc text-[15px] font-bold leading-snug text-[var(--text)]">
                      {block.zh}
                    </h3>
                  ) : block.kind === "reference" ? (
                    <div className="text-[12.5px] leading-relaxed text-[var(--text)]">
                      <MathText text={block.zh} />
                    </div>
                  ) : block.kind === "caption" ? (
                    <div className="text-[13px] leading-relaxed text-[var(--text)]">
                      <MathText text={block.zh} />
                    </div>
                  ) : block.kind === "formula" ? (
                    <div className="overflow-x-auto text-[13.5px] leading-relaxed text-[var(--text)]">
                      <MathText text={block.zh} />
                    </div>
                  ) : (
                    <div className="text-[14.5px] leading-[1.85] text-[var(--text)]">
                      <MathText text={block.zh} />
                    </div>
                  )
                ) : status === "translating" || isRetrying ? (
                  <div className="space-y-1.5 py-1" aria-label="翻译中">
                    <div className="h-3.5 w-11/12 animate-pulse rounded bg-[var(--bg-subtle)]" />
                    {block.kind === "paragraph" && (
                      <div className="h-3.5 w-4/5 animate-pulse rounded bg-[var(--bg-subtle)]" />
                    )}
                  </div>
                ) : aiConfigured ? (
                  <div className="flex items-center justify-between gap-2 pt-1 text-xs text-[var(--dim)]">
                    <span>该段暂未生成译文</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRetryBlock(block.idx);
                      }}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] text-[var(--text)] transition-colors hover:border-[var(--accent)]"
                    >
                      单独翻译
                    </button>
                  </div>
                ) : null}

                {/* Block action strip (revealed on click or hover when translated) */}
                {(isActive || isRetrying) && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)]/60 pt-2 text-[11px]"
                  >
                    {hasZh && (
                      <button
                        type="button"
                        onClick={() => handleCopy(block.idx, block.zh)}
                        className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[var(--dim)] transition-colors hover:text-[var(--text)]"
                      >
                        {copiedIdx === block.idx ? (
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
                      onClick={() => onExplainBlock(block.en)}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <Sparkles className="h-3 w-3" aria-hidden="true" /> 精讲这段
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onQuoteToNote(hasZh ? `${block.en}\n\n【译文】${block.zh}` : block.en)
                      }
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[var(--dim)] transition-colors hover:border-[var(--emerald)] hover:text-[var(--emerald)]"
                    >
                      <Quote className="h-3 w-3" aria-hidden="true" /> 引用到笔记
                    </button>
                    {aiConfigured && (
                      <button
                        type="button"
                        disabled={isRetrying}
                        onClick={() => void handleRetryBlock(block.idx)}
                        className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[var(--dim)] transition-colors hover:border-[var(--accent2)] hover:text-[var(--accent2)] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${isRetrying ? "animate-spin" : ""}`} aria-hidden="true" />
                        {isRetrying ? "重译中…" : "重译本段"}
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
