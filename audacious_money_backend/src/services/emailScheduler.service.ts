/**
 * Email Scheduler Service
 *
 * Manages the scheduling, processing, and tracking of workshop emails.
 * Replaces the fragile Postmark SendAt approach with database-backed scheduling.
 *
 * Flow:
 * 1. User signs up → scheduleWorkshopEmails() creates rows in scheduled_emails
 * 2. Cron worker runs → processScheduledEmails() sends pending emails via Postmark
 * 3. Admin can view/cancel/retry via helper functions
 */

import type { Pool } from 'pg';
import {
  sendWorkshopWelcomeEmail,
  sendWorkshopReminderEmail,
  sendWorkshopChallengeWeek1Email,
  sendWorkshopChallengeWeek2Email,
  sendWorkshopChallengeWeek3Email,
  sendWorkshopChallengeWeek4Email,
  sendWorkshopWrapUpEmail,
  sendWorkshopTrialEndingEmail,
  type CustomEmailTemplates,
  type WorkshopEmailResult,
} from './email.service.js';
import { checkSuppression, storeSentEmail, linkScheduledToSent } from './emailStorage.service.js';

// =============================================================================
// TYPES
// =============================================================================

export type EmailType = 'welcome' | 'reminder' | 'week1' | 'week2' | 'week3' | 'week4' | 'wrapUp' | 'trialEnding' | 'custom';

export type EmailStatus = 'pending' | 'processing' | 'sent' | 'failed' | 'cancelled';

export interface ScheduledEmail {
  id: string;
  enrollmentId: string;
  workshopId: string;
  userId: string;
  emailType: EmailType;
  recipientEmail: string;
  recipientName: string | null;
  scheduledFor: Date;
  status: EmailStatus;
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: Date | null;
  sentAt: Date | null;
  lastError: string | null;
  postmarkMessageId: string | null;
  customSubject: string | null;
  customHtmlBody: string | null;
  customTextBody: string | null;
  createdAt: Date;
  updatedAt: Date;
  cancelledAt: Date | null;
  cancelledBy: string | null;
}

/**
 * Database row for scheduled email with joined workshop data
 */
interface DatabaseScheduledEmailRow {
  id: string;
  enrollment_id: string;
  workshop_id: string;
  user_id: string;
  email_type: EmailType;
  recipient_email: string;
  recipient_name: string | null;
  scheduled_for: Date;
  status: EmailStatus;
  attempts: number;
  max_attempts: number;
  last_attempt_at: Date | null;
  sent_at: Date | null;
  last_error: string | null;
  postmark_message_id: string | null;
  custom_subject: string | null;
  custom_html_body: string | null;
  custom_text_body: string | null;
  created_at: Date;
  updated_at: Date;
  // Joined fields from workshops
  workshop_name?: string;
  cohort_name?: string;
  workshop_start_datetime?: string | Date;
  location?: string;
  custom_email_templates?: CustomEmailTemplates;
  trial_expires_at?: string | Date | null;
}

export interface EmailScheduleConfig {
  welcome?: { enabled: boolean; when: 'immediate' };
  reminder?: { enabled: boolean; when: { hours_before: number } };
  week1?: { enabled: boolean; when: { days_after_workshop: number } };
  week2?: { enabled: boolean; when: { days_after_workshop: number } };
  week3?: { enabled: boolean; when: { days_after_workshop: number } };
  week4?: { enabled: boolean; when: { days_after_workshop: number } };
  wrapUp?: { enabled: boolean; when: { days_after_workshop: number } };
  trialEnding?: { enabled: boolean; when: { days_before_trial_expires: number } };
}

interface Workshop {
  id: string;
  cohortName: string;
  workshopName?: string;
  workshopStartDatetime: string;
  workshopEndDatetime: string;
  location?: string;
  customEmailSchedule?: EmailScheduleConfig;
  customEmailTemplates?: CustomEmailTemplates;
}

interface User {
  id: string;
  email: string;
  firstName: string;
}

interface Enrollment {
  id: string;
  workshopId: string;
  userId: string;
  trialExpiresAt?: string; // ISO date string for trial expiration
}

// Default email schedule if workshop doesn't specify custom schedule
const DEFAULT_EMAIL_SCHEDULE: EmailScheduleConfig = {
  welcome: { enabled: true, when: 'immediate' },
  reminder: { enabled: true, when: { hours_before: 24 } },
  week1: { enabled: true, when: { days_after_workshop: 7 } },
  week2: { enabled: true, when: { days_after_workshop: 14 } },
  week3: { enabled: true, when: { days_after_workshop: 21 } },
  week4: { enabled: true, when: { days_after_workshop: 28 } },
  wrapUp: { enabled: true, when: { days_after_workshop: 30 } },
  trialEnding: { enabled: true, when: { days_before_trial_expires: 3 } },
};

// =============================================================================
// SCHEDULE EMAILS FOR NEW ENROLLMENT
// =============================================================================

/**
 * Schedule all workshop emails for a new enrollment.
 * Called during signup - creates rows in scheduled_emails table.
 */
export async function scheduleWorkshopEmails(
  db: Pool,
  enrollment: Enrollment,
  workshop: Workshop,
  user: User
): Promise<{ scheduled: number; skipped: number }> {
  const schedule = workshop.customEmailSchedule || DEFAULT_EMAIL_SCHEDULE;
  const now = new Date();
  const workshopStart = new Date(workshop.workshopStartDatetime);
  const workshopEnd = new Date(workshop.workshopEndDatetime);

  let scheduled = 0;
  let skipped = 0;

  const emailsToSchedule: Array<{
    emailType: EmailType;
    scheduledFor: Date;
  }> = [];

  // Welcome - immediate
  if (schedule.welcome?.enabled !== false) {
    emailsToSchedule.push({
      emailType: 'welcome',
      scheduledFor: now,
    });
  }

  // Reminder - X hours before workshop start
  if (schedule.reminder?.enabled !== false) {
    const hoursBefore = schedule.reminder?.when?.hours_before || 24;
    const reminderTime = new Date(workshopStart);
    reminderTime.setHours(reminderTime.getHours() - hoursBefore);

    if (reminderTime > now) {
      emailsToSchedule.push({
        emailType: 'reminder',
        scheduledFor: reminderTime,
      });
    } else {
      skipped++;
      console.log(`[EmailScheduler] Skipping reminder - time already passed`);
    }
  }

  // Week 1-4 and WrapUp - X days after workshop end
  const weeklyEmails: Array<{ type: EmailType; config: typeof schedule.week1 }> = [
    { type: 'week1', config: schedule.week1 },
    { type: 'week2', config: schedule.week2 },
    { type: 'week3', config: schedule.week3 },
    { type: 'week4', config: schedule.week4 },
    { type: 'wrapUp', config: schedule.wrapUp },
  ];

  for (const { type, config } of weeklyEmails) {
    if (config?.enabled !== false) {
      const daysAfter = config?.when?.days_after_workshop || getDefaultDaysAfter(type);
      const sendTime = new Date(workshopEnd);
      sendTime.setDate(sendTime.getDate() + daysAfter);

      if (sendTime > now) {
        emailsToSchedule.push({
          emailType: type,
          scheduledFor: sendTime,
        });
      } else {
        skipped++;
        console.log(`[EmailScheduler] Skipping ${type} - time already passed`);
      }
    }
  }

  // Trial Ending - X days before trial expires
  if (schedule.trialEnding?.enabled !== false && enrollment.trialExpiresAt) {
    const daysBefore = schedule.trialEnding?.when?.days_before_trial_expires || 3;
    const trialExpiresAt = new Date(enrollment.trialExpiresAt);
    const trialEndingSendTime = new Date(trialExpiresAt);
    trialEndingSendTime.setDate(trialEndingSendTime.getDate() - daysBefore);

    if (trialEndingSendTime > now) {
      emailsToSchedule.push({
        emailType: 'trialEnding',
        scheduledFor: trialEndingSendTime,
      });
      console.log(`[EmailScheduler] Scheduling trialEnding email for ${trialEndingSendTime.toISOString()} (${daysBefore} days before trial expires on ${trialExpiresAt.toISOString()})`);
    } else {
      skipped++;
      console.log(`[EmailScheduler] Skipping trialEnding - time already passed (trial expires ${trialExpiresAt.toISOString()})`);
    }
  } else if (schedule.trialEnding?.enabled !== false && !enrollment.trialExpiresAt) {
    console.log(`[EmailScheduler] Skipping trialEnding - no trial expiration date provided`);
    skipped++;
  }

  // Insert all scheduled emails
  for (const email of emailsToSchedule) {
    try {
      await db.query(
        `INSERT INTO scheduled_emails (
          enrollment_id, workshop_id, user_id,
          email_type, recipient_email, recipient_name,
          scheduled_for, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')`,
        [
          enrollment.id,
          workshop.id,
          user.id,
          email.emailType,
          user.email,
          user.firstName,
          email.scheduledFor,
        ]
      );
      scheduled++;
      console.log(`[EmailScheduler] Scheduled ${email.emailType} for ${email.scheduledFor.toISOString()}`);
    } catch (error: unknown) {
      // Unique constraint violation means email already scheduled - skip
      const pgError = error as { code?: string };
      if (pgError.code === '23505') {
        console.log(`[EmailScheduler] ${email.emailType} already scheduled for this enrollment`);
        skipped++;
      } else {
        throw error;
      }
    }
  }

  console.log(`[EmailScheduler] Scheduled ${scheduled} emails, skipped ${skipped} for enrollment ${enrollment.id}`);
  return { scheduled, skipped };
}

function getDefaultDaysAfter(type: EmailType): number {
  switch (type) {
    case 'week1': return 7;
    case 'week2': return 14;
    case 'week3': return 21;
    case 'week4': return 28;
    case 'wrapUp': return 30;
    default: return 7;
  }
}

// =============================================================================
// PROCESS SCHEDULED EMAILS (CRON WORKER)
// =============================================================================

/**
 * Process pending scheduled emails.
 * Called by cron worker - finds emails ready to send and sends them.
 */
export async function processScheduledEmails(db: Pool): Promise<{
  processed: number;
  sent: number;
  failed: number;
}> {
  let processed = 0;
  let sent = 0;
  let failed = 0;

  // Find pending emails ready to send (with row locking to prevent duplicate processing)
  // Skip users who have unsubscribed from workshop emails
  const result = await db.query(`
    SELECT se.*,
           w.cohort_name, w.workshop_name, w.workshop_start_datetime,
           w.workshop_end_datetime, w.location, w.custom_email_templates,
           we.trial_expires_at
    FROM scheduled_emails se
    JOIN workshops w ON se.workshop_id = w.id
    LEFT JOIN workshop_enrollments we ON se.enrollment_id = we.id
    WHERE se.status = 'pending'
      AND se.scheduled_for <= NOW()
      AND se.attempts < se.max_attempts
      AND (we.email_unsubscribed_at IS NULL OR we.id IS NULL)
    ORDER BY se.scheduled_for ASC
    LIMIT 50
    FOR UPDATE OF se SKIP LOCKED
  `);

  console.log(`[EmailScheduler] Found ${result.rowCount} emails ready to send`);

  for (const row of result.rows) {
    processed++;
    const emailId = row.id;

    // Check suppression list before sending
    const suppression = await checkSuppression(row.recipient_email, row.email_type);
    if (suppression.isSuppressed) {
      // Mark as cancelled due to suppression
      await db.query(
        `UPDATE scheduled_emails
         SET status = 'cancelled',
             cancelled_at = NOW(),
             last_error = $2
         WHERE id = $1`,
        [emailId, `Suppressed: ${suppression.suppressionType} - ${suppression.reason || 'no reason'}`]
      );
      console.log(`[EmailScheduler] Skipping ${row.email_type} to ${row.recipient_email} - suppressed (${suppression.suppressionType})`);
      continue;
    }

    // Mark as processing
    await db.query(
      `UPDATE scheduled_emails
       SET status = 'processing',
           attempts = attempts + 1,
           last_attempt_at = NOW()
       WHERE id = $1`,
      [emailId]
    );

    try {
      // Send the email
      const messageId = await sendEmailByType(row);

      // Mark as sent
      await db.query(
        `UPDATE scheduled_emails
         SET status = 'sent',
             sent_at = NOW(),
             postmark_message_id = $2
         WHERE id = $1`,
        [emailId, messageId]
      );

      sent++;
      console.log(`[EmailScheduler] ✅ Sent ${row.email_type} to ${row.recipient_email}`);

    } catch (error: unknown) {
      // Check if max attempts reached
      const newAttempts = row.attempts + 1;
      const newStatus = newAttempts >= row.max_attempts ? 'failed' : 'pending';
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      await db.query(
        `UPDATE scheduled_emails
         SET status = $2,
             last_error = $3
         WHERE id = $1`,
        [emailId, newStatus, errorMessage]
      );

      failed++;
      console.error(`[EmailScheduler] ❌ Failed to send ${row.email_type} to ${row.recipient_email}: ${error.message}`);
    }
  }

  console.log(`[EmailScheduler] Processed ${processed} emails: ${sent} sent, ${failed} failed`);
  return { processed, sent, failed };
}

/**
 * Send email based on type, using current templates from workshop config
 * Returns the message ID and stores the email content for admin diagnostics
 */
async function sendEmailByType(row: DatabaseScheduledEmailRow): Promise<string | undefined> {
  const customTemplates: CustomEmailTemplates = row.custom_email_templates || {};
  const workshopName = row.workshop_name || row.cohort_name;
  const workshopStart = new Date(row.workshop_start_datetime);
  const workshopDateFormatted = workshopStart.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  const workshopLocation = row.location || 'Online';

  let emailResult: WorkshopEmailResult | null = null;

  // All email functions now send immediately (no sendAt parameter)
  switch (row.email_type) {
    case 'welcome':
      emailResult = await sendWorkshopWelcomeEmail(
        row.recipient_email,
        row.recipient_name || 'there',
        workshopName,
        workshopDateFormatted,
        workshopLocation,
        row.user_id,
        row.workshop_id,
        row.enrollment_id, // For unsubscribe link
        undefined, // No sendAt - send immediately
        customTemplates.welcome
      );
      break;

    case 'reminder':
      emailResult = await sendWorkshopReminderEmail(
        row.recipient_email,
        row.recipient_name || 'there',
        row.workshop_start_datetime,
        workshopLocation,
        row.user_id,
        row.workshop_id,
        row.enrollment_id, // For unsubscribe link
        undefined, // No sendAt
        customTemplates.reminder
      );
      break;

    case 'week1':
      emailResult = await sendWorkshopChallengeWeek1Email(
        row.recipient_email,
        row.recipient_name || 'there',
        workshopName,
        row.user_id,
        row.workshop_id,
        row.enrollment_id, // For unsubscribe link
        undefined, // No sendAt
        customTemplates.week1
      );
      break;

    case 'week2':
      emailResult = await sendWorkshopChallengeWeek2Email(
        row.recipient_email,
        row.recipient_name || 'there',
        workshopName,
        row.user_id,
        row.workshop_id,
        row.enrollment_id, // For unsubscribe link
        undefined, // No sendAt
        customTemplates.week2
      );
      break;

    case 'week3':
      emailResult = await sendWorkshopChallengeWeek3Email(
        row.recipient_email,
        row.recipient_name || 'there',
        workshopName,
        row.user_id,
        row.workshop_id,
        row.enrollment_id, // For unsubscribe link
        undefined, // No sendAt
        customTemplates.week3
      );
      break;

    case 'week4':
      emailResult = await sendWorkshopChallengeWeek4Email(
        row.recipient_email,
        row.recipient_name || 'there',
        workshopName,
        row.user_id,
        row.workshop_id,
        row.enrollment_id, // For unsubscribe link
        undefined, // No sendAt
        customTemplates.week4
      );
      break;

    case 'wrapUp':
      emailResult = await sendWorkshopWrapUpEmail(
        row.recipient_email,
        row.recipient_name || 'there',
        workshopName,
        row.user_id,
        row.workshop_id,
        row.enrollment_id, // For unsubscribe link
        undefined, // No sendAt
        customTemplates.wrapUp
      );
      break;

    case 'trialEnding': {
      // Format trial expiration date for the email
      const trialExpiresAt = row.trial_expires_at ? new Date(row.trial_expires_at) : null;
      const trialEndDateFormatted = trialExpiresAt
        ? trialExpiresAt.toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
            year: 'numeric',
          })
        : 'soon';

      emailResult = await sendWorkshopTrialEndingEmail(
        row.recipient_email,
        row.recipient_name || 'there',
        workshopName,
        trialEndDateFormatted,
        row.user_id,
        row.workshop_id,
        row.enrollment_id, // For unsubscribe link
        undefined, // No sendAt
        customTemplates.trialEnding
      );
      break;
    }

    case 'custom': {
      // Custom emails have content stored in the scheduled_emails row
      if (!row.custom_subject || !row.custom_html_body) {
        throw new Error('Custom email missing subject or body');
      }
      // Use the sendCustomWorkshopEmail function or similar
      const { sendCustomWorkshopEmail } = await import('./email.service.js');
      const customResult = await sendCustomWorkshopEmail(
        row.recipient_email,
        row.recipient_name || 'there',
        workshopName,
        workshopDateFormatted,
        workshopLocation,
        row.user_id,
        row.workshop_id,
        'custom',
        {
          subject: row.custom_subject,
          htmlBody: row.custom_html_body,
          plainTextBody: row.custom_text_body,
        }
      );
      // Custom email returns different shape
      if (customResult.success && customResult.messageId) {
        emailResult = {
          messageId: customResult.messageId,
          subject: row.custom_subject,
          htmlContent: row.custom_html_body,
          textContent: row.custom_text_body || '',
        };
      }
      break;
    }

    default:
      throw new Error(`Unknown email type: ${row.email_type}`);
  }

  // Store the sent email content for admin diagnostics (non-blocking)
  if (emailResult) {
    try {
      const sentEmailId = await storeSentEmail({
        userId: row.user_id,
        recipientEmail: row.recipient_email,
        emailType: `workshop_${row.email_type}`,
        subject: emailResult.subject,
        htmlContent: emailResult.htmlContent,
        textContent: emailResult.textContent,
        workshopId: row.workshop_id,
        workshopEnrollmentId: row.enrollment_id,
        triggeredBy: 'cron',
        deliveryStatus: 'sent',
        deliveryProvider: 'postmark',
        providerMessageId: emailResult.messageId,
      });

      // Link scheduled_email to sent_email for tracking
      if (sentEmailId && row.id) {
        await linkScheduledToSent(row.id, sentEmailId);
      }
    } catch (storageError) {
      // Non-blocking - log and continue
      console.warn(`[EmailScheduler] Failed to store sent email (non-critical):`, storageError instanceof Error ? storageError.message : storageError);
    }

    return emailResult.messageId;
  }

  return undefined;
}

// =============================================================================
// ADMIN FUNCTIONS
// =============================================================================

/**
 * Get all scheduled emails for a workshop
 */
export async function getScheduledEmailsForWorkshop(
  db: Pool,
  workshopId: string,
  filters?: { status?: EmailStatus }
): Promise<ScheduledEmail[]> {
  let query = `
    SELECT * FROM scheduled_emails
    WHERE workshop_id = $1
  `;
  const params: (string | EmailStatus)[] = [workshopId];

  if (filters?.status) {
    query += ` AND status = $2`;
    params.push(filters.status);
  }

  query += ` ORDER BY scheduled_for ASC`;

  const result = await db.query(query, params);
  return result.rows.map(mapScheduledEmailRow);
}

/**
 * Get all scheduled emails for an enrollment
 */
export async function getScheduledEmailsForEnrollment(
  db: Pool,
  enrollmentId: string
): Promise<ScheduledEmail[]> {
  const result = await db.query(
    `SELECT * FROM scheduled_emails
     WHERE enrollment_id = $1
     ORDER BY scheduled_for ASC`,
    [enrollmentId]
  );
  return result.rows.map(mapScheduledEmailRow);
}

/**
 * Cancel a scheduled email
 */
export async function cancelScheduledEmail(
  db: Pool,
  emailId: string,
  adminId: string
): Promise<ScheduledEmail | null> {
  const result = await db.query(
    `UPDATE scheduled_emails
     SET status = 'cancelled',
         cancelled_at = NOW(),
         cancelled_by = $2
     WHERE id = $1 AND status = 'pending'
     RETURNING *`,
    [emailId, adminId]
  );

  if (result.rowCount === 0) {
    return null;
  }

  console.log(`[EmailScheduler] Admin ${adminId} cancelled email ${emailId}`);
  return mapScheduledEmailRow(result.rows[0]);
}

/**
 * Cancel all pending emails for an enrollment
 */
export async function cancelAllPendingEmails(
  db: Pool,
  enrollmentId: string,
  adminId: string
): Promise<number> {
  const result = await db.query(
    `UPDATE scheduled_emails
     SET status = 'cancelled',
         cancelled_at = NOW(),
         cancelled_by = $2
     WHERE enrollment_id = $1 AND status = 'pending'`,
    [enrollmentId, adminId]
  );

  console.log(`[EmailScheduler] Admin ${adminId} cancelled ${result.rowCount} emails for enrollment ${enrollmentId}`);
  return result.rowCount || 0;
}

/**
 * Retry a failed email
 */
export async function retryFailedEmail(
  db: Pool,
  emailId: string
): Promise<ScheduledEmail | null> {
  const result = await db.query(
    `UPDATE scheduled_emails
     SET status = 'pending',
         attempts = 0,
         last_error = NULL,
         scheduled_for = NOW()
     WHERE id = $1 AND status = 'failed'
     RETURNING *`,
    [emailId]
  );

  if (result.rowCount === 0) {
    return null;
  }

  console.log(`[EmailScheduler] Retrying email ${emailId}`);
  return mapScheduledEmailRow(result.rows[0]);
}

/**
 * Reschedule a pending email
 */
export async function rescheduleEmail(
  db: Pool,
  emailId: string,
  newScheduledFor: Date
): Promise<ScheduledEmail | null> {
  const result = await db.query(
    `UPDATE scheduled_emails
     SET scheduled_for = $2
     WHERE id = $1 AND status = 'pending'
     RETURNING *`,
    [emailId, newScheduledFor]
  );

  if (result.rowCount === 0) {
    return null;
  }

  console.log(`[EmailScheduler] Rescheduled email ${emailId} to ${newScheduledFor.toISOString()}`);
  return mapScheduledEmailRow(result.rows[0]);
}

// =============================================================================
// HELPERS
// =============================================================================

function mapScheduledEmailRow(row: Record<string, unknown>): ScheduledEmail {
  return {
    id: row.id,
    enrollmentId: row.enrollment_id,
    workshopId: row.workshop_id,
    userId: row.user_id,
    emailType: row.email_type,
    recipientEmail: row.recipient_email,
    recipientName: row.recipient_name,
    scheduledFor: row.scheduled_for,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    lastAttemptAt: row.last_attempt_at,
    sentAt: row.sent_at,
    lastError: row.last_error,
    postmarkMessageId: row.postmark_message_id,
    customSubject: row.custom_subject,
    customHtmlBody: row.custom_html_body,
    customTextBody: row.custom_text_body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    cancelledAt: row.cancelled_at,
    cancelledBy: row.cancelled_by,
  };
}
