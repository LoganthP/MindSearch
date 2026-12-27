-- Lending library: who has which book, and when it is due back.
CREATE TABLE members (
  id INTEGER PRIMARY KEY,
  full_name TEXT NOT NULL,
  joined_on DATE NOT NULL
);

CREATE TABLE books (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  copies INTEGER NOT NULL CHECK (copies >= 0)
);

CREATE TABLE loans (
  member_id INTEGER NOT NULL REFERENCES members(id),
  book_id INTEGER NOT NULL REFERENCES books(id),
  due_on DATE NOT NULL,
  returned_on DATE,
  PRIMARY KEY (member_id, book_id, due_on)
);

CREATE VIEW overdue AS
SELECT m.full_name, b.title, l.due_on
FROM loans l JOIN members m ON m.id = l.member_id JOIN books b ON b.id = l.book_id
WHERE l.returned_on IS NULL AND l.due_on < CURRENT_DATE;
