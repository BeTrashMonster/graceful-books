/**
 * Deletion Alerts Service
 *
 * Sends email alerts to admins when critical deletion state machine
 * conditions are detected.
 *
 * Alert types:
 * - CRITICAL: DB failed after Stripe cancellation
 * - CRITICAL: Too many stuck deletions (>50)
 * - WARNING: Elevated stuck deletions (>10)
 * - WARNING: Multiple escalations in an hour
 */

import * as postmark from 'postmark';

// =============================================================================
// CONFIGURATION
// =============================================================================

const POSTMARK_TOKEN = process.env.POSTMARK_SERVER_TOKEN;
const IS_EMAIL_ENABLED = !!POSTMARK_TOKEN && POSTMARK_TOKEN.length > 0;

let client: postmark.ServerClient | null = null;
if (IS_EMAIL_ENABLED) {
  client = new postmark.ServerClient(POSTMARK_TOKEN);
}

const FROM_EMAIL = process.env.POSTMARK_FROM_EMAIL || 'noreply@audacious.money';
const FROM_NAME = process.env.POSTMARK_FROM_NAME || 'Audacious Money';

// Admin email addresses for alerts (comma-separated)
const ADMIN_ALERT_EMAILS =
  process.env.ADMIN_ALERT_EMAILS || process.env.ADMIN_EMAIL || 'admin@audacious.money';

// Cooldown tracking to prevent alert spam
const alertCooldowns = new Map<string, number>();
const COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes

// =============================================================================
// TYPES
// =============================================================================

export type AlertSeverity = 'critical' | 'warning' | 'info';

export interface AlertContext {
  stuckCount?: number;
  needingReviewCount?: number;
  escalatedCount?: number;
  userId?: string;
  gracefulExitId?: string;
  error?: string;
  details?: Record<string, unknown>;
}

// =============================================================================
// ALERT SENDING
// =============================================================================

/**
 * Check if we should send an alert (based on cooldown)
 */
function shouldSendAlert(alertKey: string): boolean {
  const lastSent = alertCooldowns.get(alertKey);
  if (!lastSent) return true;

  const elapsed = Date.now() - lastSent;
  return elapsed >= COOLDOWN_MS;
}

/**
 * Record that an alert was sent
 */
function recordAlertSent(alertKey: string): void {
  alertCooldowns.set(alertKey, Date.now());
}

/**
 * Send an alert email to admins
 */
async function sendAlertEmail(
  severity: AlertSeverity,
  subject: string,
  htmlBody: string
): Promise<void> {
  if (!client) {
    console.log(`[DeletionAlerts] Would send ${severity.toUpperCase()} alert: ${subject}`);
    return;
  }

  try {
    await client.sendEmail({
      From: `${FROM_NAME} Alerts <${FROM_EMAIL}>`,
      To: ADMIN_ALERT_EMAILS,
      Subject: `[${severity.toUpperCase()}] ${subject}`,
      HtmlBody: htmlBody,
      TextBody: htmlBody.replace(/<[^>]*>/g, ''), // Strip HTML for plain text
      MessageStream: 'outbound',
    });
    console.log(`[DeletionAlerts] Sent ${severity} alert: ${subject}`);
  } catch (error) {
    console.error(`[DeletionAlerts] Failed to send alert:`, error);
  }
}

/**
 * Build HTML email body for alerts
 */
function buildAlertHtml(
  severity: AlertSeverity,
  title: string,
  message: string,
  context?: AlertContext
): string {
  const severityColors = {
    critical: '#991b1b',
    warning: '#92400e',
    info: '#1e3a5f',
  };

  const severityBgColors = {
    critical: '#fee2e2',
    warning: '#fef3c7',
    info: '#e0e7ff',
  };

  const color = severityColors[severity];
  const bgColor = severityBgColors[severity];

  let contextHtml = '';
  if (context) {
    const items = Object.entries(context)
      .filter(([_, v]) => v !== undefined)
      .map(([k, v]) => `<li><strong>${k}:</strong> ${JSON.stringify(v)}</li>`)
      .join('');
    if (items) {
      contextHtml = `
        <h3 style="color: #334155; margin-top: 20px;">Context:</h3>
        <ul style="color: #475569;">
          ${items}
        </ul>
      `;
    }
  }

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>${title}</title>
    </head>
    <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #334155; max-width: 600px; margin: 0 auto; padding: 20px;">
      <div style="background-color: ${bgColor}; border-left: 4px solid ${color}; padding: 16px 20px; margin-bottom: 20px;">
        <h2 style="color: ${color}; margin: 0 0 8px 0; font-size: 18px;">
          ${severity.toUpperCase()}: ${title}
        </h2>
        <p style="color: ${color}; margin: 0; opacity: 0.9;">
          Deletion State Machine Alert
        </p>
      </div>

      <p style="color: #475569; font-size: 15px;">
        ${message}
      </p>

      ${contextHtml}

      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;">

      <p style="color: #94a3b8; font-size: 13px;">
        <a href="https://admin.audacious.money/admin/users?tab=deletion-monitoring" style="color: #1e3a5f;">
          View Deletion Dashboard
        </a>
        &nbsp;|&nbsp;
        Generated at ${new Date().toISOString()}
      </p>
    </body>
    </html>
  `;
}

// =============================================================================
// SPECIFIC ALERTS
// =============================================================================

/**
 * Alert: Database transaction failed after Stripe was cancelled
 * Severity: CRITICAL
 * This leaves user in inconsistent state - Stripe cancelled but not marked deleted
 */
export async function alertDbFailedAfterStripe(
  userId: string,
  gracefulExitId: string,
  error: string
): Promise<void> {
  const alertKey = `db-failed-after-stripe:${userId}`;
  if (!shouldSendAlert(alertKey)) return;

  await sendAlertEmail(
    'critical',
    'Database Failed After Stripe Cancellation',
    buildAlertHtml(
      'critical',
      'Database Failed After Stripe Cancellation',
      `A user's deletion failed at the database stage AFTER their Stripe subscription was successfully cancelled. This leaves the user in an inconsistent state. Manual intervention may be required.`,
      {
        userId,
        gracefulExitId,
        error,
      }
    )
  );

  recordAlertSent(alertKey);
}

/**
 * Alert: Too many stuck deletions
 * Severity: CRITICAL (>50), WARNING (>10)
 */
export async function alertStuckDeletions(
  stuckCount: number,
  needingReviewCount: number
): Promise<void> {
  // Critical: >50 stuck
  if (stuckCount > 50) {
    const alertKey = 'stuck-deletions:critical';
    if (!shouldSendAlert(alertKey)) return;

    await sendAlertEmail(
      'critical',
      `${stuckCount} Stuck Deletions`,
      buildAlertHtml(
        'critical',
        'Critical: Too Many Stuck Deletions',
        `There are ${stuckCount} users stuck in the pending_deletion state. This likely indicates a systemic issue with the deletion process. Check database health, Stripe API status, and recovery job logs.`,
        {
          stuckCount,
          needingReviewCount,
        }
      )
    );

    recordAlertSent(alertKey);
    return;
  }

  // Warning: >10 stuck
  if (stuckCount > 10) {
    const alertKey = 'stuck-deletions:warning';
    if (!shouldSendAlert(alertKey)) return;

    await sendAlertEmail(
      'warning',
      `${stuckCount} Stuck Deletions`,
      buildAlertHtml(
        'warning',
        'Elevated Stuck Deletions',
        `There are ${stuckCount} users stuck in the pending_deletion state. This may indicate transient issues or increased load. Monitor and investigate if it persists.`,
        {
          stuckCount,
          needingReviewCount,
        }
      )
    );

    recordAlertSent(alertKey);
  }
}

/**
 * Alert: Multiple escalations in recovery job
 * Severity: WARNING (>5 escalations)
 */
export async function alertMultipleEscalations(escalatedCount: number): Promise<void> {
  if (escalatedCount < 5) return;

  const alertKey = 'multiple-escalations';
  if (!shouldSendAlert(alertKey)) return;

  await sendAlertEmail(
    'warning',
    `${escalatedCount} Deletions Escalated`,
    buildAlertHtml(
      'warning',
      'Multiple Deletions Escalated for Manual Review',
      `${escalatedCount} deletions were escalated for manual review in the last recovery job run. Review common error patterns in the deletion dashboard.`,
      {
        escalatedCount,
      }
    )
  );

  recordAlertSent(alertKey);
}

/**
 * Alert: Recovery job failed
 * Severity: CRITICAL
 */
export async function alertRecoveryJobFailed(error: string): Promise<void> {
  const alertKey = 'recovery-job-failed';
  if (!shouldSendAlert(alertKey)) return;

  await sendAlertEmail(
    'critical',
    'Recovery Job Failed',
    buildAlertHtml(
      'critical',
      'Deletion Recovery Job Failed',
      `The deletion recovery job crashed. Stuck deletions will not be automatically recovered until this is fixed.`,
      {
        error,
      }
    )
  );

  recordAlertSent(alertKey);
}

/**
 * Alert: Recovery job summary (optional info alert)
 * Only sends if there were issues
 */
export async function sendRecoveryJobSummary(result: {
  stuckCount: number;
  recovered: number;
  failed: number;
  escalated: number;
  needingManualReview: number;
}): Promise<void> {
  // Check if any alert conditions were met
  const { stuckCount, escalated, needingManualReview } = result;

  // Send alerts for stuck deletions
  if (stuckCount > 10 || needingManualReview > 0) {
    await alertStuckDeletions(stuckCount, needingManualReview);
  }

  // Send alert for escalations
  if (escalated >= 5) {
    await alertMultipleEscalations(escalated);
  }
}

// =============================================================================
// EXPORTS
// =============================================================================

export { sendAlertEmail, buildAlertHtml };
