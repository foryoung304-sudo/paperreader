import { useMemo } from "react";
import katex from "katex";

/**
 * Renders Markdown-lite + KaTeX math ($...$ inline, $$...$$ block, **bold**, `code`, bullet lists).
 * Safely uses KaTeX with throwOnError: false so malformed LaTeX never crashes the reader.
 */
export function MathText({ text, className = "" }: { text: string; className?: string }) {
  const blocks = useMemo(() => {
    const parts = text.split(/(\$\$[\s\S]+?\$\$)/g);
    return parts.filter((p) => p.length > 0);
  }, [text]);

  return (
    <div className={`space-y-2 leading-relaxed ${className}`}>
      {blocks.map((block, i) => {
        if (block.startsWith("$$") && block.endsWith("$$")) {
          const tex = block.slice(2, -2).trim();
          const html = katex.renderToString(tex, { displayMode: true, throwOnError: false });
          return (
            <div
              key={i}
              className="my-2 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-4 py-3 text-center"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <div key={i} className="space-y-1.5">
            {block.split("\n").map((line, j) => {
              const trimmed = line.trim();
              if (!trimmed) return null;
              const isBullet = /^[-*•]\s+/.test(trimmed);
              const content = isBullet ? trimmed.replace(/^[-*•]\s+/, "") : line;
              return (
                <p key={j} className={isBullet ? "pl-4 relative before:content-['•'] before:absolute before:left-0.5 before:text-[var(--accent)]" : ""}>
                  <InlineMath text={content} />
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function InlineMath({ text }: { text: string }) {
  const tokens = text.split(/(\$[^$\n]+?\$|\*\*[^*]+?\*\*|`[^`]+?`)/g);
  return (
    <>
      {tokens.map((tok, idx) => {
        if (tok.startsWith("$") && tok.endsWith("$") && tok.length > 2) {
          const html = katex.renderToString(tok.slice(1, -1), { displayMode: false, throwOnError: false });
          return <span key={idx} className="mx-0.5 align-baseline" dangerouslySetInnerHTML={{ __html: html }} />;
        }
        if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
          return (
            <strong key={idx} className="font-semibold text-[var(--text)]">
              {tok.slice(2, -2)}
            </strong>
          );
        }
        if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
          return (
            <code
              key={idx}
              className="mono rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[0.88em] text-[var(--accent2)]"
            >
              {tok.slice(1, -1)}
            </code>
          );
        }
        return <span key={idx}>{tok}</span>;
      })}
    </>
  );
}
