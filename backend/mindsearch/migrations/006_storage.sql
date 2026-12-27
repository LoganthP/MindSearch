CREATE TABLE volumes (
    uid TEXT PRIMARY KEY,
    mount TEXT NOT NULL,
    name TEXT NOT NULL,
    medium TEXT NOT NULL,
    total INTEGER NOT NULL,
    free INTEGER NOT NULL,
    online INTEGER NOT NULL,
    excluded INTEGER NOT NULL DEFAULT 0,
    folder INTEGER UNIQUE REFERENCES folders(id) ON DELETE SET NULL
);
