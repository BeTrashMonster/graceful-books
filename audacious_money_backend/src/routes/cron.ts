/**
 * Cron Job Endpoints
 *
 * Endpoints called by external cron services to perform scheduled tasks.
 * Protected by secret key authentication.
 *
 * SECURITY: These endpoints must verify the CRON_SECRET to prevent unauthorized access.
 */

import { Hono, type Context } from 'hono';
import { getDatabase } from '../db/connection.js';
import { processScheduledEmails } from '../services/emailScheduler.service.js';
import {
  cleanupProcessedEvents,
  getEventCounts,
} from '../services/stripeIdempotency.service.js';

const cron = new Hono();

// =============================================================================
// MIDDLEWARE: Verify Cron Secret
// =============================================================================

/**
 * Verify the cron secret key before processing.
 * The secret should be passed as either:
 * - Authorization: Bearer <secret>
 * - X-Cron-Secret: <secret>
 * - ?secret=<secret> (query param)
 */
function verifyCronSecret(c: Context): boolean {
  const configuredSecret = process.env.CRON_SECRET;

  if (!configuredSecret) {
    console.error('[Cron] CRON_SECRET not configured');
    return false;
  }

  // Check Authorization header
  const authHeader = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    if (token === configuredSecret) return true;
  }

  // Check X-Cron-Secret header
  const cronHeader = c.req.header('X-Cron-Secret');
  if (cronHeader === configuredSecret) return true;

  // Check query param (less secure, but useful for simple cron services)
  const querySecret = c.req.query('secret');
  if (querySecret === configuredSecret) return true;

  return false;
}

// =============================================================================
// EMAIL WORKER ENDPOINT
// =============================================================================

/**
 * POST /api/cron/process-emails
 *
 * Process scheduled emails that are ready to send.
 * Should be called every 5 minutes by an external cron service.
 *
 * Example cron setup (using cron-job.org or similar):
 * - URL: https://your-api.com/api/cron/process-emails
 * - Method: POST
 * - Header: X-Cron-Secret: your-secret-key
 * - Schedule: Every 5 minutes
 */
cron.post('/process-emails', async (c) => {
  // Verify secret
  if (!verifyCronSecret(c)) {
    console.warn('[Cron] Unauthorized attempt to access /process-emails');
    return c.json({ error: 'Unauthorized' }, 401);
  }

  const startTime = Date.now();
  console.log('[Cron] Starting email processing...');

  try {
    const db = getDatabase();
    const result = await processScheduledEmails(db);

    const duration = Date.now() - startTime;
    console.log(`[Cron] Email processing completed in ${duration}ms`);

    return c.json({
      success: true,
      processed: result.processed,
      sent: result.sent,
      failed: result.failed,
      durationMs: duration,
    });

  } catch (error: unknown) {
    console.error('[Cron] Error processing emails:', error);
    return c.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }, 500);
  }
});

/**
 * GET /api/cron/health
 *
 * Health check endpoint for monitoring.
 * Returns basic status without requiring authentication.
 */
cron.get('/health', async (c) => {
  return c.json({
    status: 'ok',
    service: 'email-scheduler',
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /api/cron/status
 *
 * Get current queue status (requires authentication).
 * Returns counts of pending, processing, and failed emails.
 */
cron.get('/status', async (c) => {
  // Verify secret
  if (!verifyCronSecret(c)) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  try {
    const db = getDatabase();

    const result = await db.query(`
      SELECT
        status,
        COUNT(*) as count
      FROM scheduled_emails
      GROUP BY status
    `);

    const statusCounts: Record<string, number> = {};
    for (const row of result.rows) {
      statusCounts[row.status] = parseInt(row.count);
    }

    // Get count of emails ready to send
    const readyResult = await db.query(`
      SELECT COUNT(*) as count
      FROM scheduled_emails
      WHERE status = 'pending'
        AND scheduled_for <= NOW()
        AND attempts < max_attempts
    `);

    return c.json({
      success: true,
      statusCounts,
      readyToSend: parseInt(readyResult.rows[0].count),
      timestamp: new Date().toISOString(),
    });

  } catch (error: unknown) {
    console.error('[Cron] Error getting status:', error);
    return c.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }, 500);
  }
});



// =============================================================================
// STRIPE WEBHOOK EVENT CLEANUP
// =============================================================================

/**
 * POST /api/cron/cleanup-webhook-events
 *
 * Clean up old processed Stripe webhook events.
 * Retains 30 days. Never deletes failed events.
 * Should be called daily by an external cron service.
 *
 * Example cron setup:
 * - URL: https://your-api.com/api/cron/cleanup-webhook-events
 * - Method: POST
 * - Header: X-Cron-Secret: your-secret-key
 * - Schedule: Once daily (e.g., 3:00 AM)
 */
cron.post('/cleanup-webhook-events', async (c) => {
  if (!verifyCronSecret(c)) {
    console.warn('[Cron] Unauthorized attempt to access /cleanup-webhook-events');
    return c.json({ error: 'Unauthorized' }, 401);
  }

  const startTime = Date.now();
  console.log('[Cron] Starting Stripe webhook event cleanup...');

  try {
    const db = getDatabase();

    // Get counts before cleanup
    const beforeCounts = await getEventCounts(db);

    // Run cleanup
    const deleted = await cleanupProcessedEvents(db);

    // Get counts after cleanup
    const afterCounts = await getEventCounts(db);

    const duration = Date.now() - startTime;
    console.log(`[Cron] Webhook event cleanup completed in ${duration}ms. Deleted ${deleted} events.`);

    return c.json({
      success: true,
      deleted,
      before: beforeCounts,
      after: afterCounts,
      durationMs: duration,
    });

  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[Cron] Error cleaning up webhook events:', message);
    return c.json({
      success: false,
      error: message,
    }, 500);
  }
});

export default cron;
