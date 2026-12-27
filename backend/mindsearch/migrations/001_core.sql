-- Library, content and index bookkeeping.
CREATE TABLE folders (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  excluded_dirs TEXT NOT NULL DEFAULT '[]',
  excluded_extensions TEXT NOT NULL DEFAULT '[]',
  paused INTEGER NOT NULL DEFAULT 0,
  available INTEGER NOT NULL DEFAULT 1,
  added_at REAL NOT NULL,
  last_scan_at REAL
);

-- One row per distinct set of bytes. Copies and renames share a row, so
-- unchanged content is never extracted or embedded twice.
CREATE TABLE contents (
  id INTEGER PRIMARY KEY,
  sha256 TEXT NOT NULL UNIQUE,
  size INTEGER NOT NULL,
  category TEXT NOT NULL,
  title TEXT,
  page_count INTEGER,
  word_count INTEGER NOT NULL DEFAULT 0,
  meta TEXT NOT NULL DEFAULT '{}',
  note TEXT,
  extractor_version INTEGER NOT NULL,
  extracted_at REAL NOT NULL
);

CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  content_id INTEGER REFERENCES contents(id) ON DELETE SET NULL,
  path TEXT NOT NULL UNIQUE,
  rel_path TEXT NOT NULL,
  name TEXT NOT NULL,
  ext TEXT NOT NULL,
  category TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime_ns INTEGER NOT NULL,
  fs_created REAL,
  fs_modified REAL NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','indexed','unsupported','skipped','failed')),
  reason TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  graph_dirty INTEGER NOT NULL DEFAULT 1,
  discovered_at REAL NOT NULL,
  first_indexed_at REAL,
  last_indexed_at REAL
);
CREATE INDEX files_folder ON files(folder_id);
CREATE INDEX files_content ON files(content_id);
CREATE INDEX files_status ON files(status);
CREATE INDEX files_modified ON files(fs_modified);
CREATE INDEX files_category ON files(category, fs_modified);

CREATE TABLE chunks (
  id INTEGER PRIMARY KEY,
  content_id INTEGER NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text','ocr','code','table')),
  text TEXT NOT NULL,
  heading TEXT,
  page INTEGER,
  line_start INTEGER,
  line_end INTEGER,
  member TEXT
);
CREATE INDEX chunks_content ON chunks(content_id, ord);

CREATE VIRTUAL TABLE chunks_fts USING fts5(
  text, heading, content='chunks', content_rowid='id', tokenize='porter unicode61 remove_diacritics 2'
);
CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, text, heading) VALUES (new.id, new.text, new.heading);
END;
CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text, heading) VALUES ('delete', old.id, old.text, old.heading);
END;
CREATE TRIGGER chunks_au AFTER UPDATE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text, heading) VALUES ('delete', old.id, old.text, old.heading);
  INSERT INTO chunks_fts(rowid, text, heading) VALUES (new.id, new.text, new.heading);
END;

-- File names split into words ("FinalYear_proposal.pdf" -> "final year proposal pdf").
CREATE VIRTUAL TABLE names_fts USING fts5(name, folder, tokenize='porter unicode61 remove_diacritics 2', prefix='2 3');

CREATE TABLE images (
  id INTEGER PRIMARY KEY,
  content_id INTEGER NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('file','embedded')),
  page INTEGER,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  format TEXT,
  phash TEXT,
  taken_at TEXT,
  background TEXT,
  palette TEXT NOT NULL DEFAULT '[]',
  visual_type TEXT,
  visual_type_score REAL,
  meta TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX images_content ON images(content_id);
CREATE INDEX images_phash ON images(phash);

CREATE TABLE ocr_results (
  id INTEGER PRIMARY KEY,
  content_id INTEGER NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  page INTEGER,
  text TEXT NOT NULL,
  mean_confidence REAL,
  languages TEXT NOT NULL
);
CREATE INDEX ocr_content ON ocr_results(content_id);

-- Which contents have vectors, per model. Vectors live in LanceDB.
CREATE TABLE embeddings (
  content_id INTEGER NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  space TEXT NOT NULL CHECK (space IN ('text','image')),
  model TEXT NOT NULL,
  vectors INTEGER NOT NULL,
  created_at REAL NOT NULL,
  PRIMARY KEY (content_id, space, model)
);

CREATE TABLE index_jobs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('running','completed','cancelled','failed','interrupted')),
  discovered INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  started_at REAL NOT NULL,
  finished_at REAL,
  detail TEXT
);

CREATE TABLE processing_errors (
  id INTEGER PRIMARY KEY,
  file_id INTEGER REFERENCES files(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  stage TEXT NOT NULL,
  message TEXT NOT NULL,
  at REAL NOT NULL
);
CREATE INDEX errors_file ON processing_errors(file_id);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
