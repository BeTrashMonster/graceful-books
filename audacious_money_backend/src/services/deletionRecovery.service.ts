/**
 * Deletion Recovery Service
 *
 * Background job service for recovering stuck user deletions.
 * Handles users stuck in the `pending_deletion` state.
 *
 * This service:
 * 1. Finds users stuck in pending_deletion for more than the threshold
 * 2. Automatically retries deletion up to the configured limit
 * 3. Escalates to manual review after max attempts
 * 4. Sends alerts for critical failures
 *
 * Called by external cron service via POST /api/cron/recover-deletions
 *
 * Related: DELETION_STATE_MACHINE.md, anonymization.service.ts
 */

import type { Pool } from 'pg';
import {
  getStuckDeletions,
  getDeletionsNeedingManualReview,
  resumeDeletion,
  type UserRecord,
  type DeletionResult,
} from './anonymization.service.js';
import {
  alertStuckDeletions as _alertStuckDeletions,
  alertRecoveryJobFailed,
  sendRecoveryJobSummary,
} from './deletionAlerts.service.js';

// =============================================================================
// CONFIGURATION
// =============================================================================

export const RECOVERY_CONFIG = {
  /** Minutes after which a pending_deletion is considered stuck */
  stuckThresholdMinutes: 5,

  /** Express lane threshold for Stripe-completed cases (minutes) */
  expressLaneThresholdMinutes: 1,

  /** Maximum automatic retry attempts */
  maxAttempts: 3,

  /** Maximum deletions to process per job run */
  batchSize: 50,

  /** Whether to send alerts for escalations */
  alertsEnabled: process.env.DELETION_ALERTS_ENABLED !== 'false',
};

// =============================================================================
// TYPES
// =============================================================================

export interface RecoveryJobResult {
  /** Total users found stuck in pending_deletion */
  stuckCount: number;

  /** Users successfully recovered */
  recovered: number;

  /** Users that failed recovery (will retry) */
  failed: number;

  /** Users escalated for manual review */
  escalated: number;

  /** Users already needing manual review (pre-existing) */
  needingManualReview: number;

  /** Duration of the job in milliseconds */
  durationMs: number;

  /** Detailed results for logging */
  details: RecoveryAttemptResult[];
}

export interface RecoveryAttemptResult {
  userId: string;
  gracefulExitId: string | null;
  attemptNumber: number;
  stripeCompleted: boolean;
  outcome: 'recovered' | 'failed' | 'escalated' | 'skipped';
  error?: string;
}

// =============================================================================
// METRICS (Placeholder - Replace with actual metrics library)
// =============================================================================

interface Metrics {
  increment(name: string, tags?: Record<string, string>): void;
  gauge(name: string, value: number, tags?: Record<string, string>): void;
  histogram(name: string, value: number, tags?: Record<string, string>): void;
}

const metrics: Metrics = {
  increment(name: string, tags?: Record<string, string>): void {
    console.log(`[Metrics] ${name}`, tags || {});
  },
  gauge(name: string, value: number, tags?: Record<string, string>): void {
    console.log(`[Metrics] ${name}: ${value}`, tags || {});
  },
  histogram(name: string, value: number, tags?: Record<string, string>): void {
    console.log(`[Metrics] ${name}: ${value}ms`, tags || {});
  },
};

// =============================================================================
// ALERTING
// =============================================================================

interface Alert {
  severity: 'low' | 'medium' | 'high' | 'critical';
  title: string;
  message: string;
  tags?: Record<string, string>;
}

/**
 * Send an alert via logging (and email for high/critical alerts)
 * Email alerts are handled by deletionAlerts.service.ts
 */
async function sendAlert(alert: Alert): Promise<void> {
  console.log(`[Alert:${alert.severity}] ${alert.title}: ${alert.message}`, alert.tags || {});

  // For critical alerts, also log to stderr
  if (alert.severity === 'critical') {
    console.error(`[CRITICAL ALERT] ${alert.title}: ${alert.message}`);
  }
}

// =============================================================================
// CORE FUNCTIONS
// =============================================================================

/**
 * Process stuck deletions - main entry point for the recovery job
 *
 * This function:
 * 1. Finds users stuck in pending_deletion state
 * 2. Prioritizes Stripe-completed cases (express lane)
 * 3. Attempts recovery for each
 * 4. Escalates failures for manual review
 */
export async function processStuckDeletions(db: Pool): Promise<RecoveryJobResult> {
  const startTime = Date.now();
  metrics.increment('deletion_recovery_job_started');

  const result: RecoveryJobResult = {
    stuckCount: 0,
    recovered: 0,
    failed: 0,
    escalated: 0,
    needingManualReview: 0,
    durationMs: 0,
    details: [],
  };

  try {
    // 1. Get users already needing manual review (exceeded max attempts)
    const needingReview = await getDeletionsNeedingManualReview(db, RECOVERY_CONFIG.maxAttempts);
    result.needingManualReview = needingReview.length;
    metrics.gauge('deletion_needs_manual_review', needingReview.length);

    if (needingReview.length > 0) {
      console.log(`[DeletionRecovery] ${needingReview.length} users need manual review (exceeded retry limit)`);
    }

    // 2. Get stuck deletions (prioritize by stripe completion status)
    // First, get express lane (Stripe completed, only 1 min stuck)
    const expressLane = await getStuckDeletionsWithStripeStatus(
      db,
      RECOVERY_CONFIG.expressLaneThresholdMinutes,
      RECOVERY_CONFIG.maxAttempts,
      true // stripeCompleted = true
    );

    // Then, get standard lane (5 min stuck, any stripe status)
    const standardLane = await getStuckDeletions(
      db,
      RECOVERY_CONFIG.stuckThresholdMinutes,
      RECOVERY_CONFIG.maxAttempts
    );

    // Filter out duplicates (express lane users might also appear in standard)
    const expressIds = new Set(expressLane.map(u => u.id));
    const standardFiltered = standardLane.filter(u => !expressIds.has(u.id));

    // Combine with express lane first (priority)
    const stuckDeletions = [...expressLane, ...standardFiltered].slice(0, RECOVERY_CONFIG.batchSize);

    result.stuckCount = stuckDeletions.length;
    metrics.gauge('deletion_stuck_count', stuckDeletions.length);

    if (stuckDeletions.length === 0) {
      console.log('[DeletionRecovery] No stuck deletions found');
      result.durationMs = Date.now() - startTime;
      metrics.histogram('deletion_recovery_duration_ms', result.durationMs);
      return result;
    }

    console.log(`[DeletionRecovery] Found ${stuckDeletions.length} stuck deletions (${expressLane.length} express, ${standardFiltered.length} standard)`);

    // 3. Process each stuck deletion
    for (const user of stuckDeletions) {
      const attemptResult = await processStuckUser(db, user);
      result.details.push(attemptResult);

      switch (attemptResult.outcome) {
        case 'recovered':
          result.recovered++;
          break;
        case 'failed':
          result.failed++;
          break;
        case 'escalated':
          result.escalated++;
          break;
      }
    }

    // 4. Send summary alert if there were escalations
    if (result.escalated > 0 && RECOVERY_CONFIG.alertsEnabled) {
      await sendAlert({
        severity: 'high',
        title: 'Stuck User Deletions Escalated',
        message: `${result.escalated} user(s) escalated for manual review after exceeding retry limit.`,
        tags: {
          escalated: String(result.escalated),
          totalStuck: String(result.stuckCount),
        },
      });
    }

    // 5. Send critical alert if many failures
    if (result.failed > result.stuckCount / 2 && RECOVERY_CONFIG.alertsEnabled) {
      await sendAlert({
        severity: 'critical',
        title: 'High Deletion Recovery Failure Rate',
        message: `${result.failed}/${result.stuckCount} deletions failed recovery. Check database and Stripe health.`,
        tags: {
          failed: String(result.failed),
          total: String(result.stuckCount),
        },
      });
    }

    result.durationMs = Date.now() - startTime;
    metrics.histogram('deletion_recovery_duration_ms', result.durationMs);
    metrics.increment('deletion_recovery_job_completed', {
      recovered: String(result.recovered),
      failed: String(result.failed),
      escalated: String(result.escalated),
    });

    console.log(`[DeletionRecovery] Job completed in ${result.durationMs}ms: ${result.recovered} recovered, ${result.failed} failed, ${result.escalated} escalated`);

    // 6. Send email alerts for critical conditions
    if (RECOVERY_CONFIG.alertsEnabled) {
      await sendRecoveryJobSummary({
        stuckCount: result.stuckCount,
        recovered: result.recovered,
        failed: result.failed,
        escalated: result.escalated,
        needingManualReview: result.needingManualReview,
      });
    }

    return result;

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error('[DeletionRecovery] Job failed:', error);
    metrics.increment('deletion_recovery_job_failed', { reason: errorMessage });

    if (RECOVERY_CONFIG.alertsEnabled) {
      await sendAlert({
        severity: 'critical',
        title: 'Deletion Recovery Job Failed',
        message: `Recovery job crashed: ${errorMessage}`,
      });
      // Send email alert
      await alertRecoveryJobFailed(errorMessage);
    }

    result.durationMs = Date.now() - startTime;
    throw error;
  }
}

/**
 * Process a single stuck user
 */
async function processStuckUser(db: Pool, user: UserRecord): Promise<RecoveryAttemptResult> {
  const attemptResult: RecoveryAttemptResult = {
    userId: user.id,
    gracefulExitId: user.gracefulExitId,
    attemptNumber: user.deletionAttemptCount + 1,
    stripeCompleted: user.deletionStripeCompleted,
    outcome: 'skipped',
  };

  try {
    // Check if this will exceed the retry limit
    if (user.deletionAttemptCount >= RECOVERY_CONFIG.maxAttempts - 1) {
      // This attempt would reach/exceed max - will be escalated by resumeDeletion
      console.log(`[DeletionRecovery] User ${user.gracefulExitId} at max attempts, will escalate`);
    }

    console.log(`[DeletionRecovery] Attempting recovery for ${user.gracefulExitId} (attempt ${attemptResult.attemptNumber})`);

    // Attempt recovery via resumeDeletion
    const deletionResult = await resumeDeletion(db, user, {
      requestedBy: 'admin',
      reason: 'Automated recovery of stuck deletion',
    });

    if (deletionResult.status === 'deleted') {
      attemptResult.outcome = 'recovered';
      metrics.increment('deletion_recovery_succeeded');
      console.log(`[DeletionRecovery] Successfully recovered ${user.gracefulExitId}`);

    } else if (deletionResult.status === 'blocked' && deletionResult.message?.includes('Maximum')) {
      // Exceeded retry limit
      attemptResult.outcome = 'escalated';
      await escalateForManualReview(db, user);
      metrics.increment('deletion_recovery_escalated');
      console.log(`[DeletionRecovery] Escalated ${user.gracefulExitId} for manual review`);

    } else {
      // Still pending - will retry next time
      attemptResult.outcome = 'failed';
      attemptResult.error = deletionResult.message;
      metrics.increment('deletion_recovery_attempt_failed');
      console.log(`[DeletionRecovery] Recovery attempt failed for ${user.gracefulExitId}: ${deletionResult.message}`);
    }

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    attemptResult.outcome = 'failed';
    attemptResult.error = errorMessage;
    metrics.increment('deletion_recovery_attempt_failed', { reason: 'exception' });
    console.error(`[DeletionRecovery] Exception recovering ${user.gracefulExitId}:`, error);
  }

  return attemptResult;
}

/**
 * Escalate a user for manual review
 */
async function escalateForManualReview(db: Pool, user: UserRecord): Promise<void> {
  // Mark user as needing attention
  await db.query(
    `UPDATE users SET
      needs_attention = TRUE,
      needs_attention_reason = $2,
      updated_at = NOW()
    WHERE id = $1`,
    [
      user.id,
      `Deletion stuck after ${user.deletionAttemptCount + 1} attempts. Last error: ${user.deletionLastError || 'Unknown'}`,
    ]
  );

  // Create audit log entry
  await db.query(
    `INSERT INTO admin_audit_log (admin_user_id, action, resource_type, resource_id, old_values, new_values)
     VALUES (NULL, 'deletion_escalated', 'user', $1, $2, $3)`,
    [
      user.id,
      JSON.stringify({
        gracefulExitId: user.gracefulExitId,
        attemptCount: user.deletionAttemptCount + 1,
        lastError: user.deletionLastError,
        stripeCompleted: user.deletionStripeCompleted,
      }),
      JSON.stringify({
        escalatedAt: new Date().toISOString(),
        reason: 'Maximum automatic retry attempts exceeded',
      }),
    ]
  );

  // Send alert for each escalation
  if (RECOVERY_CONFIG.alertsEnabled) {
    await sendAlert({
      severity: 'high',
      title: 'Stuck User Deletion Escalated',
      message: `User ${user.gracefulExitId} stuck in pending_deletion after ${user.deletionAttemptCount + 1} attempts. Last error: ${user.deletionLastError || 'Unknown'}`,
      tags: {
        gracefulExitId: user.gracefulExitId || 'unknown',
        stripeCompleted: String(user.deletionStripeCompleted),
        attemptCount: String(user.deletionAttemptCount + 1),
      },
    });
  }
}

/**
 * Get stuck deletions with specific Stripe completion status
 * Used for express lane processing (Stripe-completed cases can be recovered faster)
 */
async function getStuckDeletionsWithStripeStatus(
  db: Pool,
  stuckThresholdMinutes: number,
  maxAttempts: number,
  stripeCompleted: boolean
): Promise<UserRecord[]> {
  const result = await db.query(
    `SELECT id, email, first_name, last_name, account_status,
            graceful_exit_id, stripe_customer_id, email_hash,
            deletion_initiated_at, deletion_stripe_completed,
            deletion_attempt_count, deletion_last_error
     FROM users
     WHERE account_status = 'pending_deletion'
       AND deletion_initiated_at < NOW() - INTERVAL '1 minute' * $1
       AND deletion_attempt_count < $2
       AND deletion_stripe_completed = $3
     ORDER BY deletion_initiated_at ASC`,
    [stuckThresholdMinutes, maxAttempts, stripeCompleted]
  );

  return result.rows.map(row => ({
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    accountStatus: row.account_status,
    gracefulExitId: row.graceful_exit_id,
    stripeCustomerId: row.stripe_customer_id,
    emailHash: row.email_hash,
    deletionInitiatedAt: row.deletion_initiated_at,
    deletionStripeCompleted: row.deletion_stripe_completed ?? false,
    deletionAttemptCount: row.deletion_attempt_count ?? 0,
    deletionLastError: row.deletion_last_error,
  }));
}

// =============================================================================
// UTILITY FUNCTIONS
// =============================================================================

/**
 * Get current recovery status for monitoring
 */
export async function getRecoveryStatus(db: Pool): Promise<{
  pendingDeletions: number;
  stuckDeletions: number;
  needingManualReview: number;
  byStripeStatus: { stripeCompleted: number; stripePending: number };
  byAttemptCount: Record<number, number>;
}> {
  // Count total pending deletions
  const pendingResult = await db.query(
    `SELECT COUNT(*) as count FROM users WHERE account_status = 'pending_deletion'`
  );

  // Count stuck (past threshold)
  const stuckResult = await db.query(
    `SELECT COUNT(*) as count FROM users
     WHERE account_status = 'pending_deletion'
       AND deletion_initiated_at < NOW() - INTERVAL '1 minute' * $1`,
    [RECOVERY_CONFIG.stuckThresholdMinutes]
  );

  // Count needing manual review
  const reviewResult = await db.query(
    `SELECT COUNT(*) as count FROM users
     WHERE account_status = 'pending_deletion'
       AND deletion_attempt_count >= $1`,
    [RECOVERY_CONFIG.maxAttempts]
  );

  // Count by Stripe status
  const stripeResult = await db.query(
    `SELECT deletion_stripe_completed, COUNT(*) as count FROM users
     WHERE account_status = 'pending_deletion'
     GROUP BY deletion_stripe_completed`
  );

  const byStripeStatus = { stripeCompleted: 0, stripePending: 0 };
  for (const row of stripeResult.rows) {
    if (row.deletion_stripe_completed) {
      byStripeStatus.stripeCompleted = parseInt(row.count);
    } else {
      byStripeStatus.stripePending = parseInt(row.count);
    }
  }

  // Count by attempt count
  const attemptResult = await db.query(
    `SELECT deletion_attempt_count, COUNT(*) as count FROM users
     WHERE account_status = 'pending_deletion'
     GROUP BY deletion_attempt_count
     ORDER BY deletion_attempt_count`
  );

  const byAttemptCount: Record<number, number> = {};
  for (const row of attemptResult.rows) {
    byAttemptCount[row.deletion_attempt_count ?? 0] = parseInt(row.count);
  }

  return {
    pendingDeletions: parseInt(pendingResult.rows[0]?.count || '0'),
    stuckDeletions: parseInt(stuckResult.rows[0]?.count || '0'),
    needingManualReview: parseInt(reviewResult.rows[0]?.count || '0'),
    byStripeStatus,
    byAttemptCount,
  };
}

/**
 * Force retry a specific user (admin action)
 */
export async function forceRetryDeletion(
  db: Pool,
  userId: string,
  adminId: string
): Promise<DeletionResult> {
  // Get user record
  const result = await db.query(
    `SELECT id, email, first_name, last_name, account_status,
            graceful_exit_id, stripe_customer_id, email_hash,
            deletion_initiated_at, deletion_stripe_completed,
            deletion_attempt_count, deletion_last_error
     FROM users WHERE id = $1`,
    [userId]
  );

  if (result.rows.length === 0) {
    return { status: 'blocked', gracefulExitId: null, message: 'User not found' };
  }

  const row = result.rows[0];
  if (row.account_status !== 'pending_deletion') {
    return {
      status: 'blocked',
      gracefulExitId: row.graceful_exit_id,
      message: `User is not in pending_deletion state (current: ${row.account_status})`,
    };
  }

  const user: UserRecord = {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    accountStatus: row.account_status,
    gracefulExitId: row.graceful_exit_id,
    stripeCustomerId: row.stripe_customer_id,
    emailHash: row.email_hash,
    deletionInitiatedAt: row.deletion_initiated_at,
    deletionStripeCompleted: row.deletion_stripe_completed ?? false,
    deletionAttemptCount: row.deletion_attempt_count ?? 0,
    deletionLastError: row.deletion_last_error,
  };

  // Create audit log for admin-triggered retry
  await db.query(
    `INSERT INTO admin_audit_log (admin_user_id, action, resource_type, resource_id, old_values, new_values)
     VALUES ($1, 'deletion_retry_forced', 'user', $2, $3, $4)`,
    [
      adminId,
      userId,
      JSON.stringify({
        gracefulExitId: user.gracefulExitId,
        attemptCount: user.deletionAttemptCount,
        lastError: user.deletionLastError,
      }),
      JSON.stringify({
        triggeredAt: new Date().toISOString(),
        triggeredBy: adminId,
      }),
    ]
  );

  // Attempt recovery
  return resumeDeletion(db, user, {
    requestedBy: 'admin',
    adminId,
    reason: 'Admin-triggered retry',
  });
}
