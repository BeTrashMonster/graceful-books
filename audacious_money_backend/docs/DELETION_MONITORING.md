# Deletion State Machine Monitoring Guide

This document describes the monitoring, metrics, and alerting setup for the user deletion state machine.

## Dashboard Endpoint

**`GET /admin/deletion-dashboard`**

Returns comprehensive deletion monitoring data:
- Health status (healthy/degraded/critical)
- Summary counts (pending, stuck, needing review)
- 24-hour deletion funnel
- 30-day attempt distribution
- List of stuck deletions with details
- Recent completions
- In-memory metrics

## Metrics Reference

### Counters

| Metric | Description | Alert Threshold |
|--------|-------------|-----------------|
| `deletion_started` | Deletion process initiated | - |
| `deletion_pending_entered` | User entered pending_deletion state | - |
| `deletion_stripe_completed` | Stripe cancellation completed | - |
| `deletion_stripe_partial_failure` | Some subscriptions failed to cancel | > 5/hour |
| `deletion_stripe_failed` | Stripe cancellation completely failed | > 0 |
| `deletion_db_failed_after_stripe` | DB failed after Stripe succeeded | > 0 (CRITICAL) |
| `deletion_completed` | Deletion fully completed | - |
| `deletion_resumed` | Stuck deletion was resumed | - |
| `deletion_recovery_succeeded` | Background job recovered a deletion | - |
| `deletion_recovery_failed` | Background job failed to recover | > 3/hour |
| `deletion_recovery_escalated` | Deletion escalated for manual review | > 5/hour |
| `deletion_recovery_job_started` | Recovery job started | - |
| `deletion_recovery_job_completed` | Recovery job completed | - |
| `deletion_recovery_job_failed` | Recovery job crashed | > 0 |
| `deletion_aborted` | Admin aborted a deletion | - |
| `deletion_retry_forced` | Admin forced a retry | - |

### Gauges

| Metric | Description | Alert Threshold |
|--------|-------------|-----------------|
| `deletion_stuck_count` | Current count of stuck deletions | > 10 (warning), > 50 (critical) |
| `deletion_pending_count` | Users in pending_deletion state | > 20 |
| `deletion_needs_review_count` | Users needing manual review | > 0 |

### Histograms

| Metric | Description | P99 Target |
|--------|-------------|------------|
| `deletion_duration_ms` | Total deletion time | < 30s |
| `deletion_stripe_duration_ms` | Stripe cancellation time | < 10s |
| `deletion_recovery_duration_ms` | Recovery job duration | < 60s |

---

## Alerting Rules

### Critical Alerts (Page On-Call)

#### DeletionDBFailedAfterStripe
```
Condition: deletion_db_failed_after_stripe > 0 in last 5 minutes
Severity: CRITICAL
Action: Immediate investigation required

Description:
Database transaction failed AFTER Stripe subscription was cancelled.
User is in inconsistent state - Stripe cancelled but not marked deleted.
Recovery job should auto-retry, but verify manually.
```

#### DeletionStuckCritical
```
Condition: deletion_stuck_count > 50 for 5 minutes
Severity: CRITICAL
Action: Page on-call, check recovery job health

Description:
Large number of users stuck in pending_deletion state.
Likely indicates systemic issue with deletion process.
Check: Database health, Stripe API status, recovery job logs.
```

#### DeletionRecoveryJobDown
```
Condition: No deletion_recovery_job_completed in 15 minutes
Severity: CRITICAL
Action: Check cron job configuration and server health

Description:
Recovery job hasn't run in expected interval (should run every 5 min).
Stuck deletions won't be automatically recovered.
Check: cron-job.org dashboard, server logs, CRON_SECRET validity.
```

### Warning Alerts

#### DeletionStuckHigh
```
Condition: deletion_stuck_count > 10 for 15 minutes
Severity: WARNING
Action: Check background job health

Description:
Elevated number of stuck deletions.
May indicate transient issues or increased load.
Monitor and investigate if persists.
```

#### DeletionEscalationSpike
```
Condition: deletion_recovery_escalated > 5 in 1 hour
Severity: WARNING
Action: Review failure patterns

Description:
Multiple deletions escalated for manual review.
Review common error patterns in deletion_last_error.
May indicate systemic issue.
```

#### DeletionStripeFailureRate
```
Condition: deletion_stripe_failed > 3 in 1 hour
Severity: WARNING
Action: Check Stripe API status and credentials

Description:
Multiple Stripe cancellation failures.
Check: Stripe dashboard, API key validity, rate limits.
```

---

## SQL Dashboard Queries

### Deletion Funnel (Last 24 Hours)
```sql
SELECT
  'initiated' as stage,
  COUNT(*) FILTER (WHERE deletion_initiated_at > NOW() - INTERVAL '24 hours') as count
FROM users
WHERE account_status IN ('pending_deletion', 'deleted')
  AND deletion_initiated_at IS NOT NULL
UNION ALL
SELECT
  'stripe_completed' as stage,
  COUNT(*) FILTER (WHERE deletion_stripe_completed = TRUE
    AND deletion_initiated_at > NOW() - INTERVAL '24 hours') as count
FROM users
WHERE account_status IN ('pending_deletion', 'deleted')
UNION ALL
SELECT
  'completed' as stage,
  COUNT(*) FILTER (WHERE deleted_at > NOW() - INTERVAL '24 hours') as count
FROM users
WHERE account_status = 'deleted';
```

### Currently Stuck Deletions
```sql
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
```

### Deletion Attempt Distribution (Last 30 Days)
```sql
SELECT
  COALESCE(deletion_attempt_count, 1) as attempts,
  COUNT(*) as count
FROM users
WHERE account_status = 'deleted'
  AND deleted_at > NOW() - INTERVAL '30 days'
GROUP BY deletion_attempt_count
ORDER BY deletion_attempt_count;
```

### Users Needing Manual Review
```sql
SELECT
  id,
  graceful_exit_id,
  email,
  deletion_initiated_at,
  deletion_stripe_completed,
  deletion_attempt_count,
  deletion_last_error
FROM users
WHERE account_status = 'pending_deletion'
  AND deletion_attempt_count >= 3
ORDER BY deletion_initiated_at ASC;
```

### Deletion Success Rate (Last 7 Days)
```sql
SELECT
  DATE(deleted_at) as date,
  COUNT(*) as total_deleted,
  COUNT(*) FILTER (WHERE deletion_attempt_count = 1) as first_attempt,
  COUNT(*) FILTER (WHERE deletion_attempt_count > 1) as required_retry,
  ROUND(
    COUNT(*) FILTER (WHERE deletion_attempt_count = 1)::numeric /
    NULLIF(COUNT(*), 0) * 100, 1
  ) as first_attempt_rate
FROM users
WHERE account_status = 'deleted'
  AND deleted_at > NOW() - INTERVAL '7 days'
GROUP BY DATE(deleted_at)
ORDER BY date DESC;
```

---

## Health Check Integration

The deletion system health is included in the dashboard endpoint response:

```json
{
  "health": {
    "status": "healthy | degraded | critical",
    "message": "Human-readable status message",
    "timestamp": "2026-11-29T12:00:00Z"
  }
}
```

**Health Status Rules:**
- `healthy`: No stuck deletions, no users needing manual review
- `degraded`: 1+ users needing manual review OR 10+ stuck deletions
- `critical`: 50+ stuck deletions

---

## Cron Job Monitoring

The deletion recovery job runs via external cron (cron-job.org).

**Expected Behavior:**
- Runs every 5 minutes
- Returns JSON with success status
- Processes up to 50 stuck deletions per run

**Monitoring via cron-job.org:**
1. Check "History" tab for execution status
2. Enable notifications for failures
3. Set up webhook for failure alerts

**Manual Health Check:**
```bash
curl -X POST https://api.audacious.money/api/cron/recover-deletions \
  -H "X-Cron-Secret: YOUR_SECRET" \
  | jq
```

Expected response:
```json
{
  "success": true,
  "stuckCount": 0,
  "recovered": 0,
  "failed": 0,
  "escalated": 0,
  "needingManualReview": 0,
  "durationMs": 45
}
```
