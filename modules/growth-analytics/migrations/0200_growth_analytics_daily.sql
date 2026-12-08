CREATE TABLE IF NOT EXISTS growth_metrics_daily (
  day date NOT NULL,
  category text NOT NULL,
  channel text NOT NULL,
  content_group text NOT NULL,
  action text NOT NULL,
  count bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, category, channel, content_group, action)
);
