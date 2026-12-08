CREATE INDEX CONCURRENTLY IF NOT EXISTS growth_metrics_daily_category_day_idx ON growth_metrics_daily (category, day DESC);
