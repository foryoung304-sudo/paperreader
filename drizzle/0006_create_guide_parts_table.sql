CREATE TABLE guide_parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL,
  chunk_index INTEGER NOT NULL,
  sections_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX guide_parts_paper_chunk ON guide_parts (paper_id, chunk_index);
