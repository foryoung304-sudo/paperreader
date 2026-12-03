DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE papers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  page_count INTEGER NOT NULL,
  sentence_count INTEGER NOT NULL,
  content_json TEXT NOT NULL,
  overview_json TEXT,
  last_page INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE sentence_explanations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL,
  sentence_hash TEXT NOT NULL,
  sentence TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX sentence_explanations_paper_hash ON sentence_explanations (paper_id, sentence_hash);
--> statement-breakpoint
CREATE TABLE followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL,
  sentence_hash TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE word_lookups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lookup_key TEXT NOT NULL,
  word TEXT NOT NULL,
  sentence TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX word_lookups_key ON word_lookups (lookup_key);
--> statement-breakpoint
CREATE TABLE vocab (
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
  created_at INTEGER NOT NULL
);
