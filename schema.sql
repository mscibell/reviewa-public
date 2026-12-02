-- Reviewa — prototype comments: threads (a pin anchored to an element) -> comments.
CREATE TABLE IF NOT EXISTS threads (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  page        TEXT NOT NULL DEFAULT '/',   -- the route/state the pin was made on (SPA-aware)
  selector    TEXT NOT NULL,               -- CSS selector for the anchored element
  fx          REAL NOT NULL DEFAULT 0.5,   -- fractional x within the element (0..1)
  fy          REAL NOT NULL DEFAULT 0.5,   -- fractional y within the element (0..1)
  label       TEXT,                        -- short text snippet of the anchored element
  resolved    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comments (
  id          TEXT PRIMARY KEY,
  thread_id   TEXT NOT NULL,
  author      TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_threads_project ON threads(project_id);
CREATE INDEX IF NOT EXISTS idx_comments_thread ON comments(thread_id);
