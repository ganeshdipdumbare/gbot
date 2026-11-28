-- Pause is gone from the queue: a person steers a waiting message into the
-- running turn instead.
DROP INDEX IF EXISTS run_queue_active;
CREATE INDEX run_queue_active ON run_queue(created_at) WHERE status IN ('queued','steered','running');
