-- Adds what the search history needs to show what a search found.
-- Nothing is changed or removed; older searches simply have no pictures.
ALTER TABLE search_history ADD COLUMN top_files TEXT NOT NULL DEFAULT '[]';
