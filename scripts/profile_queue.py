"""Compare queue selection with and without migration 007 in memory."""
import sqlite3
from pathlib import Path
from time import perf_counter

DB = sqlite3.connect(":memory:")
DB.executescript("""
CREATE TABLE folders(id INTEGER PRIMARY KEY, paused, available);
INSERT INTO folders VALUES(1,0,1);
CREATE TABLE files(id INTEGER PRIMARY KEY, status, size, fs_modified, folder_id);
CREATE INDEX files_status ON files(status);
""")
DB.executemany("INSERT INTO files VALUES (?, 'pending', ?, ?, 1)",
               ((i, (i*1031)%10000000, (i*1153)%1000000) for i in range(87300)))
SQL = """SELECT f.* FROM files f JOIN folders d ON d.id=f.folder_id
          WHERE f.status='pending' AND NOT d.paused AND d.available AND f.id NOT IN (3,4)
          ORDER BY f.size > 5000000, f.fs_modified DESC LIMIT 1"""
expected = DB.execute(SQL).fetchone()
for label in ["original","indexed"]:
    if label == "indexed":
        migration = Path(__file__).resolve().parents[1]/"backend/mindsearch/migrations/007_performance.sql"
        DB.executescript(migration.read_text())
    print(DB.execute("EXPLAIN QUERY PLAN "+SQL+" -- "+label).fetchall())
    start = perf_counter()
    for _ in range(50):
        assert DB.execute(SQL).fetchone() == expected
    print(label, "50 selections in seconds", round(perf_counter()-start,6))
