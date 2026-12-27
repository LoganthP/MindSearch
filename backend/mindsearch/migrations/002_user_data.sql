-- Things the user creates or does.
CREATE TABLE search_history (
  id INTEGER PRIMARY KEY,
  query TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'all',
  filters TEXT NOT NULL DEFAULT '{}',
  result_count INTEGER NOT NULL,
  took_ms REAL NOT NULL,
  at REAL NOT NULL
);
CREATE INDEX history_at ON search_history(at);

CREATE TABLE saved_searches (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  query TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'all',
  filters TEXT NOT NULL DEFAULT '{}',
  created_at REAL NOT NULL
);

CREATE TABLE favourites (
  file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  added_at REAL NOT NULL
);

CREATE TABLE collections (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  favourite INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','suggested')),
  summary TEXT,
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL
);
CREATE TABLE collection_files (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  added_at REAL NOT NULL,
  added_by TEXT NOT NULL DEFAULT 'user',
  PRIMARY KEY (collection_id, file_id)
);
CREATE INDEX collection_files_file ON collection_files(file_id);

CREATE TABLE file_tags (
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (file_id, tag)
);

-- Suggestions wait for the user; nothing is grouped without approval.
CREATE TABLE collection_suggestions (
  id INTEGER PRIMARY KEY,
  signature TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('new','add')),
  collection_id INTEGER REFERENCES collections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  score REAL NOT NULL,
  evidence TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','dismissed')),
  created_at REAL NOT NULL
);
CREATE TABLE suggestion_files (
  suggestion_id INTEGER NOT NULL REFERENCES collection_suggestions(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  similarity REAL,
  PRIMARY KEY (suggestion_id, file_id)
);

-- MindSearch's own activity, kept apart from filesystem timestamps.
CREATE TABLE activity (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  at REAL NOT NULL,
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  name TEXT,
  path TEXT,
  category TEXT,
  detail TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX activity_at ON activity(at);
CREATE INDEX activity_file ON activity(file_id);

-- Recorded hashes. text_snapshot is only filled if the user turned history on.
CREATE TABLE file_versions (
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  fs_modified REAL NOT NULL,
  recorded_at REAL NOT NULL,
  text_snapshot TEXT
);
CREATE INDEX versions_file ON file_versions(file_id, recorded_at);
