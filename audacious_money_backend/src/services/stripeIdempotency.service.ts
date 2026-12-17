/**
 * Stripe Webhook Idempotency Service
 *
 * Prevents duplicate processing of Stripe webhook events.
 *
 * Flow:
 * 1. claimEvent() - Atomically claim an event for processing
 * 2. markProcessed() or markFailed() - Update status after processing
 *
 * Rules:
 * - 'processed' events are skipped on future deliveries (return 200)
 * - 'failed' events with attempt_count < 5 can be retried
 * - 'processing' events older than 5 minutes are treated as stuck and retryable
 * - attempt_count >= 5 logs at error level for alerting
 */

import type { Pool } from 'pg';

export type EventStatus = 'processing' | 'processed' | 'failed';

export interface ClaimResult {
  claimed: boolean;
  status: EventStatus;
  attemptCount: number;
  shouldProcess: boolean;
  reason: string;
}

// Constants - hardcoded in SQL to prevent injection risk
const STUCK_THRESHOLD_MINUTES = 5;
const MAX_ATTEMPTS = 5;

/**
 * Attempt to claim a Stripe event for processing.
 *
 * Returns whether this instance should process the event.
 * Uses INSERT ... ON CONFLICT for atomic claim.
 */
export async function claimEvent(
  db: Pool,
  eventId: string,
  eventType: string
): Promise<ClaimResult> {
  // First, try to insert a new row (atomic claim)
  const insertResult = await db.query(
    `INSERT INTO stripe_webhook_events (event_id, event_type, status, attempt_count)
     VALUES ($1, $2, 'processing', 1)
     ON CONFLICT (event_id) DO NOTHING
     RETURNING status, attempt_count`,
    [eventId, eventType]
  );

  // If we inserted, we claimed it
  if (insertResult.rows.length > 0) {
    return {
      claimed: true,
      status: 'processing',
      attemptCount: 1,
      shouldProcess: true,
      reason: 'New event claimed for processing',
    };
  }

  // Event already exists - check its status
  const existing = await db.query(
    `SELECT status, attempt_count, updated_at
     FROM stripe_webhook_events
     WHERE event_id = $1`,
    [eventId]
  );

  if (existing.rows.length === 0) {
    // Race condition: row was deleted between INSERT and SELECT
    // Shouldn't happen in practice, but handle gracefully
    return {
      claimed: false,
      status: 'processing',
      attemptCount: 0,
      shouldProcess: false,
      reason: 'Event disappeared unexpectedly',
    };
  }

  const row = existing.rows[0];
  const status = row.status as EventStatus;
  const attemptCount = row.attempt_count as number;
  const updatedAt = new Date(row.updated_at);
  const ageMinutes = (Date.now() - updatedAt.getTime()) / 1000 / 60;

  // Already processed - skip
  if (status === 'processed') {
    return {
      claimed: false,
      status: 'processed',
      attemptCount,
      shouldProcess: false,
      reason: 'Event already processed successfully',
    };
  }

  // Failed with max attempts - skip and log
  if (status === 'failed' && attemptCount >= MAX_ATTEMPTS) {
    console.error(
      `[Stripe Idempotency] Event ${eventId} has failed ${attemptCount} times. Manual intervention required.`
    );
    return {
      claimed: false,
      status: 'failed',
      attemptCount,
      shouldProcess: false,
      reason: `Event failed ${attemptCount} times, max attempts reached`,
    };
  }

  // Failed but can retry - claim it
  // RACE SAFETY: The WHERE status = 'failed' ensures only one concurrent caller
  // can successfully UPDATE. Others will get zero rows in RETURNING and fall through
  // to the "currently processing" branch, which correctly returns shouldProcess: false.
  if (status === 'failed' && attemptCount < MAX_ATTEMPTS) {
    const updateResult = await db.query(
      `UPDATE stripe_webhook_events
       SET status = 'processing',
           attempt_count = attempt_count + 1,
           updated_at = NOW()
       WHERE event_id = $1 AND status = 'failed'
       RETURNING attempt_count`,
      [eventId]
    );

    if (updateResult.rows.length > 0) {
      const newAttemptCount = updateResult.rows[0].attempt_count;
      if (newAttemptCount >= MAX_ATTEMPTS) {
        console.error(
          `[Stripe Idempotency] Event ${eventId} attempt ${newAttemptCount}/${MAX_ATTEMPTS}. Alert threshold reached.`
        );
      }
      return {
        claimed: true,
        status: 'processing',
        attemptCount: newAttemptCount,
        shouldProcess: true,
        reason: `Retry attempt ${newAttemptCount}/${MAX_ATTEMPTS}`,
      };
    }
    // Another instance claimed it between our SELECT and UPDATE - fall through
  }

  // Currently processing - check if stuck
  if (status === 'processing') {
    if (ageMinutes > STUCK_THRESHOLD_MINUTES) {
      // Stuck - try to reclaim
      // SECURITY: Interval is hardcoded to prevent SQL injection.
      // Do not use string interpolation for the interval value.
      const updateResult = await db.query(
        `UPDATE stripe_webhook_events
         SET attempt_count = attempt_count + 1,
             updated_at = NOW()
         WHERE event_id = $1
           AND status = 'processing'
           AND updated_at < NOW() - INTERVAL '5 minutes'
         RETURNING attempt_count`,
        [eventId]
      );

      if (updateResult.rows.length > 0) {
        const newAttemptCount = updateResult.rows[0].attempt_count;
        if (newAttemptCount >= MAX_ATTEMPTS) {
          console.error(
            `[Stripe Idempotency] Event ${eventId} stuck and retried ${newAttemptCount} times. Alert threshold reached.`
          );
        }
        return {
          claimed: true,
          status: 'processing',
          attemptCount: newAttemptCount,
          shouldProcess: true,
          reason: `Reclaimed stuck event (was processing for ${ageMinutes.toFixed(1)} minutes)`,
        };
      }
    }

    // Still being processed by another instance
    return {
      claimed: false,
      status: 'processing',
      attemptCount,
      shouldProcess: false,
      reason: 'Event is currently being processed by another instance',
    };
  }

  // Shouldn't reach here
  return {
    claimed: false,
    status,
    attemptCount,
    shouldProcess: false,
    reason: 'Unknown state',
  };
}

/**
 * Mark an event as successfully processed.
 */
export async function markProcessed(db: Pool, eventId: string): Promise<void> {
  await db.query(
    `UPDATE stripe_webhook_events
     SET status = 'processed',
         last_error = NULL
     WHERE event_id = $1`,
    [eventId]
  );
}

/**
 * Mark an event as failed.
 */
export async function markFailed(
  db: Pool,
  eventId: string,
  error: string
): Promise<void> {
  await db.query(
    `UPDATE stripe_webhook_events
     SET status = 'failed',
         last_error = $2
     WHERE event_id = $1`,
    [eventId, error.substring(0, 1000)] // Truncate error message
  );
}

/**
 * Cleanup old processed events.
 * Called by cron job. Retains 30 days. Never deletes failed events.
 */
export async function cleanupProcessedEvents(db: Pool): Promise<number> {
  const result = await db.query(
    `DELETE FROM stripe_webhook_events
     WHERE status = 'processed'
       AND created_at < NOW() - INTERVAL '30 days'`
  );
  return result.rowCount || 0;
}

/**
 * Get counts of events by status (for monitoring).
 */
export async function getEventCounts(
  db: Pool
): Promise<Record<EventStatus, number>> {
  const result = await db.query(
    `SELECT status, COUNT(*) as count
     FROM stripe_webhook_events
     GROUP BY status`
  );

  const counts: Record<EventStatus, number> = {
    processing: 0,
    processed: 0,
    failed: 0,
  };

  for (const row of result.rows) {
    counts[row.status as EventStatus] = parseInt(row.count);
  }

  return counts;
}
