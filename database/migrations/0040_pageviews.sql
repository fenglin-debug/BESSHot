-- Daily page-open counts for the admin counter. One row per Beijing calendar day; no IP or path.
CREATE TABLE pageview_days (
  day   date PRIMARY KEY,
  views bigint NOT NULL DEFAULT 0 CHECK (views >= 0)
);
