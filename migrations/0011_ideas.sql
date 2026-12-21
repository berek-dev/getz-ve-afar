-- Ideas: models drawn to show a possible customer, with no client yet. They are jobs (the same model step, versions
-- and AI runs) marked idea = 1, kept off the job lists, the day, the calendar and the money. share_token opens the
-- idea's 3D model to anyone with the link (/m/<token>), without prices.
ALTER TABLE jobs ADD COLUMN idea INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN share_token TEXT;
CREATE INDEX idx_jobs_idea ON jobs (idea, updated_at);
CREATE UNIQUE INDEX idx_jobs_share_token ON jobs (share_token) WHERE share_token IS NOT NULL;
