-- Rollback: 040_deletion_state_machine_ROLLBACK.sql
-- Description: Rollback the deletion state machine migration
-- Date: 2026-11-29
--
-- WARNING: Before rolling back:
-- 1. Any users in 'pending_deletion' state must be resolved first
-- 2. Run the cleanup query below to revert them to 'active'

-- =============================================================================
-- PRE-ROLLBACK: RESOLVE PENDING DELETIONS
-- =============================================================================

-- First, check if any users are in pending_deletion state:
-- SELECT id, graceful_exit_id, deletion_initiated_at, deletion_stripe_completed
-- FROM users WHERE account_status = 'pending_deletion';

-- If users exist in pending_deletion, decide how to handle them:
-- Option A: Revert to active (if Stripe not completed)
-- UPDATE users SET account_status = 'active'
-- WHERE account_status = 'pending_deletion' AND deletion_stripe_completed = FALSE;

-- Option B: Complete deletion manually (if Stripe completed)
-- These users need manual intervention - their Stripe is cancelled but DB not updated

-- =============================================================================
-- STEP 1: DROP THE ENHANCED TRIGGER
-- =============================================================================

DROP TRIGGER IF EXISTS enforce_deletion_state_transition ON users;
DROP FUNCTION IF EXISTS validate_deletion_state_transition();

-- =============================================================================
-- STEP 2: RESTORE ORIGINAL TRIGGER (from migration 039)
-- =============================================================================

CREATE OR REPLACE FUNCTION prevent_deleted_status_change()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.account_status = 'deleted' AND NEW.account_status != 'deleted' THEN
    RAISE EXCEPTION 'Cannot change status of deleted user. Deletion is permanent. User ID: %', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER enforce_deleted_permanent
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION prevent_deleted_status_change();

-- =============================================================================
-- STEP 3: DROP THE STUCK DELETION INDEX
-- =============================================================================

DROP INDEX IF EXISTS idx_users_pending_deletion;

-- =============================================================================
-- STEP 4: DROP STATE MACHINE COLUMNS
-- =============================================================================

ALTER TABLE users DROP COLUMN IF EXISTS deletion_initiated_at;
ALTER TABLE users DROP COLUMN IF EXISTS deletion_stripe_completed;
ALTER TABLE users DROP COLUMN IF EXISTS deletion_attempt_count;
ALTER TABLE users DROP COLUMN IF EXISTS deletion_last_error;

-- =============================================================================
-- STEP 5: REVERT ACCOUNT STATUS CONSTRAINT (remove pending_deletion)
-- =============================================================================

-- First ensure no users are in pending_deletion state
-- (This will fail if any users are still in pending_deletion)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE account_status = 'pending_deletion') THEN
    RAISE EXCEPTION 'Cannot rollback: Users still exist in pending_deletion state. Resolve them first.';
  END IF;
END $$;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_status_check;
ALTER TABLE users ADD CONSTRAINT users_account_status_check
  CHECK (account_status IN ('active', 'suspended', 'cancelled', 'deleted'));

-- =============================================================================
-- VERIFICATION
-- =============================================================================

-- Verify rollback completed:
-- SELECT constraint_name, check_clause
-- FROM information_schema.check_constraints
-- WHERE constraint_name = 'users_account_status_check';

-- Verify columns removed:
-- SELECT column_name FROM information_schema.columns
-- WHERE table_name = 'users'
-- AND column_name IN ('deletion_initiated_at', 'deletion_stripe_completed',
--                     'deletion_attempt_count', 'deletion_last_error');

-- Verify trigger restored:
-- SELECT trigger_name FROM information_schema.triggers
-- WHERE table_name = 'users';
