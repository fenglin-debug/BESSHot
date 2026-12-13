-- Atomic same-visitor/page dedupe across API processes.
CREATE TABLE pageview_recent_pages (
  day date NOT NULL,
  visitor_hash text NOT NULL,
  page_hash text NOT NULL,
  last_at timestamptz NOT NULL,
  PRIMARY KEY (day, visitor_hash, page_hash)
);
