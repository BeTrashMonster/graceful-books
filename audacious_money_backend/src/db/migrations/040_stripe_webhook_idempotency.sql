-- Migration: 040_stripe_webhook_idempotency
-- Description: Track processed Stripe webhook events for idempotency
-- Author: Claude
-- Date: 2026-12-17

-- =============================================================================
-- STRIPE WEBHOOK EVENTS TABLE
-- =============================================================================
-- Tracks processed Stripe webhook events to prevent duplicate processing.
-- Stripe retries failed webhooks for up to 3 days; we retain for 30 days.

CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  event_id VARCHAR(255) PRIMARY KEY,  -- Stripe event ID (evt_xxx)
  event_type VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'processed', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 1,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for cleanup: find processed events older than 30 days
CREATE INDEX idx_stripe_webhook_events_cleanup
  ON stripe_webhook_events(created_at)
  WHERE status = 'processed';

-- Index for stuck processing detection: find processing events older than 5 minutes
CREATE INDEX idx_stripe_webhook_events_stuck
  ON stripe_webhook_events(updated_at)
  WHERE status = 'processing';

-- Index for failed events (never auto-deleted, may need manual review)
CREATE INDEX idx_stripe_webhook_events_failed
  ON stripe_webhook_events(created_at)
  WHERE status = 'failed';

-- =============================================================================
-- AUTOMATIC updated_at TRIGGER
-- =============================================================================
-- Ensures updated_at is always current, regardless of application code.

CREATE OR REPLACE FUNCTION update_stripe_webhook_events_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_stripe_webhook_events_updated_at
    BEFORE UPDATE ON stripe_webhook_events
    FOR EACH ROW EXECUTE FUNCTION update_stripe_webhook_events_updated_at();

-- =============================================================================
-- COMMENTS
-- =============================================================================

COMMENT ON TABLE stripe_webhook_events IS 'Tracks Stripe webhook events for idempotency. Prevents duplicate processing on retries.';
COMMENT ON COLUMN stripe_webhook_events.event_id IS 'Stripe event ID (evt_xxx). Primary key for atomic claim.';
COMMENT ON COLUMN stripe_webhook_events.status IS 'processing: claimed but not complete. processed: successfully handled. failed: error after processing attempt.';
COMMENT ON COLUMN stripe_webhook_events.attempt_count IS 'Number of processing attempts. Alert threshold at >= 5.';
COMMENT ON COLUMN stripe_webhook_events.last_error IS 'Error message from most recent failed attempt. Truncated to 1000 chars.';
