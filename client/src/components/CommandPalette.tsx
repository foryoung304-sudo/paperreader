import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookMarked,
  BookOpen,
  Command,
  LayoutGrid,
  Moon,
  ScrollText,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trees,
} from "lucide-react";
import type { PaperSummary, ThemeId, VocabEntry } from "../api";

interface CommandItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: typeof BookOpen;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  papers,
  vocab,
  onClose,
  onOpenPaper,
  onOpenVocab,
  onOpenMatrix,
  onOpenSettings,
  onChangeTheme,
}: {
  open: boolean;
  papers: PaperSummary[];
  vocab: VocabEntry[];
  onClose: () => void;
  onOpenPaper: (id: number) => void;
  onOpenVocab: () => void;
  onOpenMatrix: () => void;
  onOpenSettings: () => void;
  onChangeTheme: (t: ThemeId) => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      {
        id: "act-matrix",
        group: "功能",
        title: "文献对比",
        subtitle: "按字段对比各篇论文笔记",
        icon: LayoutGrid,
        onSelect: () => {
          onClose();
          onOpenMatrix();
        },
      },
      {
        id: "act-vocab",
        group: "功能",
        title: "生词本",
        subtitle: `共 ${vocab.length} 词`,
        icon: BookMarked,
        onSelect: () => {
          onClose();
          onOpenVocab();
        },
      },
      {
        id: "act-settings",
        group: "功能",
        title: "AI 设置",
        subtitle: "配置模型接口与参数",
        icon: Settings,
        onSelect: () => {
          onClose();
          onOpenSettings();
        },
      },
      {
        id: "theme-paper",
        group: "主题",
        title: "主题：宣纸",
        icon: Sun,
        onSelect: () => {
          onChangeTheme("paper");
          onClose();
        },
      },
      {
        id: "theme-sepia",
        group: "主题",
        title: "主题：羊皮",
        icon: ScrollText,
        onSelect: () => {
          onChangeTheme("sepia");
          onClose();
        },
      },
      {
        id: "theme-jade",
        group: "主题",
        title: "主题：竹青",
        icon: Trees,
        onSelect: () => {
          onChangeTheme("jade");
          onClose();
        },
      },
      {
        id: "theme-midnight",
        group: "主题",
        title: "主题：深夜",
        icon: Moon,
        onSelect: () => {
          onChangeTheme("midnight");
          onClose();
        },
      },
      ...papers.map((p) => ({
        id: `paper-${p.id}`,
        group: "论文",
        title: p.title,
        subtitle: `${p.pageCount} 页 · 第 ${p.lastPage + 1} 页`,
        icon: BookOpen,
        onSelect: () => {
          onClose();
          onOpenPaper(p.id);
        },
      })),
      ...vocab.slice(0, 30).map((v) => ({
        id: `vocab-${v.id}`,
        group: "生词",
        title: `${v.word} ${v.phonetic}`,
        subtitle: `${v.commonMeanings.join("；")} · ${v.contextMeaning}`,
        icon: Sparkles,
        onSelect: () => {
          onClose();
          onOpenVocab();
        },
      })),
    ];

    if (!query.trim()) return list.slice(0, 12);
    const q = query.trim().toLowerCase();
    return list
      .filter(
        (x) =>
          x.title.toLowerCase().includes(q) ||
          (x.subtitle && x.subtitle.toLowerCase().includes(q)) ||
          x.group.toLowerCase().includes(q),
      )
      .slice(0, 14);
  }, [papers, vocab, query, onClose, onOpenMatrix, onOpenPaper, onOpenSettings, onOpenVocab, onChangeTheme]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[12vh] backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -8 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3.5">
              <Search className="h-4 w-4 text-[var(--accent)]" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActiveIdx((i) => Math.min(items.length - 1, i + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveIdx((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter" && items[activeIdx]) {
                    e.preventDefault();
                    items[activeIdx]!.onSelect();
                  } else if (e.key === "Escape") {
                    onClose();
                  }
                }}
                placeholder="搜论文、生词、切换主题或打开文献矩阵…"
                className="flex-1 bg-transparent text-sm outline-none placeholder:text-[var(--dim)]"
              />
              <kbd className="mono hidden rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--dim)] sm:inline">
                ESC
              </kbd>
            </div>

            <div className="max-h-[52vh] overflow-y-auto p-2">
              {items.length === 0 ? (
                <p className="py-10 text-center text-xs text-[var(--dim)]">未找到匹配指令或文献</p>
              ) : (
                items.map((item, idx) => {
                  const Icon = item.icon;
                  const active = idx === activeIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={item.onSelect}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                        active ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--text)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0 opacity-80" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold">{item.title}</div>
                        {item.subtitle && (
                          <div className="truncate text-[11px] text-[var(--dim)]">{item.subtitle}</div>
                        )}
                      </div>
                      <span className="shrink-0 text-[10px] text-[var(--dim)]">{item.group}</span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border)] bg-[var(--bg-subtle)] px-4 py-2 text-[11px] text-[var(--dim)]">
              <span className="inline-flex items-center gap-1">
                <Command className="h-3 w-3" /> ↑↓ 选择 · Enter 确认
              </span>
              <span>快捷命令</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
