-- Knowledge graph. Every edge names the file that supports it.
CREATE TABLE graph_nodes (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  file_id INTEGER REFERENCES files(id) ON DELETE CASCADE,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL,
  UNIQUE (type, key)
);
CREATE INDEX nodes_file ON graph_nodes(file_id);
CREATE INDEX nodes_name ON graph_nodes(name COLLATE NOCASE);

CREATE TABLE graph_edges (
  id INTEGER PRIMARY KEY,
  src INTEGER NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
  dst INTEGER NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  score REAL,
  score_kind TEXT,
  mentions INTEGER,
  evidence TEXT NOT NULL DEFAULT '',
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  chunk_id INTEGER REFERENCES chunks(id) ON DELETE CASCADE,
  created_at REAL NOT NULL,
  UNIQUE (src, dst, type)
);
CREATE INDEX edges_src ON graph_edges(src);
CREATE INDEX edges_dst ON graph_edges(dst);
CREATE INDEX edges_file ON graph_edges(file_id);

-- Entities are extracted once per content and reused for copies.
CREATE TABLE content_entities (
  content_id INTEGER NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  mentions INTEGER NOT NULL,
  score REAL,
  score_kind TEXT,
  chunk_id INTEGER REFERENCES chunks(id) ON DELETE CASCADE,
  evidence TEXT NOT NULL,
  PRIMARY KEY (content_id, type, key)
);
CREATE TABLE content_analysis (
  content_id INTEGER PRIMARY KEY REFERENCES contents(id) ON DELETE CASCADE,
  signature TEXT NOT NULL,
  at REAL NOT NULL
);

-- Ask My Files.
CREATE TABLE conversations (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '{}',
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  text TEXT NOT NULL,
  engine TEXT,
  state TEXT NOT NULL DEFAULT 'complete',
  detail TEXT NOT NULL DEFAULT '{}',
  created_at REAL NOT NULL
);
CREATE INDEX messages_conversation ON messages(conversation_id, id);
CREATE TABLE citations (
  id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  marker INTEGER NOT NULL,
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  chunk_id INTEGER,
  file_name TEXT NOT NULL,
  page INTEGER,
  heading TEXT,
  line_start INTEGER,
  member TEXT,
  passage TEXT NOT NULL
);
CREATE INDEX citations_message ON citations(message_id);
