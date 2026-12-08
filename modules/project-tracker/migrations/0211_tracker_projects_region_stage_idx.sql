CREATE INDEX CONCURRENTLY IF NOT EXISTS tracker_projects_region_stage_idx ON tracker_projects (region, stage, verified_at DESC);
