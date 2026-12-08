CREATE INDEX CONCURRENTLY IF NOT EXISTS tracker_projects_tech_idx ON tracker_projects (tech_category, verified_at DESC);
