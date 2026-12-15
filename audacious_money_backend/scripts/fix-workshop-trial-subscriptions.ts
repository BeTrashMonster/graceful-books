/**
 * Fix Workshop Trial Subscriptions
 *
 * Finds workshop users who:
 * - Have a payment method on file
 * - Are in an expired (or active) trial
 * - Don't have an active Stripe subscription
 * - Haven't converted to paid yet
 *
 * And creates Stripe subscriptions for them so they can be charged.
 *
 * Usage: npx ts-node scripts/fix-workshop-trial-subscriptions.ts
 *    or: bun run scripts/fix-workshop-trial-subscriptions.ts
 *
 * Options:
 *   --dry-run    Show what would be done without making changes (default)
 *   --execute    Actually create the subscriptions
 */

import { Pool } from 'pg';
import Stripe from 'stripe';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { fileURLToPath } from 'url';

// ESM-compatible __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from backend .env
dotenv.config({ path: path.join(__dirname, '..', '.env') });

// Initialize database connection
const pool = new Pool({
  host: process.env.PGHOST,
  port: parseInt(process.env.PGPORT || '5432'),
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  ssl: {
    rejectUnauthorized: false
  }
});

// Initialize Stripe
const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
if (!stripeSecretKey) {
  console.error('ERROR: STRIPE_SECRET_KEY environment variable is required');
  process.exit(1);
}

const stripe = new Stripe(stripeSecretKey, {
  apiVersion: '2026-02-25.clover',
});

// Parse command line arguments
const args = process.argv.slice(2);
const isDryRun = !args.includes('--execute');

if (isDryRun) {
  console.log('='.repeat(60));
  console.log('DRY RUN MODE - No changes will be made');
  console.log('Run with --execute to actually create subscriptions');
  console.log('='.repeat(60));
  console.log('');
}

interface AffectedUser {
  userId: string;
  email: string;
  firstName: string;
  stripeCustomerId: string;
  enrollmentId: string;
  workshopId: string;
  workshopName: string;
  stripePriceId: string;
  trialExpiresAt: Date;
  trialExpired: boolean;
}

async function findAffectedUsers(): Promise<AffectedUser[]> {
  const client = await pool.connect();

  try {
    console.log('Finding affected workshop users...\n');

    // Find users who:
    // 1. Have a workshop enrollment
    // 2. Haven't converted to paid
    // 3. Have a Stripe customer ID
    // 4. Workshop has a stripe_price_id
    const result = await client.query(`
      SELECT
        u.id as user_id,
        u.email,
        u.first_name,
        u.stripe_customer_id,
        we.id as enrollment_id,
        we.workshop_id,
        w.workshop_name,
        w.stripe_price_id,
        we.trial_expires_at,
        we.trial_expires_at < NOW() as trial_expired
      FROM users u
      JOIN workshop_enrollments we ON we.user_id = u.id
      JOIN workshops w ON w.id = we.workshop_id
      WHERE we.converted_to_paid_at IS NULL
        AND we.status = 'active'
        AND u.stripe_customer_id IS NOT NULL
        AND w.stripe_price_id IS NOT NULL
      ORDER BY we.trial_expires_at ASC
    `);

    const users: AffectedUser[] = result.rows.map(row => ({
      userId: row.user_id,
      email: row.email,
      firstName: row.first_name,
      stripeCustomerId: row.stripe_customer_id,
      enrollmentId: row.enrollment_id,
      workshopId: row.workshop_id,
      workshopName: row.workshop_name,
      stripePriceId: row.stripe_price_id,
      trialExpiresAt: new Date(row.trial_expires_at),
      trialExpired: row.trial_expired,
    }));

    return users;
  } finally {
    client.release();
  }
}

async function checkUserHasPaymentMethod(customerId: string): Promise<boolean> {
  try {
    const paymentMethods = await stripe.paymentMethods.list({
      customer: customerId,
      type: 'card',
      limit: 1,
    });
    return paymentMethods.data.length > 0;
  } catch (error) {
    console.error(`  Error checking payment methods for ${customerId}:`, error);
    return false;
  }
}

async function checkUserHasActiveSubscription(customerId: string, priceId: string): Promise<boolean> {
  try {
    const subscriptions = await stripe.subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 10,
    });

    return subscriptions.data.some(sub => {
      const isActiveOrTrialing = sub.status === 'active' || sub.status === 'trialing';
      const hasSamePrice = sub.items.data.some(item => item.price.id === priceId);
      return isActiveOrTrialing && hasSamePrice;
    });
  } catch (error) {
    console.error(`  Error checking subscriptions for ${customerId}:`, error);
    return false;
  }
}

async function getDefaultPaymentMethod(customerId: string): Promise<string | null> {
  try {
    const customer = await stripe.customers.retrieve(customerId) as Stripe.Customer;

    if (customer.deleted) {
      return null;
    }

    // Check invoice_settings.default_payment_method first
    if (customer.invoice_settings?.default_payment_method) {
      const pmId = customer.invoice_settings.default_payment_method;
      return typeof pmId === 'string' ? pmId : pmId.id;
    }

    // Fall back to default_source
    if (customer.default_source) {
      const sourceId = customer.default_source;
      return typeof sourceId === 'string' ? sourceId : sourceId.id;
    }

    // Get the first available payment method
    const paymentMethods = await stripe.paymentMethods.list({
      customer: customerId,
      type: 'card',
      limit: 1,
    });

    if (paymentMethods.data.length > 0) {
      return paymentMethods.data[0].id;
    }

    return null;
  } catch (error) {
    console.error(`  Error getting payment method for ${customerId}:`, error);
    return null;
  }
}

async function createSubscriptionForUser(user: AffectedUser, paymentMethodId: string): Promise<string | null> {
  const client = await pool.connect();

  try {
    // For expired trials, start billing immediately (trial_end = 'now')
    // For active trials, sync to their trial expiration
    const trialEnd = user.trialExpired
      ? 'now' as const
      : Math.floor(user.trialExpiresAt.getTime() / 1000);

    console.log(`  Creating subscription (trial_end: ${user.trialExpired ? 'now (billing immediately)' : user.trialExpiresAt.toISOString()})...`);

    if (isDryRun) {
      console.log(`  [DRY RUN] Would create subscription with price ${user.stripePriceId}`);
      return 'dry-run-subscription-id';
    }

    // Create the subscription
    const subscription = await stripe.subscriptions.create({
      customer: user.stripeCustomerId,
      items: [{ price: user.stripePriceId }],
      trial_end: trialEnd,
      default_payment_method: paymentMethodId,
      metadata: {
        userId: user.userId,
        workshopId: user.workshopId,
        enrollmentId: user.enrollmentId,
        autoCreated: 'true',
        source: 'fix_script',
        fixedAt: new Date().toISOString(),
      },
    });

    console.log(`  Subscription created: ${subscription.id} (status: ${subscription.status})`);

    // Update user_products with the subscription ID
    await client.query(
      `UPDATE user_products
       SET stripe_subscription_id = $1,
           status = $2,
           updated_at = NOW()
       WHERE user_id = $3
         AND product_id = (SELECT id FROM products WHERE slug = 'cpu-cpg-calculator')`,
      [subscription.id, subscription.status, user.userId]
    );

    // If subscription is active (trial already ended), mark as converted
    if (subscription.status === 'active') {
      await client.query(
        `UPDATE workshop_enrollments
         SET converted_to_paid_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [user.enrollmentId]
      );
      console.log(`  Marked enrollment as converted to paid`);
    }

    return subscription.id;
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`  ERROR creating subscription: ${errorMessage}`);
    return null;
  } finally {
    client.release();
  }
}

async function main() {
  console.log('Fix Workshop Trial Subscriptions');
  console.log('================================\n');

  try {
    // Find all potentially affected users
    const allUsers = await findAffectedUsers();
    console.log(`Found ${allUsers.length} workshop users without conversion\n`);

    if (allUsers.length === 0) {
      console.log('No users need fixing!');
      return;
    }

    // Filter to users who actually have payment methods and no active subscription
    const usersToFix: Array<AffectedUser & { paymentMethodId: string }> = [];

    console.log('Checking each user for payment method and existing subscription...\n');

    for (const user of allUsers) {
      console.log(`Checking: ${user.email} (${user.firstName || 'No name'})`);
      console.log(`  Workshop: ${user.workshopName}`);
      console.log(`  Trial expires: ${user.trialExpiresAt.toISOString()} (${user.trialExpired ? 'EXPIRED' : 'active'})`);

      // Check if they have a payment method
      const hasPaymentMethod = await checkUserHasPaymentMethod(user.stripeCustomerId);
      if (!hasPaymentMethod) {
        console.log(`  SKIP: No payment method on file\n`);
        continue;
      }
      console.log(`  Has payment method on file`);

      // Check if they already have an active subscription
      const hasSubscription = await checkUserHasActiveSubscription(user.stripeCustomerId, user.stripePriceId);
      if (hasSubscription) {
        console.log(`  SKIP: Already has active/trialing subscription\n`);
        continue;
      }
      console.log(`  No active subscription found`);

      // Get the payment method ID
      const paymentMethodId = await getDefaultPaymentMethod(user.stripeCustomerId);
      if (!paymentMethodId) {
        console.log(`  SKIP: Could not get payment method ID\n`);
        continue;
      }

      console.log(`  NEEDS FIX: Will create subscription\n`);
      usersToFix.push({ ...user, paymentMethodId });
    }

    console.log('='.repeat(60));
    console.log(`\nSUMMARY: ${usersToFix.length} users need subscriptions created\n`);

    if (usersToFix.length === 0) {
      console.log('No users need fixing!');
      return;
    }

    // Show users to fix
    console.log('Users to fix:');
    usersToFix.forEach((user, i) => {
      console.log(`  ${i + 1}. ${user.email} - Trial ${user.trialExpired ? 'EXPIRED' : 'active until ' + user.trialExpiresAt.toISOString()}`);
    });
    console.log('');

    if (isDryRun) {
      console.log('='.repeat(60));
      console.log('DRY RUN COMPLETE - No changes were made');
      console.log('Run with --execute to create subscriptions for these users');
      console.log('='.repeat(60));
      return;
    }

    // Create subscriptions
    console.log('Creating subscriptions...\n');

    let successCount = 0;
    let failCount = 0;

    for (const user of usersToFix) {
      console.log(`Processing: ${user.email}`);
      const subscriptionId = await createSubscriptionForUser(user, user.paymentMethodId);

      if (subscriptionId) {
        successCount++;
      } else {
        failCount++;
      }
      console.log('');
    }

    console.log('='.repeat(60));
    console.log(`\nCOMPLETE!`);
    console.log(`  Subscriptions created: ${successCount}`);
    console.log(`  Failures: ${failCount}`);
    console.log('='.repeat(60));

  } catch (error) {
    console.error('Fatal error:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

// Run the script
main()
  .then(() => {
    console.log('\nScript completed');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\nScript failed:', error);
    process.exit(1);
  });
