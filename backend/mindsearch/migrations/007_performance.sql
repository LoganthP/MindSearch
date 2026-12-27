-- Existing rows deliberately have no invented timings.
CREATE INDEX files_queue ON files(status,(size > 5000000),fs_modified DESC,folder_id);
CREATE TABLE file_timing(
 file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
 queued REAL NOT NULL, started REAL, finished REAL, job INTEGER
);
CREATE INDEX timing_job ON file_timing(job,finished);
CREATE TRIGGER timing_insert AFTER INSERT ON files BEGIN
 INSERT INTO file_timing(file_id,queued,finished)
 VALUES(NEW.id,NEW.discovered_at,CASE WHEN NEW.status!='pending' THEN (julianday('now')-2440587.5)*86400 END);
END;
CREATE TRIGGER timing_queue AFTER UPDATE OF status ON files WHEN NEW.status='pending' AND OLD.status!='pending' BEGIN
 INSERT OR REPLACE INTO file_timing(file_id,queued) VALUES(NEW.id,(julianday('now')-2440587.5)*86400);
END;
CREATE TRIGGER timing_done AFTER UPDATE OF status ON files WHEN OLD.status='pending' AND NEW.status!='pending' BEGIN
 UPDATE file_timing SET finished=max(coalesce(started, queued),(julianday('now')-2440587.5)*86400) WHERE file_id=NEW.id;
END;
