/**
 * Email Service - Postmark Integration
 *
 * Handles all transactional emails for Audacious Money
 * using Postmark's reliable email delivery.
 */

import * as postmark from 'postmark';
import { query } from '../db/connection.js';

// =============================================================================
// POSTMARK CLIENT INITIALIZATION
// =============================================================================

const POSTMARK_TOKEN = process.env.POSTMARK_SERVER_TOKEN;
const IS_EMAIL_ENABLED = !!POSTMARK_TOKEN && POSTMARK_TOKEN.length > 0;

// Initialize Postmark client only if token is provided
// This allows the app to start without Postmark configured (e.g., for testing)
let client: postmark.ServerClient | null = null;

if (IS_EMAIL_ENABLED) {
  client = new postmark.ServerClient(POSTMARK_TOKEN);
} else {
  // Log warning only once at startup, not on every email attempt
  if (process.env.NODE_ENV !== 'test') {
    console.warn('[Email] POSTMARK_SERVER_TOKEN not configured. Emails will not be sent.');
  }
}

/**
 * Check if email sending is enabled
 */
export function isEmailEnabled(): boolean {
  return IS_EMAIL_ENABLED && client !== null;
}

const FROM_EMAIL = process.env.POSTMARK_FROM_EMAIL || 'noreply@audacious.money';
const FROM_NAME = process.env.POSTMARK_FROM_NAME || 'Audacious Money';

// =============================================================================
// CUSTOM EMAIL TEMPLATE TYPES
// =============================================================================

/**
 * Custom email template structure (matches admin-configured templates)
 */
export interface CustomEmailTemplate {
  subject: string;
  preheader?: string;
  htmlBody: string;
  plainTextBody?: string;
  fromName?: string;
}

export interface CustomEmailTemplates {
  welcome?: CustomEmailTemplate;
  reminder?: CustomEmailTemplate;
  week1?: CustomEmailTemplate;
  week2?: CustomEmailTemplate;
  week3?: CustomEmailTemplate;
  week4?: CustomEmailTemplate;
  wrapUp?: CustomEmailTemplate;
  trialEnding?: CustomEmailTemplate;
}

/**
 * Result from sending a workshop email - includes rendered content for storage
 */
export interface WorkshopEmailResult {
  messageId: string;
  subject: string;
  htmlContent: string;
  textContent: string;
}

/**
 * Replace template tags with actual values
 * Supports: {{firstName}}, {{fullName}}, {{workshopName}}, {{workshopDate}}, {{workshopTime}}, {{workshopLocation}}
 */
function replaceTemplateTags(
  template: string,
  values: {
    firstName?: string;
    fullName?: string;
    workshopName?: string;
    workshopDate?: string;
    workshopTime?: string;
    workshopLocation?: string;
    trialEndDate?: string;
    trialDaysRemaining?: string;
  }
): string {
  let result = template;

  if (values.firstName) {
    result = result.replace(/\{\{firstName\}\}/g, values.firstName);
  }
  if (values.fullName) {
    result = result.replace(/\{\{fullName\}\}/g, values.fullName);
  }
  if (values.workshopName) {
    result = result.replace(/\{\{workshopName\}\}/g, values.workshopName);
  }
  if (values.workshopDate) {
    result = result.replace(/\{\{workshopDate\}\}/g, values.workshopDate);
  }
  if (values.workshopTime) {
    result = result.replace(/\{\{workshopTime\}\}/g, values.workshopTime);
  }
  if (values.workshopLocation) {
    result = result.replace(/\{\{workshopLocation\}\}/g, values.workshopLocation);
  }
  if (values.trialEndDate) {
    result = result.replace(/\{\{trialEndDate\}\}/g, values.trialEndDate);
  }
  if (values.trialDaysRemaining) {
    result = result.replace(/\{\{trialDaysRemaining\}\}/g, values.trialDaysRemaining);
  }

  return result;
}

/**
 * Internal helper to send email via Postmark
 * Returns null if email is disabled (no Postmark token configured)
 * This allows the app to run without email configuration (e.g., for testing)
 */
async function sendEmailInternal(
  options: postmark.Models.Message
): Promise<postmark.Models.MessageSendingResponse | null> {
  if (!client) {
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[Email] Skipped (no Postmark): ${options.Subject} to ${options.To}`);
    }
    return null;
  }

  return client.sendEmail(options);
}

/**
 * Format location for HTML email - makes URLs clickable
 * If the location looks like a URL (http/https), wrap it in an anchor tag
 */
function formatLocationForHtml(location: string): string {
  if (!location) return 'Location TBD';

  // Check if it's a URL
  const urlPattern = /^https?:\/\//i;
  if (urlPattern.test(location.trim())) {
    return `<a href="${location.trim()}" style="color: #4b006e;">${location.trim()}</a>`;
  }

  return location;
}

// =============================================================================
// EMAIL TRACKING HELPERS
// =============================================================================

/**
 * Generate tracking tag for email categorization
 * Format: category|type|user:UUID|workshop:UUID
 */
function generateEmailTag(
  category: string,
  type: string,
  userId?: string,
  workshopId?: string
): string {
  const parts = [category, type];
  if (userId) parts.push(`user:${userId}`);
  if (workshopId) parts.push(`workshop:${workshopId}`);
  return parts.join('|');
}

/**
 * Log sent email to database for tracking
 * Stores initial 'sent' event in email_tracking_events table
 */
async function logEmailSent(
  messageId: string,
  recipient: string,
  subject: string,
  category: 'workshop' | 'billing' | 'notification' | 'marketing' | 'system',
  type: string,
  userId?: string,
  workshopId?: string,
  sendAt?: string
): Promise<void> {
  try {
    const eventTimestamp = sendAt || new Date().toISOString();

    await query(
      `INSERT INTO email_tracking_events (
        message_id, recipient_email, subject, event_type,
        email_category, email_type, user_id, workshop_id,
        event_timestamp, event_metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        messageId,
        recipient,
        subject,
        'sent',
        category,
        type,
        userId || null,
        workshopId || null,
        eventTimestamp,
        sendAt ? JSON.stringify({ scheduled: true, sendAt }) : JSON.stringify({})
      ]
    );
  } catch (error) {
    console.error('[Email Service] Failed to log sent email:', error);
    // Don't throw - email sending should succeed even if logging fails
  }
}

/**
 * Send welcome email to new user
 */
export async function sendWelcomeEmail(
  to: string,
  userName: string,
  supportKey: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'Welcome to Audacious Money! 🌟',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Welcome to Audacious Money!</h1>
        <p>Hi there,</p>
        <p>We're thrilled to have you join us. You're taking an important step toward financial clarity and confidence.</p>

        <div style="background: #f9f5ff; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #D4AF37;">
          <h3 style="margin-top: 0; color: #4b006e;">Your Account Details</h3>
          <p><strong>Email:</strong> ${to}</p>
          <p><strong>Support Key:</strong> ${supportKey}</p>
          <p style="font-size: 14px; color: #6b7280;">Keep your Support Key safe - you'll need it if you ever contact our support team.</p>
        </div>

        <h3 style="color: #4b006e;">What's Next?</h3>
        <ol>
          <li>Complete your onboarding assessment</li>
          <li>Select your charity to support</li>
          <li>Start exploring your financial tools</li>
        </ol>

        <p>If you have any questions, just reply to this email. We're here to help!</p>

        <p>Take your time with this. We'll walk through everything together.</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Welcome to Audacious Money!

Hi there,

We're thrilled to have you join us. You're taking an important step toward financial clarity and confidence.

Your Account Details:
- Email: ${to}
- Support Key: ${supportKey}

Keep your Support Key safe - you'll need it if you ever contact our support team.

What's Next?
1. Complete your onboarding assessment
2. Select your charity to support
3. Start exploring your financial tools

If you have any questions, just reply to this email. We're here to help!

Take your time with this. We'll walk through everything together.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.`,
    MessageStream: 'outbound'
  });
}

/**
 * Send trial started email
 */
export async function sendTrialStartedEmail(
  to: string,
  productName: string,
  trialEndDate: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: `Your ${productName} trial has started!`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Your Trial Has Started!</h1>
        <p>Great news! Your 30-day trial of <strong>${productName}</strong> is now active.</p>

        <div style="background: #ecfdf5; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #10b981;">
          <p style="margin: 0;"><strong>Trial ends:</strong> ${trialEndDate}</p>
          <p style="margin: 10px 0 0 0; font-size: 14px; color: #065f46;">No charges until your trial ends. Cancel anytime.</p>
        </div>

        <h3 style="color: #4b006e;">Make the Most of Your Trial</h3>
        <ul>
          <li>Explore all features without limits</li>
          <li>Set up your financial workflows</li>
          <li>Connect your accounts</li>
          <li>Get familiar with reporting</li>
        </ul>

        <p>We'll send you a reminder 7 days before your trial ends, so you have plenty of time to decide.</p>

        <p>Have questions? Just reply to this email.</p>

        <p>— The Audacious Money Team</p>
      </div>
    `,
    TextBody: `Your Trial Has Started!

Great news! Your 30-day trial of ${productName} is now active.

Trial ends: ${trialEndDate}
No charges until your trial ends. Cancel anytime.

Make the Most of Your Trial:
- Explore all features without limits
- Set up your financial workflows
- Connect your accounts
- Get familiar with reporting

We'll send you a reminder 7 days before your trial ends, so you have plenty of time to decide.

Have questions? Just reply to this email.

— The Audacious Money Team`,
    MessageStream: 'outbound'
  });
}

/**
 * Send trial ending soon reminder (3 days before for website signups)
 */
export async function sendTrialEndingSoonEmail(
  to: string,
  productName: string,
  trialEndDate: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: `Your ${productName} trial ends in 3 days`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Your Trial Ends Soon</h1>
        <p>A friendly heads up: your 7-day trial of <strong>${productName}</strong> is coming up.</p>

        <div style="background: #fef3c7; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #f59e0b;">
          <p style="margin: 0;"><strong>Trial ends:</strong> ${trialEndDate}</p>
          <p style="margin: 10px 0 0 0; font-size: 14px; color: #92400e;">Your subscription will start automatically unless you cancel.</p>
        </div>

        <p style="margin: 20px 0;">
          <a href="https://app.audacious.money/login" style="background: #4b006e; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; display: inline-block;">Log In To Your Account</a>
        </p>

        <h3>Your Options</h3>
        <p><strong>Want to continue?</strong> You don't need to do anything. Your subscription will start automatically on ${trialEndDate}.</p>
        <p><strong>Want to cancel?</strong> No problem! Log in, on the bottom left click your company name, go to Billing → Delete Account and click "Delete Account Permanently".</p>
        <p>You are also welcome to Pause your subscription to come back to it when you are ready.</p>
        <p><strong>Have questions?</strong> Reply to this email and we'll help you decide what's best for you.</p>

        <p>No pressure. We're here to support whatever decision works for you.</p>

        <p>— The Audacious Money Team</p>
      </div>
    `,
    TextBody: `Your Trial Ends Soon

A friendly heads up: your 7-day trial of ${productName} is coming up.

Trial ends: ${trialEndDate}
Your subscription will start automatically unless you cancel.

Log in to your account: https://app.audacious.money/login

Your Options:
- Want to continue? You don't need to do anything. Your subscription will start automatically on ${trialEndDate}.
- Want to cancel? No problem! Log in, on the bottom left click your company name, go to Billing → Delete Account and click "Delete Account Permanently".
- You are also welcome to Pause your subscription to come back to it when you are ready.
- Have questions? Reply to this email and we'll help you decide what's best for you.

No pressure. We're here to support whatever decision works for you.

— The Audacious Money Team`,
    MessageStream: 'outbound'
  });
}

/**
 * Send password reset email
 */
export async function sendPasswordResetEmail(
  to: string,
  resetToken: string,
  appUrl: string
): Promise<void> {
  const resetUrl = `${appUrl}/reset-password?token=${resetToken}`;

  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'Reset your Audacious Money password',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Reset Your Password</h1>
        <p>We received a request to reset your password for your Audacious Money account.</p>

        <div style="margin: 30px 0;">
          <a href="${resetUrl}" style="display: inline-block; background: linear-gradient(135deg, #4b006e 0%, #6d28d9 100%); color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600; border: 2px solid #D4AF37;">
            Reset Your Password
          </a>
        </div>

        <p style="font-size: 14px; color: #6b7280;">Or copy and paste this link into your browser:</p>
        <p style="font-size: 14px; color: #4b006e; word-break: break-all;">${resetUrl}</p>

        <div style="background: #fef2f2; padding: 15px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ef4444;">
          <p style="margin: 0; font-size: 14px; color: #991b1b;"><strong>Important:</strong> This link expires in 1 hour for security.</p>
        </div>

        <p><strong>Didn't request this?</strong> You can safely ignore this email. Your password won't be changed.</p>

        <p>— The Audacious Money Team</p>
      </div>
    `,
    TextBody: `Reset Your Password

We received a request to reset your password for your Audacious Money account.

Click this link to reset your password:
${resetUrl}

Important: This link expires in 1 hour for security.

Didn't request this? You can safely ignore this email. Your password won't be changed.

— The Audacious Money Team`,
    MessageStream: 'outbound'
  });
}

/**
 * Send payment failed email
 */
export async function sendPaymentFailedEmail(
  to: string,
  productName: string,
  amount: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'Payment issue with your subscription',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #dc2626;">Payment Issue</h1>
        <p>We had trouble processing your payment for <strong>${productName}</strong>.</p>

        <div style="background: #fef2f2; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #dc2626;">
          <p style="margin: 0;"><strong>Amount:</strong> ${amount}</p>
          <p style="margin: 10px 0 0 0; font-size: 14px; color: #991b1b;">Your subscription will be paused until payment is successful.</p>
        </div>

        <h3>What to Do</h3>
        <ol>
          <li>Log into your account</li>
          <li>Go to Settings → Billing</li>
          <li>Update your payment method</li>
          <li>We'll retry the payment automatically</li>
        </ol>

        <p>Need help? Reply to this email and we'll sort this out together.</p>

        <p>— The Audacious Money Team</p>
      </div>
    `,
    TextBody: `Payment Issue

We had trouble processing your payment for ${productName}.

Amount: ${amount}
Your subscription will be paused until payment is successful.

What to Do:
1. Log into your account
2. Go to Settings → Billing
3. Update your payment method
4. We'll retry the payment automatically

Need help? Reply to this email and we'll sort this out together.

— The Audacious Money Team`,
    MessageStream: 'outbound'
  });
}

/**
 * Send subscription cancelled email
 */
export async function sendSubscriptionCancelledEmail(
  to: string,
  productName: string,
  endDate: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: `Your ${productName} subscription has been cancelled`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Subscription Cancelled</h1>
        <p>We've cancelled your subscription to <strong>${productName}</strong> as requested.</p>

        <div style="background: #f3f4f6; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <p style="margin: 0;"><strong>Access until:</strong> ${endDate}</p>
          <p style="margin: 10px 0 0 0; font-size: 14px; color: #6b7280;">You can continue using ${productName} until ${endDate}. After that, your data will be preserved but access will be paused.</p>
        </div>

        <h3>Changed Your Mind?</h3>
        <p>You can reactivate your subscription anytime by logging into your account and going to Settings → Subscriptions.</p>

        <p>We're sorry to see you go, but we'd love to hear your feedback. What could we have done better? Just reply to this email.</p>

        <p>— The Audacious Money Team</p>
      </div>
    `,
    TextBody: `Subscription Cancelled

We've cancelled your subscription to ${productName} as requested.

Access until: ${endDate}
You can continue using ${productName} until ${endDate}. After that, your data will be preserved but access will be paused.

Changed Your Mind?
You can reactivate your subscription anytime by logging into your account and going to Settings → Subscriptions.

We're sorry to see you go, but we'd love to hear your feedback. What could we have done better? Just reply to this email.

— The Audacious Money Team`,
    MessageStream: 'outbound'
  });
}

/**
 * Send email verification email
 */
export async function sendEmailVerificationEmail(
  to: string,
  verificationToken: string,
  appUrl: string
): Promise<void> {
  const verifyUrl = `${appUrl}/verify-email?token=${verificationToken}`;

  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'Verify your email address',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Verify Your Email</h1>
        <p>Thanks for signing up! Please verify your email address to get started.</p>

        <div style="margin: 30px 0;">
          <a href="${verifyUrl}" style="display: inline-block; background: #4b006e; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600;">
            Verify Email Address
          </a>
        </div>

        <p style="font-size: 14px; color: #6b7280;">Or copy and paste this link into your browser:</p>
        <p style="font-size: 14px; color: #4b006e; word-break: break-all;">${verifyUrl}</p>

        <p><strong>Didn't sign up?</strong> You can safely ignore this email.</p>

        <p>— The Audacious Money Team</p>
      </div>
    `,
    TextBody: `Verify Your Email

Thanks for signing up! Please verify your email address to get started.

Click this link to verify:
${verifyUrl}

Didn't sign up? You can safely ignore this email.

— The Audacious Money Team`,
    MessageStream: 'outbound'
  });
}

/**
 * Test email function (for testing Postmark integration)
 */
export async function sendTestEmail(to: string): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'Postmark Test Email',
    HtmlBody: '<h1>Test Successful!</h1><p>Postmark is configured and working correctly.</p>',
    TextBody: 'Test Successful! Postmark is configured and working correctly.',
    MessageStream: 'outbound'
  });
}

/**
 * Send email verification email (for auth route compatibility)
 */
export async function sendVerificationEmail(
  email: string,
  userId: string,
  firstName: string
): Promise<void> {
  const _appUrl = process.env.FRONTEND_URL || 'https://app.audacious.money';
  // For now, just send welcome email since email verification isn't required
  // In the future, this could send a verification token
  await sendWelcomeEmail(email, firstName, userId.substring(0, 8).toUpperCase());
}

/**
 * Send account deleted confirmation email
 *
 * Updated for soft delete with anonymization approach.
 * Accurately describes what was removed vs retained.
 */
export async function sendAccountDeletedEmail(
  to: string,
  userName?: string
): Promise<void> {
  const greeting = userName ? `Hi ${userName},` : 'Hi there,';

  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    ReplyTo: 'hello@audacious.money',
    Subject: 'Your Audacious Money account has been deleted',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Account Deleted</h1>
        <p>${greeting}</p>
        <p>We've successfully processed your Audacious Money account deletion as requested.</p>

        <div style="background: #fef2f2; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ef4444;">
          <p style="margin: 0; font-size: 14px; color: #991b1b;">
            <strong>What's been removed:</strong><br>
            • Your email, name, and identifying information<br>
            • Your password (you can no longer log in)<br>
            • All active subscriptions have been cancelled<br>
            • Your local financial data remains on your device
          </p>
        </div>

        <h3>Important Notes</h3>
        <p><strong>What We Retain:</strong> For legal and accounting compliance, we retain anonymous records of transactions, payment history, and charity selections for 7 years. These records no longer contain your name or email - they are linked to an anonymous identifier.</p>
        <p><strong>Local Data:</strong> Any data stored locally on your device has not been affected. You can delete this manually if needed.</p>
        <p><strong>Creating a New Account:</strong> You're welcome to create a new account anytime using the same email address. This will be a fresh start - previous account history is not recoverable.</p>

        <p>We're sorry to see you go. If you have any feedback about your experience, we'd genuinely appreciate hearing from you. Just reply to this email.</p>

        <p>Thank you for being part of the Audacious Money community.</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Account Deleted

${greeting}

We've successfully processed your Audacious Money account deletion as requested.

What's been removed:
• Your email, name, and identifying information
• Your password (you can no longer log in)
• All active subscriptions have been cancelled
• Your local financial data remains on your device

Important Notes:

What We Retain: For legal and accounting compliance, we retain anonymous records of transactions, payment history, and charity selections for 7 years. These records no longer contain your name or email - they are linked to an anonymous identifier.

Local Data: Any data stored locally on your device has not been affected. You can delete this manually if needed.

Creating a New Account: You're welcome to create a new account anytime using the same email address. This will be a fresh start - previous account history is not recoverable.

We're sorry to see you go. If you have any feedback about your experience, we'd genuinely appreciate hearing from you. Just reply to this email.

Thank you for being part of the Audacious Money community.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.`,
    MessageStream: 'outbound'
  });
}

/**
 * Send account deactivated confirmation email
 */
export async function sendAccountDeactivatedEmail(
  to: string,
  userName: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'Your Audacious Money account has been deactivated',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Account Deactivated</h1>
        <p>Hi ${userName},</p>
        <p>We've deactivated your Audacious Money account as requested. Take all the time you need - we'll be here when you're ready to come back.</p>

        <div style="background: #fef3c7; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #f59e0b;">
          <p style="margin: 0; font-size: 14px; color: #92400e;">
            <strong>What this means:</strong><br>
            • You won't be able to log in until you reactivate<br>
            • All active subscriptions have been cancelled<br>
            • Your account data is safely preserved<br>
            • Your local financial data remains on your device
          </p>
        </div>

        <h3>Ready to Come Back?</h3>
        <p>You can reactivate your account anytime by logging in. Simply enter your email and password, and we'll reactivate your account immediately.</p>

        <p>No pressure. We're here whenever you're ready.</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Account Deactivated

Hi ${userName},

We've deactivated your Audacious Money account as requested. Take all the time you need - we'll be here when you're ready to come back.

What this means:
• You won't be able to log in until you reactivate
• All active subscriptions have been cancelled
• Your account data is safely preserved
• Your local financial data remains on your device

Ready to Come Back?

You can reactivate your account anytime by logging in. Simply enter your email and password, and we'll reactivate your account immediately.

No pressure. We're here whenever you're ready.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.`,
    MessageStream: 'outbound'
  });
}

/**
 * Send account reactivated confirmation email
 */
export async function sendAccountReactivatedEmail(
  to: string,
  userName: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'Welcome back to Audacious Money! 🌟',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Welcome Back!</h1>
        <p>Hi ${userName},</p>
        <p>We're so glad to have you back! Your account has been successfully reactivated.</p>

        <div style="background: #ecfdf5; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #10b981;">
          <p style="margin: 0; font-size: 14px; color: #065f46;">
            <strong>You're all set!</strong><br>
            • Your account is now active<br>
            • All your data has been preserved<br>
            • You can start where you left off
          </p>
        </div>

        <h3>What's Next?</h3>
        <p>If you'd like to subscribe to any of our products, just head to Settings → Subscriptions to explore your options.</p>

        <p>If you need any help getting back into the swing of things, just reply to this email. We're here to support you.</p>

        <p>It's great to have you back!</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Welcome Back!

Hi ${userName},

We're so glad to have you back! Your account has been successfully reactivated.

You're all set!
• Your account is now active
• All your data has been preserved
• You can start where you left off

What's Next?

If you'd like to subscribe to any of our products, just head to Settings → Subscriptions to explore your options.

If you need any help getting back into the swing of things, just reply to this email. We're here to support you.

It's great to have you back!

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.`,
    MessageStream: 'outbound'
  });
}

/**
 * Send subscription paused confirmation email
 */
export async function sendSubscriptionPausedEmail(
  to: string,
  userName: string,
  productName: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: `Your ${productName} subscription has been paused`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Subscription Paused</h1>
        <p>Hi ${userName},</p>
        <p>We've paused your subscription to <strong>${productName}</strong> as requested. We totally understand - life happens!</p>

        <div style="background: #fef3c7; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #f59e0b;">
          <p style="margin: 0; font-size: 14px; color: #92400e;">
            <strong>What this means:</strong><br>
            • You won't be charged while paused<br>
            • You can still view all your data anytime<br>
            • Editing features are temporarily unavailable<br>
            • Reactivate whenever you're ready
          </p>
        </div>

        <h3>Your Data is Safe</h3>
        <p>All your financial data remains secure and accessible. You can log in anytime to view, export, or download your information.</p>

        <h3>Ready to Resume?</h3>
        <p>When you're ready to start adding and editing again, just head to Billing and click "Activate Subscription". We'll be here whenever you need us.</p>

        <p>Take your time - there's no rush. We're here to support you.</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Subscription Paused

Hi ${userName},

We've paused your subscription to ${productName} as requested. We totally understand - life happens!

What this means:
• You won't be charged while paused
• You can still view all your data anytime
• Editing features are temporarily unavailable
• Reactivate whenever you're ready

Your Data is Safe

All your financial data remains secure and accessible. You can log in anytime to view, export, or download your information.

Ready to Resume?

When you're ready to start adding and editing again, just head to Billing and click "Activate Subscription". We'll be here whenever you need us.

Take your time - there's no rush. We're here to support you.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.`,
    MessageStream: 'outbound'
  });
}

/**
 * Send subscription resumed confirmation email
 */
export async function sendSubscriptionResumedEmail(
  to: string,
  userName: string,
  productName: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: `Welcome back! Your ${productName} subscription is active`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Subscription Reactivated! 🎉</h1>
        <p>Hi ${userName},</p>
        <p>Great news! Your subscription to <strong>${productName}</strong> is now active. You're all set to start adding and editing your financial data again.</p>

        <div style="background: #ecfdf5; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #10b981;">
          <p style="margin: 0; font-size: 14px; color: #065f46;">
            <strong>What's unlocked:</strong><br>
            • Full access to add new transactions<br>
            • Edit and update existing records<br>
            • Create invoices and manage clients<br>
            • All features are available again
          </p>
        </div>

        <p>Your monthly billing has resumed, and you'll see a charge for the current billing period on your card on file.</p>

        <p>If you have any questions or need help getting back into the flow, just reply to this email. We're here for you!</p>

        <p>It's great to have you back!</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Subscription Reactivated!

Hi ${userName},

Great news! Your subscription to ${productName} is now active. You're all set to start adding and editing your financial data again.

What's unlocked:
• Full access to add new transactions
• Edit and update existing records
• Create invoices and manage clients
• All features are available again

Your monthly billing has resumed, and you'll see a charge for the current billing period on your card on file.

If you have any questions or need help getting back into the flow, just reply to this email. We're here for you!

It's great to have you back!

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.`,
    MessageStream: 'outbound'
  });
}

/**
 * Send payment failed with grace period notification
 */
export async function sendPaymentFailedGracePeriodEmail(
  to: string,
  userName: string,
  productName: string,
  gracePeriodEndDate: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: `Payment failed - 3-day grace period for ${productName}`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #f59e0b;">Payment Unsuccessful</h1>
        <p>Hi ${userName},</p>
        <p>We tried to process your payment for <strong>${productName}</strong>, but it didn't go through. These things happen - no worries!</p>

        <div style="background: #fef3c7; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #f59e0b;">
          <p style="margin: 0; font-size: 14px; color: #92400e;">
            <strong>You have a 3-day grace period:</strong><br>
            • Full access continues until ${gracePeriodEndDate}<br>
            • Update your payment method in Billing<br>
            • We'll retry automatically<br>
            • No interruption if updated within 3 days
          </p>
        </div>

        <h3>How to Update Your Payment</h3>
        <ol>
          <li>Log in to your account</li>
          <li>Go to Billing</li>
          <li>Click "Update Payment Method"</li>
          <li>Enter your new card details</li>
        </ol>

        <p><strong>What happens after the grace period?</strong> If payment isn't updated by ${gracePeriodEndDate}, your subscription will pause. You'll still be able to view all your data, but editing features will be temporarily unavailable until payment is updated.</p>

        <p>If you're experiencing financial difficulty, please know we understand. You can always pause your subscription and keep view-only access to your data.</p>

        <p>Need help? Just reply to this email. We're here for you.</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Payment Unsuccessful

Hi ${userName},

We tried to process your payment for ${productName}, but it didn't go through. These things happen - no worries!

You have a 3-day grace period:
• Full access continues until ${gracePeriodEndDate}
• Update your payment method in Billing
• We'll retry automatically
• No interruption if updated within 3 days

How to Update Your Payment:
1. Log in to your account
2. Go to Billing
3. Click "Update Payment Method"
4. Enter your new card details

What happens after the grace period? If payment isn't updated by ${gracePeriodEndDate}, your subscription will pause. You'll still be able to view all your data, but editing features will be temporarily unavailable until payment is updated.

If you're experiencing financial difficulty, please know we understand. You can always pause your subscription and keep view-only access to your data.

Need help? Just reply to this email. We're here for you.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.`,
    MessageStream: 'outbound'
  });
}

/**
 * Send grace period ending soon reminder (1 day before)
 */
export async function sendGracePeriodEndingSoonEmail(
  to: string,
  userName: string,
  productName: string,
  gracePeriodEndDate: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: `Grace period ends tomorrow - ${productName}`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #f59e0b;">Grace Period Ends Tomorrow</h1>
        <p>Hi ${userName},</p>
        <p>This is a friendly reminder that your 3-day grace period for <strong>${productName}</strong> ends tomorrow (${gracePeriodEndDate}).</p>

        <div style="background: #fef2f2; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ef4444;">
          <p style="margin: 0; font-size: 14px; color: #991b1b;">
            <strong>Action needed:</strong><br>
            Please update your payment method by ${gracePeriodEndDate} to maintain full access.
          </p>
        </div>

        <h3>Update Payment Now</h3>
        <p>Log in to your account and go to Billing → Update Payment Method to keep editing access.</p>

        <h3>What Happens If I Don't Update?</h3>
        <p>After ${gracePeriodEndDate}, your subscription will automatically pause. You'll still have:</p>
        <ul>
          <li>Full access to view all your data</li>
          <li>Ability to export and download your records</li>
          <li>Read-only access to all reports</li>
        </ul>
        <p>Editing features will be temporarily unavailable until payment is updated.</p>

        <p>We understand that life gets busy. If you need help or have questions, just reply to this email.</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Grace Period Ends Tomorrow

Hi ${userName},

This is a friendly reminder that your 3-day grace period for ${productName} ends tomorrow (${gracePeriodEndDate}).

Action needed:
Please update your payment method by ${gracePeriodEndDate} to maintain full access.

Update Payment Now

Log in to your account and go to Billing → Update Payment Method to keep editing access.

What Happens If I Don't Update?

After ${gracePeriodEndDate}, your subscription will automatically pause. You'll still have:
- Full access to view all your data
- Ability to export and download your records
- Read-only access to all reports

Editing features will be temporarily unavailable until payment is updated.

We understand that life gets busy. If you need help or have questions, just reply to this email.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.`,
    MessageStream: 'outbound'
  });
}

/**
 * Send CPG Product Costing Tool launch signup confirmation
 */
export async function sendCPGLaunchSignupEmail(
  to: string,
  firstName: string,
  signupId: string
): Promise<void> {
  const unsubscribeUrl = `https://audacious.money/cpg-unsubscribe?id=${signupId}`;

  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'You\'re on the list! Product Costing Tool launches May 4th 🚀',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: #4b006e; padding: 40px; text-align: center; border-radius: 8px 8px 0 0;">
          <h1 style="color: white; margin: 0;">You're In! 🎉</h1>
        </div>

        <div style="padding: 40px; background: #faf8f5;">
          <p style="font-size: 18px; color: #4b006e;">Hey ${firstName},</p>

          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            Congrats on taking this step to gain clarity over your numbers. We're excited to have you on the list for the <strong>Product Costing Tool</strong> launch.
          </p>

          <div style="background: white; padding: 25px; border-radius: 8px; border-left: 4px solid #D4AF37; margin: 25px 0;">
            <h3 style="margin-top: 0; color: #4b006e;">Mark Your Calendar</h3>
            <p style="font-size: 20px; font-weight: bold; color: #2d5016; margin: 10px 0;">
              May 4th, 2026
            </p>
            <p style="color: #666; font-size: 14px; margin: 0;">
              You'll get an email the moment we launch with everything you need to get started.
            </p>
          </div>

          <h3 style="color: #4b006e;">What You'll Get</h3>
          <ul style="line-height: 1.8; color: #333;">
            <li><strong>CPG Trends & Clarity</strong> - See what's working with crystal-clear insights</li>
            <li><strong>Distribution Fees Decoded</strong> - Know exactly what fees mean for you</li>
            <li><strong>Promo Analysis</strong> - Walk into big retailer deals with confidence</li>
            <li><strong>Event Tracking</strong> - Know which events move the needle</li>
            <li><strong>Strategy Planning</strong> - Test "what-if" scenarios before you commit</li>
          </ul>

          <div style="background: #f0f9ff; padding: 20px; border-radius: 8px; margin: 25px 0;">
            <p style="margin: 0; font-size: 16px; color: #333; line-height: 1.6;">
              <strong style="color: #4b006e;">This is about money confidence.</strong> The numbers are the language your business is communicating to you through—we're here to help you listen.
            </p>
          </div>

          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            Get ready to gain clarity, make bold decisions, and set that entrepreneurial spirit on fire. 🔥
          </p>

          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            If you have any questions in the meantime, just reply to this email. We're here for you.
          </p>

          <p style="margin-top: 30px;">
            — The Audacious Money Team
          </p>

          <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
          <p style="font-size: 12px; color: #9ca3af; text-align: center;">
            Audacious Money<br>
            Building financial confidence, one step at a time.
          </p>

          <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
            Changed your mind? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a> and head back to the sand—we'll be here when you're ready to come out.
          </p>
        </div>
      </div>
    `,
    TextBody: `You're In! 🎉

Hey ${firstName},

Congrats on taking this step to gain clarity over your numbers. We're excited to have you on the list for the Product Costing Tool launch.

MARK YOUR CALENDAR
May 4th, 2026

You'll get an email the moment we launch with everything you need to get started.

What You'll Get:
- CPG Trends & Clarity - See what's working with crystal-clear insights
- Distribution Fees Decoded - Know exactly what fees mean for you
- Promo Analysis - Walk into big retailer deals with confidence
- Event Tracking - Know which events move the needle
- Strategy Planning - Test "what-if" scenarios before you commit

This is about money confidence. The numbers are the language your business is communicating to you through—we're here to help you listen.

Get ready to gain clarity, make bold decisions, and set that entrepreneurial spirit on fire. 🔥

If you have any questions in the meantime, just reply to this email. We're here for you.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.

Changed your mind? Unsubscribe and head back to the sand—we'll be here when you're ready to come out: ${unsubscribeUrl}`,
    MessageStream: 'outbound'
  });
}

/**
 * Send home page waitlist signup confirmation
 */
export async function sendHomeEmailSignupEmail(
  to: string,
  firstName: string,
  signupId: string
): Promise<void> {
  const unsubscribeUrl = `https://audacious.money/home-email-unsubscribe?id=${signupId}`;

  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'Welcome to the Rebellion! 🔥',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: #4b006e; padding: 40px; text-align: center; border-radius: 8px 8px 0 0;">
          <h1 style="color: white; margin: 0;">You're In! 🎉</h1>
        </div>

        <div style="padding: 40px; background: #faf8f5;">
          <p style="font-size: 18px; color: #4b006e;">Hey ${firstName},</p>

          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            Welcome to the rebellion! We're thrilled to have you on the waitlist for the <strong>Audacious Money Numbers Suite</strong>.
          </p>

          <div style="background: white; padding: 25px; border-radius: 8px; border-left: 4px solid #D4AF37; margin: 25px 0;">
            <h3 style="margin-top: 0; color: #4b006e;">What's Coming</h3>
            <p style="color: #666; font-size: 14px; margin: 0;">
              You'll be the first to know when we launch the full bookkeeping suite designed to give you financial clarity and confidence.
            </p>
          </div>

          <h3 style="color: #4b006e;">What You'll Get</h3>
          <ul style="line-height: 1.8; color: #333;">
            <li><strong>Automated Bookkeeping</strong> - Focus on your business, not data entry</li>
            <li><strong>Real-Time Financial Insights</strong> - See where you stand, anytime</li>
            <li><strong>Intelligent Categorization</strong> - No more spreadsheet headaches</li>
            <li><strong>Tax-Ready Reports</strong> - Be prepared year-round</li>
            <li><strong>Expert Support</strong> - We're here when you need us</li>
          </ul>

          <div style="background: #f0f9ff; padding: 20px; border-radius: 8px; margin: 25px 0;">
            <p style="margin: 0; font-size: 16px; color: #333; line-height: 1.6;">
              <strong style="color: #4b006e;">This is about money confidence.</strong> You deserve to understand your numbers without the overwhelm.
            </p>
          </div>

          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            In the meantime, check out our <a href="https://audacious.money/cpg-landing" style="color: #4b006e; text-decoration: none; font-weight: 600;">Product Costing Tool</a> launching May 4th if you're a CPG business owner!
          </p>

          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            If you have any questions, just reply to this email. We're here for you.
          </p>

          <p style="margin-top: 30px;">
            — The Audacious Money Team
          </p>

          <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
          <p style="font-size: 12px; color: #9ca3af; text-align: center;">
            Audacious Money<br>
            Building financial confidence, one step at a time.
          </p>

          <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
            Changed your mind? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a> and head back to the sand—we'll be here when you're ready to come out.
          </p>
        </div>
      </div>
    `,
    TextBody: `You're In! 🎉

Hey ${firstName},

Welcome to the rebellion! We're thrilled to have you on the waitlist for the Audacious Money Numbers Suite.

What You'll Get:
- Automated Bookkeeping - Focus on your business, not data entry
- Real-Time Financial Insights - See where you stand, anytime
- Intelligent Categorization - No more spreadsheet headaches
- Tax-Ready Reports - Be prepared year-round
- Expert Support - We're here when you need us

This is about money confidence. You deserve to understand your numbers without the overwhelm.

In the meantime, check out our Product Costing Tool launching May 4th if you're a CPG business owner!

If you have any questions, just reply to this email. We're here for you.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.

Changed your mind? Unsubscribe and head back to the sand—we'll be here when you're ready to come out: ${unsubscribeUrl}`,
    MessageStream: 'outbound'
  });
}

/**
 * Send bookkeeping suite waitlist signup confirmation
 */
export async function sendBookkeepingSignupEmail(
  to: string,
  firstName: string,
  signupId: string
): Promise<void> {
  const unsubscribeUrl = `https://audacious.money/home-email-unsubscribe?id=${signupId}`;

  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: 'Welcome to the Rebellion! 🔥',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: #4b006e; padding: 40px; text-align: center; border-radius: 8px 8px 0 0;">
          <h1 style="color: white; margin: 0;">You're In! 🎉</h1>
        </div>

        <div style="padding: 40px; background: #faf8f5;">
          <p style="font-size: 18px; color: #4b006e;">Hey ${firstName},</p>

          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            Welcome to the rebellion! We're thrilled to have you on the waitlist for the <strong>Audacious Money Numbers Suite</strong>.
          </p>

          <div style="background: white; padding: 25px; border-radius: 8px; border-left: 4px solid #D4AF37; margin: 25px 0;">
            <h3 style="margin-top: 0; color: #4b006e;">What's Coming</h3>
            <p style="color: #666; font-size: 14px; margin: 0;">
              You'll be the first to know when we launch the full bookkeeping suite designed to give you financial clarity and confidence.
            </p>
          </div>

          <h3 style="color: #4b006e;">What You'll Get</h3>
          <ul style="line-height: 1.8; color: #333;">
            <li><strong>Automated Bookkeeping</strong> - Focus on your business, not data entry</li>
            <li><strong>Real-Time Financial Insights</strong> - See where you stand, anytime</li>
            <li><strong>Intelligent Categorization</strong> - No more spreadsheet headaches</li>
            <li><strong>Tax-Ready Reports</strong> - Be prepared year-round</li>
            <li><strong>Expert Support</strong> - We're here when you need us</li>
          </ul>

          <div style="background: #f0f9ff; padding: 20px; border-radius: 8px; margin: 25px 0;">
            <p style="margin: 0; font-size: 16px; color: #333; line-height: 1.6;">
              <strong style="color: #4b006e;">This is about money confidence.</strong> You deserve to understand your numbers without the overwhelm.
            </p>
          </div>

          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            In the meantime, check out our <a href="https://audacious.money/cpg-landing" style="color: #4b006e; text-decoration: none; font-weight: 600;">Product Costing Tool</a> launching May 4th if you're a CPG business owner!
          </p>

          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            If you have any questions, just reply to this email. We're here for you.
          </p>

          <p style="margin-top: 30px;">
            — The Audacious Money Team
          </p>

          <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
          <p style="font-size: 12px; color: #9ca3af; text-align: center;">
            Audacious Money<br>
            Building financial confidence, one step at a time.
          </p>

          <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
            Changed your mind? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a> and head back to the sand—we'll be here when you're ready to come out.
          </p>
        </div>
      </div>
    `,
    TextBody: `You're In! 🎉

Hey ${firstName},

Welcome to the rebellion! We're thrilled to have you on the waitlist for the Audacious Money Numbers Suite.

What You'll Get:
- Automated Bookkeeping - Focus on your business, not data entry
- Real-Time Financial Insights - See where you stand, anytime
- Intelligent Categorization - No more spreadsheet headaches
- Tax-Ready Reports - Be prepared year-round
- Expert Support - We're here when you need us

This is about money confidence. You deserve to understand your numbers without the overwhelm.

In the meantime, check out our Product Costing Tool launching May 4th if you're a CPG business owner!

If you have any questions, just reply to this email. We're here for you.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.

Changed your mind? Unsubscribe and head back to the sand—we'll be here when you're ready to come out: ${unsubscribeUrl}`,
    MessageStream: 'outbound'
  });
}

/**
 * Send contact form submission to hello@audacious.money
 */
export async function sendContactFormEmail(
  name: string,
  email: string,
  subject: string,
  message: string
): Promise<void> {
  const subjectMap: Record<string, string> = {
    'general': 'General Inquiry',
    'support': 'Technical Support',
    'billing': 'Billing Question',
    'feature': 'Feature Request',
    'bug': 'Bug Report',
    'feedback': 'Feedback',
    'other': 'Other'
  };

  const subjectLine = subjectMap[subject] || 'Contact Form Submission';

  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: FROM_EMAIL, // Send to hello@audacious.money (or noreply@audacious.money based on your FROM_EMAIL)
    ReplyTo: email, // User's email for easy reply
    Subject: `[Contact Form] ${subjectLine} - ${name}`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">New Contact Form Submission</h1>

        <div style="background: #f9f5ff; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #D4AF37;">
          <h3 style="margin-top: 0; color: #4b006e;">Contact Details</h3>
          <p><strong>Name:</strong> ${name}</p>
          <p><strong>Email:</strong> <a href="mailto:${email}" style="color: #4b006e;">${email}</a></p>
          <p><strong>Subject:</strong> ${subjectLine}</p>
        </div>

        <div style="background: white; padding: 20px; border-radius: 8px; margin: 20px 0; border: 2px solid #e0e0e0;">
          <h3 style="margin-top: 0; color: #4b006e;">Message</h3>
          <p style="white-space: pre-wrap; line-height: 1.6;">${message}</p>
        </div>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          This message was sent via the Audacious Money contact form.<br>
          Reply directly to this email to respond to ${name}.
        </p>
      </div>
    `,
    TextBody: `New Contact Form Submission

Contact Details:
- Name: ${name}
- Email: ${email}
- Subject: ${subjectLine}

Message:
${message}

---
This message was sent via the Audacious Money contact form.
Reply directly to this email to respond to ${name}.`,
    MessageStream: 'outbound'
  });
}

// ==========================================
// WORKSHOP EMAILS
// ==========================================

/**
 * Send workshop welcome email (sent on enrollment)
 * Accepts optional customTemplate to use admin-configured email content
 */
export async function sendWorkshopWelcomeEmail(
  to: string,
  firstName: string,
  workshopName: string,
  workshopDate: string,
  workshopLocation: string,
  userId: string,
  workshopId: string,
  enrollmentId: string, // For unsubscribe link
  sendAt?: string, // Optional: ISO 8601 format for scheduled delivery
  customTemplate?: CustomEmailTemplate // Optional: admin-configured custom template
): Promise<WorkshopEmailResult> {
  const unsubscribeUrl = `https://app.audacious.money/workshop-unsubscribe?id=${enrollmentId}`;
  // Template replacement values
  const templateValues = {
    firstName,
    workshopName,
    workshopDate,
    workshopLocation,
  };

  // Use custom template if provided, otherwise use default
  const subject = customTemplate?.subject
    ? replaceTemplateTags(customTemplate.subject, templateValues)
    : '[AM] IN! Here\'s your first steps';

  const fromName = customTemplate?.fromName || FROM_NAME;

  // Default HTML body (used if no custom template provided)
  const defaultHtmlBody = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Welcome — I am so glad you're here!</h1>

        <p>Hey ${firstName},</p>

        <p>Good on you for signing up and leaning into the part most entrepreneurs avoid: the numbers 😬</p>

        <p>Here is what I want you to know before we begin - you are wildly capable. You don't have to become a different person to understand your business. You just need a better tool and a little guidance.</p>

        <p>So let's get you ready.</p>

        <h3 style="color: #4b006e;">Before class, there's about an hour of prework.</h3>
        <p>It isn't busywork — it is the foundation everything else sits on. Here's what it looks like:</p>

        <ol>
          <li><strong>Pick ONE product.</strong> Just one. Your bestseller, your favorite, or the one you are most curious (or most nervous) about. We're going to follow it all the way through.</li>
          <li><strong>Gather your invoices & receipts.</strong> Ingredients, packaging, labels — whatever goes into that one product. Recent ones, so we're working off today's prices, not last year's.</li>
          <li><strong>Fill out the worksheet.</strong> We'll walk you through your product's information line by line. No accounting degree required, I promise.</li>
          <li><strong>Add your invoices.</strong> Put them in so your costs reflect what you're actually paying now.</li>
        </ol>

        <p><strong>→ Have this complete by the beginning of the workshop.</strong></p>

        <div style="background: #f0f9ff; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #D4AF37;">
          <p style="margin: 0;"><a href="https://app.audacious.money/login" style="color: #4b006e; text-decoration: none; font-weight: 600;">Click here to log in and pick up where you left off →</a></p>
          <p style="margin: 10px 0 0 0; font-size: 14px; color: #666;">https://app.audacious.money/login</p>
        </div>

        <h3 style="color: #4b006e;">Now, about your recipes.</h3>
        <p>I know your formulations are sacred — they are the heart of everything you have built. So let me be completely clear: your data stays on your device. Your recipes, your invoices, your numbers are stored locally and never sent to our servers.</p>

        <p>Sovereignty over your data and your business is crucial to our next evolution.</p>

        <p>One more thing — and this one's just for fun:</p>
        <p>Before we get into the software, what do you <em>think</em> it costs you to make one unit of that product right now? Go with what you currently know to be true. <strong>Hit reply and send me your number.</strong></p>

        <p>That's it. One product. A few invoices. Your current number. You've got this.</p>

        <p>See you ${workshopDate},<br>Audrey<br><em>Audacious Money</em></p>

        <p style="font-size: 14px;"><strong>P.S.</strong> If anything feels stuck or unclear, just reply to this email. A real human (me) is on the other end.</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
        <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
          Don't want to receive these emails? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a>
        </p>
      </div>
    `;

  // Default plain text body
  const defaultTextBody = `Welcome — I am so glad you're here!

Hey ${firstName},

Good on you for signing up and leaning into the part most entrepreneurs avoid: the numbers 😬

Here is what I want you to know before we begin - you are wildly capable. You don't have to become a different person to understand your business. You just need a better tool and a little guidance.

Before class, there's about an hour of prework:

1. Pick ONE product.
2. Gather your invoices & receipts.
3. Fill out the worksheet.
4. Add your invoices.

→ Have this complete by the beginning of the workshop.

Click here to log in and pick up where you left off:
https://app.audacious.money/login

Now, about your recipes: Your data stays on your device. Your recipes, your invoices, your numbers are stored locally and never sent to our servers.

Sovereignty over your data and your business is crucial to our next evolution.

One more thing — what do you think it costs you to make one unit of that product right now? Hit reply and send me your number.

See you ${workshopDate},
Audrey
Audacious Money

P.S. If anything feels stuck or unclear, just reply to this email.

---
Don't want to receive these emails? Unsubscribe: ${unsubscribeUrl}`;

  // Use custom template body if provided, otherwise use default
  const htmlBody = customTemplate?.htmlBody
    ? replaceTemplateTags(customTemplate.htmlBody, templateValues)
    : defaultHtmlBody;

  const textBody = customTemplate?.plainTextBody
    ? replaceTemplateTags(customTemplate.plainTextBody, templateValues)
    : defaultTextBody;

  const emailOptions: postmark.Models.Message = {
    From: `${fromName} <${FROM_EMAIL}>`,
    To: to,
    Subject: subject,
    HtmlBody: htmlBody,
    TextBody: textBody,
    MessageStream: 'outbound',

    // Enable email tracking
    TrackOpens: true,
    TrackLinks: 'HtmlAndText',
    Tag: generateEmailTag('workshop', 'welcome', userId, workshopId),
    Metadata: {
      category: 'workshop',
      type: 'welcome',
      userId: userId,
      workshopId: workshopId,
    },
  };

  // Add scheduled delivery time if provided
  if (sendAt) {
    emailOptions.SendAt = sendAt;
  }

  const result = await sendEmailInternal(emailOptions);

  // Log sent email to database
  await logEmailSent(
    result.MessageID,
    to,
    subject,
    'workshop',
    'welcome',
    userId,
    workshopId,
    sendAt
  );

  return {
    messageId: result.MessageID,
    subject,
    htmlContent: htmlBody,
    textContent: textBody,
  };
}

/**
 * Send workshop reminder email (configurable hours before workshop)
 * Accepts optional customTemplate to use admin-configured email content
 */
export async function sendWorkshopReminderEmail(
  to: string,
  firstName: string,
  workshopDate: string,
  workshopLocation: string,
  userId: string,
  workshopId: string,
  enrollmentId: string, // For unsubscribe link
  sendAt?: string, // Optional: ISO 8601 format for scheduled delivery
  customTemplate?: CustomEmailTemplate // Optional: admin-configured custom template
): Promise<WorkshopEmailResult> {
  const unsubscribeUrl = `https://app.audacious.money/workshop-unsubscribe?id=${enrollmentId}`;
  // Template replacement values
  const templateValues = {
    firstName,
    workshopDate,
    workshopLocation,
  };

  // Use custom template if provided, otherwise use default
  const subject = customTemplate?.subject
    ? replaceTemplateTags(customTemplate.subject, templateValues)
    : '[AM] Ready for tomorrow?';

  const fromName = customTemplate?.fromName || FROM_NAME;

  // Default HTML body
  const defaultHtmlBody = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">It's almost time! ✨</h1>

        <p>Hey ${firstName},</p>

        <p>Soon we're getting together to connect you deeper with your business — and I cannot wait.</p>

        <h3 style="color: #4b006e;">A tiny checklist so you walk in ready:</h3>

        <ul style="list-style: none; padding-left: 0;">
          <li>✅ <strong>Your worksheet is complete</strong> — one product, invoices added. If it's not quite finished, that's okay. Do what you can. → <a href="https://app.audacious.money/login" style="color: #4b006e;">Finish your worksheet</a></li>
          <li>✅ <strong>Your laptop is charged and connects to WiFi.</strong> This is hands-on — you'll have your product clarity on screen <em>and</em> in hand.</li>
          <li>✅ <strong>You've brought yourself, exactly as you are.</strong></li>
        </ul>

        <div style="background: #f0f9ff; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #D4AF37;">
          <p style="margin: 0; font-size: 16px;">
            📅 ${workshopDate}<br>
            📍 ${formatLocationForHtml(workshopLocation)}
          </p>
        </div>

        <p>Can't wait to get a little curious (and maybe a little uncomfortable — that's where the good stuff lives).</p>

        <p>Remember: your numbers are the language your business has been speaking to you this whole time. Tomorrow, we start listening together.</p>

        <p>There is liberation in knowledge that can't be expressed until it's felt. Come ready to feel it.</p>

        <p>See you in the morning,<br>Audrey</p>

        <p style="font-size: 14px;"><strong>P.S.</strong> Didn't get to that initial cost number question yet? Hit reply and send it now.</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
        <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
          Don't want to receive these emails? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a>
        </p>
      </div>
    `;

  // Default plain text body
  const defaultTextBody = `It's almost time! ✨

Hey ${firstName},

Soon we're getting together to connect you deeper with your business — and I cannot wait.

A tiny checklist so you walk in ready:

✅ Your worksheet is complete — one product, invoices added.
✅ Your laptop is charged and connects to WiFi.
✅ You've brought yourself, exactly as you are.

📅 ${workshopDate}
📍 ${workshopLocation}

Can't wait to get a little curious (and maybe a little uncomfortable — that's where the good stuff lives).

See you in the morning,
Audrey

P.S. Didn't get to that initial cost number question yet? Hit reply and send it now.

---
Don't want to receive these emails? Unsubscribe: ${unsubscribeUrl}`;

  // Use custom template body if provided, otherwise use default
  const htmlBody = customTemplate?.htmlBody
    ? replaceTemplateTags(customTemplate.htmlBody, templateValues)
    : defaultHtmlBody;

  const textBody = customTemplate?.plainTextBody
    ? replaceTemplateTags(customTemplate.plainTextBody, templateValues)
    : defaultTextBody;

  const emailOptions: postmark.Models.Message = {
    From: `${fromName} <${FROM_EMAIL}>`,
    To: to,
    Subject: subject,
    HtmlBody: htmlBody,
    TextBody: textBody,
    MessageStream: 'outbound',

    // Enable email tracking
    TrackOpens: true,
    TrackLinks: 'HtmlAndText',
    Tag: generateEmailTag('workshop', 'reminder', userId, workshopId),
    Metadata: {
      category: 'workshop',
      type: 'reminder',
      userId: userId,
      workshopId: workshopId,
    },
  };

  // Add scheduled delivery time if provided
  if (sendAt) {
    emailOptions.SendAt = sendAt;
  }

  const result = await sendEmailInternal(emailOptions);

  // Log sent email to database
  await logEmailSent(
    result.MessageID,
    to,
    subject,
    'workshop',
    'reminder',
    userId,
    workshopId,
    sendAt
  );

  return {
    messageId: result.MessageID,
    subject,
    htmlContent: htmlBody,
    textContent: textBody,
  };
}

/**
 * Send trial ending email for workshop participants
 * Workshop users did NOT provide payment info at signup - they need to add it to continue
 * Accepts optional customTemplate to use admin-configured email content
 */
export async function sendWorkshopTrialEndingEmail(
  to: string,
  firstName: string,
  workshopName: string,
  trialEndDate: string,
  userId: string,
  workshopId: string,
  enrollmentId: string, // For unsubscribe link
  sendAt?: string, // Optional: ISO 8601 format for scheduled delivery
  customTemplate?: CustomEmailTemplate // Optional: admin-configured custom template
): Promise<WorkshopEmailResult> {
  const unsubscribeUrl = `https://app.audacious.money/workshop-unsubscribe?id=${enrollmentId}`;

  // Template replacement values
  const templateValues = {
    firstName,
    workshopName,
    trialEndDate,
  };

  // Use custom template if provided, otherwise use default
  const subject = customTemplate?.subject
    ? replaceTemplateTags(customTemplate.subject, templateValues)
    : `Your ${workshopName} trial is ending soon`;

  const fromName = customTemplate?.fromName || 'Audrey';

  // Default HTML body - Workshop-specific content (no automatic charge)
  const defaultHtmlBody = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Your Trial Ends Soon</h1>

        <p>Hey ${firstName},</p>

        <p>A friendly heads up: your free trial of the <strong>Product Costing Tool</strong> from the <strong>${workshopName}</strong> workshop is ending soon.</p>

        <div style="background: #fef3c7; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #f59e0b;">
          <p style="margin: 0;"><strong>Trial ends:</strong> ${trialEndDate}</p>
          <p style="margin: 10px 0 0 0; font-size: 14px; color: #92400e;">To keep using the Product Costing Tool after your trial, you'll need to set up your subscription.</p>
        </div>

        <h3>Want to Continue?</h3>
        <p>To keep access after ${trialEndDate}, just sign in to your account and:</p>
        <ol style="line-height: 1.8;">
          <li>Go to <strong>Billing → Payment Method</strong></li>
          <li>Add your payment information</li>
          <li>Go to <strong>Settings → Charity Selection</strong></li>
          <li>Choose a charity for us to contribute $5/month to on your behalf</li>
        </ol>
        <p>Then to keep your data safe, scroll up to Data Safety and set a location for your data to live on your computer.</p>

        <p style="margin: 20px 0;">
          <a href="https://app.audacious.money/login" style="background: #4b006e; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; display: inline-block;">Log In To Your Account</a>
        </p>

        <h3>Not Ready to Continue?</h3>
        <p>No worries at all! Your trial will simply end on ${trialEndDate} and your account will remain available if you decide to subscribe later. No action needed from you - there's no automatic charge.</p>

        <p><strong>Have questions?</strong> Reply to this email and we'll help you figure out what's best for you.</p>

        <p>— Audrey & The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
        <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
          Don't want to receive these emails? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a>
        </p>
      </div>
    `;

  // Default plain text body
  const defaultTextBody = `Your Trial Ends Soon

Hey ${firstName},

A friendly heads up: your free trial of the Product Costing Tool from the ${workshopName} workshop is ending soon.

Trial ends: ${trialEndDate}
To keep using the Product Costing Tool after your trial, you'll need to set up your subscription.

WANT TO CONTINUE?

To keep access after ${trialEndDate}, just sign in to your account and:
1. Go to Billing → Payment Method
2. Add your payment information
3. Go to Settings → Charity Selection
4. Choose a charity for us to contribute $5/month to on your behalf

Then to keep your data safe, scroll up to Data Safety and set a location for your data to live on your computer.

Log in to your account: https://app.audacious.money/login

NOT READY TO CONTINUE?

No worries at all! Your trial will simply end on ${trialEndDate} and your account will remain available if you decide to subscribe later. No action needed from you - there's no automatic charge.

Have questions? Reply to this email and we'll help you figure out what's best for you.

— Audrey & The Audacious Money Team

---
Audacious Money
Building financial confidence, one step at a time.

Don't want to receive these emails? Unsubscribe: ${unsubscribeUrl}`;

  // Use custom template body if provided, otherwise use default
  const htmlBody = customTemplate?.htmlBody
    ? replaceTemplateTags(customTemplate.htmlBody, templateValues)
    : defaultHtmlBody;

  const textBody = customTemplate?.plainTextBody
    ? replaceTemplateTags(customTemplate.plainTextBody, templateValues)
    : defaultTextBody;

  const emailOptions: postmark.Models.Message = {
    From: `${fromName} <${FROM_EMAIL}>`,
    To: to,
    Subject: subject,
    HtmlBody: htmlBody,
    TextBody: textBody,
    MessageStream: 'outbound',

    // Enable email tracking
    TrackOpens: true,
    TrackLinks: 'HtmlAndText',
    Tag: generateEmailTag('workshop', 'trialEnding', userId, workshopId),
    Metadata: {
      category: 'workshop',
      type: 'trialEnding',
      userId: userId,
      workshopId: workshopId,
    },
  };

  // Add scheduled delivery time if provided
  if (sendAt) {
    emailOptions.SendAt = sendAt;
  }

  const result = await sendEmailInternal(emailOptions);

  // Log email event
  await logEmailSent(
    result.MessageID,
    to,
    subject,
    'workshop',
    'trialEnding',
    userId,
    workshopId,
    sendAt
  );

  return {
    messageId: result.MessageID,
    subject,
    htmlContent: htmlBody,
    textContent: textBody,
  };
}

/**
 * Send Challenge Week 1 email (post-workshop)
 * EMAIL #3 from sequence - sent 1 week after workshop
 * Accepts optional customTemplate to use admin-configured email content
 */
export async function sendWorkshopChallengeWeek1Email(
  to: string,
  firstName: string,
  workshopName: string,
  userId: string,
  workshopId: string,
  enrollmentId: string, // For unsubscribe link
  sendAt?: string, // Optional: ISO 8601 format for scheduled delivery
  customTemplate?: CustomEmailTemplate // Optional: admin-configured custom template
): Promise<WorkshopEmailResult> {
  const unsubscribeUrl = `https://app.audacious.money/workshop-unsubscribe?id=${enrollmentId}`;

  // Template replacement values
  const templateValues = {
    firstName,
    workshopName,
  };

  // Use custom template if provided, otherwise use default
  const subject = customTemplate?.subject
    ? replaceTemplateTags(customTemplate.subject, templateValues)
    : '[AM] Following the Trail';

  const fromName = customTemplate?.fromName || 'Audrey';

  // Default HTML body
  const defaultHtmlBody = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <p>HEYO!</p>

        <p>Am I just nerdy or was that a great workshop - thank you for joining us! 🌸</p>

        <p>Now the real magic begins: 30 days of small, intentional steps. Not a big, overwhelming overhaul. Just one focused move each week. (This is exactly how lasting change actually forms — tiny and consistent beats heroic and unsustainable, every time.)</p>

        <p><strong>This week: follow ONE product, start to finish.</strong></p>

        <p>Take the product we worked with — and this time, watch it move through its cycle to bring it to life. From raw materials all the way to your customer's hands. As you go, just notice:</p>

        <ul>
          <li>How much <strong>time</strong> it actually takes you (mixing, packaging, labeling — all of it)</li>
          <li>Every <strong>touchpoint</strong> it passes through on its way to a customer</li>
        </ul>

        <p>You're not changing anything yet. You're just paying attention. Awareness first. Always.</p>

        <p>Here's your question for the week:</p>

        <p><strong>How many separate touchpoints did your product pass through before it reached your customer? Reply with just the number</strong></p>

        <p>I read every reply - the language of numbers is beautiful in all it's forms.</p>

        <p>Talk soon,<br>Audrey</p>

        <p><strong>P.S.</strong> Presence, not performance. There is no wrong number here — there's just what is true.</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
        <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
          Don't want to receive these emails? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a>
        </p>
      </div>
    `;

  // Default plain text body
  const defaultTextBody = `HEYO!

Am I just nerdy or was that a great workshop - thank you for joining us! 🌸

Now the real magic begins: 30 days of small, intentional steps. Not a big, overwhelming overhaul. Just one focused move each week. (This is exactly how lasting change actually forms — tiny and consistent beats heroic and unsustainable, every time.)

This week: follow ONE product, start to finish.

Take the product we worked with — and this time, watch it move through its cycle to bring it to life. From raw materials all the way to your customer's hands. As you go, just notice:

- How much time it actually takes you (mixing, packaging, labeling — all of it)
- Every touchpoint it passes through on its way to a customer

You're not changing anything yet. You're just paying attention. Awareness first. Always.

Here's your question for the week:

How many separate touchpoints did your product pass through before it reached your customer? Reply with just the number

I read every reply - the language of numbers is beautiful in all it's forms.

Talk soon,
Audrey

P.S. Presence, not performance. There is no wrong number here — there's just what is true.

---
Audacious Money
Building financial confidence, one step at a time.

Don't want to receive these emails? Unsubscribe: ${unsubscribeUrl}`;

  // Use custom template body if provided, otherwise use default
  const htmlBody = customTemplate?.htmlBody
    ? replaceTemplateTags(customTemplate.htmlBody, templateValues)
    : defaultHtmlBody;

  const textBody = customTemplate?.plainTextBody
    ? replaceTemplateTags(customTemplate.plainTextBody, templateValues)
    : defaultTextBody;

  const emailOptions: postmark.Models.Message = {
    From: `${fromName} <${FROM_EMAIL}>`,
    To: to,
    Subject: subject,
    HtmlBody: htmlBody,
    TextBody: textBody,
    MessageStream: 'outbound',

    // Enable email tracking
    TrackOpens: true,
    TrackLinks: 'HtmlAndText',
    Tag: generateEmailTag('workshop', 'week1', userId, workshopId),
    Metadata: {
      category: 'workshop',
      type: 'week1',
      userId: userId,
      workshopId: workshopId,
    },
  };

  // Add scheduled delivery time if provided
  if (sendAt) {
    emailOptions.SendAt = sendAt;
  }

  const result = await sendEmailInternal(emailOptions);

  // Log sent email to database
  await logEmailSent(
    result.MessageID,
    to,
    subject,
    'workshop',
    'week1',
    userId,
    workshopId,
    sendAt
  );

  return {
    messageId: result.MessageID,
    subject,
    htmlContent: htmlBody,
    textContent: textBody,
  };
}

/**
 * Send Challenge Week 2 email (post-workshop)
 * EMAIL #4 from sequence - sent 2 weeks after workshop
 * Accepts optional customTemplate to use admin-configured email content
 */
export async function sendWorkshopChallengeWeek2Email(
  to: string,
  firstName: string,
  workshopName: string,
  userId: string,
  workshopId: string,
  enrollmentId: string, // For unsubscribe link
  sendAt?: string, // Optional: ISO 8601 format for scheduled delivery
  customTemplate?: CustomEmailTemplate // Optional: admin-configured custom template
): Promise<WorkshopEmailResult> {
  const unsubscribeUrl = `https://app.audacious.money/workshop-unsubscribe?id=${enrollmentId}`;

  // Template replacement values
  const templateValues = {
    firstName,
    workshopName,
  };

  // Use custom template if provided, otherwise use default
  const subject = customTemplate?.subject
    ? replaceTemplateTags(customTemplate.subject, templateValues)
    : '[AM] Seeing the Whole Picture';

  const fromName = customTemplate?.fromName || 'Audrey';

  // Default HTML body
  const defaultHtmlBody = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <p>Hey ${firstName},</p>

        <p>Last week you tracked your product through each touchpoint. This week, we put a number on it.</p>

        <p><strong>This week: update the complete cost per unit in the software</strong></p>

        <p>Not just materials. The whole truth:</p>

        <blockquote style="border-left: 4px solid #D4AF37; padding-left: 16px; margin: 20px 0; color: #4b006e;">
          <strong>Materials + Labor (your time has value) + Distribution (the journey to your customer)</strong>
        </blockquote>

        <p>Most entrepreneurs are stunned by one part in particular — and for so many, it's their own labor. Your time is one of your largest costs, even (<em>especially</em>) when you're the one doing the work. So count it. If your business grew, you'd have to pay someone to do this, right? That's the number.</p>

        <p>This is the moment your business stops being a mystery and starts being yours.</p>

        <p>And here's your question:</p>

        <p><strong>Remember your number from Day 1? What are you seeing now that you've done the math? Hit reply and tell me.</strong></p>

        <p>I genuinely want to know — and there's no judgment in either direction. It is just information. Beautiful, useful information.</p>

        <p>Cheering you on,<br>Audrey</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
        <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
          Don't want to receive these emails? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a>
        </p>
      </div>
    `;

  // Default plain text body
  const defaultTextBody = `Hey ${firstName},

Last week you tracked your product through each touchpoint. This week, we put a number on it.

This week: update the complete cost per unit in the software

Not just materials. The whole truth:

> Materials + Labor (your time has value) + Distribution (the journey to your customer)

Most entrepreneurs are stunned by one part in particular — and for so many, it's their own labor. Your time is one of your largest costs, even (especially) when you're the one doing the work. So count it. If your business grew, you'd have to pay someone to do this, right? That's the number.

This is the moment your business stops being a mystery and starts being yours.

And here's your question:

Remember your number from Day 1? What are you seeing now that you've done the math? Hit reply and tell me.

I genuinely want to know — and there's no judgment in either direction. It is just information. Beautiful, useful information.

Cheering you on,
Audrey

---
Audacious Money
Building financial confidence, one step at a time.

Don't want to receive these emails? Unsubscribe: ${unsubscribeUrl}`;

  // Use custom template body if provided, otherwise use default
  const htmlBody = customTemplate?.htmlBody
    ? replaceTemplateTags(customTemplate.htmlBody, templateValues)
    : defaultHtmlBody;

  const textBody = customTemplate?.plainTextBody
    ? replaceTemplateTags(customTemplate.plainTextBody, templateValues)
    : defaultTextBody;

  const emailOptions: postmark.Models.Message = {
    From: `${fromName} <${FROM_EMAIL}>`,
    To: to,
    Subject: subject,
    HtmlBody: htmlBody,
    TextBody: textBody,
    MessageStream: 'outbound',

    // Enable email tracking
    TrackOpens: true,
    TrackLinks: 'HtmlAndText',
    Tag: generateEmailTag('workshop', 'week2', userId, workshopId),
    Metadata: {
      category: 'workshop',
      type: 'week2',
      userId: userId,
      workshopId: workshopId,
    },
  };

  // Add scheduled delivery time if provided
  if (sendAt) {
    emailOptions.SendAt = sendAt;
  }

  const result = await sendEmailInternal(emailOptions);

  // Log sent email to database
  await logEmailSent(
    result.MessageID,
    to,
    subject,
    'workshop',
    'week2',
    userId,
    workshopId,
    sendAt
  );

  return {
    messageId: result.MessageID,
    subject,
    htmlContent: htmlBody,
    textContent: textBody,
  };
}

/**
 * Send Challenge Week 3 email (post-workshop)
 * EMAIL #5 from sequence - sent 3 weeks after workshop
 * Accepts optional customTemplate to use admin-configured email content
 */
export async function sendWorkshopChallengeWeek3Email(
  to: string,
  firstName: string,
  workshopName: string,
  userId: string,
  workshopId: string,
  enrollmentId: string, // For unsubscribe link
  sendAt?: string, // Optional: ISO 8601 format for scheduled delivery
  customTemplate?: CustomEmailTemplate // Optional: admin-configured custom template
): Promise<WorkshopEmailResult> {
  const unsubscribeUrl = `https://app.audacious.money/workshop-unsubscribe?id=${enrollmentId}`;

  // Template replacement values
  const templateValues = {
    firstName,
    workshopName,
  };

  // Use custom template if provided, otherwise use default
  const subject = customTemplate?.subject
    ? replaceTemplateTags(customTemplate.subject, templateValues)
    : '[AM] Now We\'re Talking';

  const fromName = customTemplate?.fromName || 'Audrey';

  // Default HTML body
  const defaultHtmlBody = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <p>Hey ${firstName},</p>

        <p>You know your number now and going at this with your eyes wide open.</p>

        <p>That's game changer energy, my friend.</p>

        <p>This week, we put it next to your price.</p>

        <p><strong>This week: compare your complete cost to what you're currently charging.</strong></p>

        <p>That's it. Line them up and look. What you see is your business telling you something specific — not a judgment, not a grade. Just a signal. And now you speak the language, so you can actually hear it.</p>

        <p>Some of what you find will feel like momentum. Some of it might point to your next move. Either way, you earned this clarity — and clarity is where confident decisions are made.</p>

        <p>Here's your question:</p>

        <p><strong>What is your cost per unit telling you right now? Hit reply with one word.</strong></p>

        <p>One word. I'll know exactly what you mean.</p>

        <p>Still cheering,<br>Audrey</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
        <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
          Don't want to receive these emails? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a>
        </p>
      </div>
    `;

  // Default plain text body
  const defaultTextBody = `Hey ${firstName},

You know your number now and going at this with your eyes wide open.

That's game changer energy, my friend.

This week, we put it next to your price.

This week: compare your complete cost to what you're currently charging.

That's it. Line them up and look. What you see is your business telling you something specific — not a judgment, not a grade. Just a signal. And now you speak the language, so you can actually hear it.

Some of what you find will feel like momentum. Some of it might point to your next move. Either way, you earned this clarity — and clarity is where confident decisions are made.

Here's your question:

What is your cost per unit telling you right now? Hit reply with one word.

One word. I'll know exactly what you mean.

Still cheering,
Audrey

---
Audacious Money
Building financial confidence, one step at a time.

Don't want to receive these emails? Unsubscribe: ${unsubscribeUrl}`;

  // Use custom template body if provided, otherwise use default
  const htmlBody = customTemplate?.htmlBody
    ? replaceTemplateTags(customTemplate.htmlBody, templateValues)
    : defaultHtmlBody;

  const textBody = customTemplate?.plainTextBody
    ? replaceTemplateTags(customTemplate.plainTextBody, templateValues)
    : defaultTextBody;

  const emailOptions: postmark.Models.Message = {
    From: `${fromName} <${FROM_EMAIL}>`,
    To: to,
    Subject: subject,
    HtmlBody: htmlBody,
    TextBody: textBody,
    MessageStream: 'outbound',

    // Enable email tracking
    TrackOpens: true,
    TrackLinks: 'HtmlAndText',
    Tag: generateEmailTag('workshop', 'week3', userId, workshopId),
    Metadata: {
      category: 'workshop',
      type: 'week3',
      userId: userId,
      workshopId: workshopId,
    },
  };

  // Add scheduled delivery time if provided
  if (sendAt) {
    emailOptions.SendAt = sendAt;
  }

  const result = await sendEmailInternal(emailOptions);

  // Log sent email to database
  await logEmailSent(
    result.MessageID,
    to,
    subject,
    'workshop',
    'week3',
    userId,
    workshopId,
    sendAt
  );

  return {
    messageId: result.MessageID,
    subject,
    htmlContent: htmlBody,
    textContent: textBody,
  };
}

/**
 * Send Challenge Week 4 email (post-workshop)
 * EMAIL #6 from sequence - sent 4 weeks after workshop
 * Accepts optional customTemplate to use admin-configured email content
 */
export async function sendWorkshopChallengeWeek4Email(
  to: string,
  firstName: string,
  workshopName: string,
  userId: string,
  workshopId: string,
  enrollmentId: string, // For unsubscribe link
  sendAt?: string, // Optional: ISO 8601 format for scheduled delivery
  customTemplate?: CustomEmailTemplate // Optional: admin-configured custom template
): Promise<WorkshopEmailResult> {
  const unsubscribeUrl = `https://app.audacious.money/workshop-unsubscribe?id=${enrollmentId}`;

  // Template replacement values
  const templateValues = {
    firstName,
    workshopName,
  };

  // Use custom template if provided, otherwise use default
  const subject = customTemplate?.subject
    ? replaceTemplateTags(customTemplate.subject, templateValues)
    : '[AM] Making My Move';

  const fromName = customTemplate?.fromName || 'Audrey';

  // Default HTML body
  const defaultHtmlBody = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <p>Hi ${firstName},</p>

        <p>You've watched. You've calculated. You've listened. Now we move.</p>

        <p><strong>This week: make ONE informed decision.</strong></p>

        <p>Just one. You don't have to overhaul everything — that's how people burn out and abandon the whole thing. One decision, made on purpose, is how real change actually sticks.</p>

        <p>It could be:</p>

        <ul>
          <li>Adjusting a price</li>
          <li>Focusing on the channel that actually serves you</li>
          <li>Streamlining one part of your process</li>
          <li>Saying a respectful <em>"no"</em> to an opportunity that doesn't fit</li>
        </ul>

        <p>Saying yes to what serves your goals — and no to what doesn't — isn't being difficult. It's being intentional. That's the whole point.</p>

        <p>Your question this week is really a commitment:</p>

        <p><strong>What is the ONE decision you're making this week — and <em>when exactly</em> will you make it? Reply and put it in writing.</strong></p>

        <p>Saying it out loud (or typing it to me) makes it real. So hit reply, tell me your decision and your day, and I'll be in your corner when it happens.</p>

        <p>Proud of you,<br>Audrey</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
        <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
          Don't want to receive these emails? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a>
        </p>
      </div>
    `;

  // Default plain text body
  const defaultTextBody = `Hi ${firstName},

You've watched. You've calculated. You've listened. Now we move.

This week: make ONE informed decision.

Just one. You don't have to overhaul everything — that's how people burn out and abandon the whole thing. One decision, made on purpose, is how real change actually sticks.

It could be:
- Adjusting a price
- Focusing on the channel that actually serves you
- Streamlining one part of your process
- Saying a respectful "no" to an opportunity that doesn't fit

Saying yes to what serves your goals — and no to what doesn't — isn't being difficult. It's being intentional. That's the whole point.

Your question this week is really a commitment:

What is the ONE decision you're making this week — and when exactly will you make it? Reply and put it in writing.

Saying it out loud (or typing it to me) makes it real. So hit reply, tell me your decision and your day, and I'll be in your corner when it happens.

Proud of you,
Audrey

---
Audacious Money
Building financial confidence, one step at a time.

Don't want to receive these emails? Unsubscribe: ${unsubscribeUrl}`;

  // Use custom template body if provided, otherwise use default
  const htmlBody = customTemplate?.htmlBody
    ? replaceTemplateTags(customTemplate.htmlBody, templateValues)
    : defaultHtmlBody;

  const textBody = customTemplate?.plainTextBody
    ? replaceTemplateTags(customTemplate.plainTextBody, templateValues)
    : defaultTextBody;

  const emailOptions: postmark.Models.Message = {
    From: `${fromName} <${FROM_EMAIL}>`,
    To: to,
    Subject: subject,
    HtmlBody: htmlBody,
    TextBody: textBody,
    MessageStream: 'outbound',

    // Enable email tracking
    TrackOpens: true,
    TrackLinks: 'HtmlAndText',
    Tag: generateEmailTag('workshop', 'week4', userId, workshopId),
    Metadata: {
      category: 'workshop',
      type: 'week4',
      userId: userId,
      workshopId: workshopId,
    },
  };

  // Add scheduled delivery time if provided
  if (sendAt) {
    emailOptions.SendAt = sendAt;
  }

  const result = await sendEmailInternal(emailOptions);

  // Log sent email to database
  await logEmailSent(
    result.MessageID,
    to,
    subject,
    'workshop',
    'week4',
    userId,
    workshopId,
    sendAt
  );

  return {
    messageId: result.MessageID,
    subject,
    htmlContent: htmlBody,
    textContent: textBody,
  };
}

/**
 * Send 30-day wrap-up email (post-workshop)
 * EMAIL #7 from sequence - sent 30 days after workshop
 * Accepts optional customTemplate to use admin-configured email content
 */
export async function sendWorkshopWrapUpEmail(
  to: string,
  firstName: string,
  workshopName: string,
  userId: string,
  workshopId: string,
  enrollmentId: string, // For unsubscribe link
  sendAt?: string, // Optional: ISO 8601 format for scheduled delivery
  customTemplate?: CustomEmailTemplate // Optional: admin-configured custom template
): Promise<WorkshopEmailResult> {
  const unsubscribeUrl = `https://app.audacious.money/workshop-unsubscribe?id=${enrollmentId}`;

  // Template replacement values
  const templateValues = {
    firstName,
    workshopName,
  };

  // Use custom template if provided, otherwise use default
  const subject = customTemplate?.subject
    ? replaceTemplateTags(customTemplate.subject, templateValues)
    : '[AM] Different Now';

  const fromName = customTemplate?.fromName || 'Audrey';

  // Default HTML body
  const defaultHtmlBody = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <p>Hey ${firstName},</p>

        <p>Thirty days ago you showed up - for your numbers, for your business, for yourself.</p>

        <p>And you did the work.</p>

        <p>You followed one product all the way through. You learned what it actually costs to make it.</p>

        <p>You lined up your price and looked it in the eye. And then you made a decision - on purpose, with clarity - because now you speak the language.</p>

        <p>So here's my favorite question of this entire journey:</p>

        <p><strong>What feels different now? Hit reply and let me know</strong> 🌸</p>

        <p>I read every single one.</p>

        <p>And one more thing on a more personal note - because you've spent 30 days inside this software, your experience matters more to me than almost anyone else's right now:</p>

        <p><strong>What would make this tool work even harder for you and your business?</strong></p>

        <p>I'm actively building and I want to build it for <em>you</em>. No suggestion is too small or too bold. Hit reply and tell me that too.</p>

        <p>Thank you for trusting this process - and for trusting me with your numbers. It's not lost on me what that takes.</p>

        <p>Money matters, but the heart counts.. here's to knowing your worth, my friend.</p>

        <p>Audrey<br><em>Audacious Money</em></p>

        <p><strong>P.S.</strong> This was never about becoming perfect with your numbers. It was about becoming <em>connected</em> to them. And you did exactly that. 🌸</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
        <p style="font-size: 11px; color: #9ca3af; text-align: center; margin-top: 20px;">
          Don't want to receive these emails? <a href="${unsubscribeUrl}" style="color: #4b006e; text-decoration: underline;">Unsubscribe</a>
        </p>
      </div>
    `;

  // Default plain text body
  const defaultTextBody = `Hey ${firstName},

Thirty days ago you showed up - for your numbers, for your business, for yourself.

And you did the work.

You followed one product all the way through. You learned what it actually costs to make it.

You lined up your price and looked it in the eye. And then you made a decision - on purpose, with clarity - because now you speak the language.

So here's my favorite question of this entire journey:

What feels different now? Hit reply and let me know 🌸

I read every single one.

And one more thing on a more personal note - because you've spent 30 days inside this software, your experience matters more to me than almost anyone else's right now:

What would make this tool work even harder for you and your business?

I'm actively building and I want to build it for you. No suggestion is too small or too bold. Hit reply and tell me that too.

Thank you for trusting this process - and for trusting me with your numbers. It's not lost on me what that takes.

Money matters, but the heart counts.. here's to knowing your worth, my friend.

Audrey
Audacious Money

P.S. This was never about becoming perfect with your numbers. It was about becoming connected to them. And you did exactly that. 🌸

---
Audacious Money
Building financial confidence, one step at a time.

Don't want to receive these emails? Unsubscribe: ${unsubscribeUrl}`;

  // Use custom template body if provided, otherwise use default
  const htmlBody = customTemplate?.htmlBody
    ? replaceTemplateTags(customTemplate.htmlBody, templateValues)
    : defaultHtmlBody;

  const textBody = customTemplate?.plainTextBody
    ? replaceTemplateTags(customTemplate.plainTextBody, templateValues)
    : defaultTextBody;

  const emailOptions: postmark.Models.Message = {
    From: `${fromName} <${FROM_EMAIL}>`,
    To: to,
    Subject: subject,
    HtmlBody: htmlBody,
    TextBody: textBody,
    MessageStream: 'outbound',

    // Enable email tracking
    TrackOpens: true,
    TrackLinks: 'HtmlAndText',
    Tag: generateEmailTag('workshop', 'wrapUp', userId, workshopId),
    Metadata: {
      category: 'workshop',
      type: 'wrapUp',
      userId: userId,
      workshopId: workshopId,
    },
  };

  // Add scheduled delivery time if provided
  if (sendAt) {
    emailOptions.SendAt = sendAt;
  }

  const result = await sendEmailInternal(emailOptions);

  // Log sent email to database
  await logEmailSent(
    result.MessageID,
    to,
    subject,
    'workshop',
    'wrapUp',
    userId,
    workshopId,
    sendAt
  );

  return {
    messageId: result.MessageID,
    subject,
    htmlContent: htmlBody,
    textContent: textBody,
  };
}

/**
 * Send a custom workshop email (admin-triggered)
 * Can resend a predefined email type with custom templates, or send a completely custom email
 */
export async function sendCustomWorkshopEmail(
  to: string,
  firstName: string,
  workshopName: string,
  workshopDate: string,
  workshopLocation: string,
  userId: string,
  workshopId: string,
  emailType: 'welcome' | 'reminder' | 'week1' | 'week2' | 'week3' | 'week4' | 'wrapUp' | 'trialEnding' | 'custom',
  customContent?: {
    subject: string;
    htmlBody: string;
    plainTextBody?: string;
    fromName?: string;
  },
  customTemplate?: CustomEmailTemplate, // For resending predefined types with custom templates
  trialEndDate?: string // For trialEnding emails - when the trial expires
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  try {
    // Template replacement values for both predefined and custom emails
    const templateValues: Record<string, string> = {
      firstName,
      workshopName,
      workshopDate,
      workshopLocation,
    };

    // Add trialEndDate if provided
    if (trialEndDate) {
      templateValues.trialEndDate = trialEndDate;
    }

    // Use a placeholder enrollmentId since this is for admin-triggered emails
    const effectiveEnrollmentId = 'admin-triggered';

    // If it's a predefined email type (not 'custom'), delegate to the appropriate function
    if (emailType !== 'custom') {
      switch (emailType) {
        case 'welcome':
          await sendWorkshopWelcomeEmail(to, firstName, workshopName, workshopDate, workshopLocation, userId, workshopId, effectiveEnrollmentId, undefined, customTemplate);
          break;
        case 'reminder':
          await sendWorkshopReminderEmail(to, firstName, workshopDate, workshopLocation, userId, workshopId, effectiveEnrollmentId, undefined, customTemplate);
          break;
        case 'week1':
          await sendWorkshopChallengeWeek1Email(to, firstName, workshopName, userId, workshopId, effectiveEnrollmentId, undefined, customTemplate);
          break;
        case 'week2':
          await sendWorkshopChallengeWeek2Email(to, firstName, workshopName, userId, workshopId, effectiveEnrollmentId, undefined, customTemplate);
          break;
        case 'week3':
          await sendWorkshopChallengeWeek3Email(to, firstName, workshopName, userId, workshopId, effectiveEnrollmentId, undefined, customTemplate);
          break;
        case 'week4':
          await sendWorkshopChallengeWeek4Email(to, firstName, workshopName, userId, workshopId, effectiveEnrollmentId, undefined, customTemplate);
          break;
        case 'wrapUp':
          await sendWorkshopWrapUpEmail(to, firstName, workshopName, userId, workshopId, effectiveEnrollmentId, undefined, customTemplate);
          break;
        case 'trialEnding':
          await sendWorkshopTrialEndingEmail(to, firstName, workshopName, trialEndDate || 'N/A', userId, workshopId, effectiveEnrollmentId, undefined, customTemplate);
          break;
      }
      return { success: true };
    }

    // Custom email - requires customContent
    if (!customContent) {
      return { success: false, error: 'Custom email requires subject and body' };
    }

    const fromName = customContent.fromName || FROM_NAME;
    const subject = replaceTemplateTags(customContent.subject, templateValues);
    const htmlBody = replaceTemplateTags(customContent.htmlBody, templateValues);
    const textBody = customContent.plainTextBody
      ? replaceTemplateTags(customContent.plainTextBody, templateValues)
      : htmlBody.replace(/<[^>]*>/g, ''); // Strip HTML for plain text

    const emailOptions: postmark.Models.Message = {
      From: `${fromName} <${FROM_EMAIL}>`,
      To: to,
      Subject: subject,
      HtmlBody: htmlBody,
      TextBody: textBody,
      MessageStream: 'outbound',
      TrackOpens: true,
      TrackLinks: 'HtmlAndText',
      Tag: generateEmailTag('workshop', 'custom', userId, workshopId),
      Metadata: {
        category: 'workshop',
        type: 'custom',
        userId: userId,
        workshopId: workshopId,
      },
    };

    const result = await sendEmailInternal(emailOptions);

    // Log sent email to database
    await logEmailSent(
      result.MessageID,
      to,
      subject,
      'workshop',
      'custom',
      userId,
      workshopId
    );

    return { success: true, messageId: result.MessageID };
  } catch (error: unknown) {
    console.error('[Email Service] Error sending custom workshop email:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Failed to send email' };
  }
}

/**
 * Send product welcome email for regular (non-workshop) product subscriptions (sent after Stripe checkout completes)
 */
export async function sendProductWelcomeEmail(
  to: string,
  firstName: string,
  productName: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: `Welcome to ${productName}!`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Your Trial Has Started!</h1>

        <p>Hey ${firstName},</p>

        <p>Great news! Your trial of <strong>${productName}</strong> is now active.</p>

        <div style="background: #ecfdf5; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #10b981;">
          <p style="margin: 0; font-size: 14px; color: #065f46;">No charges until your trial ends. Cancel anytime.</p>
        </div>

        <h3 style="color: #4b006e;">Make the Most of Your Trial</h3>
        <ul>
          <li>Explore all features without limits</li>
          <li>Set up your financial workflows</li>
          <li>Connect your accounts</li>
          <li>Get familiar with reporting</li>
        </ul>

        <p>We'll send you a reminder 7 days before your trial ends, so you have plenty of time to decide.</p>

        <p>Have questions? Just reply to this email.</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Your Trial Has Started!

Hey ${firstName},

Great news! Your trial of ${productName} is now active.

No charges until your trial ends. Cancel anytime.

Make the Most of Your Trial:
- Explore all features without limits
- Set up your financial workflows
- Connect your accounts
- Get familiar with reporting

We'll send you a reminder 7 days before your trial ends.

Have questions? Just reply to this email.

— The Audacious Money Team`,
    MessageStream: 'outbound'
  });
}

/**
 * Send payment receipt email
 */
export async function sendPaymentReceiptEmail(
  to: string,
  firstName: string,
  productName: string,
  amount: number,
  currency: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: to,
    Subject: `Payment received - ${productName}`,
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Payment Received</h1>

        <p>Hey ${firstName},</p>

        <p>Thank you! We've received your payment for <strong>${productName}</strong>.</p>

        <div style="background: #ecfdf5; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #10b981;">
          <p style="margin: 0;"><strong>Amount paid:</strong> ${currency} ${amount.toFixed(2)}</p>
        </div>

        <p>Your subscription is active and you have full access to all features.</p>

        <p>If you have any questions, just reply to this email.</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Payment Received

Hey ${firstName},

Thank you! We've received your payment for ${productName}.

Amount paid: ${currency} ${amount.toFixed(2)}

Your subscription is active and you have full access to all features.

— The Audacious Money Team`,
    MessageStream: 'outbound'
  });
}

/**
 * Send email change notification to the OLD email address
 * This is a security alert that the email was changed
 */
export async function sendEmailChangedAlertToOldEmail(
  oldEmail: string,
  newEmail: string,
  userName: string
): Promise<void> {
  const supportEmail = process.env.SUPPORT_EMAIL || 'support@audacious.money';

  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: oldEmail,
    Subject: 'Your Audacious Money email address has been changed',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Email Address Changed</h1>

        <p>Hi ${userName || 'there'},</p>

        <p>The email address associated with your Audacious Money account has been changed.</p>

        <div style="background: #fef3c7; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #f59e0b;">
          <p style="margin: 0; font-size: 14px; color: #92400e;">
            <strong>Previous email:</strong> ${oldEmail}<br>
            <strong>New email:</strong> ${newEmail}
          </p>
        </div>

        <p><strong>If you made this change:</strong> No action is needed. You can safely ignore this email.</p>

        <div style="background: #fef2f2; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ef4444;">
          <p style="margin: 0; font-size: 14px; color: #991b1b;">
            <strong>If you did NOT make this change:</strong><br>
            Please contact our support team immediately at <a href="mailto:${supportEmail}">${supportEmail}</a> to secure your account.
          </p>
        </div>

        <p>For your security, we recommend:</p>
        <ul>
          <li>Review your recent account activity</li>
          <li>Update your password if you suspect unauthorized access</li>
          <li>Enable two-factor authentication if available</li>
        </ul>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.<br><br>
          This is an automated security notification. If you have questions, please contact ${supportEmail}.
        </p>
      </div>
    `,
    TextBody: `Email Address Changed

Hi ${userName || 'there'},

The email address associated with your Audacious Money account has been changed.

Previous email: ${oldEmail}
New email: ${newEmail}

If you made this change: No action is needed. You can safely ignore this email.

If you did NOT make this change:
Please contact our support team immediately at ${supportEmail} to secure your account.

For your security, we recommend:
- Review your recent account activity
- Update your password if you suspect unauthorized access
- Enable two-factor authentication if available

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.

This is an automated security notification. If you have questions, please contact ${supportEmail}.`,
    MessageStream: 'outbound'
  });
}

/**
 * Send email change confirmation to the NEW email address
 */
export async function sendEmailChangedConfirmationToNewEmail(
  newEmail: string,
  userName: string
): Promise<void> {
  await sendEmailInternal({
    From: `${FROM_NAME} <${FROM_EMAIL}>`,
    To: newEmail,
    Subject: 'Your Audacious Money email address has been updated',
    HtmlBody: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4b006e;">Email Address Updated</h1>

        <p>Hi ${userName || 'there'},</p>

        <p>Your Audacious Money account email address has been successfully updated to this address.</p>

        <div style="background: #ecfdf5; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #10b981;">
          <p style="margin: 0; font-size: 14px; color: #065f46;">
            <strong>Your new email:</strong> ${newEmail}<br><br>
            You'll now use this email address to log in to your account.
          </p>
        </div>

        <p><strong>What this means:</strong></p>
        <ul>
          <li>Use this email to log in to Audacious Money</li>
          <li>All future account notifications will be sent here</li>
          <li>Your subscription and data remain unchanged</li>
        </ul>

        <p>If you have any questions, just reply to this email.</p>

        <p>— The Audacious Money Team</p>

        <hr style="border: none; border-top: 2px solid #D4AF37; margin: 30px 0;">
        <p style="font-size: 12px; color: #9ca3af;">
          Audacious Money<br>
          Building financial confidence, one step at a time.
        </p>
      </div>
    `,
    TextBody: `Email Address Updated

Hi ${userName || 'there'},

Your Audacious Money account email address has been successfully updated to this address.

Your new email: ${newEmail}

You'll now use this email address to log in to your account.

What this means:
- Use this email to log in to Audacious Money
- All future account notifications will be sent here
- Your subscription and data remain unchanged

If you have any questions, just reply to this email.

— The Audacious Money Team

Audacious Money
Building financial confidence, one step at a time.`,
    MessageStream: 'outbound'
  });
}

// =============================================================================
// ADMIN BROADCAST EMAILS
// =============================================================================

/**
 * Send an admin broadcast email to a single recipient
 * Used by the broadcast endpoint for each user
 */
export async function sendAdminBroadcastEmail(
  to: string,
  subject: string,
  htmlBody: string,
  textBody: string
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  try {
    const result = await sendEmailInternal({
      From: `${FROM_NAME} <${FROM_EMAIL}>`,
      To: to,
      Subject: subject,
      HtmlBody: htmlBody,
      TextBody: textBody,
      MessageStream: 'outbound',
      TrackOpens: true,
    });

    return { success: true, messageId: result.MessageID };
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : 'Failed to send email';
    console.error(`[Email Service] Broadcast send failed for ${to}:`, errorMessage);
    return { success: false, error: errorMessage };
  }
}

// =============================================================================
// BROADCAST EMAIL TEMPLATES
// =============================================================================

/**
 * Backup Security Notice - September 2026
 * One-time broadcast informing users about backup encryption improvements
 */
export const BROADCAST_TEMPLATES = {
  'backup-security-notice-2026-09': {
    subject: 'Trust me (but also: make a new backup)',
    htmlBody: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #1f2937;">
  <p style="font-size: 16px; line-height: 1.6;">Hello friend!</p>

  <p style="font-size: 16px; line-height: 1.6;">Quick favor, and a heads-up.</p>

  <p style="font-size: 16px; line-height: 1.6;">
    <strong>The favor:</strong> can you make a fresh backup? It's in <strong>Settings → Data Safety → Backup Now</strong>.
    Pick something you'll remember for your passphrase and WRITE IT DOWN somewhere safe – please don't reuse your login password.
    Then try restoring it once so we both know it works.
  </p>

  <p style="font-size: 16px; line-height: 1.6;">
    <strong>The heads-up:</strong> I've been doing a security review and found that the Backups weren't capturing everything they should have,
    and the encryption wasn't as strong as I'd described — the automatic key was generated in a way that meant I could technically have
    unlocked those files. I never did, and no data ever left your device, but "I promise I won't" isn't the standard I want to hold myself to.
  </p>

  <p style="font-size: 16px; line-height: 1.6;">
    All of it is fixed now. But backups made before this update are incomplete, so please make a new one — that's the one to keep.
  </p>

  <p style="font-size: 16px; line-height: 1.6;">
    I'd rather tell you this than not. Happy to explain any of it in more detail if you want.
  </p>

  <p style="font-size: 16px; line-height: 1.6;">
    Always on your side,<br>
    Audrey
  </p>

  <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #e5e7eb;">
    <p style="font-size: 12px; color: #9ca3af;">
      Audacious Money<br>
      Building financial confidence, one step at a time.
    </p>
  </div>
</div>
`,
    textBody: `Hello friend!

Quick favor, and a heads-up.

THE FAVOR: can you make a fresh backup? It's in Settings → Data Safety → Backup Now. Pick something you'll remember for your passphrase and WRITE IT DOWN somewhere safe – please don't reuse your login password. Then try restoring it once so we both know it works.

THE HEADS-UP: I've been doing a security review and found that the Backups weren't capturing everything they should have, and the encryption wasn't as strong as I'd described — the automatic key was generated in a way that meant I could technically have unlocked those files. I never did, and no data ever left your device, but "I promise I won't" isn't the standard I want to hold myself to.

All of it is fixed now. But backups made before this update are incomplete, so please make a new one — that's the one to keep.

I'd rather tell you this than not. Happy to explain any of it in more detail if you want.

Always on your side,
Audrey

---
Audacious Money
Building financial confidence, one step at a time.
`,
  },
} as const;

export type BroadcastTemplateId = keyof typeof BROADCAST_TEMPLATES;
