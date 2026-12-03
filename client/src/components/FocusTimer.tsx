import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, Timer } from "lucide-react";
import { api } from "../api";

function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.1, now + i * 0.14 + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.7);
    });
  } catch {
    // ignore audio block
  }
}

export function FocusTimer({ paperId, onComplete }: { paperId?: number; onComplete?: () => void }) {
  const [presetMin, setPresetMin] = useState(25);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [doneFlash, setDoneFlash] = useState(false);
  const loggedRef = useRef(false);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRunning(false);
          if (!loggedRef.current) {
            loggedRef.current = true;
            playGentleChime();
            setDoneFlash(true);
            window.setTimeout(() => setDoneFlash(false), 4000);
            void api.logFocus(presetMin, paperId).then(() => onComplete?.());
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, presetMin, paperId, onComplete]);

  const toggle = () => {
    if (secondsLeft === 0) {
      loggedRef.current = false;
      setSecondsLeft(presetMin * 60);
      setRunning(true);
    } else {
      setRunning((r) => !r);
    }
  };

  const reset = () => {
    setRunning(false);
    loggedRef.current = false;
    setSecondsLeft(presetMin * 60);
  };

  const cyclePreset = () => {
    const next = presetMin === 25 ? 45 : presetMin === 45 ? 15 : 25;
    setPresetMin(next);
    setRunning(false);
    loggedRef.current = false;
    setSecondsLeft(next * 60);
  };

  const totalSec = presetMin * 60;
  const pct = Math.max(0, Math.min(1, (totalSec - secondsLeft) / Math.max(1, totalSec)));
  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");
  const radius = 8;
  const circ = 2 * Math.PI * radius;

  return (
    <div
      className={`hidden items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs transition lg:inline-flex ${
        doneFlash
          ? "border-[var(--emerald)] bg-[var(--emerald-soft)] text-[var(--emerald)]"
          : running
            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
            : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
      }`}
    >
      <button
        type="button"
        onClick={cyclePreset}
        title="点击切换专注时长（25 / 45 / 15 分钟）"
        className="flex items-center gap-1.5"
      >
        <svg width="20" height="20" viewBox="0 0 20 20" className="-rotate-90">
          <circle cx="10" cy="10" r={radius} fill="none" stroke="var(--border)" strokeWidth="2.2" />
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeDasharray={circ}
            strokeDashoffset={circ * (1 - pct)}
            strokeLinecap="round"
          />
        </svg>
        <span className="mono font-semibold tabular-nums">{doneFlash ? "专注完成!" : `${mm}:${ss}`}</span>
      </button>

      <button
        type="button"
        onClick={toggle}
        title={running ? "暂停番茄钟" : "开始精读番茄钟"}
        className="rounded-md p-1 transition hover:bg-[var(--bg-subtle)]"
      >
        {running ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
      </button>
      {secondsLeft !== totalSec && (
        <button
          type="button"
          onClick={reset}
          title="重置"
          className="rounded-md p-1 transition hover:bg-[var(--bg-subtle)]"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
      )}
      {!running && secondsLeft === totalSec && <Timer className="h-3 w-3 opacity-50" />}
    </div>
  );
}
