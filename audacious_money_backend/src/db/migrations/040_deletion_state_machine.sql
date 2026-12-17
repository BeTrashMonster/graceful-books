-- Migration: 040_deletion_state_machine.sql
-- Description: Add pending_deletion state and recovery tracking for deletion state machine
-- Date: 2026-11-29
-- Related: DELETION_STATE_MACHINE.md roadmap
--
-- This migration adds the pending_deletion intermediate state to handle the gap where
-- Stripe cancellation succeeds but database transaction fails. The state machine
-- enables automatic recovery of stuck deletions.

-- =============================================================================
-- PHASE 1.1: ADD 'pending_deletion' TO ACCOUNT STATUS CHECK CONSTRAINT
-- =============================================================================

-- Drop existing constraint and recreate with pending_deletion
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_status_check;
ALTER TABLE users ADD CONSTRAINT users_account_status_check
  CHECK (account_status IN ('active', 'suspended', 'cancelled', 'pending_deletion', 'deleted'));

COMMENT ON COLUMN users.account_status IS 'Account status: active, suspended, cancelled, pending_deletion (in-progress), or deleted (soft delete)';

-- =============================================================================
-- PHASE 1.2: ADD STATE MACHINE TRACKING COLUMNS
-- =============================================================================

-- Timestamp when deletion was initiated (entered pending_deletion state)
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_initiated_at TIMESTAMPTZ;

-- Whether Stripe cancellation phase completed successfully
-- TRUE = Stripe done, safe to proceed with DB anonymization
-- FALSE = Stripe not yet attempted or failed
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_stripe_completed BOOLEAN DEFAULT FALSE;

-- Number of deletion attempts (for retry limiting)
-- Incremented each time deletion is retried
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_attempt_count INTEGER DEFAULT 0;

-- Last error message from deletion attempt (for debugging)
-- Stores sanitized error message (no PII)
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_last_error TEXT;

COMMENT ON COLUMN users.deletion_initiated_at IS 'Timestamp when deletion was initiated (entered pending_deletion)';
COMMENT ON COLUMN users.deletion_stripe_completed IS 'Whether Stripe cancellation phase completed (TRUE = safe to continue)';
COMMENT ON COLUMN users.deletion_attempt_count IS 'Number of deletion attempts for retry limiting (max 3)';
COMMENT ON COLUMN users.deletion_last_error IS 'Last error from deletion attempt (sanitized, no PII)';

-- =============================================================================
-- PHASE 1.3: ADD INDEX FOR STUCK DELETION DETECTION
-- =============================================================================

-- Index for finding stuck deletions in pending_deletion state
-- Used by background recovery job to find users who need retry
CREATE INDEX IF NOT EXISTS idx_users_pending_deletion ON users(deletion_initiated_at)
  WHERE account_status = 'pending_deletion';

COMMENT ON INDEX idx_users_pending_deletion IS 'Index for finding stuck deletions needing recovery';

-- =============================================================================
-- PHASE 1.4: UPDATE TRIGGER FOR STATE MACHINE TRANSITIONS
-- =============================================================================

-- Drop the existing trigger first
DROP TRIGGER IF EXISTS enforce_deleted_permanent ON users;

-- Create enhanced function that handles the full state machine
CREATE OR REPLACE FUNCTION validate_deletion_state_transition()
RETURNS TRIGGER AS $$
BEGIN
  -- Rule 1: Cannot go from deleted to any other state (deletion is permanent)
  IF OLD.account_status = 'deleted' AND NEW.account_status != 'deleted' THEN
    RAISE EXCEPTION 'Cannot change status of deleted user. Deletion is permanent. User ID: %', OLD.id;
  END IF;

  -- Rule 2: Can only enter pending_deletion from active, suspended, or cancelled
  IF NEW.account_status = 'pending_deletion' AND
     OLD.account_status NOT IN ('active', 'suspended', 'cancelled', 'pending_deletion') THEN
    RAISE EXCEPTION 'Can only initiate deletion from active, suspended, or cancelled status. Current: %, User ID: %', OLD.account_status, OLD.id;
  END IF;

  -- Rule 3: Can only go to deleted from pending_deletion
  IF NEW.account_status = 'deleted' AND OLD.account_status != 'pending_deletion' THEN
    RAISE EXCEPTION 'Must go through pending_deletion state before deleted. Current: %, User ID: %', OLD.account_status, OLD.id;
  END IF;

  -- Rule 4: Can revert from pending_deletion to active (abort case - before Stripe completed)
  -- This is allowed and handled by the application layer (admin abort endpoint)

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply the enhanced trigger
CREATE TRIGGER enforce_deletion_state_transition
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION validate_deletion_state_transition();

COMMENT ON FUNCTION validate_deletion_state_transition IS 'Validates deletion state machine transitions (active -> pending_deletion -> deleted)';
COMMENT ON TRIGGER enforce_deletion_state_transition ON users IS 'Enforces deletion state machine rules';

-- =============================================================================
-- VERIFICATION QUERIES (run manually to verify migration)
-- =============================================================================

-- Check account_status constraint includes 'pending_deletion':
-- SELECT constraint_name, check_clause
-- FROM information_schema.check_constraints
-- WHERE constraint_name = 'users_account_status_check';

-- Check new columns exist:
-- SELECT column_name, data_type, is_nullable, column_default
-- FROM information_schema.columns
-- WHERE table_name = 'users'
-- AND column_name IN ('deletion_initiated_at', 'deletion_stripe_completed',
--                     'deletion_attempt_count', 'deletion_last_error');

-- Check index exists:
-- SELECT indexname, indexdef
-- FROM pg_indexes
-- WHERE tablename = 'users' AND indexname = 'idx_users_pending_deletion';

-- Check trigger exists:
-- SELECT trigger_name, action_statement
-- FROM information_schema.triggers
-- WHERE trigger_name = 'enforce_deletion_state_transition';

-- Test state transitions (should work):
-- UPDATE users SET account_status = 'pending_deletion' WHERE id = 'test-id' AND account_status = 'active';
-- UPDATE users SET account_status = 'deleted' WHERE id = 'test-id' AND account_status = 'pending_deletion';

-- Test invalid transitions (should fail):
-- UPDATE users SET account_status = 'active' WHERE id = 'test-id' AND account_status = 'deleted';
-- UPDATE users SET account_status = 'deleted' WHERE id = 'test-id' AND account_status = 'active';
