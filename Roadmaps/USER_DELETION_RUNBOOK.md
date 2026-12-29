# User Deletion Failure Mode Runbook

**Document Version:** 2.0
**Created:** 2026-11-17
**Updated:** 2026-12-29
**Status:** Active
**Related:** USER_DATA_LIFECYCLE_REFACTOR.md, DELETION_STATE_MACHINE.md

---

## Status Summary (2026-12-29)

### Progress Tracker

| Component | Status | Notes |
|-----------|--------|-------|
| Sections 1-7 (Basic Failure Modes) | COMPLETE | Original runbook content |
| Section 8 (Stuck in pending_deletion) | COMPLETE | Added 2026-12-29 |
| Section 9 (DB Failed After Stripe) | COMPLETE | Added 2026-12-29 |
| Section 10 (Recovery Job Issues) | COMPLETE | Added 2026-12-29 |
| State Machine Metrics | COMPLETE | Added to monitoring section |
| External Cron Job (cron-job.org) | **FAILING** | Needs investigation |

### Outstanding Issues

1. **cron-job.org Integration Failing**
   - The external cron job at cron-job.org that triggers `/api/cron/recover-deletions` is failing
   - Backend code and tests pass (127 tests passing)
   - Issue is with external cron service configuration or endpoint accessibility
   - **Action Required:** Debug cron-job.org configuration and endpoint connectivity

---

## Overview

This runbook documents failure modes for the user deletion (anonymization) system and recovery procedures.

### Deletion State Machine

The deletion system uses a state machine to handle failures gracefully:

```
active → pending_deletion → deleted
              ↓
         (on failure)
              ↓
         auto-retry (up to 3x) → needs_review (manual)
```

Key states:
- **active**: Normal user state
- **pending_deletion**: Safe checkpoint before external operations (Stripe)
- **deleted**: Final state, PII anonymized
- **needs_review**: Escalated for manual admin intervention

---

## Failure Modes & Recovery

### 1. Database Connection Lost Mid-Transaction

**Detection:**
- Error in logs: `Connection terminated`, `ECONNRESET`, or similar
- `user_deletion_failed` metric with reason `db_error`

**Impact:**
- Transaction is automatically rolled back by PostgreSQL
- No data was changed
- User sees error message

**Recovery:**
1. No data recovery needed (transaction rolled back)
2. User can retry deletion
3. If persistent, check database connectivity

**Verification:**
```sql
-- Verify user is still active
SELECT account_status, graceful_exit_id FROM users WHERE id = '<user_id>';
-- Should return 'active' and NULL
```

---

### 2. Stripe API Error Before Transaction

**Detection:**
- Error in logs: `Stripe cancellation failed`
- `stripe_cancellation_failed` metric
- Deletion returns `blocked` status

**Impact:**
- User deletion is blocked
- No data was changed
- Subscriptions remain active

**Recovery:**
1. Check Stripe API status: https://status.stripe.com
2. If Stripe is down, wait and retry
3. If persistent, manually cancel in Stripe dashboard and retry deletion

**Verification:**
```bash
# Check Stripe subscription status
stripe subscriptions retrieve <subscription_id>
```

---

### 3. Stripe API Error After Transaction (Inconsistent State)

**Detection:**
- User `account_status = 'deleted'` but Stripe subscription active
- Alert: Mismatch between database and Stripe

**Impact:**
- User is deleted in database
- Billing may continue in Stripe
- User cannot access account to cancel

**Recovery:**
1. Identify affected users:
```sql
SELECT u.graceful_exit_id, up.stripe_subscription_id, up.status
FROM users u
JOIN user_products up ON up.user_id = u.id
WHERE u.account_status = 'deleted'
  AND up.stripe_subscription_id IS NOT NULL
  AND up.status IN ('active', 'trialing', 'past_due');
```

2. For each subscription, cancel in Stripe:
```bash
stripe subscriptions cancel <subscription_id>
```

3. Update local record:
```sql
UPDATE user_products
SET status = 'cancelled', cancelled_at = NOW()
WHERE stripe_subscription_id = '<subscription_id>';
```

4. Document in incident log

---

### 4. Email Service Down

**Detection:**
- Error in logs: `Failed to send deletion email`
- `deletion_email_failed` metric

**Impact:**
- User deletion completed successfully
- User not notified via email
- User may not realize account was deleted

**Recovery:**
1. Deletion is complete - no rollback needed
2. Query recent deletions without email confirmation:
```sql
SELECT graceful_exit_id, deleted_at
FROM users
WHERE account_status = 'deleted'
  AND deleted_at > NOW() - INTERVAL '1 hour';
```

3. Manual notification may be needed (but email is gone - check admin_audit_log for original email)

**Note:** This is low-severity since deletion was successful.

---

### 5. GracefulExit ID Collision

**Detection:**
- Error: `duplicate key value violates unique constraint "users_graceful_exit_id_unique"`
- Transaction fails

**Impact:**
- User deletion fails
- No data was changed

**Recovery:**
1. This is extremely rare (8 hex chars = 4 billion possibilities)
2. Automatic retry with new ID should succeed
3. If persistent:
```sql
-- Check for existing ID
SELECT graceful_exit_id FROM users WHERE graceful_exit_id = 'GracefulExit-xxxxxxxx';
```

4. Manually trigger deletion again - new ID will be generated

---

### 6. Rate Limit Exceeded

**Detection:**
- Deletion returns `blocked` status with rate limit message
- `user_deletion_rate_limited` metric

**Impact:**
- User cannot delete account temporarily
- No data was changed

**Recovery:**
1. Wait for rate limit window to expire (1 minute for user, varies for admin)
2. If legitimate batch deletion needed, adjust rate limits temporarily:
   - Edit `DELETION_RATE_LIMITS` in `anonymization.service.ts`

---

### 7. Feature Flag Set to block_deletions

**Detection:**
- All deletions returning `blocked` status
- `DELETION_MODE` environment variable is `block_deletions`

**Impact:**
- No users can delete accounts
- Used during maintenance or incidents

**Recovery:**
1. Verify this is intentional (check with team)
2. If ready to resume:
```bash
# In production environment
export DELETION_MODE=soft_delete
# Restart application
```

3. If this was set due to an incident, resolve underlying issue first

---

### 8. User Stuck in pending_deletion State

**Detection:**
- Alert: `DeletionStuckHigh` or `DeletionStuckCritical`
- Admin dashboard: `/admin/pending-deletions` shows entries
- Metric: `deletion_stuck_count` gauge elevated
- User reports: "I tried to delete my account but nothing happened"

**Impact:**
- User cannot complete deletion
- User may or may not be able to log in (depends on how far deletion progressed)
- If Stripe was cancelled, user has no subscription but account exists
- Deletion intent not fulfilled

**Automatic Recovery:**
The background recovery job (`deletionRecovery.service.ts`) handles this automatically:
- Runs every 5 minutes via cron endpoint
- Express lane: 1-minute threshold for Stripe-completed cases
- Standard: 5-minute threshold for all others
- Maximum 3 automatic retries
- After 3 failures: escalates with `needs_attention = true`

**Manual Recovery:**

1. **Check pending deletions:**
```sql
SELECT
  id,
  graceful_exit_id,
  email,
  deletion_initiated_at,
  deletion_stripe_completed,
  deletion_attempt_count,
  deletion_last_error,
  NOW() - deletion_initiated_at as stuck_duration
FROM users
WHERE account_status = 'pending_deletion'
ORDER BY deletion_initiated_at ASC;
```

2. **Review the error in `deletion_last_error` column**

3. **Choose action based on state:**

| Stripe Completed? | Attempts | Action |
|-------------------|----------|--------|
| No | < 3 | Wait for auto-retry or use admin retry endpoint |
| No | ≥ 3 | Investigate Stripe, then admin retry or abort |
| Yes | < 3 | Wait for auto-retry (DB issue, should resolve) |
| Yes | ≥ 3 | Investigate DB, manual completion may be needed |

4. **Admin endpoints:**
```bash
# Force retry a stuck deletion
curl -X POST https://api.audacious.money/admin/pending-deletions/<userId>/retry \
  -H "Authorization: Bearer <admin_token>"

# Abort deletion (ONLY if Stripe NOT completed)
curl -X POST https://api.audacious.money/admin/pending-deletions/<userId>/abort \
  -H "Authorization: Bearer <admin_token>" \
  -H "Content-Type: application/json" \
  -d '{"reason": "User changed mind / technical issue"}'
```

5. **If aborting after Stripe completed:**
   - This is NOT allowed via API (returns 400 error)
   - User's subscription is already cancelled
   - Options: Complete deletion manually, or have user resubscribe

**Verification:**
```sql
-- After retry, verify user is now deleted
SELECT account_status, deleted_at, graceful_exit_id
FROM users WHERE id = '<user_id>';
-- Should return 'deleted' with timestamp
```

---

### 9. Database Failed After Stripe Cancellation (Critical)

**Detection:**
- Metric: `deletion_db_failed_after_stripe > 0`
- Alert: `DeletionDBFailedAfterStripe` (Critical)
- User in `pending_deletion` with `deletion_stripe_completed = TRUE`

**Impact:**
- **HIGH SEVERITY** - User is in inconsistent state
- Stripe subscription: CANCELLED (cannot undo easily)
- Database: User still exists, PII not anonymized
- User may have lost paid access but account still active
- Financial/billing inconsistency

**Why This Happens:**
1. User initiates deletion
2. System transitions to `pending_deletion` ✓
3. Stripe subscription cancelled successfully ✓
4. Database transaction for PII anonymization FAILS ✗
   - Connection lost
   - Deadlock
   - Constraint violation
   - Timeout

**Automatic Recovery:**
- Background job detects this case (Stripe done, deletion incomplete)
- Uses "express lane" - 1-minute threshold instead of 5
- Retries the database anonymization phase only
- Usually succeeds on retry (transient DB issues)

**Manual Recovery:**

1. **Identify affected users:**
```sql
SELECT
  id,
  graceful_exit_id,
  email,
  deletion_initiated_at,
  deletion_last_error,
  deletion_attempt_count
FROM users
WHERE account_status = 'pending_deletion'
  AND deletion_stripe_completed = TRUE
ORDER BY deletion_initiated_at ASC;
```

2. **Check database health:**
```sql
-- Check for locks
SELECT * FROM pg_stat_activity WHERE state = 'active';

-- Check connection count
SELECT count(*) FROM pg_stat_activity;
```

3. **If database is healthy, force retry:**
```bash
curl -X POST https://api.audacious.money/admin/pending-deletions/<userId>/retry \
  -H "Authorization: Bearer <admin_token>"
```

4. **If retry still fails, manual completion:**
```sql
-- DANGEROUS: Only use if automated methods fail
-- This manually completes the anonymization

BEGIN;

-- Generate unusable password hash (run in application, not raw SQL)
-- For emergency, use a random bcrypt hash

UPDATE users SET
  email = NULL,
  password_hash = '$2b$10$EMERGENCY.MANUAL.DELETION.HASH.DO.NOT.USE.FOR.LOGIN',
  first_name = NULL,
  last_name = NULL,
  company_name = NULL,
  account_status = 'deleted',
  deleted_at = NOW(),
  needs_attention = false,
  updated_at = NOW()
WHERE id = '<user_id>'
  AND account_status = 'pending_deletion';

-- Verify exactly 1 row affected before committing
-- COMMIT;
```

5. **Document incident** - This requires post-mortem

**User Communication:**
- If user contacts support: "Your deletion is being processed. Due to a technical issue, it's taking longer than expected. Your billing has been stopped. We'll confirm once complete."
- Do NOT say "your account still exists" (confusing)

**Prevention:**
- Monitor database connection pool health
- Set appropriate transaction timeouts
- Ensure adequate database resources

---

### 10. Recovery Job Not Running

**Detection:**
- Alert: `DeletionRecoveryJobDown` (no job run in 10+ minutes)
- Metric: `deletion_recovery_job_ran` not incrementing
- Growing `deletion_stuck_count` gauge
- cron-job.org dashboard shows failures

**Impact:**
- Stuck deletions not being automatically recovered
- Users may remain in `pending_deletion` indefinitely
- Manual intervention required for all stuck cases

**Common Causes:**

| Cause | Symptoms | Fix |
|-------|----------|-----|
| cron-job.org misconfiguration | Job shows failed in dashboard | Check URL, auth, timing |
| Endpoint not accessible | 404 or timeout errors | Check deployment, DNS |
| Auth token expired | 401/403 errors | Rotate cron auth token |
| Application crashed | No response | Check application health |
| Rate limiting | 429 errors | Adjust rate limits |

**Recovery:**

1. **Check cron-job.org dashboard:**
   - Login to cron-job.org
   - Check job execution history
   - Look for error messages

2. **Test endpoint manually:**
```bash
# Test the recovery endpoint
curl -X POST https://api.audacious.money/api/cron/recover-deletions \
  -H "Authorization: Bearer <cron_secret>" \
  -H "Content-Type: application/json"

# Check status endpoint
curl https://api.audacious.money/api/cron/deletion-status \
  -H "Authorization: Bearer <cron_secret>"
```

3. **If endpoint works but cron-job.org fails:**
   - Verify URL in cron-job.org matches exactly
   - Check if IP allowlisting is blocking cron-job.org
   - Verify auth header format

4. **If endpoint is down:**
   - Check application deployment status
   - Review application logs for crashes
   - Restart application if needed

5. **Process stuck deletions manually while job is down:**
```sql
-- Get list of stuck deletions
SELECT id, graceful_exit_id, deletion_attempt_count
FROM users
WHERE account_status = 'pending_deletion'
  AND deletion_initiated_at < NOW() - INTERVAL '5 minutes';
```

Then use admin retry endpoint for each.

**Verification:**
```bash
# After fixing, verify job runs successfully
curl -X POST https://api.audacious.money/api/cron/recover-deletions \
  -H "Authorization: Bearer <cron_secret>"

# Should return:
# {"success": true, "processed": N, "recovered": X, "failed": Y, "escalated": Z}
```

---

## Monitoring & Alerting

### Key Metrics (Original)

| Metric | Warning Threshold | Critical Threshold |
|--------|-------------------|-------------------|
| `user_deletion_failed` rate | > 5% for 5 min | > 10% for 5 min |
| `stripe_cancellation_failed` | > 5 in 1 hour | > 20 in 1 hour |
| `deletion_email_failed` | > 10 in 1 hour | > 50 in 1 hour |
| `user_deletion_duration_ms` P99 | > 10s | > 30s |
| `user_deletion_rate_limited` | > 50 in 5 min | > 100 in 5 min |

### State Machine Metrics (Added with pending_deletion)

| Metric | Type | Description |
|--------|------|-------------|
| `deletion_pending_entered` | Counter | User entered pending_deletion state |
| `deletion_stripe_completed` | Counter | Stripe phase completed successfully |
| `deletion_stripe_partial_failure` | Counter | Some subscriptions failed to cancel |
| `deletion_stripe_failed` | Counter | Stripe cancellation completely failed |
| `deletion_db_failed_after_stripe` | Counter | DB failed after Stripe succeeded (**CRITICAL**) |
| `deletion_completed` | Counter | Deletion fully completed |
| `deletion_resumed` | Counter | Stuck deletion was resumed |
| `deletion_recovery_succeeded` | Counter | Background job recovered a deletion |
| `deletion_recovery_failed` | Counter | Background job failed to recover |
| `deletion_recovery_escalated` | Counter | Deletion escalated for manual review |
| `deletion_stuck_count` | Gauge | Current count of stuck deletions |
| `deletion_pending_duration_seconds` | Histogram | Time spent in pending_deletion state |
| `deletion_recovery_job_ran` | Counter | Recovery job executed |
| `deletion_recovery_job_failed` | Counter | Recovery job crashed |

### Alerting Rules

| Alert | Condition | Severity | Action |
|-------|-----------|----------|--------|
| `DeletionStuckHigh` | `deletion_stuck_count > 10` for 15 min | Warning | Check background job health |
| `DeletionStuckCritical` | `deletion_stuck_count > 50` for 5 min | Critical | Page on-call |
| `DeletionDBFailedAfterStripe` | `deletion_db_failed_after_stripe > 0` in 5 min | Critical | Immediate investigation |
| `DeletionRecoveryJobDown` | No `deletion_recovery_job_ran` in 10 min | Warning | Check cron-job.org |
| `DeletionEscalationSpike` | `deletion_recovery_escalated > 5` in 1 hour | Warning | Review failure patterns |

### Dashboard Queries

```sql
-- Deletions per hour (last 24h)
SELECT
  date_trunc('hour', deleted_at) as hour,
  COUNT(*) as deletions,
  deletion_requested_by
FROM users
WHERE deleted_at > NOW() - INTERVAL '24 hours'
GROUP BY hour, deletion_requested_by
ORDER BY hour;

-- Deletion funnel (last 24 hours)
SELECT
  'initiated' as stage,
  COUNT(*) FILTER (WHERE deletion_initiated_at > NOW() - INTERVAL '24 hours') as count
FROM users
WHERE account_status IN ('pending_deletion', 'deleted')
UNION ALL
SELECT
  'stripe_completed' as stage,
  COUNT(*) FILTER (WHERE deletion_stripe_completed = TRUE AND deletion_initiated_at > NOW() - INTERVAL '24 hours') as count
FROM users
WHERE account_status IN ('pending_deletion', 'deleted')
UNION ALL
SELECT
  'completed' as stage,
  COUNT(*) FILTER (WHERE deleted_at > NOW() - INTERVAL '24 hours') as count
FROM users
WHERE account_status = 'deleted';

-- Currently stuck deletions
SELECT
  graceful_exit_id,
  email,
  deletion_initiated_at,
  deletion_stripe_completed,
  deletion_attempt_count,
  deletion_last_error,
  NOW() - deletion_initiated_at as stuck_duration
FROM users
WHERE account_status = 'pending_deletion'
ORDER BY deletion_initiated_at ASC;

-- Deletion attempt distribution (last 30 days)
SELECT
  deletion_attempt_count,
  COUNT(*) as count
FROM users
WHERE account_status = 'deleted'
  AND deleted_at > NOW() - INTERVAL '30 days'
GROUP BY deletion_attempt_count
ORDER BY deletion_attempt_count;
```

### Admin Dashboard

Access deletion monitoring at: `/admin/users` → "Deletion Monitoring" tab

Features:
- Real-time stuck deletion count
- Health status (healthy/degraded/critical)
- 24-hour deletion funnel visualization
- Stuck deletion details with retry/abort actions
- Email alerts for critical conditions

---

## Prevention Checklist

Before deploying deletion-related changes:

- [ ] Run full test suite including anonymization tests (127 tests)
- [ ] Run deletion recovery tests specifically
- [ ] Test on staging with real Stripe test data
- [ ] Verify feature flag `DELETION_MODE` is set correctly
- [ ] Check rate limit configuration
- [ ] Ensure monitoring alerts are configured
- [ ] Verify cron-job.org is properly configured
- [ ] Test recovery endpoint accessibility
- [ ] Review this runbook with on-call team
- [ ] Verify admin dashboard shows deletion monitoring tab

### Post-Deployment Verification

- [ ] Trigger test deletion on staging
- [ ] Verify metrics are flowing
- [ ] Check cron-job.org shows successful execution
- [ ] Confirm admin can view pending deletions

---

## Contacts

- **Primary:** Engineering On-Call
- **Stripe Issues:** Check status.stripe.com, then contact Stripe support
- **Database Issues:** Database Admin / Cloud Provider support
- **Cron Issues:** Check cron-job.org dashboard

---

## Related Documents

- `USER_DATA_LIFECYCLE_REFACTOR.md` - Foundation implementation (complete/)
- `DELETION_STATE_MACHINE.md` - State machine enhancement
- `ADMIN_USER_DIAGNOSTICS_REDESIGN.md` - Frontend admin tools
- `docs/DELETION_MONITORING.md` - Detailed monitoring setup
- `src/services/deletionRecovery.service.ts` - Recovery job implementation
- `src/services/anonymization.service.ts` - Core deletion logic

---

## Version History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2026-11-17 | Claude | Initial version with sections 1-7 |
| 2.0 | 2026-12-29 | Claude | Added sections 8-10 (stuck deletions, DB failure after Stripe, recovery job issues). Added state machine metrics to monitoring. Added status summary with cron-job.org failure noted. Updated prevention checklist. Added related documents. |
