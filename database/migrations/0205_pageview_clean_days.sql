-- New statistics only. The original pageview_days is retained as legacy PV.
CREATE TABLE pageview_clean_days (
  day date PRIMARY KEY,
  pv bigint NOT NULL DEFAULT 0 CHECK (pv >= 0),
  uv bigint NOT NULL DEFAULT 0 CHECK (uv >= 0),
  bot bigint NOT NULL DEFAULT 0 CHECK (bot >= 0),
  invalid bigint NOT NULL DEFAULT 0 CHECK (invalid >= 0),
  duplicate bigint NOT NULL DEFAULT 0 CHECK (duplicate >= 0),
  rate_limited bigint NOT NULL DEFAULT 0 CHECK (rate_limited >= 0)
);
