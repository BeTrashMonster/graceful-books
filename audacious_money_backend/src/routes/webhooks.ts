/**
 * Webhook Handlers
 *
 * Receives and processes webhook events from external services:
 * - Stripe: Payment and subscription updates
 * - Postmark: Email tracking events (opens, clicks, bounces, etc.)
 */

import { Hono } from 'hono';
import type Stripe from 'stripe';
import { getDatabase } from '../db/connection.js';
import {
  updateDeliveryStatus,
  addToSuppressionList,
} from '../services/emailStorage.service.js';
import { verifyWebhookSignature } from '../services/stripe.service.js';
import {
  claimEvent,
  markProcessed,
  markFailed,
} from '../services/stripeIdempotency.service.js';
import { requirePostmarkAuth } from '../middleware/postmarkAuth.js';
import { PostmarkBasePayloadSchema, isKnownRecordType, type PostmarkBasePayload } from '../schemas/postmarkWebhook.js';

const webhooks = new Hono();

/**
 * DEBUG: Check if webhook secret is loaded
 * TODO: Remove this in production
 */
webhooks.get('/stripe/debug', async (c) => {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  return c.json({
    secretConfigured: !!webhookSecret,
    secretPrefix: webhookSecret ? webhookSecret.substring(0, 10) + '...' : null,
    secretSuffix: webhookSecret ? '...' + webhookSecret.substring(webhookSecret.length - 5) : null,
    secretLength: webhookSecret ? webhookSecret.length : 0,
    startsWithQuote: webhookSecret ? webhookSecret[0] === '"' || webhookSecret[0] === "'" : false,
    endsWithQuote: webhookSecret ? webhookSecret[webhookSecret.length - 1] === '"' || webhookSecret[webhookSecret.length - 1] === "'" : false,
    hasWhitespace: webhookSecret ? webhookSecret !== webhookSecret.trim() : false,
  });
});

/**
 * Stripe webhook endpoint
 *
 * SECURITY: This endpoint must be accessible without authentication
 * Stripe signature verification happens inside the handler BEFORE any database operations.
 *
 * IDEMPOTENCY: Uses INSERT ... ON CONFLICT to atomically claim events.
 * Duplicate deliveries are skipped. Failed events can be retried.
 *
 * IMPORTANT: We must use arrayBuffer() to get the exact raw bytes,
 * as text() can modify the body (encoding issues) which breaks signature verification.
 */
webhooks.post('/stripe', async (c) => {
  let event: Stripe.Event | null = null;

  try {
    // Get raw body as ArrayBuffer to preserve exact bytes for signature verification
    const rawBody = await c.req.arrayBuffer();
    const body = new TextDecoder().decode(rawBody);
    const signature = c.req.header('stripe-signature');

    // Get webhook secret from environment
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!webhookSecret) {
      console.error('[Webhook] STRIPE_WEBHOOK_SECRET not configured');
      return c.json({ error: 'Webhook not configured' }, 500);
    }

    if (!signature) {
      console.error('[Webhook] Missing Stripe signature header');
      return c.json({ error: 'Missing signature' }, 400);
    }

    // STEP 1: Verify Stripe signature BEFORE any database operations
    try {
      event = verifyWebhookSignature(body, signature, webhookSecret);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      console.error('[Webhook] Signature verification failed:', message);
      return c.json({ error: 'Invalid signature' }, 400);
    }

    console.log(`[Webhook] Received event: ${event.type}`);
    console.log(`[Webhook] Event ID: ${event.id}`);

    // STEP 2: Claim the event for idempotent processing
    const db = getDatabase();
    const claim = await claimEvent(db, event.id, event.type);

    if (!claim.shouldProcess) {
      console.log(`[Webhook] Skipping event ${event.id}: ${claim.reason}`);
      // Return 200 for 'processed' (don't want Stripe to retry)
      // Return 409 for 'processing' by another instance (let Stripe retry later)
      if (claim.status === 'processed') {
        return c.json({ received: true, skipped: true }, 200);
      }
      return c.json({ error: claim.reason }, 409);
    }

    console.log(`[Webhook] Processing event ${event.id}: ${claim.reason}`);

    // STEP 3: Process the event
    try {
      switch (event.type) {
        case 'checkout.session.completed':
          await handleCheckoutSessionCompleted(event.data.object);
          break;

        case 'checkout.session.async_payment_succeeded':
          await handleCheckoutSessionAsyncPaymentSucceeded(event.data.object);
          break;

        case 'checkout.session.async_payment_failed':
          await handleCheckoutSessionAsyncPaymentFailed(event.data.object);
          break;

        case 'checkout.session.expired':
          await handleCheckoutSessionExpired(event.data.object);
          break;

        case 'customer.subscription.created':
          await handleSubscriptionCreated(event.data.object);
          break;

        case 'customer.subscription.updated':
          await handleSubscriptionUpdated(event.data.object);
          break;

        case 'customer.subscription.deleted':
          await handleSubscriptionDeleted(event.data.object);
          break;

        case 'customer.subscription.paused':
          await handleSubscriptionPaused(event.data.object);
          break;

        case 'customer.subscription.resumed':
          await handleSubscriptionResumed(event.data.object);
          break;

        case 'customer.subscription.pending_update_applied':
          await handleSubscriptionPendingUpdateApplied(event.data.object);
          break;

        case 'customer.subscription.pending_update_expired':
          await handleSubscriptionPendingUpdateExpired(event.data.object);
          break;

        case 'customer.subscription.trial_will_end':
          await handleSubscriptionTrialWillEnd(event.data.object);
          break;

        case 'invoice.payment_succeeded':
          await handleInvoicePaymentSucceeded(event.data.object);
          break;

        case 'invoice.payment_failed':
          await handleInvoicePaymentFailed(event.data.object);
          break;

        default:
          console.log(`[Webhook] Unhandled event type: ${event.type}`);
      }

      // STEP 4: Mark as processed
      await markProcessed(db, event.id);
      console.log(`[Webhook] Successfully processed event ${event.id}`);

      return c.json({ received: true });

    } catch (processingError: unknown) {
      // STEP 4 (failure): Mark as failed
      const errorMessage = processingError instanceof Error
        ? processingError.message
        : 'Unknown processing error';

      console.error(`[Webhook] Error processing event ${event.id}:`, errorMessage);
      await markFailed(db, event.id, errorMessage);

      // Return 500 so Stripe will retry
      return c.json({ error: 'Processing failed' }, 500);
    }

  } catch (error) {
    console.error('[Webhook] Unexpected error:', error);
    return c.json({ error: 'Webhook processing failed' }, 500);
  }
});

// ==========================================
// Event Handlers
// ==========================================

async function handleCheckoutSessionCompleted(session: Stripe.Checkout.Session) {
  console.log('[Webhook] Processing checkout.session.completed');
  console.log('[Webhook] Customer:', session.customer);
  console.log('[Webhook] Subscription:', session.subscription);
  console.log('[Webhook] Client Reference ID:', session.client_reference_id);
  console.log('[Webhook] Metadata:', session.metadata);

  const db = getDatabase();

  try {
    let userId = session.metadata?.userId || session.client_reference_id;
    let productId = session.metadata?.productId;

    // If no userId from metadata/client_reference_id, try to find user by email
    // This handles Pricing Table checkouts which don't pass client_reference_id
    if (!userId) {
      const customerEmail = session.customer_details?.email || session.customer_email;
      console.log('[Webhook] No userId in session, trying to find user by email:', customerEmail);

      if (customerEmail) {
        const userLookup = await db.query(
          `SELECT id FROM users WHERE email = $1`,
          [customerEmail.toLowerCase()]
        );

        if (userLookup.rows.length > 0) {
          userId = userLookup.rows[0].id;
          console.log('[Webhook] Found user by email:', userId);
        }
      }

      if (!userId) {
        console.error('[Webhook] Could not determine userId from session or email');
        console.error('[Webhook] Session data:', {
          client_reference_id: session.client_reference_id,
          metadata: session.metadata,
          customer_email: session.customer_email,
          customer_details_email: session.customer_details?.email,
        });
        return;
      }
    }

    // If no productId (e.g., from Pricing Table), look up user's existing product
    // or determine from subscription price
    if (!productId) {
      console.log('[Webhook] No productId in metadata - checking for existing user_product or Pricing Table flow');

      // First, check if user has an existing user_product record (trial or reactivation)
      const existingProduct = await db.query(
        `SELECT up.id, up.product_id, p.slug
         FROM user_products up
         JOIN products p ON up.product_id = p.id
         WHERE up.user_id = $1
         ORDER BY up.created_at DESC
         LIMIT 1`,
        [userId]
      );

      if (existingProduct.rows.length > 0) {
        productId = existingProduct.rows[0].product_id;
        console.log('[Webhook] Found existing user_product, using product_id:', productId);
      } else {
        // No existing product - try to find product from subscription price
        if (session.subscription) {
          const { stripe } = await import('../services/stripe.service.js');
          const subscription = await stripe.subscriptions.retrieve(session.subscription);
          const priceId = subscription.items.data[0]?.price?.id;

          if (priceId) {
            // Look up product by stripe_price_id or stripe_price_id_annual
            const productLookup = await db.query(
              `SELECT id FROM products
               WHERE stripe_price_id = $1 OR stripe_price_id_annual = $1
               LIMIT 1`,
              [priceId]
            );

            if (productLookup.rows.length > 0) {
              productId = productLookup.rows[0].id;
              console.log('[Webhook] Found product from Stripe price_id:', productId);
            }
          }
        }

        // Still no product? Use default CPG product
        if (!productId) {
          const defaultProduct = await db.query(
            `SELECT id FROM products WHERE slug = 'cpu-cpg-calculator' AND active = true LIMIT 1`
          );
          if (defaultProduct.rows.length > 0) {
            productId = defaultProduct.rows[0].id;
            console.log('[Webhook] Using default CPG product:', productId);
          } else {
            console.error('[Webhook] Could not determine product for checkout');
            return;
          }
        }
      }
    }

    console.log('[Webhook] User ID:', userId);
    console.log('[Webhook] Product ID:', productId);

    // Fetch subscription details from Stripe to get the actual status
    let subscriptionStatus = 'active';
    let currentPeriodStart = null;
    let currentPeriodEnd = null;
    let trialStart = null;
    let trialEnd = null;

    if (session.subscription) {
      try {
        const { stripe } = await import('../services/stripe.service.js');
        const subscription = await stripe.subscriptions.retrieve(session.subscription);
        subscriptionStatus = subscription.status; // Will be 'trialing', 'active', etc.
        currentPeriodStart = subscription.current_period_start;
        currentPeriodEnd = subscription.current_period_end;
        trialStart = subscription.trial_start;
        trialEnd = subscription.trial_end;
        console.log('[Webhook] Fetched subscription status:', subscriptionStatus);
        console.log('[Webhook] Trial period:', trialStart, 'to', trialEnd);
      } catch (error) {
        console.error('[Webhook] Failed to fetch subscription details:', error);
        // Fall back to 'active' if we can't fetch
      }
    }

    // Check if user_product record already exists
    const existingRecord = await db.query(
      `SELECT id FROM user_products WHERE user_id = $1 AND product_id = $2`,
      [userId, productId]
    );

    if (existingRecord.rows.length > 0) {
      console.log('[Webhook] user_product record already exists, updating status');
      // Set trial_converted = true if status is 'active' (they've paid)
      const trialConverted = subscriptionStatus === 'active';
      console.log('[Webhook] Setting trial_converted:', trialConverted);

      // Only update trial_ends_at if we have trial data (don't overwrite existing with null)
      if (trialEnd) {
        await db.query(
          `UPDATE user_products
           SET stripe_subscription_id = $1,
               stripe_customer_id = $2,
               status = $3,
               current_period_start = to_timestamp($4),
               current_period_end = to_timestamp($5),
               trial_ends_at = to_timestamp($6),
               trial_converted = $7,
               updated_at = NOW()
           WHERE user_id = $8 AND product_id = $9`,
          [session.subscription, session.customer, subscriptionStatus, currentPeriodStart, currentPeriodEnd, trialEnd, trialConverted, userId, productId]
        );
      } else {
        await db.query(
          `UPDATE user_products
           SET stripe_subscription_id = $1,
               stripe_customer_id = $2,
               status = $3,
               current_period_start = to_timestamp($4),
               current_period_end = to_timestamp($5),
               trial_converted = $6,
               updated_at = NOW()
           WHERE user_id = $7 AND product_id = $8`,
          [session.subscription, session.customer, subscriptionStatus, currentPeriodStart, currentPeriodEnd, trialConverted, userId, productId]
        );
      }
    } else {
      console.log('[Webhook] Creating new user_product record');
      await db.query(
        `INSERT INTO user_products (
          user_id,
          product_id,
          stripe_subscription_id,
          stripe_customer_id,
          status,
          current_period_start,
          current_period_end,
          trial_ends_at
        ) VALUES ($1, $2, $3, $4, $5, to_timestamp($6), to_timestamp($7), ${trialEnd ? 'to_timestamp($8)' : 'NULL'})`,
        trialEnd
          ? [userId, productId, session.subscription, session.customer, subscriptionStatus, currentPeriodStart, currentPeriodEnd, trialEnd]
          : [userId, productId, session.subscription, session.customer, subscriptionStatus, currentPeriodStart, currentPeriodEnd]
      );
    }

    // CRITICAL: Also update stripe_customer_id in users table
    // Payment method and invoice endpoints query this table
    console.log('[Webhook] Updating stripe_customer_id in users table');
    await db.query(
      `UPDATE users
       SET stripe_customer_id = $1,
           updated_at = NOW()
       WHERE id = $2 AND (stripe_customer_id IS NULL OR stripe_customer_id != $1)`,
      [session.customer, userId]
    );

    // Sync Stripe customer email to match account email (account email is source of truth)
    // This handles cases where user enters a different email during Stripe checkout
    try {
      const { stripe } = await import('../services/stripe.service.js');

      // Get user's account email from database
      const userResult = await db.query(
        `SELECT email FROM users WHERE id = $1`,
        [userId]
      );

      if (userResult.rows.length > 0) {
        const accountEmail = userResult.rows[0].email;
        const stripeCustomer = await stripe.customers.retrieve(session.customer);

        if (!stripeCustomer.deleted && stripeCustomer.email !== accountEmail) {
          console.log('[Webhook] Syncing Stripe customer email to account email');
          console.log('[Webhook] Stripe email:', stripeCustomer.email, '-> Account email:', accountEmail);

          await stripe.customers.update(session.customer, {
            email: accountEmail,
          });

          console.log('[Webhook] Stripe customer email updated to:', accountEmail);
        } else {
          console.log('[Webhook] Stripe customer email already matches account email');
        }
      }
    } catch (emailSyncError) {
      console.error('[Webhook] Failed to sync Stripe email (non-critical):', emailSyncError);
      // Don't fail the webhook if email sync fails
    }

    // Set timezone from billing address (more accurate than browser detection)
    // This ensures accurate timestamps for audit logs and date filters
    try {
      const { stripe } = await import('../services/stripe.service.js');
      const { getTimezoneFromBillingAddress } = await import('../utils/timezone.js');

      const customer = await stripe.customers.retrieve(session.customer);

      if (!customer.deleted && customer.address) {
        const timezone = getTimezoneFromBillingAddress({
          postal_code: customer.address.postal_code,
          country: customer.address.country,
        });

        if (timezone) {
          console.log('[Webhook] Setting timezone from billing address:', timezone);

          // Update user preferences with detected timezone
          await db.query(
            `UPDATE users
             SET preferences = jsonb_set(
               COALESCE(preferences, '{}'::jsonb),
               '{timezone}',
               $1::jsonb
             ),
             updated_at = NOW()
             WHERE id = $2`,
            [JSON.stringify(timezone), userId]
          );

          console.log('[Webhook] User timezone set to:', timezone);
        } else {
          console.log('[Webhook] Could not determine timezone from billing address');
        }
      }
    } catch (timezoneError) {
      console.error('[Webhook] Failed to set timezone (non-critical):', timezoneError);
      // Don't fail the webhook if timezone setting fails
    }

    // Handle workshop enrollment trial dates
    const workshopId = session.metadata?.workshopId;
    const enrollmentId = session.metadata?.enrollmentId;
    const isReactivation = session.metadata?.reactivation === 'true';

    // For initial workshop enrollments (not reactivation), set trial dates
    if (workshopId && enrollmentId && !isReactivation && trialStart && trialEnd) {
      console.log('[Webhook] Setting trial dates for workshop enrollment:', enrollmentId);
      await db.query(
        `UPDATE workshop_enrollments
         SET trial_started_at = to_timestamp($1),
             trial_expires_at = to_timestamp($2),
             status = 'active',
             updated_at = NOW()
         WHERE id = $3 AND user_id = $4`,
        [trialStart, trialEnd, enrollmentId, userId]
      );
      console.log('[Webhook] Workshop enrollment trial dates set:', {
        trialStart: new Date(trialStart * 1000).toISOString(),
        trialEnd: new Date(trialEnd * 1000).toISOString(),
      });
    }

    // Handle workshop graduation when subscription is active (paid)
    // This covers both reactivation and Pricing Table immediate payments
    if (subscriptionStatus === 'active') {
      console.log('[Webhook] Subscription is active - checking for workshop graduation');

      // Check if user has a workshop enrollment that needs to be converted
      const workshopCheck = await db.query(
        `SELECT we.id as enrollment_id
         FROM users u
         JOIN workshop_enrollments we ON we.id = u.current_workshop_enrollment_id
         WHERE u.id = $1 AND we.converted_to_paid_at IS NULL`,
        [userId]
      );

      if (workshopCheck.rows.length > 0) {
        const enrollmentToConvert = workshopCheck.rows[0].enrollment_id;
        console.log('[Webhook] Converting workshop enrollment:', enrollmentToConvert);

        await db.query(
          `UPDATE workshop_enrollments
           SET converted_to_paid_at = NOW(),
               status = 'converted',
               updated_at = NOW()
           WHERE id = $1`,
          [enrollmentToConvert]
        );

        // Remove workshop link from user
        await db.query(
          `UPDATE users SET current_workshop_enrollment_id = NULL WHERE id = $1`,
          [userId]
        );

        console.log('[Webhook] Workshop enrollment converted and user graduated');
      }

      // Mark trial as converted
      await db.query(
        `UPDATE user_products
         SET trial_converted = true,
             updated_at = NOW()
         WHERE user_id = $1 AND trial_converted = false`,
        [userId]
      );

      console.log('[Webhook] Active subscription processed successfully');
    }

    if (isReactivation) {
      console.log('[Webhook] Processing reactivation checkout (legacy metadata)');
      // Legacy handling for explicit reactivation metadata
      // Most reactivation logic is now handled in the active status block above
    }

    // Get user details for welcome email (optional - don't fail webhook if email fails)
    try {
      const userResult = await db.query(
        `SELECT email, first_name FROM users WHERE id = $1`,
        [userId]
      );

      if (userResult.rows.length > 0) {
        const user = userResult.rows[0];
        const workshopId = session.metadata?.workshopId;

        // Check if this is a workshop enrollment or reactivation
        if (workshopId || isReactivation) {
          // Workshop/reactivation emails are handled separately
          console.log('[Webhook] Workshop/reactivation detected - using appropriate email flow');
        } else {
          // Regular product welcome email
          const { sendProductWelcomeEmail } = await import('../services/email.service.js');

          // Get product details
          const productResult = await db.query(
            `SELECT name FROM products WHERE id = $1`,
            [productId]
          );

          if (productResult.rows.length > 0) {
            const productName = productResult.rows[0].name;
            await sendProductWelcomeEmail(
              user.email,
              user.first_name,
              productName
            );
            console.log('[Webhook] Welcome email sent to:', user.email);

            // Store the sent email for tracking (non-blocking)
            try {
              const { storeSentEmail } = await import('../services/emailStorage.service.js');
              await storeSentEmail({
                userId,
                recipientEmail: user.email,
                emailType: 'product_welcome',
                subject: `Welcome to ${productName}!`,
                htmlContent: `<div style="font-family: sans-serif;"><h1>Welcome!</h1><p>Hey ${user.first_name},</p><p>Welcome to <strong>${productName}</strong>! We're excited to have you.</p></div>`,
                textContent: `Welcome!\n\nHey ${user.first_name},\n\nWelcome to ${productName}! We're excited to have you.`,
                triggeredBy: 'webhook',
                deliveryStatus: 'sent',
              });
            } catch (storageError) {
              console.warn('[Webhook] Failed to store welcome email (non-critical):', storageError instanceof Error ? storageError.message : storageError);
            }
          }
        }
      }
    } catch (emailError) {
      console.warn('[Webhook] Failed to send welcome email (non-critical):', emailError instanceof Error ? emailError.message : emailError);
    }

    console.log('[Webhook] ✅ Product assigned successfully');
  } catch (error) {
    console.error('[Webhook] Error processing checkout session:', error);
    throw error;
  }
}

async function handleSubscriptionCreated(subscription: Stripe.Subscription) {
  console.log('[Webhook] Processing customer.subscription.created');
  console.log('[Webhook] Subscription ID:', subscription.id);
  console.log('[Webhook] Customer:', subscription.customer);
  console.log('[Webhook] Status:', subscription.status);

  const db = getDatabase();

  try {
    const userId = subscription.metadata?.userId;

    if (!userId) {
      console.log('[Webhook] No userId in subscription metadata, likely handled by checkout.session.completed');
      return;
    }

    console.log('[Webhook] User ID from subscription metadata:', userId);

    // Update subscription details if record exists, including status
    await db.query(
      `UPDATE user_products
       SET status = $1,
           current_period_start = to_timestamp($2),
           current_period_end = to_timestamp($3),
           updated_at = NOW()
       WHERE stripe_subscription_id = $4`,
      [subscription.status, subscription.current_period_start, subscription.current_period_end, subscription.id]
    );

    console.log('[Webhook] Subscription created successfully with status:', subscription.status);
  } catch (error) {
    console.error('[Webhook] Error processing subscription created:', error);
  }
}

async function handleSubscriptionUpdated(subscription: Stripe.Subscription) {
  console.log('[Webhook] Processing customer.subscription.updated');
  console.log('[Webhook] Subscription ID:', subscription.id);
  console.log('[Webhook] Status:', subscription.status);
  console.log('[Webhook] Pause collection:', subscription.pause_collection);

  const db = getDatabase();

  try {
    // Map Stripe status to our status
    let status = subscription.status;

    // Check if subscription is paused (Stripe keeps status as 'active' but sets pause_collection)
    if (subscription.pause_collection && subscription.pause_collection.behavior) {
      status = 'paused';
      console.log('[Webhook] Subscription is paused (pause_collection detected)');
    } else if (status === 'trialing') {
      status = 'trialing';
    } else if (status === 'active') {
      status = 'active';
    } else if (status === 'past_due') {
      status = 'past_due';
    } else if (status === 'canceled' || status === 'unpaid') {
      status = 'cancelled';
    }

    // Set trial_converted = true when status becomes 'active'
    const trialConverted = status === 'active';

    await db.query(
      `UPDATE user_products
       SET status = $1,
           current_period_start = to_timestamp($2),
           current_period_end = to_timestamp($3),
           cancel_at_period_end = $4,
           trial_converted = CASE WHEN $5 = true THEN true ELSE trial_converted END,
           updated_at = NOW()
       WHERE stripe_subscription_id = $6`,
      [
        status,
        subscription.current_period_start,
        subscription.current_period_end,
        subscription.cancel_at_period_end || false,
        trialConverted,
        subscription.id,
      ]
    );

    console.log('[Webhook] Updated subscription status:', status, 'trial_converted:', trialConverted);

    // Workshop graduation: If trial converted to active, remove current_workshop_enrollment_id
    if (status === 'active') {
      // Get user from this subscription
      const userResult = await db.query(
        `SELECT user_id FROM user_products WHERE stripe_subscription_id = $1`,
        [subscription.id]
      );

      if (userResult.rows.length > 0) {
        const userId = userResult.rows[0].user_id;

        // Check if user has a workshop enrollment
        const checkWorkshop = await db.query(
          `SELECT current_workshop_enrollment_id FROM users WHERE id = $1`,
          [userId]
        );

        if (checkWorkshop.rows.length > 0 && checkWorkshop.rows[0].current_workshop_enrollment_id) {
          const enrollmentId = checkWorkshop.rows[0].current_workshop_enrollment_id;

          // Mark workshop enrollment as converted to paid
          await db.query(
            `UPDATE workshop_enrollments
             SET converted_to_paid_at = NOW()
             WHERE id = $1 AND converted_to_paid_at IS NULL`,
            [enrollmentId]
          );

          // User graduated from workshop to paying customer - remove workshop link
          await db.query(
            `UPDATE users SET current_workshop_enrollment_id = NULL WHERE id = $1`,
            [userId]
          );
          console.log('[Webhook] User graduated from workshop to paying customer:', userId);
        }
      }
    }

    console.log('[Webhook] Subscription updated successfully');
  } catch (error) {
    console.error('[Webhook] Error processing subscription updated:', error);
  }
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  console.log('[Webhook] Processing customer.subscription.deleted');
  console.log('[Webhook] Subscription ID:', subscription.id);

  const db = getDatabase();

  try {
    await db.query(
      `UPDATE user_products
       SET status = 'cancelled',
           cancelled_at = to_timestamp($1),
           updated_at = NOW()
       WHERE stripe_subscription_id = $2`,
      [subscription.canceled_at || Math.floor(Date.now() / 1000), subscription.id]
    );

    // Get user details for cancellation email (optional - don't fail if email fails)
    try {
      const result = await db.query(
        `SELECT up.user_id, u.email, u.first_name, p.name as product_name
         FROM user_products up
         JOIN users u ON u.id = up.user_id
         JOIN products p ON p.id = up.product_id
         WHERE up.stripe_subscription_id = $1`,
        [subscription.id]
      );

      if (result.rows.length > 0) {
        const { user_id, email, first_name, product_name } = result.rows[0];
        const { sendSubscriptionCancelledEmail } = await import('../services/email.service.js');
        await sendSubscriptionCancelledEmail(email, first_name, product_name);
        console.log('[Webhook] Cancellation email sent');

        // Store the sent email for tracking (non-blocking)
        try {
          const { storeSentEmail } = await import('../services/emailStorage.service.js');
          await storeSentEmail({
            userId: user_id,
            recipientEmail: email,
            emailType: 'subscription_cancelled',
            subject: `Your ${product_name} subscription has been cancelled`,
            htmlContent: `<div style="font-family: sans-serif;"><h1>Subscription Cancelled</h1><p>Hey ${first_name},</p><p>Your subscription to <strong>${product_name}</strong> has been cancelled.</p></div>`,
            textContent: `Subscription Cancelled\n\nHey ${first_name},\n\nYour subscription to ${product_name} has been cancelled.`,
            triggeredBy: 'webhook',
            deliveryStatus: 'sent',
          });
        } catch (storageError) {
          console.warn('[Webhook] Failed to store cancellation email (non-critical):', storageError instanceof Error ? storageError.message : storageError);
        }
      }
    } catch (emailError) {
      console.warn('[Webhook] Failed to send cancellation email (non-critical):', emailError instanceof Error ? emailError.message : emailError);
    }

    console.log('[Webhook] Subscription deleted successfully');
  } catch (error) {
    console.error('[Webhook] Error processing subscription deleted:', error);
  }
}

async function handleSubscriptionPaused(subscription: Stripe.Subscription) {
  console.log('[Webhook] Processing customer.subscription.paused');
  console.log('[Webhook] Subscription ID:', subscription.id);

  const db = getDatabase();

  try {
    await db.query(
      `UPDATE user_products
       SET status = 'paused',
           updated_at = NOW()
       WHERE stripe_subscription_id = $1`,
      [subscription.id]
    );

    console.log('[Webhook] Subscription paused successfully');
  } catch (error) {
    console.error('[Webhook] Error processing subscription paused:', error);
  }
}

async function handleSubscriptionResumed(subscription: Stripe.Subscription) {
  console.log('[Webhook] Processing customer.subscription.resumed');
  console.log('[Webhook] Subscription ID:', subscription.id);

  const db = getDatabase();

  try {
    await db.query(
      `UPDATE user_products
       SET status = 'active',
           updated_at = NOW()
       WHERE stripe_subscription_id = $1`,
      [subscription.id]
    );

    console.log('[Webhook] Subscription resumed successfully');
  } catch (error) {
    console.error('[Webhook] Error processing subscription resumed:', error);
  }
}

async function handleSubscriptionPendingUpdateApplied(subscription: Stripe.Subscription) {
  console.log('[Webhook] Processing customer.subscription.pending_update_applied');
  console.log('[Webhook] Subscription ID:', subscription.id);

  const db = getDatabase();

  try {
    // A pending update has been applied - update subscription details
    // This happens when a scheduled plan change goes into effect
    let status = subscription.status;
    if (status === 'trialing') status = 'trialing';
    else if (status === 'active') status = 'active';
    else if (status === 'past_due') status = 'past_due';
    else if (status === 'canceled' || status === 'unpaid') status = 'cancelled';
    else if (status === 'paused') status = 'paused';

    await db.query(
      `UPDATE user_products
       SET status = $1,
           current_period_start = to_timestamp($2),
           current_period_end = to_timestamp($3),
           updated_at = NOW()
       WHERE stripe_subscription_id = $4`,
      [
        status,
        subscription.current_period_start,
        subscription.current_period_end,
        subscription.id,
      ]
    );

    console.log('[Webhook] Pending update applied successfully');
  } catch (error) {
    console.error('[Webhook] Error processing pending update applied:', error);
  }
}

async function handleSubscriptionPendingUpdateExpired(subscription: Stripe.Subscription) {
  console.log('[Webhook] Processing customer.subscription.pending_update_expired');
  console.log('[Webhook] Subscription ID:', subscription.id);

  const db = getDatabase();

  try {
    // A pending update has expired without being applied
    // This could happen if customer cancelled the scheduled change
    // Generally no action needed, but log it for tracking
    console.log('[Webhook] Pending update expired - no action taken');

    // Optional: Could send notification to user that scheduled change was cancelled
    const result = await db.query(
      `SELECT u.email, u.first_name, p.name as product_name
       FROM user_products up
       JOIN users u ON u.id = up.user_id
       JOIN products p ON p.id = up.product_id
       WHERE up.stripe_subscription_id = $1`,
      [subscription.id]
    );

    if (result.rows.length > 0) {
      const { email, first_name: _first_name } = result.rows[0];
      console.log(`[Webhook] Scheduled change expired for ${email}`);
    }
  } catch (error) {
    console.error('[Webhook] Error processing pending update expired:', error);
  }
}

async function handleSubscriptionTrialWillEnd(subscription: Stripe.Subscription) {
  console.log('[Webhook] Processing customer.subscription.trial_will_end');
  console.log('[Webhook] Subscription ID:', subscription.id);
  console.log('[Webhook] Trial ends:', subscription.trial_end);

  const db = getDatabase();

  try {
    // Get user details for trial reminder email
    const result = await db.query(
      `SELECT u.id as user_id, u.email, u.first_name, p.name as product_name
       FROM user_products up
       JOIN users u ON u.id = up.user_id
       JOIN products p ON p.id = up.product_id
       WHERE up.stripe_subscription_id = $1`,
      [subscription.id]
    );

    if (result.rows.length > 0) {
      const { user_id, email, first_name, product_name } = result.rows[0];

      // Check if this is a workshop enrollment (detect workshop context)
      const workshopResult = await db.query(
        `SELECT w.id, w.cohort_name, w.workshop_start_datetime, w.workshop_type, w.location
         FROM workshop_enrollments we
         JOIN workshops w ON w.id = we.workshop_id
         WHERE we.user_id = $1`,
        [user_id]
      );

      // Format trial end date for the email
      const trialEndDate = new Date(subscription.trial_end * 1000).toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });

      if (workshopResult.rows.length > 0) {
        // Workshop users should get their trial email via scheduled_emails, not Stripe webhook
        // This branch shouldn't normally be hit since workshop users don't have Stripe subscriptions
        // But if it is, log it for debugging
        console.log(`[Webhook] Warning: Workshop user ${email} received Stripe trial_will_end webhook. Workshop trial emails should be scheduled, not triggered by Stripe.`);
      } else {
        // Regular product trial ending email (website signups with Stripe subscription)
        const { sendTrialEndingSoonEmail } = await import('../services/email.service.js');
        await sendTrialEndingSoonEmail(email, product_name, trialEndDate);
        console.log(`[Webhook] Trial ending soon for ${email} - ${product_name} - ends ${trialEndDate}`);

        // Store the sent email for tracking (non-blocking)
        try {
          const { storeSentEmail } = await import('../services/emailStorage.service.js');
          await storeSentEmail({
            userId: user_id,
            recipientEmail: email,
            emailType: 'trial_ending_soon',
            subject: `Your ${product_name} trial is ending soon`,
            htmlContent: `<div style="font-family: sans-serif;"><h1>Trial Ending Soon</h1><p>Hey ${first_name},</p><p>Your trial for <strong>${product_name}</strong> ends on ${trialEndDate}.</p></div>`,
            textContent: `Trial Ending Soon\n\nHey ${first_name},\n\nYour trial for ${product_name} ends on ${trialEndDate}.`,
            triggeredBy: 'webhook',
            deliveryStatus: 'sent',
          });
        } catch (storageError) {
          console.warn('[Webhook] Failed to store trial ending email (non-critical):', storageError instanceof Error ? storageError.message : storageError);
        }
      }
    }

    console.log('[Webhook] Trial will end notification processed');
  } catch (error) {
    console.error('[Webhook] Error processing trial will end:', error);
  }
}

async function handleInvoicePaymentSucceeded(invoice: Stripe.Invoice) {
  console.log('[Webhook] Processing invoice.payment_succeeded');
  console.log('[Webhook] Invoice ID:', invoice.id);
  console.log('[Webhook] Amount paid:', invoice.amount_paid / 100, invoice.currency.toUpperCase());

  const db = getDatabase();

  try {
    // Find the user_product record for this subscription
    if (invoice.subscription) {
      const result = await db.query(
        `SELECT up.user_id, up.product_id, u.email, u.first_name, p.name as product_name
         FROM user_products up
         JOIN users u ON u.id = up.user_id
         JOIN products p ON p.id = up.product_id
         WHERE up.stripe_subscription_id = $1`,
        [invoice.subscription]
      );

      if (result.rows.length > 0) {
        const { user_id, product_id, email, first_name, product_name } = result.rows[0];

        // Create payment record (if payments table exists)
        // For now, just log it
        console.log(`[Webhook] Payment successful for user ${user_id}, product ${product_id}`);

        // Send receipt email (optional - don't fail if email fails)
        try {
          const { sendPaymentReceiptEmail } = await import('../services/email.service.js');
          const amount = invoice.amount_paid / 100;
          const currency = invoice.currency.toUpperCase();

          await sendPaymentReceiptEmail(
            email,
            first_name,
            product_name,
            amount,
            currency
          );
          console.log('[Webhook] Payment receipt sent');

          // Store the sent email for tracking (non-blocking)
          try {
            const { storeSentEmail } = await import('../services/emailStorage.service.js');
            await storeSentEmail({
              userId: user_id,
              recipientEmail: email,
              emailType: 'payment_receipt',
              subject: `Payment received - ${product_name}`,
              htmlContent: `<div style="font-family: sans-serif;"><h1>Payment Received</h1><p>Hey ${first_name},</p><p>Thank you! We've received your payment for <strong>${product_name}</strong>.</p><p><strong>Amount paid:</strong> ${currency} ${amount.toFixed(2)}</p></div>`,
              textContent: `Payment Received\n\nHey ${first_name},\n\nThank you! We've received your payment for ${product_name}.\n\nAmount paid: ${currency} ${amount.toFixed(2)}`,
              triggeredBy: 'webhook',
              deliveryStatus: 'sent',
            });
          } catch (storageError) {
            // Non-blocking - just log if storage fails
            console.warn('[Webhook] Failed to store payment receipt email (non-critical):', storageError instanceof Error ? storageError.message : storageError);
          }
        } catch (emailError) {
          console.warn('[Webhook] Failed to send payment receipt (non-critical):', emailError instanceof Error ? emailError.message : emailError);
        }
      }
    }

    console.log('[Webhook] Invoice payment succeeded processed');
  } catch (error) {
    console.error('[Webhook] Error processing invoice payment succeeded:', error);
  }
}

async function handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
  console.log('[Webhook] Processing invoice.payment_failed');
  console.log('[Webhook] Invoice ID:', invoice.id);
  console.log('[Webhook] Amount due:', invoice.amount_due / 100, invoice.currency.toUpperCase());

  const db = getDatabase();

  try {
    // Update subscription status to past_due
    if (invoice.subscription) {
      await db.query(
        `UPDATE user_products
         SET status = 'past_due',
             updated_at = NOW()
         WHERE stripe_subscription_id = $1`,
        [invoice.subscription]
      );

      // Get user details for payment failure notification (optional - don't fail if email fails)
      try {
        const result = await db.query(
          `SELECT up.user_id, u.email, u.first_name, p.name as product_name
           FROM user_products up
           JOIN users u ON u.id = up.user_id
           JOIN products p ON p.id = up.product_id
           WHERE up.stripe_subscription_id = $1`,
          [invoice.subscription]
        );

        if (result.rows.length > 0) {
          const { user_id, email, first_name, product_name } = result.rows[0];
          const { sendPaymentFailedEmail } = await import('../services/email.service.js');
          const amount = invoice.amount_due / 100;
          const currency = invoice.currency.toUpperCase();

          await sendPaymentFailedEmail(
            email,
            product_name,
            `${currency} ${amount.toFixed(2)}`
          );
          console.log('[Webhook] Payment failure notification sent');

          // Store the sent email for tracking (non-blocking)
          try {
            const { storeSentEmail } = await import('../services/emailStorage.service.js');
            await storeSentEmail({
              userId: user_id,
              recipientEmail: email,
              emailType: 'payment_failed',
              subject: `Action needed - Payment issue for ${product_name}`,
              htmlContent: `<div style="font-family: sans-serif;"><h1>Payment Issue</h1><p>Hey ${first_name},</p><p>We had trouble processing your payment for <strong>${product_name}</strong>.</p><p><strong>Amount:</strong> ${currency} ${amount.toFixed(2)}</p></div>`,
              textContent: `Payment Issue\n\nHey ${first_name},\n\nWe had trouble processing your payment for ${product_name}.\n\nAmount: ${currency} ${amount.toFixed(2)}`,
              triggeredBy: 'webhook',
              deliveryStatus: 'sent',
            });
          } catch (storageError) {
            console.warn('[Webhook] Failed to store payment failed email (non-critical):', storageError instanceof Error ? storageError.message : storageError);
          }
        }
      } catch (emailError) {
        console.warn('[Webhook] Failed to send payment failure email (non-critical):', emailError instanceof Error ? emailError.message : emailError);
      }
    }

    console.log('[Webhook] Invoice payment failed processed');
  } catch (error) {
    console.error('[Webhook] Error processing invoice payment failed:', error);
  }
}

async function handleCheckoutSessionAsyncPaymentSucceeded(session: Stripe.Checkout.Session) {
  console.log('[Webhook] Processing checkout.session.async_payment_succeeded');
  console.log('[Webhook] Session ID:', session.id);
  console.log('[Webhook] Customer:', session.customer);
  console.log('[Webhook] Subscription:', session.subscription);

  // Async payment methods (ACH, bank transfers, etc.) complete after checkout
  // Treat this the same as checkout.session.completed
  await handleCheckoutSessionCompleted(session);
}

async function handleCheckoutSessionAsyncPaymentFailed(session: Stripe.Checkout.Session) {
  console.log('[Webhook] Processing checkout.session.async_payment_failed');
  console.log('[Webhook] Session ID:', session.id);

  const db = getDatabase();

  try {
    const userId = session.metadata?.userId || session.client_reference_id;
    const productId = session.metadata?.productId;

    if (!userId || !productId) {
      console.error('[Webhook] Missing userId or productId in session metadata');
      return;
    }

    // Check if user_product record was created (might have been created optimistically)
    const existingRecord = await db.query(
      `SELECT id FROM user_products WHERE user_id = $1 AND product_id = $2`,
      [userId, productId]
    );

    if (existingRecord.rows.length > 0) {
      // Mark subscription as failed
      await db.query(
        `UPDATE user_products
         SET status = 'payment_failed',
             updated_at = NOW()
         WHERE user_id = $1 AND product_id = $2`,
        [userId, productId]
      );
      console.log('[Webhook] Marked subscription as payment_failed');
    }

    // Send payment failure notification (optional)
    try {
      const userResult = await db.query(
        `SELECT email, first_name FROM users WHERE id = $1`,
        [userId]
      );

      if (userResult.rows.length > 0) {
        const user = userResult.rows[0];
        const productResult = await db.query(
          `SELECT name FROM products WHERE id = $1`,
          [productId]
        );

        if (productResult.rows.length > 0) {
          console.log(`[Webhook] Async payment failed for ${user.email}`);
          // TODO: Send async payment failed email
        }
      }
    } catch (emailError) {
      console.warn('[Webhook] Failed to send async payment failure email (non-critical):', emailError instanceof Error ? emailError.message : emailError);
    }

    console.log('[Webhook] Async payment failure processed');
  } catch (error) {
    console.error('[Webhook] Error processing async payment failure:', error);
  }
}

async function handleCheckoutSessionExpired(session: Stripe.Checkout.Session) {
  console.log('[Webhook] Processing checkout.session.expired');
  console.log('[Webhook] Session ID:', session.id);

  // Checkout session expired (customer didn't complete payment in time)
  // Usually happens after 24 hours
  // No action needed - just log it for analytics
  const userId = session.metadata?.userId || session.client_reference_id;
  const productId = session.metadata?.productId;

  if (userId && productId) {
    console.log(`[Webhook] Checkout expired for user ${userId}, product ${productId}`);
    // Could track this for conversion analytics
  }

  console.log('[Webhook] Checkout session expiration logged');
}

/**
 * Postmark webhook endpoint
 *
 * Receives email tracking events from Postmark (opens, clicks, bounces, etc.)
 * SECURITY:
 * - HTTP Basic Auth required (credentials in POSTMARK_WEBHOOK_USERNAME/PASSWORD env vars)
 * - Payload validated with Zod schema before processing
 * - Unknown RecordTypes are logged and acknowledged (200) but not processed
 * - Credentials are NEVER logged
 *
 * Configure in Postmark dashboard: https://user:pass@your-domain.com/webhooks/postmark
 */
webhooks.post('/postmark', requirePostmarkAuth, async (c) => {
  try {
    const rawPayload = await c.req.json();
    const db = getDatabase();

    // Validate required fields (RecordType, MessageID)
    // Unknown RecordTypes are accepted, logged, and acknowledged with 200
    const parseResult = PostmarkBasePayloadSchema.safeParse(rawPayload);
    if (!parseResult.success) {
      console.error('[Postmark Webhook] Invalid payload structure:', parseResult.error.issues);
      return c.json({ error: 'Invalid webhook payload' }, 400);
    }

    const payload: PostmarkBasePayload = parseResult.data;

    // Check for unknown RecordType early - log and acknowledge but don't process
    if (!isKnownRecordType(payload.RecordType)) {
      console.log(`[Postmark Webhook] Unknown RecordType '${payload.RecordType}' for ${payload.MessageID} - acknowledging without processing`);
      return c.json({ received: true }, 200);
    }

    // Extract fields from validated payload (RecordType is now known to be valid)
    const RecordType = payload.RecordType;
    const MessageID = payload.MessageID;
    const Recipient = payload.Recipient;
    const Subject = payload.Subject;
    const Tag = payload.Tag;
    const Metadata = payload.Metadata;
    const ReceivedAt = payload.ReceivedAt;

    // Event-specific fields (with type narrowing)
    const OriginalLink = 'OriginalLink' in payload ? payload.OriginalLink : undefined;
    const BounceID = 'BounceID' in payload ? payload.BounceID : undefined;
    const Type = 'Type' in payload ? payload.Type : undefined;
    const Description = 'Description' in payload ? payload.Description : undefined;

    console.log(`[Postmark Webhook] Received ${RecordType} event for ${MessageID}`);

    // Parse Tag to extract email category and type
    const tagParts = (Tag || '').split('|');
    const emailCategory = tagParts[0] || 'system';
    const emailType = tagParts[1] || 'unknown';

    // Extract user and workshop IDs from Metadata
    const userId = Metadata?.userId || null;
    const workshopId = Metadata?.workshopId || null;

    // Map Postmark RecordType to our event_type
    const eventTypeMap: Record<string, string> = {
      'Delivery': 'delivered',
      'Open': 'opened',
      'Click': 'clicked',
      'Bounce': 'bounced',
      'SpamComplaint': 'spam_complaint',
      'SubscriptionChange': 'subscription_change',
    };

    // RecordType is validated above, so eventType is always defined
    const eventType = eventTypeMap[RecordType]!;

    // Build event metadata based on event type
    const eventMetadata: Record<string, string | number | undefined> = {};
    if (RecordType === 'Click') {
      eventMetadata.clickedUrl = OriginalLink;
    } else if (RecordType === 'Bounce') {
      eventMetadata.bounceId = BounceID;
      eventMetadata.bounceType = Type;
      eventMetadata.description = Description;
    }

    // Store event in database
    await db.query(
      `INSERT INTO email_tracking_events (
        message_id, recipient_email, subject, event_type,
        email_category, email_type, user_id, workshop_id,
        event_timestamp, event_metadata, postmark_payload
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      ON CONFLICT (message_id, event_type, event_timestamp) DO NOTHING`,
      [
        MessageID,
        Recipient,
        Subject,
        eventType,
        emailCategory,
        emailType,
        userId,
        workshopId,
        ReceivedAt || new Date().toISOString(),
        JSON.stringify(eventMetadata),
        JSON.stringify(payload)
      ]
    );

    console.log(`[Postmark Webhook] Recorded ${eventType} event for ${MessageID}`);

    // Update sent_emails table with delivery status
    // This enables admins to see email delivery status in user diagnostics
    await updateDeliveryStatus(
      MessageID,
      eventType,
      RecordType === 'Bounce' ? (Type === 'HardBounce' ? 'hard' : 'soft') : undefined,
      RecordType === 'Bounce' ? Description : undefined
    );

    // Add to suppression list for hard bounces and spam complaints
    // This prevents future sends to problematic addresses
    if (RecordType === 'Bounce' && Type === 'HardBounce') {
      await addToSuppressionList(
        Recipient,
        'hard_bounce',
        Description,
        undefined, // sourceEmailId - we could look this up but not critical
        'postmark',
        BounceID
      );
      console.log(`[Postmark Webhook] Added ${Recipient} to suppression list: hard bounce`);
    } else if (RecordType === 'SpamComplaint') {
      await addToSuppressionList(
        Recipient,
        'spam_complaint',
        'User marked email as spam',
        undefined,
        'postmark',
        MessageID
      );
      console.log(`[Postmark Webhook] Added ${Recipient} to suppression list: spam complaint`);
    }

    return c.json({ received: true }, 200);
  } catch (error) {
    console.error('[Postmark Webhook] Error processing webhook:', error);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

export default webhooks;
