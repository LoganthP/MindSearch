-- Web search, dependable index runs and a fuller history. Only adds columns
-- and tables; nothing that exists is changed or removed.

-- Runs keep their progress while they work, so a restart can continue them.
ALTER TABLE index_jobs ADD COLUMN updated_at REAL;
ALTER TABLE index_jobs ADD COLUMN stage TEXT;
ALTER TABLE index_jobs ADD COLUMN retries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE index_jobs ADD COLUMN steps TEXT NOT NULL DEFAULT '{}';
ALTER TABLE index_jobs ADD COLUMN problems TEXT NOT NULL DEFAULT '{}';
ALTER TABLE files ADD COLUMN ctime_ns INTEGER;
ALTER TABLE folders ADD COLUMN note TEXT;
ALTER TABLE folders ADD COLUMN identity TEXT;
ALTER TABLE folders ADD COLUMN kind TEXT NOT NULL DEFAULT 'folder';

-- One search is one row, also when it asked both the library and the web.
ALTER TABLE search_history ADD COLUMN key TEXT;
ALTER TABLE search_history ADD COLUMN scope TEXT NOT NULL DEFAULT 'local';
ALTER TABLE search_history ADD COLUMN status TEXT NOT NULL DEFAULT 'complete';
ALTER TABLE search_history ADD COLUMN name TEXT;
ALTER TABLE search_history ADD COLUMN provider TEXT;
ALTER TABLE search_history ADD COLUMN web TEXT NOT NULL DEFAULT '{}';
ALTER TABLE search_history ADD COLUMN web_count INTEGER;
CREATE UNIQUE INDEX history_key ON search_history(key) WHERE key IS NOT NULL;
ALTER TABLE saved_searches ADD COLUMN scope TEXT NOT NULL DEFAULT 'local';
ALTER TABLE saved_searches ADD COLUMN web TEXT NOT NULL DEFAULT '{}';

-- Answers can use the web too.
ALTER TABLE conversations ADD COLUMN source TEXT NOT NULL DEFAULT 'files';
ALTER TABLE citations ADD COLUMN url TEXT;
ALTER TABLE citations ADD COLUMN site TEXT;
ALTER TABLE citations ADD COLUMN published TEXT;

-- Web pages the user kept. A page is only read and indexed when asked.
CREATE TABLE web_items (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  site TEXT NOT NULL,
  snippet TEXT NOT NULL DEFAULT '',
  published TEXT,
  author TEXT,
  image TEXT,
  category TEXT NOT NULL DEFAULT 'general',
  provider TEXT,
  query TEXT,
  note TEXT NOT NULL DEFAULT '',
  saved_at REAL NOT NULL,
  file_path TEXT
);
CREATE TABLE collection_items (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES web_items(id) ON DELETE CASCADE,
  added_at REAL NOT NULL,
  PRIMARY KEY (collection_id, item_id)
);
CREATE INDEX collection_items_item ON collection_items(item_id);

-- Topics to look for again and again, only if the user sets one up.
CREATE TABLE web_alerts (
  id INTEGER PRIMARY KEY,
  query TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '{}',
  every_hours INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at REAL NOT NULL,
  last_run_at REAL,
  last_error TEXT
);
CREATE TABLE web_alert_hits (
  alert_id INTEGER NOT NULL REFERENCES web_alerts(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  site TEXT NOT NULL,
  snippet TEXT NOT NULL DEFAULT '',
  published TEXT,
  found_at REAL NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (alert_id, url)
);

-- What looks private in a file, so that small pictures of it can be covered.
CREATE TABLE content_private (
  content_id INTEGER PRIMARY KEY REFERENCES contents(id) ON DELETE CASCADE,
  kinds TEXT NOT NULL,
  version INTEGER NOT NULL
);
