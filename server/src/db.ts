import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = path.resolve(process.cwd(), "data");
export const PDF_DIR = path.join(DATA_DIR, "pdfs");
export const SETTINGS_PATH = path.join(DATA_DIR, "settings.json");

fs.mkdirSync(PDF_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, "paper-studio.db"));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    file_name TEXT NOT NULL,
    page_count INTEGER NOT NULL,
    sentence_count INTEGER NOT NULL,
    content_json TEXT NOT NULL,
    overview_json TEXT,
    guide_json TEXT,
    guide_progress_json TEXT,
    pdf_file TEXT,
    last_page INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS paper_notes (
    paper_id INTEGER PRIMARY KEY,
    problem TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT '',
    metrics TEXT NOT NULL DEFAULT '',
    limitations TEXT NOT NULL DEFAULT '',
    symbols_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    free_notes_json TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS guide_parts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL,
    chunk_index INTEGER NOT NULL,
    sections_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(paper_id, chunk_index)
  );

  CREATE TABLE IF NOT EXISTS annotations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL,
    page INTEGER NOT NULL,
    strokes_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(paper_id, page)
  );

  CREATE TABLE IF NOT EXISTS paper_chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    page INTEGER NOT NULL DEFAULT 0,
    mode TEXT NOT NULL DEFAULT 'standard',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sentence_explanations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL,
    sentence_hash TEXT NOT NULL,
    sentence TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(paper_id, sentence_hash)
  );

  CREATE TABLE IF NOT EXISTS followups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL,
    sentence_hash TEXT NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS word_lookups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lookup_key TEXT NOT NULL UNIQUE,
    word TEXT NOT NULL,
    sentence TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS vocab (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    word TEXT NOT NULL,
    phonetic TEXT NOT NULL,
    part_of_speech TEXT NOT NULL,
    meanings_json TEXT NOT NULL,
    context_meaning TEXT NOT NULL,
    memory_tip TEXT NOT NULL,
    sentence TEXT NOT NULL,
    paper_id INTEGER,
    paper_title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'learning',
    kind TEXT NOT NULL DEFAULT 'word',
    term_meta_json TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL,
    kind TEXT NOT NULL,
    paper_id INTEGER,
    count INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
`);

// Safe incremental migration for existing SQLite databases
try {
  db.exec("ALTER TABLE paper_notes ADD COLUMN free_notes_json TEXT NOT NULL DEFAULT '[]'");
} catch {
  // column already exists
}
try {
  db.exec("ALTER TABLE vocab ADD COLUMN kind TEXT NOT NULL DEFAULT 'word'");
} catch {
  // column already exists
}
try {
  db.exec("ALTER TABLE vocab ADD COLUMN term_meta_json TEXT");
} catch {
  // column already exists
}

export type ThemeId = "paper" | "sepia" | "jade" | "midnight";

export interface AppSettings {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  sparringMode: boolean;
  theme: ThemeId;
}

const DEFAULT_SETTINGS: AppSettings = {
  provider: "deepseek",
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: "",
  model: "deepseek-chat",
  sparringMode: true,
  theme: "paper",
};

export function loadSettings(): AppSettings {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf-8"));
      return { ...DEFAULT_SETTINGS, ...raw };
    }
  } catch {
    // ignore corrupt settings
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const next = { ...loadSettings(), ...patch };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2), "utf-8");
  return next;
}

export function logActivity(
  kind: "page" | "word" | "sentence" | "chat" | "vocab" | "focus",
  paperId?: number,
  amount = 1,
) {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  db.prepare(
    "INSERT INTO activity_logs (day, kind, paper_id, count, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(day, kind, paperId ?? null, amount, Date.now());
}
