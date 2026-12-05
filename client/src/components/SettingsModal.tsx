import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, Cpu, Download, ShieldCheck, Sparkles, Upload, X, AlertCircle, Loader2 } from "lucide-react";
import { api, IS_STANDALONE, type AppSettings } from "../api";

const PRESETS = [
  { id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { id: "gemini", name: "Gemini (OpenAI兼容)", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash" },
  { id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { id: "moonshot", name: "Kimi / Moonshot", baseUrl: "https://api.moonshot.cn/v1", model: "moonshot-v1-8k" },
  { id: "siliconflow", name: "硅基流动 SiliconFlow", baseUrl: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen2.5-72B-Instruct" },
  { id: "ollama", name: "本地 Ollama（免 Key）", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:7b" },
];

export function SettingsModal({
  open,
  settings,
  onClose,
  onSaved,
}: {
  open: boolean;
  settings: AppSettings | undefined;
  onClose: () => void;
  onSaved: (next: AppSettings) => void;
}) {
  const [provider, setProvider] = useState("deepseek");
  const [baseUrl, setBaseUrl] = useState("https://api.deepseek.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("deepseek-chat");
  const [sparringMode, setSparringMode] = useState(true);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const backupFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (settings && open) {
      setProvider(settings.provider);
      setBaseUrl(settings.baseUrl);
      setApiKey(settings.apiKey || "");
      setModel(settings.model);
      setSparringMode(settings.sparringMode);
      setTestResult(null);
    }
  }, [settings, open]);

  const applyPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    setProvider(p.id);
    setBaseUrl(p.baseUrl);
    setModel(p.model);
    setTestResult(null);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.testSettings({ provider, baseUrl, apiKey, model });
      const saved = await api.saveSettings({ provider, baseUrl, apiKey, model, sparringMode });
      onSaved(saved);
      setTestResult({ ok: true, msg: `连接成功并已保存（模型返回：${r.reply ?? "OK"}）` });
    } catch (err) {
      setTestResult({ ok: false, msg: err instanceof Error ? err.message : "连接失败" });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const next = await api.saveSettings({ provider, baseUrl, apiKey, model, sparringMode });
      onSaved(next);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Cpu className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="serif-sc text-lg font-bold">AI 设置</h2>
                  <p className="text-xs text-[var(--dim)]">支持 OpenAI 兼容接口或本地 Ollama，配置仅保存在本机</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-[var(--dim)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[75vh] space-y-5 overflow-y-auto px-6 py-5">
              {/* Presets */}
              <div>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                  快速选择服务商
                </label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.id)}
                      className={`rounded-xl border px-3 py-2 text-left text-xs font-medium transition ${
                        provider === p.id
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--dim)]"
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Endpoint & Model */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dim)]">Base URL</label>
                  <input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.deepseek.com/v1"
                    className="mono w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dim)]">Model 名称</label>
                  <input
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="deepseek-chat"
                    className="mono w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dim)]">
                  API Key {provider === "ollama" && <span className="text-[var(--emerald)]">（本地 Ollama 可留空）</span>}
                </label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-..."
                  className="mono w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                />
              </div>

              {/* Anti-spoiler sparring toggle */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--emerald)]" />
                    <div>
                      <p className="text-sm font-semibold">不剧透模式</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
                        仅基于当前页和选中段落作答，不提前总结后文内容。
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={sparringMode}
                    onClick={() => setSparringMode((v) => !v)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                      sparringMode ? "bg-[var(--emerald)]" : "bg-[var(--border)]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        sparringMode ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>

              {IS_STANDALONE && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">浏览器数据备份</p>
                      <p className="mt-0.5 text-xs text-[var(--dim)]">
                        笔记、生词与阅读进度存在当前设备浏览器内，可导出 JSON 迁移到平板或电脑。
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={backupFileRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (!f) return;
                          try {
                            const text = await f.text();
                            const r = await api.importBackup(text);
                            const inkText = r.annotatedPages > 0 ? `、${r.annotatedPages} 页手写笔迹` : "";
                            setBackupMsg(
                              `已恢复 ${r.papers} 篇论文记录、${r.vocab} 个生词${inkText}（v${r.backupVersion}），刷新页面生效。`,
                            );
                          } catch (err) {
                            setBackupMsg(err instanceof Error ? err.message : "导入失败");
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => void api.exportBackup()}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--accent2)]"
                      >
                        <Download className="h-3.5 w-3.5" /> 导出备份
                      </button>
                      <button
                        type="button"
                        onClick={() => backupFileRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium hover:border-[var(--accent)]"
                      >
                        <Upload className="h-3.5 w-3.5" /> 导入备份
                      </button>
                    </div>
                  </div>
                  {backupMsg && <p className="mt-2 text-xs text-[var(--emerald)]">{backupMsg}</p>}
                </div>
              )}

              {testResult && (
                <div
                  className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs ${
                    testResult.ok
                      ? "bg-[var(--emerald-soft)] text-[var(--emerald)]"
                      : "bg-[var(--accent-soft)] text-[var(--accent)]"
                  }`}
                >
                  {testResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
                  <span>{testResult.msg}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border)] bg-[var(--bg-subtle)] px-6 py-3.5">
              <button
                type="button"
                disabled={testing}
                onClick={handleTest}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs font-medium transition hover:border-[var(--dim)] disabled:opacity-50"
              >
                {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-[var(--gold)]" />}
                测试连通性
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl px-4 py-2 text-xs font-medium text-[var(--dim)] hover:text-[var(--text)]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="rounded-xl bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {saving ? "保存中…" : "保存配置"}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
