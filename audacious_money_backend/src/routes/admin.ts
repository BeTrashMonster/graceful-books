/**
 * Admin routes
 *
 * Handles admin authentication and admin-only endpoints
 */

import { Hono } from 'hono';
import type { HonoEnv } from '../types/hono.js';
import { validate } from '../utils/validation.js';
import { loginSchema } from '../utils/validation.js';
import { timingSafeVerify } from '../utils/password.js';
import { generateAdminToken } from '../utils/jwt.js';
import { requireAdmin } from '../middleware/auth.js';
import {
  success,
  badRequest,
  unauthorized,
  notFound,
  ErrorCodes,
  ErrorMessages,
} from '../utils/responses.js';
import { hashPassword } from '../utils/password.js';
import { z } from 'zod';
import { sendAdminBroadcastEmail, BROADCAST_TEMPLATES, type BroadcastTemplateId } from '../services/email.service.js';
import { processUserDeletion, checkEmailHashMatch, getDeletionStats } from '../services/anonymization.service.js';
import {
  getUserDetails,
  getUserEmailHistory,
  addUserSuppression,
  removeUserSuppression,
  cancelScheduledEmail,
  computeStatusBadge,
  exportUserData,
  getDeletionPreview,
  prepareUserDeletion,
  getUserNotes,
  createUserNote,
  updateUserNote,
  deleteUserNote,
  getUserTags,
  addUserTag,
  removeUserTag,
  getAllTags,
  freezeUserAccount,
  unfreezeUserAccount,
  setNeedsAttention,
  getFilterOptions,
  pauseSubscription,
  resumeSubscription,
  cancelSubscription,
  extendTrial,
  grantProductAccess,
  revokeProductAccess,
  getUserSubscriptions,
} from '../services/adminDiagnostics.service.js';
import {
  getUserActivityHistory,
  getRecentActivitySummary,
  getActivityStats,
  type ActivityType,
} from '../services/activityLog.service.js';
import {
  createLifetimeCode,
  getLifetimeCodes,
  getLifetimeCodeDetails,
  updateLifetimeCode,
  deactivateLifetimeCode,
} from '../services/lifetimeCodes.service.js';

const admin = new Hono<HonoEnv>();

/**
 * POST /admin/login
 *
 * Admin login endpoint
 */
admin.post('/login', validate(loginSchema), async (c) => {
  const { email, password } = c.get('validatedData') as {
    email: string;
    password: string;
  };
  const db = c.get('db');

  try {
    // Look up admin user
    const result = await db.query(
      `SELECT id, email, password_hash, first_name, last_name, role, active
       FROM admin_users
       WHERE email = $1`,
      [email]
    );

    // User not found or inactive
    if (result.rowCount === 0) {
      return unauthorized(c, ErrorCodes.INVALID_CREDENTIALS, ErrorMessages.INVALID_CREDENTIALS);
    }

    const adminUser = result.rows[0];

    // Check if account is active
    if (!adminUser.active) {
      return unauthorized(c, ErrorCodes.ACCOUNT_INACTIVE, 'Your account has been deactivated');
    }

    // Verify password using timing-safe comparison
    const isValidPassword = await timingSafeVerify(password, adminUser.password_hash);

    if (!isValidPassword) {
      return unauthorized(c, ErrorCodes.INVALID_CREDENTIALS, ErrorMessages.INVALID_CREDENTIALS);
    }

    // Generate admin JWT token with all permissions for super_admin
    const permissions = adminUser.role === 'super_admin' ? ['*'] : [];
    const token = await generateAdminToken(
      adminUser.id,
      adminUser.email,
      adminUser.role,
      permissions
    );

    // Update last login timestamp
    await db.query('UPDATE admin_users SET last_login_at = NOW() WHERE id = $1', [
      adminUser.id,
    ]);

    return success(c, {
      token,
      admin: {
        id: adminUser.id,
        email: adminUser.email,
        firstName: adminUser.first_name,
        lastName: adminUser.last_name,
        role: adminUser.role,
      },
    });
  } catch (error) {
    console.error('[Admin] Login error:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'An unexpected error occurred');
  }
});

/**
 * GET /admin/users
 *
 * List all users (admin only)
 * Supports filtering by: search, product, workshop, status, isBeta, needsAttention, emailSuppressed, includeDeleted
 *
 * Note: Deleted users are hidden by default. Use includeDeleted=true or status=deleted to view them.
 * Deleted users can be searched by their GracefulExit ID.
 */
admin.get('/users', requireAdmin, async (c) => {
  const db = c.get('db');

  // Parse query parameters
  const search = c.req.query('search')?.toLowerCase();
  const product = c.req.query('product');
  const workshop = c.req.query('workshop');
  const status = c.req.query('status');
  const isBeta = c.req.query('isBeta');
  const needsAttention = c.req.query('needsAttention');
  const emailSuppressed = c.req.query('emailSuppressed');
  const tag = c.req.query('tag');
  const includeDeleted = c.req.query('includeDeleted') === 'true';
  const page = parseInt(c.req.query('page') || '1');
  const pageSize = Math.min(parseInt(c.req.query('pageSize') || '50'), 100);
  const offset = (page - 1) * pageSize;

  try {
    // Build dynamic WHERE clause
    const conditions: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    // Filter out deleted users by default (unless includeDeleted=true or filtering by status=deleted)
    const wantsDeletedOnly = status?.toLowerCase() === 'deleted';
    if (!includeDeleted && !wantsDeletedOnly) {
      conditions.push(`u.account_status != 'deleted'`);
    }

    // If filtering by deleted status specifically, only show deleted users
    if (wantsDeletedOnly) {
      conditions.push(`u.account_status = 'deleted'`);
    }

    // Search filter (email, name, support key, graceful_exit_id)
    if (search) {
      conditions.push(`(
        LOWER(COALESCE(u.email, '')) LIKE $${paramIndex}
        OR LOWER(COALESCE(u.first_name || ' ' || u.last_name, '')) LIKE $${paramIndex}
        OR LOWER(u.support_key) LIKE $${paramIndex}
        OR LOWER(COALESCE(u.graceful_exit_id, '')) LIKE $${paramIndex}
      )`);
      params.push(`%${search}%`);
      paramIndex++;
    }

    // Product filter
    if (product) {
      conditions.push(`EXISTS (
        SELECT 1 FROM user_products up
        JOIN products p ON up.product_id = p.id
        WHERE up.user_id = u.id AND p.slug = $${paramIndex}
      )`);
      params.push(product);
      paramIndex++;
    }

    // Workshop filter
    if (workshop === 'any') {
      conditions.push(`u.current_workshop_enrollment_id IS NOT NULL`);
    } else if (workshop) {
      conditions.push(`EXISTS (
        SELECT 1 FROM workshop_enrollments we
        WHERE we.user_id = u.id AND we.workshop_id = $${paramIndex}
      )`);
      params.push(workshop);
      paramIndex++;
    }

    // Beta filter
    if (isBeta === 'true') {
      conditions.push(`u.is_beta = true`);
    }

    // Email suppressed filter
    if (emailSuppressed === 'true') {
      conditions.push(`EXISTS (
        SELECT 1 FROM email_suppressions es
        WHERE es.user_id = u.id AND es.reactivated_at IS NULL
      )`);
    }

    // Tag filter
    if (tag) {
      const normalizedTag = tag.toLowerCase().trim().replace(/\s+/g, '-');
      conditions.push(`EXISTS (
        SELECT 1 FROM user_tags ut
        WHERE ut.user_id = u.id AND ut.tag = $${paramIndex}
      )`);
      params.push(normalizedTag);
      paramIndex++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Get total count
    const countResult = await db.query(
      `SELECT COUNT(*) FROM users u ${whereClause}`,
      params
    );
    const total = parseInt(countResult.rows[0].count);

    // Main query with all needed data for badge computation
    const result = await db.query(
      `SELECT
        u.id,
        u.email,
        u.first_name,
        u.last_name,
        u.company_name,
        u.support_key,
        u.account_status,
        u.email_verified,
        u.created_at,
        u.last_login_at,
        u.is_beta,
        u.current_workshop_enrollment_id,
        -- Deletion info (for deleted users)
        u.deleted_at,
        u.graceful_exit_id,
        u.deletion_requested_by,
        -- Get primary product info
        (SELECT p.slug FROM user_products up JOIN products p ON up.product_id = p.id WHERE up.user_id = u.id ORDER BY up.activated_at DESC LIMIT 1) as product_slug,
        (SELECT p.name FROM user_products up JOIN products p ON up.product_id = p.id WHERE up.user_id = u.id ORDER BY up.activated_at DESC LIMIT 1) as product_name,
        -- Get all product statuses as JSON array for badge computation
        COALESCE(
          (SELECT json_agg(json_build_object(
            'status', up.status,
            'trialEndsAt', up.trial_ends_at,
            'gracePeriodEndsAt', up.grace_period_ends_at,
            'pausedAt', up.paused_at
          ))
          FROM user_products up WHERE up.user_id = u.id),
          '[]'::json
        ) as products_json,
        -- Workshop info
        we.trial_expires_at as workshop_trial_expires_at,
        we.converted_to_paid_at as workshop_converted_to_paid_at,
        w.cohort_name as workshop_cohort_name,
        -- Email suppression check
        (SELECT COUNT(*) > 0 FROM email_suppressions es WHERE es.user_id = u.id AND es.reactivated_at IS NULL) as is_email_suppressed,
        -- User tags
        COALESCE(
          (SELECT array_agg(ut.tag ORDER BY ut.tag) FROM user_tags ut WHERE ut.user_id = u.id),
          '{}'::text[]
        ) as tags
       FROM users u
       LEFT JOIN workshop_enrollments we ON we.id = u.current_workshop_enrollment_id
       LEFT JOIN workshops w ON w.id = we.workshop_id
       ${whereClause}
       ORDER BY u.created_at DESC
       LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, pageSize, offset]
    );

    // Process results and compute badges
    const users = result.rows.map((row) => {
      // Parse products JSON
      const products = Array.isArray(row.products_json) ? row.products_json : [];

      // Compute status badge
      const statusBadge = computeStatusBadge({
        isBeta: row.is_beta || false,
        accountStatus: row.account_status,
        products: products.map((p: { status?: string; trialEndsAt?: string; gracePeriodEndsAt?: string; pausedAt?: string }) => ({
          status: p.status,
          trialEndsAt: p.trialEndsAt,
          gracePeriodEndsAt: p.gracePeriodEndsAt,
          pausedAt: p.pausedAt,
        })),
        workshopTrialExpiresAt: row.workshop_trial_expires_at,
        workshopConvertedToPaidAt: row.workshop_converted_to_paid_at,
      });

      // Determine if needs attention
      const needsAttentionFlag = statusBadge.variant === 'error' || statusBadge.variant === 'warning';

      // Build workshop badge if applicable
      let workshopBadge = null;
      if (row.workshop_cohort_name) {
        const cohortName = row.workshop_cohort_name;
        const monthMatch = cohortName.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/i);
        workshopBadge = {
          cohortName,
          shortName: monthMatch ? `${monthMatch[1].substring(0, 3)} ${monthMatch[2]}` : cohortName.substring(0, 10),
        };
      }

      // For deleted users, use GracefulExit ID as display name
      const isDeleted = row.account_status === 'deleted';
      const displayName = isDeleted
        ? row.graceful_exit_id || 'Unknown'
        : `${row.first_name || ''} ${row.last_name || ''}`.trim() || null;

      return {
        id: row.id,
        email: isDeleted ? null : row.email,
        firstName: isDeleted ? null : row.first_name,
        lastName: isDeleted ? null : row.last_name,
        companyName: isDeleted ? null : row.company_name,
        supportKey: row.support_key,
        productSlug: row.product_slug || '',
        productName: row.product_name || '',
        statusBadge,
        workshopBadge,
        isBeta: row.is_beta || false,
        needsAttention: needsAttentionFlag,
        isEmailSuppressed: row.is_email_suppressed || false,
        tags: row.tags || [],
        // Keep legacy fields for backwards compatibility
        accountStatus: row.account_status,
        emailVerified: row.email_verified,
        createdAt: row.created_at,
        lastLoginAt: row.last_login_at,
        // Deletion info (only present for deleted users)
        ...(isDeleted && {
          isDeleted: true,
          gracefulExitId: row.graceful_exit_id,
          deletedAt: row.deleted_at,
          deletionRequestedBy: row.deletion_requested_by,
          displayName,
        }),
      };
    });

    // Apply needsAttention filter after badge computation
    let filteredUsers = users;
    if (needsAttention === 'true') {
      filteredUsers = users.filter(u => u.needsAttention);
    }

    // Apply status filter after badge computation
    if (status) {
      filteredUsers = filteredUsers.filter(u =>
        u.statusBadge.label.toLowerCase().includes(status.toLowerCase())
      );
    }

    return success(c, {
      users: filteredUsers,
      pagination: {
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      },
    });
  } catch (error) {
    console.error('[Admin] Error fetching users:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch users');
  }
});

/**
 * PATCH /admin/me/password
 *
 * Change admin password
 */
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number')
    .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character'),
});

admin.patch('/me/password', requireAdmin, validate(changePasswordSchema), async (c) => {
  const adminId = c.get('adminId');
  const { currentPassword, newPassword } = c.get('validatedData') as {
    currentPassword: string;
    newPassword: string;
  };
  const db = c.get('db');

  try {
    // Get current password hash
    const result = await db.query(
      'SELECT password_hash FROM admin_users WHERE id = $1',
      [adminId]
    );

    if (result.rowCount === 0) {
      return unauthorized(c, ErrorCodes.INVALID_CREDENTIALS, 'Admin user not found');
    }

    const { password_hash } = result.rows[0];

    // Verify current password
    const isValidPassword = await timingSafeVerify(currentPassword, password_hash);

    if (!isValidPassword) {
      return unauthorized(c, ErrorCodes.INVALID_CREDENTIALS, 'Current password is incorrect');
    }

    // Hash new password
    const newPasswordHash = await hashPassword(newPassword);

    // Update password
    await db.query(
      'UPDATE admin_users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
      [newPasswordHash, adminId]
    );

    return success(c, { message: 'Password updated successfully' });
  } catch (error) {
    console.error('[Admin] Error changing password:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to change password');
  }
});

/**
 * GET /admin/users/:userId/deletion-preview
 *
 * Get preview of what will be deleted (for confirmation modal)
 */
admin.get('/users/:userId/deletion-preview', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  try {
    const preview = await getDeletionPreview(db, userId);

    if (!preview) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'User not found');
    }

    return success(c, preview);
  } catch (error) {
    console.error('[Admin] Error getting deletion preview:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to get deletion preview');
  }
});

/**
 * DELETE /admin/users/:userId
 *
 * Delete a user (admin only) via soft delete with anonymization
 * Requires confirmation (type user's email) and reason for audit trail
 *
 * Uses the centralized AnonymizationService which:
 * - Cancels Stripe subscriptions
 * - Nulls PII fields (email, name, etc.)
 * - Sets account_status to 'deleted'
 * - Creates GracefulExit ID for anonymous reference
 * - Preserves accounting records (payments, charity selections, etc.)
 * - Creates compliance audit log entry
 */
admin.delete('/users/:userId', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    // Parse request body for confirmation and reason
    let confirmEmail: string | undefined;
    let reason: string | undefined;

    try {
      const body = await c.req.json();
      confirmEmail = body.confirmEmail;
      reason = body.reason;
    } catch {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Request body required with confirmEmail and reason');
    }

    // Validate reason
    if (!reason || typeof reason !== 'string' || reason.trim().length < 5) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Reason is required (minimum 5 characters)');
    }

    // Check if user exists and get current status
    const userResult = await db.query(
      'SELECT id, email, account_status, graceful_exit_id FROM users WHERE id = $1',
      [userId]
    );

    if (userResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'User not found');
    }

    const user = userResult.rows[0];

    // Check if already deleted (idempotent)
    if (user.account_status === 'deleted') {
      return success(c, {
        success: true,
        message: 'User already deleted',
        gracefulExitId: user.graceful_exit_id,
      });
    }

    // Validate email confirmation
    if (!confirmEmail || confirmEmail.toLowerCase() !== user.email.toLowerCase()) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Email confirmation does not match. Please type the user\'s email exactly.');
    }

    console.log(`[Admin] Starting user deletion for ${user.email} by admin ${adminId}`);
    console.log(`[Admin] Reason: ${reason}`);

    // Prepare deletion: cancel scheduled emails, remove suppressions, create snapshot
    // This is still useful for capturing state before deletion
    const preparation = await prepareUserDeletion(db, userId, adminId, reason);
    console.log(`[Admin] Preparation complete: ${preparation.scheduledEmailsCancelled} scheduled emails cancelled, ${preparation.suppressionsRemoved} suppressions removed`);

    // Get IP address for audit
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      undefined;

    // Process deletion via centralized anonymization service
    // This handles: Stripe cancellation, PII removal, audit logging, email notification
    const result = await processUserDeletion(db, userId, {
      requestedBy: 'admin',
      adminId,
      reason: reason.trim(),
      ipAddress,
    });

    if (result.status === 'blocked') {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, result.message || 'Deletion blocked');
    }

    console.log(`[Admin] ✅ User ${user.email} deleted successfully -> ${result.gracefulExitId}`);

    return success(c, {
      success: true,
      message: 'User deleted successfully (soft delete with anonymization)',
      gracefulExitId: result.gracefulExitId,
      deletedData: {
        userId,
        originalEmail: user.email, // Safe to return in admin response
        scheduledEmailsCancelled: preparation.scheduledEmailsCancelled,
        suppressionsRemoved: preparation.suppressionsRemoved,
      },
    });
  } catch (error) {
    console.error('[Admin] Error deleting user:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to delete user');
  }
});

/**
 * GET /admin/users/:userId/export
 *
 * Export all user data (GDPR "right to access")
 */
admin.get('/users/:userId/export', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    const exportData = await exportUserData(db, userId, adminId);

    if (!exportData) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'User not found');
    }

    // Log the export action
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address)
       VALUES ('user_data_exported', 'user', $1, $2, $3)`,
      [userId, adminId, ipAddress]
    );

    return success(c, exportData);
  } catch (error) {
    console.error('[Admin] Error exporting user data:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to export user data');
  }
});

/**
 * GET /admin/users/:userId/products
 *
 * Get all products for a user (admin only)
 */
admin.get('/users/:userId/products', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  try {
    // Check if user exists
    const userResult = await db.query('SELECT id FROM users WHERE id = $1', [userId]);

    if (userResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'User not found');
    }

    // Get user's products
    const result = await db.query(
      `SELECT up.id, up.product_id, up.status, up.activated_at, up.expires_at,
              up.stripe_subscription_id, up.stripe_customer_id,
              up.current_period_start, up.current_period_end,
              p.name, p.slug, p.description, p.price_monthly
       FROM user_products up
       JOIN products p ON up.product_id = p.id
       WHERE up.user_id = $1
       ORDER BY up.activated_at DESC`,
      [userId]
    );

    return success(c, {
      products: result.rows.map((row) => ({
        id: row.id,
        productId: row.product_id,
        name: row.name,
        slug: row.slug,
        description: row.description,
        priceMonthly: row.price_monthly,
        status: row.status,
        activatedAt: row.activated_at,
        expiresAt: row.expires_at,
        stripeSubscriptionId: row.stripe_subscription_id,
        stripeCustomerId: row.stripe_customer_id,
        currentPeriodStart: row.current_period_start,
        currentPeriodEnd: row.current_period_end,
      })),
    });
  } catch (error) {
    console.error('[Admin] Error fetching user products:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch user products');
  }
});

/**
 * POST /admin/users/:userId/products
 *
 * Add a product to a user (admin only)
 */
const addProductSchema = z.object({
  productId: z.string().uuid('Invalid product ID'),
  status: z.enum(['trial', 'active', 'paused', 'cancelled', 'expired']).default('active'),
});

admin.post('/users/:userId/products', requireAdmin, validate(addProductSchema), async (c) => {
  const userId = c.req.param('userId')!;
  const { productId, status } = c.get('validatedData') as {
    productId: string;
    status: string;
  };
  const db = c.get('db');

  try {
    // Check if user exists
    const userResult = await db.query('SELECT id, email FROM users WHERE id = $1', [userId]);

    if (userResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'User not found');
    }

    // Check if product exists
    const productResult = await db.query(
      'SELECT id, name, slug FROM products WHERE id = $1',
      [productId]
    );

    if (productResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Product not found');
    }

    const product = productResult.rows[0];

    // Check if user already has this product
    const existingResult = await db.query(
      'SELECT id FROM user_products WHERE user_id = $1 AND product_id = $2',
      [userId, productId]
    );

    if ((existingResult.rowCount ?? 0) > 0) {
      return badRequest(
        c,
        ErrorCodes.VALIDATION_ERROR,
        'User already has this product assigned'
      );
    }

    // Add product to user
    const insertResult = await db.query(
      `INSERT INTO user_products (user_id, product_id, status, activated_at)
       VALUES ($1, $2, $3, NOW())
       RETURNING id, user_id, product_id, status, activated_at`,
      [userId, productId, status]
    );

    const userProduct = insertResult.rows[0];

    // Log the action
    const adminId = c.get('adminId');
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
       VALUES ('product_assigned', 'user', $1, $2, $3, $4)`,
      [
        userId,
        adminId,
        ipAddress,
        JSON.stringify({ productId, productName: product.name, status }),
      ]
    );

    return success(c, {
      message: 'Product assigned successfully',
      userProduct: {
        id: userProduct.id,
        userId: userProduct.user_id,
        productId: userProduct.product_id,
        status: userProduct.status,
        activatedAt: userProduct.activated_at,
      },
    });
  } catch (error) {
    console.error('[Admin] Error adding product to user:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to add product to user');
  }
});

/**
 * DELETE /admin/users/:userId/products/:productId
 *
 * Remove a product from a user (admin only)
 */
admin.delete('/users/:userId/products/:productId', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const productId = c.req.param('productId')!;
  const db = c.get('db');

  try {
    // Check if user product assignment exists
    const result = await db.query(
      `SELECT up.id, p.name, p.slug
       FROM user_products up
       JOIN products p ON up.product_id = p.id
       WHERE up.user_id = $1 AND up.product_id = $2`,
      [userId, productId]
    );

    if (result.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'User product assignment not found');
    }

    const product = result.rows[0];

    // Delete the user product assignment
    await db.query('DELETE FROM user_products WHERE user_id = $1 AND product_id = $2', [
      userId,
      productId,
    ]);

    // Log the action
    const adminId = c.get('adminId');
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, old_values)
       VALUES ('product_removed', 'user', $1, $2, $3, $4)`,
      [userId, adminId, ipAddress, JSON.stringify({ productId, productName: product.name })]
    );

    return success(c, { message: 'Product removed successfully' });
  } catch (error) {
    console.error('[Admin] Error removing product from user:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to remove product from user');
  }
});

/**
 * GET /admin/cpg-launch-signups
 *
 * Get all CPG Product Costing Tool launch signups (admin only)
 */
admin.get('/cpg-launch-signups', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    const result = await db.query(
      `SELECT
        id,
        email,
        first_name,
        last_name,
        business_name,
        created_at,
        notified_at,
        converted_to_user_id,
        unsubscribed_at
       FROM cpg_launch_signups
       ORDER BY created_at DESC`
    );

    return success(c, { signups: result.rows });
  } catch (error) {
    console.error('[Admin] Error fetching CPG launch signups:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch launch signups');
  }
});

/**
 * GET /admin/home-email-signups
 *
 * Get all home page email waitlist signups (admin only)
 */
admin.get('/home-email-signups', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    const result = await db.query(
      `SELECT
        id,
        email,
        first_name,
        last_name,
        created_at,
        unsubscribed_at
       FROM home_email_signups
       ORDER BY created_at DESC`
    );

    return success(c, { signups: result.rows });
  } catch (error) {
    console.error('[Admin] Error fetching home email signups:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch home email signups');
  }
});

/**
 * GET /admin/bookkeeping-signups
 *
 * Get all bookkeeping suite waitlist signups (admin only)
 */
admin.get('/bookkeeping-signups', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    const result = await db.query(
      `SELECT
        id,
        email,
        first_name,
        last_name,
        created_at,
        unsubscribed_at
       FROM bookkeeping_signups
       ORDER BY created_at DESC`
    );

    return success(c, { signups: result.rows });
  } catch (error) {
    console.error('[Admin] Error fetching bookkeeping signups:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch bookkeeping signups');
  }
});

/**
 * PATCH /admin/signups/:tag/:id/unsubscribe
 *
 * Toggle unsubscribe status for a signup (admin only)
 */
admin.patch('/signups/:tag/:id/unsubscribe', requireAdmin, async (c) => {
  const db = c.get('db');
  const tag = c.req.param('tag')!;
  const id = c.req.param('id')!;

  if (!['cpg', 'home', 'bookkeeping'].includes(tag)) {
    return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Invalid tag');
  }

  const tableName = tag === 'cpg' ? 'cpg_launch_signups' : tag === 'home' ? 'home_email_signups' : 'bookkeeping_signups';

  try {
    // Check current status
    const current = await db.query(
      `SELECT id, unsubscribed_at FROM ${tableName} WHERE id = $1`,
      [id]
    );

    if (current.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Signup not found');
    }

    const isCurrentlyUnsubscribed = current.rows[0].unsubscribed_at !== null;

    // Toggle status
    if (isCurrentlyUnsubscribed) {
      // Resubscribe
      await db.query(
        `UPDATE ${tableName} SET unsubscribed_at = NULL WHERE id = $1`,
        [id]
      );
    } else {
      // Unsubscribe
      await db.query(
        `UPDATE ${tableName} SET unsubscribed_at = NOW() WHERE id = $1`,
        [id]
      );
    }

    return success(c, { message: isCurrentlyUnsubscribed ? 'Resubscribed successfully' : 'Unsubscribed successfully' });
  } catch (error) {
    console.error('[Admin] Error toggling unsubscribe:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update subscription status');
  }
});

/**
 * DELETE /admin/signups/:tag/:id
 *
 * Delete a signup permanently (admin only)
 */
admin.delete('/signups/:tag/:id', requireAdmin, async (c) => {
  const db = c.get('db');
  const tag = c.req.param('tag')!;
  const id = c.req.param('id')!;

  if (!['cpg', 'home', 'bookkeeping'].includes(tag)) {
    return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Invalid tag');
  }

  const tableName = tag === 'cpg' ? 'cpg_launch_signups' : tag === 'home' ? 'home_email_signups' : 'bookkeeping_signups';

  try {
    const result = await db.query(
      `DELETE FROM ${tableName} WHERE id = $1 RETURNING id`,
      [id]
    );

    if (result.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Signup not found');
    }

    return success(c, { message: 'Signup deleted successfully' });
  } catch (error) {
    console.error('[Admin] Error deleting signup:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to delete signup');
  }
});

/**
 * PATCH /admin/signups/:tag/:id
 *
 * Update signup details (admin only)
 */
admin.patch('/signups/:tag/:id', requireAdmin, async (c) => {
  const db = c.get('db');
  const tag = c.req.param('tag')!;
  const id = c.req.param('id')!;

  if (!['cpg', 'home', 'bookkeeping'].includes(tag)) {
    return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Invalid tag');
  }

  const tableName = tag === 'cpg' ? 'cpg_launch_signups' : tag === 'home' ? 'home_email_signups' : 'bookkeeping_signups';

  try {
    const body = await c.req.json();
    const { firstName, lastName, businessName } = body;

    let query: string;
    let params: unknown[];

    if (tag === 'cpg') {
      query = `UPDATE ${tableName} SET first_name = $1, last_name = $2, business_name = $3 WHERE id = $4 RETURNING id`;
      params = [firstName, lastName, businessName || null, id];
    } else {
      query = `UPDATE ${tableName} SET first_name = $1, last_name = $2 WHERE id = $3 RETURNING id`;
      params = [firstName, lastName, id];
    }

    const result = await db.query(query, params);

    if (result.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Signup not found');
    }

    return success(c, { message: 'Signup updated successfully' });
  } catch (error) {
    console.error('[Admin] Error updating signup:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update signup');
  }
});

/**
 * GET /admin/all-signups
 *
 * Get ALL email signups from all lists with tag filtering (admin only)
 *
 * Query params:
 * - tag: Filter by specific tag (cpg, home, bookkeeping)
 */
admin.get('/all-signups', requireAdmin, async (c) => {
  const db = c.get('db');
  const tagFilter = c.req.query('tag');

  try {
    let query = `
      SELECT
        id,
        email,
        first_name,
        last_name,
        business_name,
        'cpg' as tag,
        created_at,
        unsubscribed_at,
        notified_at,
        converted_to_user_id
      FROM cpg_launch_signups

      UNION ALL

      SELECT
        id,
        email,
        first_name,
        last_name,
        NULL as business_name,
        'home' as tag,
        created_at,
        unsubscribed_at,
        NULL as notified_at,
        NULL as converted_to_user_id
      FROM home_email_signups

      UNION ALL

      SELECT
        id,
        email,
        first_name,
        last_name,
        NULL as business_name,
        'bookkeeping' as tag,
        created_at,
        unsubscribed_at,
        NULL as notified_at,
        NULL as converted_to_user_id
      FROM bookkeeping_signups
    `;

    // Add WHERE clause for tag filtering
    if (tagFilter && ['cpg', 'home', 'bookkeeping'].includes(tagFilter)) {
      query = `SELECT * FROM (${query}) AS all_signups WHERE tag = $1 ORDER BY created_at DESC`;
      const result = await db.query(query, [tagFilter]);
      console.log('[Admin] All signups (filtered):', { tag: tagFilter, count: result.rowCount, rows: result.rows });
      return success(c, { signups: result.rows });
    } else {
      query += ' ORDER BY created_at DESC';
      const result = await db.query(query);
      console.log('[Admin] All signups (unfiltered):', { count: result.rowCount, rows: result.rows });
      return success(c, { signups: result.rows });
    }
  } catch (error) {
    console.error('[Admin] Error fetching all signups:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error('[Admin] Detailed error:', errorMessage);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, `Failed to fetch signups: ${errorMessage}`);
  }
});

/**
 * GET /admin/charities
 *
 * List all charities with analytics (admin only)
 */
admin.get('/charities', requireAdmin, async (c) => {
  const db = c.get('db');
  const status = c.req.query('status'); // Filter by status

  try {
    let query = `
      SELECT * FROM charity_analytics
    `;

    const params: unknown[] = [];

    if (status && ['PENDING', 'VERIFIED', 'REJECTED', 'INACTIVE'].includes(status)) {
      query += ` WHERE status = $1`;
      params.push(status);
    }

    query += ` ORDER BY name ASC`;

    const result = await db.query(query, params);

    return success(c, {
      charities: result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        ein: row.ein,
        shortDescription: row.short_description,
        longDescription: row.long_description,
        website: row.website,
        category: row.category,
        logo: row.logo,
        paymentAddress: row.payment_address,
        status: row.status,
        active: row.active,
        displayOrder: row.display_order,
        verificationNotes: row.verification_notes,
        rejectionReason: row.rejection_reason,
        createdBy: row.created_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        currentMonthPayments: parseInt(row.current_month_payments),
        currentMonthTotal: parseFloat(row.current_month_total),
        currentMonthContributors: parseInt(row.current_month_contributors),
        lifetimePayments: parseInt(row.lifetime_payments),
        lifetimeTotal: parseFloat(row.lifetime_total),
        lifetimeContributors: parseInt(row.lifetime_contributors),
        activeUserSelections: parseInt(row.active_user_selections),
        totalHistoricalSelections: parseInt(row.total_historical_selections),
        pendingDistributionAmount: parseFloat(row.pending_distribution_amount),
        lastDistributionDate: row.last_distribution_date,
      })),
    });
  } catch (error) {
    console.error('[Admin] Error fetching charity analytics:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch charity analytics');
  }
});

/**
 * GET /admin/charities/:id
 *
 * Get specific charity details (admin only)
 */
admin.get('/charities/:id', requireAdmin, async (c) => {
  const id = c.req.param('id')!;
  const db = c.get('db');

  try {
    const result = await db.query(
      `SELECT * FROM charities WHERE id = $1`,
      [id]
    );

    if (result.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Charity not found');
    }

    const row = result.rows[0];

    return success(c, {
      charity: {
        id: row.id,
        name: row.name,
        ein: row.ein,
        shortDescription: row.short_description,
        longDescription: row.long_description,
        website: row.website,
        category: row.category,
        logo: row.logo,
        paymentAddress: row.payment_address, // Encrypted
        status: row.status,
        active: row.active,
        displayOrder: row.display_order,
        verificationNotes: row.verification_notes,
        rejectionReason: row.rejection_reason,
        createdBy: row.created_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        brandColorBackground: row.brandColorBackground,
        brandColorTitle: row.brandColorTitle,
        brandColorDescription: row.brandColorDescription,
      },
    });
  } catch (error) {
    console.error('[Admin] Error fetching charity:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch charity');
  }
});

/**
 * POST /admin/charities
 *
 * Create a new charity (admin only)
 */
// Helper to transform empty strings to undefined for optional fields
const emptyStringToUndefined = (val: string | undefined) => (val === '' ? undefined : val);

// Hex color regex that allows empty strings (which become undefined via transform)
const optionalHexColor = z.string()
  .optional()
  .transform(emptyStringToUndefined)
  .refine((val) => val === undefined || /^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/.test(val), {
    message: 'Invalid hex color format (use #RGB or #RRGGBB)',
  });

const createCharitySchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  ein: z.string().regex(/^\d{2}-\d{7}$/, 'EIN must be in format XX-XXXXXXX'),
  shortDescription: z.string().max(500).optional().transform(emptyStringToUndefined),
  longDescription: z.string().optional().transform(emptyStringToUndefined),
  website: z.string().url('Invalid website URL').max(500),
  category: z.enum([
    'EDUCATION',
    'ENVIRONMENT',
    'HEALTH',
    'POVERTY',
    'ANIMAL_WELFARE',
    'HUMAN_RIGHTS',
    'DISASTER_RELIEF',
    'ARTS_CULTURE',
    'COMMUNITY',
    'OTHER',
  ]),
  logo: z.string().max(500).optional().transform(emptyStringToUndefined),
  paymentAddress: z.string().optional().transform(emptyStringToUndefined), // Will be encrypted
  displayOrder: z.number().int().optional(),
  brandColorBackground: optionalHexColor,
  brandColorTitle: optionalHexColor,
  brandColorDescription: optionalHexColor,
});

admin.post('/charities', requireAdmin, validate(createCharitySchema), async (c) => {
  const adminId = c.get('adminId');
  const data = c.get('validatedData') as z.infer<typeof createCharitySchema>;
  const db = c.get('db');

  try {
    // Check for duplicate name or EIN
    const duplicateCheck = await db.query(
      `SELECT id FROM charities WHERE name = $1 OR ein = $2`,
      [data.name, data.ein]
    );

    if ((duplicateCheck.rowCount ?? 0) > 0) {
      return badRequest(
        c,
        ErrorCodes.VALIDATION_ERROR,
        'A charity with this name or EIN already exists'
      );
    }

    // Insert new charity (defaults to PENDING status)
    const result = await db.query(
      `INSERT INTO charities (
         name, ein, short_description, long_description, website,
         category, logo, payment_address, status, active, display_order, created_by,
         "brandColorBackground", "brandColorTitle", "brandColorDescription"
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', false, $9, $10, $11, $12, $13)
       RETURNING id, name, ein, status, created_at`,
      [
        data.name,
        data.ein,
        data.shortDescription || null,
        data.longDescription || null,
        data.website,
        data.category,
        data.logo || null,
        data.paymentAddress || null, // TODO: Encrypt this
        data.displayOrder || 999,
        adminId,
        data.brandColorBackground || null,
        data.brandColorTitle || null,
        data.brandColorDescription || null,
      ]
    );

    const charity = result.rows[0];

    // Log action
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
       VALUES ('charity_created', 'charity', $1, $2, $3, $4)`,
      [charity.id, adminId, ipAddress, JSON.stringify({ name: charity.name, ein: charity.ein })]
    );

    return success(c, {
      message: 'Charity created successfully (pending verification)',
      charity: {
        id: charity.id,
        name: charity.name,
        ein: charity.ein,
        status: charity.status,
        createdAt: charity.created_at,
      },
    });
  } catch (error) {
    console.error('[Admin] Error creating charity:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to create charity');
  }
});

/**
 * PATCH /admin/charities/:id
 *
 * Update a charity (admin only)
 */
const updateCharitySchema = createCharitySchema.partial();

admin.patch('/charities/:id', requireAdmin, validate(updateCharitySchema), async (c) => {
  const adminId = c.get('adminId');
  const id = c.req.param('id')!;
  const data = c.get('validatedData') as z.infer<typeof updateCharitySchema>;
  const db = c.get('db');

  try {
    // Check if charity exists
    const existingResult = await db.query('SELECT * FROM charities WHERE id = $1', [id]);

    if (existingResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Charity not found');
    }

    const oldValues = existingResult.rows[0];

    // Build dynamic update query
    const updates: string[] = [];
    const values: unknown[] = [];
    let paramCount = 1;

    if (data.name !== undefined) {
      updates.push(`name = $${paramCount++}`);
      values.push(data.name);
    }
    if (data.ein !== undefined) {
      updates.push(`ein = $${paramCount++}`);
      values.push(data.ein);
    }
    if (data.shortDescription !== undefined) {
      updates.push(`short_description = $${paramCount++}`);
      values.push(data.shortDescription);
    }
    if (data.longDescription !== undefined) {
      updates.push(`long_description = $${paramCount++}`);
      values.push(data.longDescription);
    }
    if (data.website !== undefined) {
      updates.push(`website = $${paramCount++}`);
      values.push(data.website);
    }
    if (data.category !== undefined) {
      updates.push(`category = $${paramCount++}`);
      values.push(data.category);
    }
    if (data.logo !== undefined) {
      updates.push(`logo = $${paramCount++}`);
      values.push(data.logo);
    }
    if (data.paymentAddress !== undefined) {
      updates.push(`payment_address = $${paramCount++}`);
      values.push(data.paymentAddress); // TODO: Encrypt
    }
    if (data.displayOrder !== undefined) {
      updates.push(`display_order = $${paramCount++}`);
      values.push(data.displayOrder);
    }
    if (data.brandColorBackground !== undefined) {
      updates.push(`"brandColorBackground" = $${paramCount++}`);
      values.push(data.brandColorBackground);
    }
    if (data.brandColorTitle !== undefined) {
      updates.push(`"brandColorTitle" = $${paramCount++}`);
      values.push(data.brandColorTitle);
    }
    if (data.brandColorDescription !== undefined) {
      updates.push(`"brandColorDescription" = $${paramCount++}`);
      values.push(data.brandColorDescription);
    }

    if (updates.length === 0) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'No fields to update');
    }

    values.push(id);

    const result = await db.query(
      `UPDATE charities SET ${updates.join(', ')}, updated_at = NOW()
       WHERE id = $${paramCount}
       RETURNING id, name, updated_at`,
      values
    );

    // Log action
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, old_values, new_values)
       VALUES ('charity_updated', 'charity', $1, $2, $3, $4, $5)`,
      [id, adminId, ipAddress, JSON.stringify(oldValues), JSON.stringify(data)]
    );

    return success(c, {
      message: 'Charity updated successfully',
      charity: result.rows[0],
    });
  } catch (error) {
    console.error('[Admin] Error updating charity:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update charity');
  }
});

/**
 * DELETE /admin/charities/:id
 *
 * Soft delete (inactivate) a charity (admin only)
 */
admin.delete('/charities/:id', requireAdmin, async (c) => {
  const adminId = c.get('adminId');
  const id = c.req.param('id')!;
  const db = c.get('db');

  try {
    // Check if charity exists
    const charityResult = await db.query('SELECT id, name, status FROM charities WHERE id = $1', [
      id,
    ]);

    if (charityResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Charity not found');
    }

    const charity = charityResult.rows[0];

    // Check if any users currently have this charity selected
    const userCountResult = await db.query(
      `SELECT COUNT(*) as count FROM user_charity_selections
       WHERE charity_id = $1 AND effective_until IS NULL`,
      [id]
    );

    const activeUserCount = parseInt(userCountResult.rows[0].count);

    if (activeUserCount > 0) {
      return badRequest(
        c,
        ErrorCodes.VALIDATION_ERROR,
        `Cannot inactivate charity: ${activeUserCount} users currently have this charity selected. Please create a phase-out transition first.`
      );
    }

    // Soft delete (mark as INACTIVE)
    await db.query(
      `UPDATE charities SET status = 'INACTIVE', active = false WHERE id = $1`,
      [id]
    );

    // Log action
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, old_values)
       VALUES ('charity_inactivated', 'charity', $1, $2, $3, $4)`,
      [id, adminId, ipAddress, JSON.stringify({ name: charity.name, status: charity.status })]
    );

    return success(c, { message: 'Charity inactivated successfully' });
  } catch (error) {
    console.error('[Admin] Error inactivating charity:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to inactivate charity');
  }
});

/**
 * POST /admin/charities/:id/verify
 *
 * Verify a charity (admin only)
 */
const verifyCharitySchema = z.object({
  verificationNotes: z.string().optional(),
});

admin.post('/charities/:id/verify', requireAdmin, validate(verifyCharitySchema), async (c) => {
  const adminId = c.get('adminId');
  const id = c.req.param('id')!;
  const { verificationNotes } = c.get('validatedData') as z.infer<typeof verifyCharitySchema>;
  const db = c.get('db');

  try {
    const result = await db.query(
      `UPDATE charities
       SET status = 'VERIFIED', active = true, verification_notes = $1
       WHERE id = $2
       RETURNING id, name, status`,
      [verificationNotes || null, id]
    );

    if (result.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Charity not found');
    }

    const charity = result.rows[0];

    // Log action
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
       VALUES ('charity_verified', 'charity', $1, $2, $3, $4)`,
      [id, adminId, ipAddress, JSON.stringify({ verificationNotes })]
    );

    return success(c, {
      message: `${charity.name} has been verified and is now available for selection`,
      charity: {
        id: charity.id,
        name: charity.name,
        status: charity.status,
      },
    });
  } catch (error) {
    console.error('[Admin] Error verifying charity:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to verify charity');
  }
});

/**
 * POST /admin/charities/:id/reject
 *
 * Reject a charity (admin only)
 */
const rejectCharitySchema = z.object({
  rejectionReason: z.string().min(1, 'Rejection reason is required'),
});

admin.post('/charities/:id/reject', requireAdmin, validate(rejectCharitySchema), async (c) => {
  const adminId = c.get('adminId');
  const id = c.req.param('id')!;
  const { rejectionReason } = c.get('validatedData') as z.infer<typeof rejectCharitySchema>;
  const db = c.get('db');

  try {
    const result = await db.query(
      `UPDATE charities
       SET status = 'REJECTED', active = false, rejection_reason = $1
       WHERE id = $2
       RETURNING id, name, status`,
      [rejectionReason, id]
    );

    if (result.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Charity not found');
    }

    const charity = result.rows[0];

    // Log action
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
       VALUES ('charity_rejected', 'charity', $1, $2, $3, $4)`,
      [id, adminId, ipAddress, JSON.stringify({ rejectionReason })]
    );

    return success(c, {
      message: `${charity.name} has been rejected`,
      charity: {
        id: charity.id,
        name: charity.name,
        status: charity.status,
      },
    });
  } catch (error) {
    console.error('[Admin] Error rejecting charity:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to reject charity');
  }
});

/**
 * GET /admin/charity-transitions
 *
 * List all phase transitions (admin only)
 */
admin.get('/charity-transitions', requireAdmin, async (c) => {
  const db = c.get('db');
  const status = c.req.query('status');

  try {
    let query = `SELECT * FROM charity_phase_transition_details`;
    const params: unknown[] = [];

    if (status && ['scheduled', 'notified', 'in_progress', 'completed', 'cancelled'].includes(status)) {
      query += ` WHERE transition_status = $1`;
      params.push(status);
    }

    query += ` ORDER BY phase_out_date DESC`;

    const result = await db.query(query, params);

    return success(c, {
      transitions: result.rows.map((row) => ({
        id: row.id,
        status: row.transition_status,
        phaseOutDate: row.phase_out_date,
        phaseInDate: row.phase_in_date,
        reason: row.reason,
        notificationSentAt: row.notification_sent_at,
        charityOut: {
          id: row.charity_out_id,
          name: row.charity_out_name,
          status: row.charity_out_status,
        },
        replacementCharity: row.replacement_charity_id
          ? {
              id: row.replacement_charity_id,
              name: row.replacement_charity_name,
              status: row.replacement_charity_status,
            }
          : null,
        affectedUsersCount: parseInt(row.affected_users_count),
        usersAcknowledgedCount: parseInt(row.users_acknowledged_count),
        createdBy: {
          email: row.created_by_email,
          name: row.created_by_name,
        },
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  } catch (error) {
    console.error('[Admin] Error fetching phase transitions:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch phase transitions');
  }
});

/**
 * POST /admin/charity-transitions
 *
 * Create a phase transition (admin only)
 */
const createPhaseTransitionSchema = z.object({
  charityId: z.string().uuid('Invalid charity ID'),
  replacementCharityId: z.string().uuid('Invalid replacement charity ID').optional(),
  phaseOutDate: z.string().datetime('Invalid phase out date'),
  phaseInDate: z.string().datetime('Invalid phase in date').optional(),
  reason: z.string().min(1, 'Reason is required'),
  adminNotes: z.string().optional(),
});

admin.post(
  '/charity-transitions',
  requireAdmin,
  validate(createPhaseTransitionSchema),
  async (c) => {
    const adminId = c.get('adminId');
    const data = c.get('validatedData') as z.infer<typeof createPhaseTransitionSchema>;
    const db = c.get('db');

    try {
      // Verify charity being phased out exists
      const charityOutResult = await db.query('SELECT id, name FROM charities WHERE id = $1', [
        data.charityId,
      ]);

      if (charityOutResult.rowCount === 0) {
        return notFound(c, ErrorCodes.NOT_FOUND, 'Charity to phase out not found');
      }

      // Verify replacement charity exists (if provided)
      if (data.replacementCharityId) {
        const charityInResult = await db.query(
          'SELECT id, name, status FROM charities WHERE id = $1',
          [data.replacementCharityId]
        );

        if (charityInResult.rowCount === 0) {
          return notFound(c, ErrorCodes.NOT_FOUND, 'Replacement charity not found');
        }

        if (charityInResult.rows[0].status !== 'VERIFIED') {
          return badRequest(
            c,
            ErrorCodes.VALIDATION_ERROR,
            'Replacement charity must be verified'
          );
        }
      }

      // Check for existing active transition
      const existingTransitionResult = await db.query(
        `SELECT id FROM charity_phase_transitions
         WHERE charity_id = $1 AND status IN ('scheduled', 'notified', 'in_progress')`,
        [data.charityId]
      );

      if ((existingTransitionResult.rowCount ?? 0) > 0) {
        return badRequest(
          c,
          ErrorCodes.VALIDATION_ERROR,
          'An active phase transition already exists for this charity'
        );
      }

      // Create phase transition
      const result = await db.query(
        `INSERT INTO charity_phase_transitions (
           charity_id, replacement_charity_id, phase_out_date, phase_in_date,
           reason, admin_notes, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, status, phase_out_date, created_at`,
        [
          data.charityId,
          data.replacementCharityId || null,
          data.phaseOutDate,
          data.phaseInDate || null,
          data.reason,
          data.adminNotes || null,
          adminId,
        ]
      );

      const transition = result.rows[0];

      // Log action
      const ipAddress =
        (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
        c.req.header('x-real-ip') ||
        c.req.header('cf-connecting-ip') ||
        '';

      await db.query(
        `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
         VALUES ('charity_transition_created', 'charity_phase_transition', $1, $2, $3, $4)`,
        [transition.id, adminId, ipAddress, JSON.stringify(data)]
      );

      return success(c, {
        message: 'Phase transition scheduled successfully',
        transition: {
          id: transition.id,
          status: transition.status,
          phaseOutDate: transition.phase_out_date,
          createdAt: transition.created_at,
        },
      });
    } catch (error) {
      console.error('[Admin] Error creating phase transition:', error);
      return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to create phase transition');
    }
  }
);

/**
 * PATCH /admin/charity-transitions/:id
 *
 * Update a phase transition (admin only)
 */
const updatePhaseTransitionSchema = z.object({
  status: z.enum(['scheduled', 'notified', 'in_progress', 'completed', 'cancelled']).optional(),
  reason: z.string().optional(),
  adminNotes: z.string().optional(),
});

admin.patch(
  '/charity-transitions/:id',
  requireAdmin,
  validate(updatePhaseTransitionSchema),
  async (c) => {
    const adminId = c.get('adminId');
    const id = c.req.param('id')!;
    const data = c.get('validatedData') as z.infer<typeof updatePhaseTransitionSchema>;
    const db = c.get('db');

    try {
      // Build dynamic update query
      const updates: string[] = [];
      const values: unknown[] = [];
      let paramCount = 1;

      if (data.status !== undefined) {
        updates.push(`status = $${paramCount++}`);
        values.push(data.status);
      }
      if (data.reason !== undefined) {
        updates.push(`reason = $${paramCount++}`);
        values.push(data.reason);
      }
      if (data.adminNotes !== undefined) {
        updates.push(`admin_notes = $${paramCount++}`);
        values.push(data.adminNotes);
      }

      if (updates.length === 0) {
        return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'No fields to update');
      }

      values.push(id);

      const result = await db.query(
        `UPDATE charity_phase_transitions
         SET ${updates.join(', ')}, updated_at = NOW()
         WHERE id = $${paramCount}
         RETURNING id, status, updated_at`,
        values
      );

      if (result.rowCount === 0) {
        return notFound(c, ErrorCodes.NOT_FOUND, 'Phase transition not found');
      }

      // Log action
      const ipAddress =
        (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
        c.req.header('x-real-ip') ||
        c.req.header('cf-connecting-ip') ||
        '';

      await db.query(
        `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
         VALUES ('charity_transition_updated', 'charity_phase_transition', $1, $2, $3, $4)`,
        [id, adminId, ipAddress, JSON.stringify(data)]
      );

      return success(c, {
        message: 'Phase transition updated successfully',
        transition: result.rows[0],
      });
    } catch (error) {
      console.error('[Admin] Error updating phase transition:', error);
      return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update phase transition');
    }
  }
);

/**
 * POST /admin/charity-transitions/:id/notify
 *
 * Send notifications to affected users (admin only)
 */
admin.post('/charity-transitions/:id/notify', requireAdmin, async (c) => {
  const adminId = c.get('adminId');
  const id = c.req.param('id')!;
  const db = c.get('db');

  try {
    // Update transition status to 'notified' (trigger will handle notification creation)
    const result = await db.query(
      `UPDATE charity_phase_transitions
       SET status = 'notified'
       WHERE id = $1 AND status = 'scheduled'
       RETURNING id, charity_id`,
      [id]
    );

    if (result.rowCount === 0) {
      return badRequest(
        c,
        ErrorCodes.VALIDATION_ERROR,
        'Phase transition not found or already notified'
      );
    }

    // Get count of affected users
    const countResult = await db.query(
      `SELECT COUNT(DISTINCT user_id) as count
       FROM user_charity_selections
       WHERE charity_id = $1 AND effective_until IS NULL`,
      [result.rows[0].charity_id]
    );

    const affectedUsersCount = parseInt(countResult.rows[0].count);

    // Log action
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
       VALUES ('charity_transition_notified', 'charity_phase_transition', $1, $2, $3, $4)`,
      [id, adminId, ipAddress, JSON.stringify({ affectedUsersCount })]
    );

    return success(c, {
      message: `Notifications sent to ${affectedUsersCount} users`,
      affectedUsersCount,
    });
  } catch (error) {
    console.error('[Admin] Error sending transition notifications:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to send notifications');
  }
});

/**
 * GET /admin/charity-distributions
 *
 * Get charity distribution reports (admin only)
 */
admin.get('/charity-distributions', requireAdmin, async (c) => {
  const db = c.get('db');
  const month = c.req.query('month'); // Format: YYYY-MM
  const status = c.req.query('status');

  try {
    let query = `
      SELECT
        cd.id,
        cd.charity_id,
        cd.month,
        cd.total_amount,
        cd.contributor_count,
        cd.status,
        cd.payment_method,
        cd.payment_reference,
        cd.sent_at,
        cd.confirmed_at,
        cd.notes,
        c.name as charity_name,
        c.ein as charity_ein,
        c.payment_address as charity_payment_address
      FROM charity_distributions cd
      JOIN charities c ON cd.charity_id = c.id
      WHERE 1=1
    `;

    const params: unknown[] = [];
    let paramCount = 1;

    if (month) {
      query += ` AND cd.month = $${paramCount++}`;
      params.push(month);
    }

    if (status && ['pending', 'processing', 'sent', 'confirmed', 'failed'].includes(status)) {
      query += ` AND cd.status = $${paramCount++}`;
      params.push(status);
    }

    query += ` ORDER BY cd.month DESC, c.name ASC`;

    const result = await db.query(query, params);

    return success(c, {
      distributions: result.rows.map((row) => ({
        id: row.id,
        charityId: row.charity_id,
        charityName: row.charity_name,
        charityEin: row.charity_ein,
        charityPaymentAddress: row.charity_payment_address, // Encrypted
        month: row.month,
        totalAmount: parseFloat(row.total_amount),
        contributorCount: row.contributor_count,
        status: row.status,
        paymentMethod: row.payment_method,
        paymentReference: row.payment_reference,
        sentAt: row.sent_at,
        confirmedAt: row.confirmed_at,
        notes: row.notes,
      })),
    });
  } catch (error) {
    console.error('[Admin] Error fetching distributions:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch distributions');
  }
});

/**
 * POST /admin/charity-distributions/:id/mark-paid
 *
 * Mark a distribution as paid (admin only)
 */
const markDistributionPaidSchema = z.object({
  paymentMethod: z.enum(['ach', 'check', 'wire', 'other']),
  paymentReference: z.string().max(255).optional(),
  notes: z.string().optional(),
});

admin.post(
  '/charity-distributions/:id/mark-paid',
  requireAdmin,
  validate(markDistributionPaidSchema),
  async (c) => {
    const adminId = c.get('adminId');
    const id = c.req.param('id')!;
    const data = c.get('validatedData') as z.infer<typeof markDistributionPaidSchema>;
    const db = c.get('db');

    try {
      const result = await db.query(
        `UPDATE charity_distributions
         SET status = 'confirmed',
             payment_method = $1,
             payment_reference = $2,
             notes = $3,
             sent_at = COALESCE(sent_at, NOW()),
             confirmed_at = NOW()
         WHERE id = $4
         RETURNING id, charity_id, month, total_amount`,
        [data.paymentMethod, data.paymentReference || null, data.notes || null, id]
      );

      if (result.rowCount === 0) {
        return notFound(c, ErrorCodes.NOT_FOUND, 'Distribution not found');
      }

      const distribution = result.rows[0];

      // Mark individual payments as paid
      await db.query(
        `UPDATE payments
         SET charity_paid = true
         WHERE charity_id = $1
           AND DATE_TRUNC('month', paid_at) = TO_DATE($2, 'YYYY-MM')
           AND charity_paid = false`,
        [distribution.charity_id, distribution.month]
      );

      // Log action
      const ipAddress =
        (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
        c.req.header('x-real-ip') ||
        c.req.header('cf-connecting-ip') ||
        '';

      await db.query(
        `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
         VALUES ('charity_distribution_paid', 'charity_distribution', $1, $2, $3, $4)`,
        [id, adminId, ipAddress, JSON.stringify(data)]
      );

      return success(c, {
        message: `Distribution marked as paid: $${distribution.total_amount} to charity for ${distribution.month}`,
        distribution: {
          id: distribution.id,
          charityId: distribution.charity_id,
          month: distribution.month,
          totalAmount: parseFloat(distribution.total_amount),
        },
      });
    } catch (error) {
      console.error('[Admin] Error marking distribution as paid:', error);
      return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to mark distribution as paid');
    }
  }
);

/**
 * GET /admin/charity-analytics
 *
 * Get comprehensive charity analytics (admin only)
 */
admin.get('/charity-analytics', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    // Overview summary
    const summaryResult = await db.query(`
      SELECT
        COUNT(DISTINCT c.id) FILTER (WHERE c.status = 'VERIFIED' AND c.active = true) as active_charities,
        COUNT(DISTINCT c.id) FILTER (WHERE c.status = 'PENDING') as pending_charities,
        COALESCE(SUM(p.charity_amount), 0) as lifetime_total,
        COALESCE(SUM(p.charity_amount) FILTER (WHERE DATE_TRUNC('month', p.paid_at) = DATE_TRUNC('month', NOW())), 0) as current_month_total,
        COUNT(DISTINCT p.user_id) as total_contributors,
        COALESCE(SUM(p.charity_amount) FILTER (WHERE p.charity_paid = false), 0) as unpaid_amount
      FROM charities c
      LEFT JOIN payments p ON c.id = p.charity_id AND p.status = 'succeeded'
    `);

    const summary = summaryResult.rows[0];

    // Top charities by selections
    const topCharitiesResult = await db.query(`
      SELECT
        c.id,
        c.name,
        COUNT(DISTINCT ucs.user_id) FILTER (WHERE ucs.effective_until IS NULL) as active_selections
      FROM charities c
      LEFT JOIN user_charity_selections ucs ON c.id = ucs.charity_id
      WHERE c.status = 'VERIFIED' AND c.active = true
      GROUP BY c.id, c.name
      ORDER BY active_selections DESC
      LIMIT 10
    `);

    // Monthly trend (last 12 months)
    const trendResult = await db.query(`
      SELECT
        TO_CHAR(paid_at, 'YYYY-MM') as month,
        COALESCE(SUM(charity_amount), 0) as total_amount,
        COUNT(DISTINCT user_id) as contributor_count
      FROM payments
      WHERE status = 'succeeded'
        AND paid_at >= NOW() - INTERVAL '12 months'
      GROUP BY TO_CHAR(paid_at, 'YYYY-MM')
      ORDER BY month ASC
    `);

    return success(c, {
      summary: {
        activeCharities: parseInt(summary.active_charities),
        pendingCharities: parseInt(summary.pending_charities),
        lifetimeTotal: parseFloat(summary.lifetime_total),
        currentMonthTotal: parseFloat(summary.current_month_total),
        totalContributors: parseInt(summary.total_contributors),
        unpaidAmount: parseFloat(summary.unpaid_amount),
      },
      topCharities: topCharitiesResult.rows.map((row) => ({
        id: row.id,
        name: row.name,
        activeSelections: parseInt(row.active_selections),
      })),
      monthlyTrend: trendResult.rows.map((row) => ({
        month: row.month,
        totalAmount: parseFloat(row.total_amount),
        contributorCount: parseInt(row.contributor_count),
      })),
    });
  } catch (error) {
    console.error('[Admin] Error fetching charity analytics:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch charity analytics');
  }
});

/**
 * POST /admin/stripe/update-product-id
 *
 * Update Stripe product and price IDs for a product (admin only)
 */
const updateStripeProductIdSchema = z.object({
  productSlug: z.string().min(1, 'Product slug is required'),
  stripePriceId: z.string().min(1, 'Stripe price ID is required'),
});

admin.post(
  '/stripe/update-product-id',
  requireAdmin,
  validate(updateStripeProductIdSchema),
  async (c) => {
    const adminId = c.get('adminId');
    const { productSlug, stripePriceId } = c.get('validatedData') as z.infer<
      typeof updateStripeProductIdSchema
    >;
    const db = c.get('db');

    try {
      // Check if product exists
      const productResult = await db.query(
        'SELECT id, name, slug, stripe_price_id FROM products WHERE slug = $1',
        [productSlug]
      );

      if (productResult.rowCount === 0) {
        return notFound(c, ErrorCodes.NOT_FOUND, `Product with slug "${productSlug}" not found`);
      }

      const product = productResult.rows[0];
      const oldStripePriceId = product.stripe_price_id;

      // Update the Stripe price ID
      const updateResult = await db.query(
        `UPDATE products
         SET stripe_price_id = $1, updated_at = NOW()
         WHERE slug = $2
         RETURNING id, name, slug, stripe_price_id`,
        [stripePriceId, productSlug]
      );

      const updatedProduct = updateResult.rows[0];

      // Log action
      const ipAddress =
        (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
        c.req.header('x-real-ip') ||
        c.req.header('cf-connecting-ip') ||
        '';

      await db.query(
        `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, old_values, new_values)
         VALUES ('product_stripe_id_updated', 'product', $1, $2, $3, $4, $5)`,
        [
          updatedProduct.id,
          adminId,
          ipAddress,
          JSON.stringify({ stripePriceId: oldStripePriceId }),
          JSON.stringify({ stripePriceId }),
        ]
      );

      return success(c, {
        message: 'Stripe product ID updated successfully',
        product: {
          id: updatedProduct.id,
          name: updatedProduct.name,
          slug: updatedProduct.slug,
          stripePriceId: updatedProduct.stripe_price_id,
        },
      });
    } catch (error) {
      console.error('[Admin] Error updating Stripe product ID:', error);
      return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update Stripe product ID');
    }
  }
);

/**
 * POST /admin/migrations/backfill-stripe-customer-ids
 *
 * One-time migration to backfill missing stripe_customer_id in users table.
 * Copies stripe_customer_id from user_products to users for existing subscribers.
 *
 * This fixes the issue where payment methods and invoices weren't displaying
 * because the endpoints query users.stripe_customer_id but webhooks only
 * populated user_products.stripe_customer_id.
 *
 * Safe to run multiple times - will only update users that need it.
 */
admin.post('/migrations/backfill-stripe-customer-ids', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    console.log('[Admin] Running stripe_customer_id backfill migration...');

    // Find users where:
    // - users.stripe_customer_id is NULL
    // - user_products.stripe_customer_id is NOT NULL (they have a subscription)
    // - Subscription is active
    const result = await db.query(`
      SELECT
        u.id as user_id,
        u.email,
        u.first_name,
        u.last_name,
        up.stripe_customer_id,
        up.stripe_subscription_id,
        up.status
      FROM users u
      JOIN user_products up ON u.id = up.user_id
      WHERE u.stripe_customer_id IS NULL
        AND up.stripe_customer_id IS NOT NULL
        AND up.status IN ('trialing', 'active', 'paused')
      ORDER BY u.email
    `);

    if (result.rows.length === 0) {
      console.log('[Admin] No users found needing backfill');
      return success(c, {
        message: 'Migration complete - no users needed backfill',
        usersUpdated: 0,
        details: 'All users already have stripe_customer_id properly set',
      });
    }

    console.log(`[Admin] Found ${result.rows.length} user(s) needing backfill`);

    const updates = [];
    let successCount = 0;
    let errorCount = 0;

    for (const row of result.rows) {
      try {
        // Copy stripe_customer_id from user_products to users table
        await db.query(
          `UPDATE users
           SET stripe_customer_id = $1,
               updated_at = NOW()
           WHERE id = $2`,
          [row.stripe_customer_id, row.user_id]
        );

        updates.push({
          email: row.email,
          customerId: row.stripe_customer_id,
          status: 'success',
        });
        successCount++;

        console.log(`[Admin] ✅ Backfilled ${row.email}`);

      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        updates.push({
          email: row.email,
          customerId: row.stripe_customer_id,
          status: 'error',
          error: errorMessage,
        });
        errorCount++;

        console.error(`[Admin] ❌ Error updating ${row.email}:`, error);
      }
    }

    console.log(`[Admin] Migration complete: ${successCount} success, ${errorCount} errors`);

    return success(c, {
      message: `Migration complete - updated ${successCount} user(s)`,
      usersUpdated: successCount,
      errors: errorCount,
      details: updates,
    });

  } catch (error) {
    console.error('[Admin] Migration error:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Migration failed');
  }
});

// =============================================================================
// BROADCAST EMAIL ENDPOINT
// =============================================================================

/**
 * POST /admin/broadcast-email
 *
 * Send a broadcast email to all users (admin only)
 *
 * Modes:
 * - dryRun: true → Returns recipient count without sending
 * - testEmail: "email@example.com" → Sends only to that address
 * - Neither → Sends to all users
 *
 * Body:
 * {
 *   templateId: "backup-security-notice-2026-09",
 *   dryRun?: boolean,
 *   testEmail?: string
 * }
 */
const broadcastEmailSchema = z.object({
  templateId: z.string().min(1, 'Template ID is required'),
  dryRun: z.boolean().optional().default(false),
  testEmail: z.string().email().optional(),
});

admin.post('/broadcast-email', requireAdmin, validate(broadcastEmailSchema), async (c) => {
  const adminId = c.get('adminId');
  const adminEmail = c.get('adminEmail');
  const db = c.get('db');
  const { templateId, dryRun, testEmail } = c.get('validatedData') as z.infer<typeof broadcastEmailSchema>;

  // Validate template exists
  const template = BROADCAST_TEMPLATES[templateId as BroadcastTemplateId];
  if (!template) {
    const availableTemplates = Object.keys(BROADCAST_TEMPLATES);
    return badRequest(
      c,
      ErrorCodes.VALIDATION_ERROR,
      `Unknown template: "${templateId}". Available: ${availableTemplates.join(', ')}`
    );
  }

  try {
    // Get all users
    const usersResult = await db.query(
      `SELECT id, email, first_name, last_name
       FROM users
       ORDER BY created_at ASC`
    );

    const allUsers = usersResult.rows;
    const totalUsers = allUsers.length;

    console.log(`[Admin] Broadcast "${templateId}" requested by ${adminEmail}`);
    console.log(`[Admin] Total users: ${totalUsers}, dryRun: ${dryRun}, testEmail: ${testEmail || 'none'}`);

    // DRY RUN: Just return the count
    if (dryRun) {
      console.log(`[Admin] Dry run complete - would send to ${totalUsers} users`);
      return success(c, {
        mode: 'dry-run',
        templateId,
        subject: template.subject,
        recipientCount: totalUsers,
        message: `Dry run: would send "${template.subject}" to ${totalUsers} users`,
      });
    }

    // TEST MODE: Send only to the specified test email
    if (testEmail) {
      console.log(`[Admin] Test mode - sending to ${testEmail} only`);

      const result = await sendAdminBroadcastEmail(
        testEmail,
        template.subject,
        template.htmlBody,
        template.textBody
      );

      // Log to audit
      await db.query(
        `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
         VALUES ('broadcast_email_test', 'broadcast', $1, $2, $3, $4)`,
        [
          templateId,
          adminId,
          (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() || c.req.header('x-real-ip') || '',
          JSON.stringify({ testEmail, subject: template.subject, success: result.success }),
        ]
      );

      if (result.success) {
        console.log(`[Admin] ✅ Test email sent to ${testEmail}`);
        return success(c, {
          mode: 'test',
          templateId,
          subject: template.subject,
          testEmail,
          success: true,
          messageId: result.messageId,
          message: `Test email sent to ${testEmail}`,
        });
      } else {
        console.error(`[Admin] ❌ Test email failed: ${result.error}`);
        return badRequest(c, ErrorCodes.INTERNAL_ERROR, `Test email failed: ${result.error}`);
      }
    }

    // FULL SEND: Send to all users
    console.log(`[Admin] Starting full broadcast to ${totalUsers} users...`);

    const results: { email: string; success: boolean; error?: string; messageId?: string }[] = [];
    let successCount = 0;
    let failCount = 0;

    for (const user of allUsers) {
      const result = await sendAdminBroadcastEmail(
        user.email,
        template.subject,
        template.htmlBody,
        template.textBody
      );

      results.push({
        email: user.email,
        success: result.success,
        error: result.error,
        messageId: result.messageId,
      });

      if (result.success) {
        successCount++;
        console.log(`[Admin] ✅ Sent to ${user.email}`);
      } else {
        failCount++;
        console.error(`[Admin] ❌ Failed ${user.email}: ${result.error}`);
      }
    }

    // Log to audit
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
       VALUES ('broadcast_email_sent', 'broadcast', $1, $2, $3, $4)`,
      [
        templateId,
        adminId,
        ipAddress,
        JSON.stringify({
          subject: template.subject,
          totalUsers,
          successCount,
          failCount,
          sentAt: new Date().toISOString(),
        }),
      ]
    );

    console.log(`[Admin] Broadcast complete: ${successCount} sent, ${failCount} failed`);

    return success(c, {
      mode: 'send',
      templateId,
      subject: template.subject,
      summary: {
        total: totalUsers,
        success: successCount,
        failed: failCount,
      },
      results,
      message: `Broadcast complete: ${successCount} sent, ${failCount} failed`,
    });

  } catch (error) {
    console.error('[Admin] Broadcast error:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Broadcast failed');
  }
});

/**
 * GET /admin/broadcast-templates
 *
 * List available broadcast email templates (admin only)
 */
admin.get('/broadcast-templates', requireAdmin, async (c) => {
  const templates = Object.entries(BROADCAST_TEMPLATES).map(([id, template]) => ({
    id,
    subject: template.subject,
  }));

  return success(c, { templates });
});

// =============================================================================
// USER DIAGNOSTICS ENDPOINTS (Phase 2)
// =============================================================================

/**
 * GET /admin/users/:userId/details
 *
 * Get comprehensive user details for diagnostics panel
 * Returns tiered data: summary, cards (account, subscription, workshop, health, emailHealth)
 */
admin.get('/users/:userId/details', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  try {
    const details = await getUserDetails(db, userId);

    if (!details) {
      return notFound(c, ErrorCodes.USER_NOT_FOUND, 'User not found');
    }

    return success(c, details);
  } catch (error) {
    console.error('[Admin] Error getting user details:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to get user details');
  }
});

/**
 * GET /admin/users/:userId/emails
 *
 * Get user's email history with rendered content for preview
 * Includes sent emails, scheduled emails, and suppression status
 */
admin.get('/users/:userId/emails', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  // Parse query parameters
  const page = parseInt(c.req.query('page') || '1');
  const pageSize = Math.min(parseInt(c.req.query('pageSize') || '50'), 100);
  const emailType = c.req.query('emailType');
  const status = c.req.query('status');

  try {
    const emailHistory = await getUserEmailHistory(db, userId, {
      page,
      pageSize,
      emailType: emailType || undefined,
      status: status || undefined,
    });

    return success(c, emailHistory);
  } catch (error) {
    console.error('[Admin] Error getting email history:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to get email history');
  }
});

/**
 * POST /admin/users/:userId/emails/:emailId/resend
 *
 * Resend a previously sent email to the user
 */
admin.post('/users/:userId/emails/:emailId/resend', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const emailId = c.req.param('emailId')!;
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    // Get the original email
    const emailResult = await db.query(`
      SELECT id, user_id, recipient_email, email_type, subject, html_content, text_content,
             workshop_id, workshop_enrollment_id
      FROM sent_emails
      WHERE id = $1 AND user_id = $2
    `, [emailId, userId]);

    if (emailResult.rows.length === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Email not found');
    }

    const originalEmail = emailResult.rows[0];

    // Import Postmark client and send
    const postmark = await import('postmark');
    const client = new postmark.ServerClient(process.env.POSTMARK_SERVER_TOKEN || '');

    const result = await client.sendEmail({
      From: process.env.POSTMARK_FROM_EMAIL || 'noreply@audacious.money',
      To: originalEmail.recipient_email,
      Subject: originalEmail.subject,
      HtmlBody: originalEmail.html_content,
      TextBody: originalEmail.text_content || undefined,
      Tag: `resend|${originalEmail.email_type}`,
      Metadata: {
        userId: originalEmail.user_id,
        originalEmailId: originalEmail.id,
        resentBy: adminId,
      },
    });

    // Store the resent email
    const { storeSentEmail } = await import('../services/emailStorage.service.js');
    const newEmailId = await storeSentEmail({
      userId: originalEmail.user_id,
      recipientEmail: originalEmail.recipient_email,
      emailType: originalEmail.email_type,
      subject: originalEmail.subject,
      htmlContent: originalEmail.html_content,
      textContent: originalEmail.text_content,
      workshopId: originalEmail.workshop_id,
      workshopEnrollmentId: originalEmail.workshop_enrollment_id,
      triggeredBy: 'admin',
      triggeredByAdminId: adminId,
      deliveryStatus: 'sent',
      deliveryProvider: 'postmark',
      providerMessageId: result.MessageID,
    });

    return success(c, {
      success: true,
      newEmailId,
      message: `Email resent successfully to ${originalEmail.recipient_email}`,
    });
  } catch (error) {
    console.error('[Admin] Error resending email:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to resend email');
  }
});

/**
 * DELETE /admin/users/:userId/scheduled-emails/:scheduledEmailId
 *
 * Cancel a scheduled email
 */
admin.delete('/users/:userId/scheduled-emails/:scheduledEmailId', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const scheduledEmailId = c.req.param('scheduledEmailId')!;
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    // Verify the scheduled email belongs to this user
    const checkResult = await db.query(
      'SELECT id FROM scheduled_emails WHERE id = $1 AND user_id = $2',
      [scheduledEmailId, userId]
    );

    if (checkResult.rows.length === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Scheduled email not found');
    }

    // Parse request body for optional reason
    let reason: string | undefined;
    try {
      const body = await c.req.json();
      reason = body.reason;
    } catch {
      // No body provided, that's fine
    }

    const cancelled = await cancelScheduledEmail(db, scheduledEmailId, adminId, reason);

    if (!cancelled) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Email could not be cancelled (may already be sent or cancelled)');
    }

    return success(c, {
      success: true,
      message: 'Scheduled email cancelled',
    });
  } catch (error) {
    console.error('[Admin] Error cancelling scheduled email:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to cancel scheduled email');
  }
});

/**
 * POST /admin/users/:userId/email-suppression
 *
 * Add user to email suppression list
 */
admin.post('/users/:userId/email-suppression', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    const body = await c.req.json();
    const { reason, emailTypes } = body;

    if (!reason || typeof reason !== 'string') {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Reason is required');
    }

    // Get user's email
    const userResult = await db.query('SELECT email FROM users WHERE id = $1', [userId]);
    if (userResult.rows.length === 0) {
      return notFound(c, ErrorCodes.USER_NOT_FOUND, 'User not found');
    }

    await addUserSuppression(
      db,
      userId,
      userResult.rows[0].email,
      adminId,
      reason,
      emailTypes
    );

    return success(c, {
      success: true,
      message: 'User added to suppression list',
    });
  } catch (error) {
    console.error('[Admin] Error adding suppression:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to add suppression');
  }
});

/**
 * DELETE /admin/users/:userId/email-suppression
 *
 * Remove user from email suppression list (reactivate)
 */
admin.delete('/users/:userId/email-suppression', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    // Parse request body for optional reason
    let reason: string | undefined;
    try {
      const body = await c.req.json();
      reason = body.reason;
    } catch {
      // No body provided, that's fine
    }

    await removeUserSuppression(db, userId, adminId, reason);

    return success(c, {
      success: true,
      message: 'User removed from suppression list',
    });
  } catch (error) {
    console.error('[Admin] Error removing suppression:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to remove suppression');
  }
});

// =============================================================================
// USER NOTES ENDPOINTS (Phase 4)
// =============================================================================

/**
 * GET /admin/users/:userId/notes
 *
 * Get all notes for a user
 */
admin.get('/users/:userId/notes', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  try {
    const notes = await getUserNotes(db, userId);
    return success(c, { notes });
  } catch (error) {
    console.error('[Admin] Error getting user notes:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to get notes');
  }
});

/**
 * POST /admin/users/:userId/notes
 *
 * Create a new note for a user
 */
admin.post('/users/:userId/notes', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    const body = await c.req.json();
    const { note, noteType } = body;

    if (!note || typeof note !== 'string' || note.trim().length === 0) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Note content is required');
    }

    const validTypes = ['general', 'support', 'billing', 'technical'];
    if (noteType && !validTypes.includes(noteType)) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, `Note type must be one of: ${validTypes.join(', ')}`);
    }

    const noteId = await createUserNote(db, userId, adminId, note.trim(), noteType || 'general');

    return success(c, {
      success: true,
      noteId,
      message: 'Note created successfully',
    });
  } catch (error) {
    console.error('[Admin] Error creating note:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to create note');
  }
});

/**
 * PATCH /admin/users/:userId/notes/:noteId
 *
 * Update an existing note
 */
admin.patch('/users/:userId/notes/:noteId', requireAdmin, async (c) => {
  const noteId = c.req.param('noteId')!;
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    const body = await c.req.json();
    const { note, noteType } = body;

    if (!note || typeof note !== 'string' || note.trim().length === 0) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Note content is required');
    }

    const validTypes = ['general', 'support', 'billing', 'technical'];
    if (noteType && !validTypes.includes(noteType)) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, `Note type must be one of: ${validTypes.join(', ')}`);
    }

    const updated = await updateUserNote(db, noteId, adminId, note.trim(), noteType);

    if (!updated) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Note not found');
    }

    return success(c, {
      success: true,
      message: 'Note updated successfully',
    });
  } catch (error) {
    console.error('[Admin] Error updating note:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update note');
  }
});

/**
 * DELETE /admin/users/:userId/notes/:noteId
 *
 * Delete a note
 */
admin.delete('/users/:userId/notes/:noteId', requireAdmin, async (c) => {
  const noteId = c.req.param('noteId')!;
  const db = c.get('db');

  try {
    const deleted = await deleteUserNote(db, noteId);

    if (!deleted) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Note not found');
    }

    return success(c, {
      success: true,
      message: 'Note deleted successfully',
    });
  } catch (error) {
    console.error('[Admin] Error deleting note:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to delete note');
  }
});

// =============================================================================
// USER TAGS ENDPOINTS (Phase 4)
// =============================================================================

/**
 * GET /admin/tags
 *
 * Get all tags with usage counts (for autocomplete/management)
 */
admin.get('/tags', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    const tags = await getAllTags(db);
    return success(c, { tags });
  } catch (error) {
    console.error('[Admin] Error getting tags:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to get tags');
  }
});

/**
 * GET /admin/users/:userId/tags
 *
 * Get all tags for a user
 */
admin.get('/users/:userId/tags', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  try {
    const tags = await getUserTags(db, userId);
    return success(c, { tags });
  } catch (error) {
    console.error('[Admin] Error getting user tags:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to get tags');
  }
});

/**
 * POST /admin/users/:userId/tags
 *
 * Add a tag to a user
 */
admin.post('/users/:userId/tags', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    const body = await c.req.json();
    const { tag } = body;

    if (!tag || typeof tag !== 'string' || tag.trim().length === 0) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Tag is required');
    }

    if (tag.length > 50) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Tag must be 50 characters or less');
    }

    const tagId = await addUserTag(db, userId, adminId, tag);

    if (!tagId) {
      return success(c, {
        success: true,
        message: 'Tag already exists on this user',
        alreadyExists: true,
      });
    }

    return success(c, {
      success: true,
      tagId,
      message: 'Tag added successfully',
    });
  } catch (error) {
    console.error('[Admin] Error adding tag:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to add tag');
  }
});

/**
 * DELETE /admin/users/:userId/tags/:tag
 *
 * Remove a tag from a user
 */
admin.delete('/users/:userId/tags/:tag', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const tag = c.req.param('tag')!;
  const db = c.get('db');

  try {
    const removed = await removeUserTag(db, userId, tag);

    if (!removed) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Tag not found on this user');
    }

    return success(c, {
      success: true,
      message: 'Tag removed successfully',
    });
  } catch (error) {
    console.error('[Admin] Error removing tag:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to remove tag');
  }
});

// =============================================================================
// ACCOUNT FREEZE/UNFREEZE
// =============================================================================

/**
 * POST /admin/users/:userId/freeze
 *
 * Freeze a user's account, preventing access
 */
admin.post('/users/:userId/freeze', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const adminId = c.get('adminId');
  const db = c.get('db');

  try {
    const body = await c.req.json();
    const reason = body.reason || 'No reason provided';

    const result = await freezeUserAccount(db, userId, adminId, reason);

    if (!result.success) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, result.message);
    }

    return success(c, {
      success: true,
      message: result.message,
      frozenAt: result.frozenAt,
    });
  } catch (error) {
    console.error('[Admin] Error freezing account:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to freeze account');
  }
});

/**
 * POST /admin/users/:userId/unfreeze
 *
 * Unfreeze a user's account, restoring access
 */
admin.post('/users/:userId/unfreeze', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const adminId = c.get('adminId');
  const db = c.get('db');

  try {
    const result = await unfreezeUserAccount(db, userId, adminId);

    if (!result.success) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, result.message);
    }

    return success(c, {
      success: true,
      message: result.message,
    });
  } catch (error) {
    console.error('[Admin] Error unfreezing account:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to unfreeze account');
  }
});

/**
 * PATCH /admin/users/:userId/needs-attention
 *
 * Set or clear the needs attention flag on a user
 */
admin.patch('/users/:userId/needs-attention', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  try {
    const body = await c.req.json();
    const needsAttention = body.needsAttention === true;
    const reason = body.reason || null;

    const success_result = await setNeedsAttention(db, userId, needsAttention, reason);

    if (!success_result) {
      return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update needs attention flag');
    }

    return success(c, {
      success: true,
      needsAttention,
      reason,
    });
  } catch (error) {
    console.error('[Admin] Error updating needs attention:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update needs attention flag');
  }
});

// =============================================================================
// FILTER OPTIONS
// =============================================================================

/**
 * GET /admin/filter-options
 *
 * Get filter options for the user list (products, workshops, tags)
 */
admin.get('/filter-options', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    const options = await getFilterOptions(db);
    return success(c, options);
  } catch (error) {
    console.error('[Admin] Error fetching filter options:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch filter options');
  }
});

// =============================================================================
// SUBSCRIPTION MANAGEMENT
// =============================================================================

/**
 * GET /admin/users/:userId/subscriptions
 *
 * Get all subscriptions for a user
 */
admin.get('/users/:userId/subscriptions', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  try {
    const subscriptions = await getUserSubscriptions(db, userId);
    return success(c, { subscriptions });
  } catch (error) {
    console.error('[Admin] Error fetching subscriptions:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch subscriptions');
  }
});

/**
 * POST /admin/users/:userId/subscriptions/:subscriptionId/pause
 *
 * Pause a user's subscription
 */
admin.post('/users/:userId/subscriptions/:subscriptionId/pause', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const subscriptionId = c.req.param('subscriptionId')!;
  const adminId = c.get('adminId');
  const db = c.get('db');

  try {
    const body = await c.req.json();
    const pauseUntil = body.pauseUntil || undefined;

    const result = await pauseSubscription(db, userId, subscriptionId, adminId, pauseUntil);

    if (!result.success) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, result.message);
    }

    return success(c, result);
  } catch (error) {
    console.error('[Admin] Error pausing subscription:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to pause subscription');
  }
});

/**
 * POST /admin/users/:userId/subscriptions/:subscriptionId/resume
 *
 * Resume a paused subscription
 */
admin.post('/users/:userId/subscriptions/:subscriptionId/resume', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const subscriptionId = c.req.param('subscriptionId')!;
  const adminId = c.get('adminId');
  const db = c.get('db');

  try {
    const result = await resumeSubscription(db, userId, subscriptionId, adminId);

    if (!result.success) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, result.message);
    }

    return success(c, result);
  } catch (error) {
    console.error('[Admin] Error resuming subscription:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to resume subscription');
  }
});

/**
 * POST /admin/users/:userId/subscriptions/:subscriptionId/cancel
 *
 * Cancel a subscription
 */
admin.post('/users/:userId/subscriptions/:subscriptionId/cancel', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const subscriptionId = c.req.param('subscriptionId')!;
  const adminId = c.get('adminId');
  const db = c.get('db');

  try {
    const body = await c.req.json();
    const reason = body.reason || 'No reason provided';
    const immediate = body.immediate === true;

    const result = await cancelSubscription(db, userId, subscriptionId, adminId, reason, immediate);

    if (!result.success) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, result.message);
    }

    return success(c, result);
  } catch (error) {
    console.error('[Admin] Error cancelling subscription:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to cancel subscription');
  }
});

/**
 * POST /admin/users/:userId/subscriptions/:subscriptionId/extend-trial
 *
 * Extend a user's trial period
 */
admin.post('/users/:userId/subscriptions/:subscriptionId/extend-trial', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const subscriptionId = c.req.param('subscriptionId')!;
  const adminId = c.get('adminId');
  const db = c.get('db');

  try {
    const body = await c.req.json();
    const extendDays = parseInt(body.days) || 7;

    if (extendDays < 1 || extendDays > 365) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Days must be between 1 and 365');
    }

    const result = await extendTrial(db, userId, subscriptionId, adminId, extendDays);

    if (!result.success) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, result.message);
    }

    return success(c, result);
  } catch (error) {
    console.error('[Admin] Error extending trial:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to extend trial');
  }
});

/**
 * POST /admin/users/:userId/grant-access
 *
 * Grant complimentary product access to a user
 */
admin.post('/users/:userId/grant-access', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const adminId = c.get('adminId');
  const db = c.get('db');

  try {
    const body = await c.req.json();
    const productSlug = body.productSlug;
    const reason = body.reason || 'Admin granted access';
    const expiresAt = body.expiresAt || undefined;

    if (!productSlug) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Product slug is required');
    }

    const result = await grantProductAccess(db, userId, productSlug, adminId, reason, expiresAt);

    if (!result.success) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, result.message);
    }

    return success(c, result);
  } catch (error) {
    console.error('[Admin] Error granting access:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to grant access');
  }
});

/**
 * POST /admin/users/:userId/subscriptions/:subscriptionId/revoke
 *
 * Revoke a user's product access
 */
admin.post('/users/:userId/subscriptions/:subscriptionId/revoke', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const subscriptionId = c.req.param('subscriptionId')!;
  const adminId = c.get('adminId');
  const db = c.get('db');

  try {
    const body = await c.req.json();
    const reason = body.reason || 'Access revoked by admin';

    const result = await revokeProductAccess(db, userId, subscriptionId, adminId, reason);

    if (!result.success) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, result.message);
    }

    return success(c, result);
  } catch (error) {
    console.error('[Admin] Error revoking access:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to revoke access');
  }
});

// =============================================================================
// ACTIVITY TRACKING
// =============================================================================

/**
 * GET /admin/users/:userId/activity
 *
 * Get activity history for a user
 */
admin.get('/users/:userId/activity', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  // Parse query parameters
  const page = parseInt(c.req.query('page') || '1');
  const pageSize = parseInt(c.req.query('pageSize') || '50');
  const activityType = c.req.query('activityType') as ActivityType | undefined;
  const startDate = c.req.query('startDate');
  const endDate = c.req.query('endDate');

  try {
    const result = await getUserActivityHistory(db, userId, {
      page,
      pageSize,
      activityType,
      startDate,
      endDate,
    });

    return success(c, result);
  } catch (error) {
    console.error('[Admin] Error fetching activity history:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch activity history');
  }
});

/**
 * GET /admin/users/:userId/activity/recent
 *
 * Get recent activity summary for a user (for overview display)
 */
admin.get('/users/:userId/activity/recent', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');
  const limit = parseInt(c.req.query('limit') || '10');

  try {
    const activities = await getRecentActivitySummary(db, userId, limit);
    return success(c, { activities });
  } catch (error) {
    console.error('[Admin] Error fetching recent activity:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch recent activity');
  }
});

/**
 * GET /admin/users/:userId/activity/stats
 *
 * Get activity statistics for a user
 */
admin.get('/users/:userId/activity/stats', requireAdmin, async (c) => {
  const userId = c.req.param('userId')!;
  const db = c.get('db');

  try {
    const stats = await getActivityStats(db, userId);
    return success(c, stats);
  } catch (error) {
    console.error('[Admin] Error fetching activity stats:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch activity stats');
  }
});

// =============================================================================
// PRODUCT MANAGEMENT
// =============================================================================

const updateProductSchema = z.object({
  priceMonthly: z.number().min(0).optional(),
  priceAnnual: z.number().min(0).optional(),
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  active: z.boolean().optional(),
});

/**
 * GET /admin/products
 *
 * List all products (admin only)
 */
admin.get('/products', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    const result = await db.query(`
      SELECT id, name, slug, description, price_monthly, price_annual,
             stripe_price_id, stripe_price_id_annual, active, display_order, created_at, updated_at
      FROM products
      ORDER BY display_order ASC, name ASC
    `);

    return success(c, {
      products: result.rows.map(row => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description,
        priceMonthly: row.price_monthly,
        priceAnnual: row.price_annual,
        stripePriceId: row.stripe_price_id,
        stripePriceIdAnnual: row.stripe_price_id_annual,
        active: row.active,
        displayOrder: row.display_order,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  } catch (error) {
    console.error('[Admin] Error fetching products:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch products');
  }
});

/**
 * PATCH /admin/products/:slug
 *
 * Update a product (admin only)
 */
admin.patch('/products/:slug', requireAdmin, validate(updateProductSchema), async (c) => {
  const adminId = c.get('adminId');
  const slug = c.req.param('slug')!;
  const data = c.get('validatedData') as z.infer<typeof updateProductSchema>;
  const db = c.get('db');

  try {
    // Check if product exists
    const existingResult = await db.query('SELECT * FROM products WHERE slug = $1', [slug]);

    if (existingResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Product not found');
    }

    const oldValues = existingResult.rows[0];

    // Build update query
    const updates: string[] = [];
    const values: unknown[] = [];
    let paramCount = 1;

    if (data.priceMonthly !== undefined) {
      updates.push(`price_monthly = $${paramCount++}`);
      values.push(data.priceMonthly);
    }
    if (data.priceAnnual !== undefined) {
      updates.push(`price_annual = $${paramCount++}`);
      values.push(data.priceAnnual);
    }
    if (data.name !== undefined) {
      updates.push(`name = $${paramCount++}`);
      values.push(data.name);
    }
    if (data.description !== undefined) {
      updates.push(`description = $${paramCount++}`);
      values.push(data.description);
    }
    if (data.active !== undefined) {
      updates.push(`active = $${paramCount++}`);
      values.push(data.active);
    }

    if (updates.length === 0) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'No fields to update');
    }

    values.push(slug);

    const result = await db.query(
      `UPDATE products SET ${updates.join(', ')}, updated_at = NOW()
       WHERE slug = $${paramCount}
       RETURNING id, name, slug, price_monthly, price_annual, active, updated_at`,
      values
    );

    // Log action
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, old_values, new_values)
       VALUES ('product_updated', 'product', $1, $2, $3, $4, $5)`,
      [result.rows[0].id, adminId, ipAddress, JSON.stringify({
        priceMonthly: oldValues.price_monthly,
        priceAnnual: oldValues.price_annual,
        name: oldValues.name,
        active: oldValues.active,
      }), JSON.stringify(data)]
    );

    console.log(`[Admin] Product "${slug}" updated by admin ${adminId}:`, data);

    return success(c, {
      message: 'Product updated successfully',
      product: {
        id: result.rows[0].id,
        name: result.rows[0].name,
        slug: result.rows[0].slug,
        priceMonthly: result.rows[0].price_monthly,
        priceAnnual: result.rows[0].price_annual,
        active: result.rows[0].active,
        updatedAt: result.rows[0].updated_at,
      },
    });
  } catch (error) {
    console.error('[Admin] Error updating product:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update product');
  }
});

// =============================================================================
// TRIAL ENDING EMAIL MANAGEMENT FOR WORKSHOP
// =============================================================================

/**
 * GET /api/admin/workshops/:workshopId/trial-ending-preview
 *
 * PREVIEW who would receive the trial ending email - NO emails sent.
 * Shows all enrollees and their status so you can verify before sending.
 */
admin.get('/workshops/:workshopId/trial-ending-preview', requireAdmin, async (c) => {
  const workshopId = c.req.param('workshopId')!;
  const db = c.get('db');

  try {
    // Find the workshop
    const workshopResult = await db.query(
      `SELECT id, cohort_name, workshop_name
       FROM workshops
       WHERE id = $1 OR cohort_name = $1 OR slug = $1`,
      [workshopId]
    );

    if (workshopResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, `Workshop not found: ${workshopId}`);
    }

    const workshop = workshopResult.rows[0];

    // Get ALL enrollees with detailed status info
    const enrollmentsResult = await db.query(
      `SELECT
         we.id as enrollment_id,
         we.user_id,
         we.trial_expires_at,
         we.converted_to_paid_at,
         we.status as enrollment_status,
         u.email,
         u.first_name,
         u.last_name,
         (SELECT up.status FROM user_products up WHERE up.user_id = we.user_id AND up.status = 'active' LIMIT 1) as active_subscription,
         (SELECT se.status FROM scheduled_emails se WHERE se.enrollment_id = we.id AND se.email_type = 'trialEnding' ORDER BY se.created_at DESC LIMIT 1) as trial_email_status
       FROM workshop_enrollments we
       JOIN users u ON we.user_id = u.id
       WHERE we.workshop_id = $1
       ORDER BY u.email`,
      [workshop.id]
    );

    interface EmailPreviewEnrollee {
      email: string;
      firstName: string | null;
      lastName: string | null;
      trialExpiresAt: string | null;
      enrollmentStatus: string;
      convertedToPaid: boolean;
      hasActiveSubscription: boolean;
      trialEmailStatus: string;
      excludeReason?: string;
    }
    const allEnrollees: EmailPreviewEnrollee[] = [];
    const wouldReceive: EmailPreviewEnrollee[] = [];
    const excluded: EmailPreviewEnrollee[] = [];

    for (const row of enrollmentsResult.rows) {
      const enrollee = {
        email: row.email,
        firstName: row.first_name,
        lastName: row.last_name,
        trialExpiresAt: row.trial_expires_at,
        enrollmentStatus: row.enrollment_status,
        convertedToPaid: row.converted_to_paid_at ? true : false,
        hasActiveSubscription: row.active_subscription === 'active',
        trialEmailStatus: row.trial_email_status || 'not_scheduled',
      };

      allEnrollees.push(enrollee);

      // Determine if they would receive the email
      const reasons: string[] = [];

      if (row.converted_to_paid_at) {
        reasons.push('already_converted_to_paid');
      }
      if (row.active_subscription === 'active') {
        reasons.push('has_active_subscription');
      }
      if (row.trial_email_status === 'sent') {
        reasons.push('email_already_sent');
      }
      if (row.trial_email_status === 'pending') {
        reasons.push('email_already_scheduled');
      }
      if (row.enrollment_status !== 'active') {
        reasons.push(`enrollment_status_is_${row.enrollment_status}`);
      }

      if (reasons.length === 0) {
        wouldReceive.push(enrollee);
      } else {
        excluded.push({ ...enrollee, excludeReason: reasons.join(', ') });
      }
    }

    return success(c, {
      workshop: {
        id: workshop.id,
        cohortName: workshop.cohort_name,
        workshopName: workshop.workshop_name,
      },
      summary: {
        totalEnrollees: allEnrollees.length,
        wouldReceiveEmail: wouldReceive.length,
        excluded: excluded.length,
      },
      wouldReceive,
      excluded,
    });
  } catch (error) {
    console.error('[Admin] Error previewing trial ending emails:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to preview trial ending emails');
  }
});

/**
 * POST /api/admin/send-trial-ending-to-list
 *
 * Send trial ending email to a SPECIFIC list of email addresses.
 * Simple and direct - no complex filtering.
 */
admin.post('/send-trial-ending-to-list', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    const body = await c.req.json();
    const { emails, workshopCohortName, customTemplate, confirm } = body;

    if (confirm !== 'SEND_NOW') {
      return badRequest(c, ErrorCodes.INVALID_INPUT, 'Must include confirm: "SEND_NOW" to send emails');
    }

    if (!emails || !Array.isArray(emails) || emails.length === 0) {
      return badRequest(c, ErrorCodes.INVALID_INPUT, 'Must provide "emails" array');
    }

    if (!workshopCohortName) {
      return badRequest(c, ErrorCodes.INVALID_INPUT, 'Must provide "workshopCohortName"');
    }

    // Get workshop
    const workshopResult = await db.query(
      `SELECT id, cohort_name, workshop_name, custom_email_templates FROM workshops WHERE cohort_name = $1`,
      [workshopCohortName]
    );

    if (workshopResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, `Workshop not found: ${workshopCohortName}`);
    }

    const workshop = workshopResult.rows[0];

    // Update template if provided
    if (customTemplate) {
      const existingTemplates = workshop.custom_email_templates || {};
      const updatedTemplates = { ...existingTemplates, trialEnding: customTemplate };
      await db.query(
        `UPDATE workshops SET custom_email_templates = $1, updated_at = NOW() WHERE id = $2`,
        [JSON.stringify(updatedTemplates), workshop.id]
      );
    }

    // Get enrollments for these specific emails
    const enrollmentsResult = await db.query(
      `SELECT we.id as enrollment_id, we.user_id, we.trial_expires_at, u.email, u.first_name
       FROM workshop_enrollments we
       JOIN users u ON we.user_id = u.id
       WHERE we.workshop_id = $1 AND LOWER(u.email) = ANY($2)`,
      [workshop.id, emails.map((e: string) => e.toLowerCase())]
    );

    // Schedule for immediate send
    const sendTime = new Date();
    sendTime.setMinutes(sendTime.getMinutes() + 1);

    const sent: string[] = [];
    const notFoundList: string[] = [];

    // Track which emails we found
    const foundEmails = new Set(enrollmentsResult.rows.map((r: { email: string }) => r.email.toLowerCase()));

    for (const email of emails) {
      if (!foundEmails.has(email.toLowerCase())) {
        notFoundList.push(email);
      }
    }

    for (const enrollment of enrollmentsResult.rows) {
      await db.query(
        `INSERT INTO scheduled_emails
         (enrollment_id, workshop_id, user_id, email_type, recipient_email, scheduled_for, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending')
         ON CONFLICT DO NOTHING`,
        [enrollment.enrollment_id, workshop.id, enrollment.user_id, 'trialEnding', enrollment.email, sendTime.toISOString()]
      );
      sent.push(enrollment.email);
    }

    console.log(`[Admin] Scheduled trial ending emails for: ${sent.join(', ')}`);

    return success(c, {
      message: `Scheduled ${sent.length} emails for immediate delivery`,
      sent,
      notFoundInWorkshop: notFoundList,
      scheduledFor: sendTime.toISOString(),
    });
  } catch (error) {
    console.error('[Admin] Error sending trial ending emails:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to send trial ending emails');
  }
});

/**
 * POST /api/admin/workshops/:workshopId/send-trial-ending-now
 *
 * SEND trial ending email IMMEDIATELY to eligible enrollees.
 * Requires confirmation in request body.
 */
admin.post('/workshops/:workshopId/send-trial-ending-now', requireAdmin, async (c) => {
  const workshopId = c.req.param('workshopId')!;
  const db = c.get('db');

  try {
    const body = await c.req.json();

    // Require explicit confirmation
    if (body.confirm !== 'SEND_NOW') {
      return badRequest(c, ErrorCodes.INVALID_INPUT, 'Must include { "confirm": "SEND_NOW" } to send emails');
    }

    const customTemplate = body.customTemplate;

    // Find the workshop
    const workshopResult = await db.query(
      `SELECT id, cohort_name, workshop_name, custom_email_templates
       FROM workshops
       WHERE id = $1 OR cohort_name = $1 OR slug = $1`,
      [workshopId]
    );

    if (workshopResult.rowCount === 0) {
      return notFound(c, ErrorCodes.NOT_FOUND, `Workshop not found: ${workshopId}`);
    }

    const workshop = workshopResult.rows[0];

    // Update template if provided
    if (customTemplate) {
      const existingTemplates = workshop.custom_email_templates || {};
      const updatedTemplates = {
        ...existingTemplates,
        trialEnding: customTemplate,
      };

      await db.query(
        `UPDATE workshops SET custom_email_templates = $1, updated_at = NOW() WHERE id = $2`,
        [JSON.stringify(updatedTemplates), workshop.id]
      );
      console.log('[Admin] Updated workshop trial ending template');
    }

    // Find eligible enrollees
    const enrollmentsResult = await db.query(
      `SELECT
         we.id as enrollment_id,
         we.user_id,
         we.trial_expires_at,
         u.email,
         u.first_name
       FROM workshop_enrollments we
       JOIN users u ON we.user_id = u.id
       WHERE we.workshop_id = $1
         AND we.status = 'active'
         AND we.converted_to_paid_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM user_products up
           WHERE up.user_id = we.user_id
             AND up.status = 'active'
         )
         AND NOT EXISTS (
           SELECT 1 FROM scheduled_emails se
           WHERE se.enrollment_id = we.id
             AND se.email_type = 'trialEnding'
             AND se.status IN ('pending', 'sent')
         )`,
      [workshop.id]
    );

    // Schedule for immediate send (1 minute from now to let cron pick it up)
    const sendTime = new Date();
    sendTime.setMinutes(sendTime.getMinutes() + 1);

    const results: Array<{ email: string; firstName: string | null }> = [];

    for (const enrollment of enrollmentsResult.rows) {
      await db.query(
        `INSERT INTO scheduled_emails
         (enrollment_id, workshop_id, user_id, email_type, recipient_email, scheduled_for, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending')`,
        [
          enrollment.enrollment_id,
          workshop.id,
          enrollment.user_id,
          'trialEnding',
          enrollment.email,
          sendTime.toISOString(),
        ]
      );
      results.push({ email: enrollment.email, firstName: enrollment.first_name });
    }

    console.log(`[Admin] Scheduled ${results.length} trial ending emails for immediate send`);

    return success(c, {
      message: `Scheduled ${results.length} trial ending emails for immediate delivery`,
      scheduledFor: sendTime.toISOString(),
      recipients: results,
    });
  } catch (error) {
    console.error('[Admin] Error sending trial ending emails:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to send trial ending emails');
  }
});

// =============================================================================
// LIFETIME ACCESS CODES
// =============================================================================

/**
 * GET /admin/lifetime-codes
 *
 * List all lifetime codes with stats
 */
admin.get('/lifetime-codes', requireAdmin, async (c) => {
  const db = c.get('db');
  const includeInactive = c.req.query('includeInactive') === 'true';

  try {
    const codes = await getLifetimeCodes(db, includeInactive);
    return success(c, { codes });
  } catch (error) {
    console.error('[Admin] Error fetching lifetime codes:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch lifetime codes');
  }
});

/**
 * POST /admin/lifetime-codes
 *
 * Create a new lifetime code
 */
admin.post('/lifetime-codes', requireAdmin, async (c) => {
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    const body = await c.req.json();
    const { name, productIds, maxRedemptions, expiresAt, notes, customCode } = body;

    if (!name || !productIds || !Array.isArray(productIds) || productIds.length === 0) {
      return badRequest(c, ErrorCodes.INVALID_INPUT, 'Name and at least one product are required');
    }

    const result = await createLifetimeCode(db, adminId, {
      name,
      productIds,
      maxRedemptions: maxRedemptions || null,
      expiresAt: expiresAt || null,
      notes: notes || null,
      customCode: customCode || undefined,
    });

    if (!result.success) {
      return badRequest(c, ErrorCodes.INVALID_INPUT, result.error || 'Failed to create code');
    }

    return success(c, {
      code: result.code,
      redemptionUrl: `https://app.audacious.money/redeem?code=${result.code?.code}`,
    });
  } catch (error) {
    console.error('[Admin] Error creating lifetime code:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to create lifetime code');
  }
});

/**
 * GET /admin/lifetime-codes/:id
 *
 * Get a single code with redemption details
 */
admin.get('/lifetime-codes/:id', requireAdmin, async (c) => {
  const db = c.get('db');
  const codeId = c.req.param('id')!;

  try {
    const details = await getLifetimeCodeDetails(db, codeId);

    if (!details) {
      return notFound(c, ErrorCodes.NOT_FOUND, 'Code not found');
    }

    return success(c, {
      code: details.code,
      redemptions: details.redemptions,
      redemptionUrl: `https://app.audacious.money/redeem?code=${details.code.code}`,
    });
  } catch (error) {
    console.error('[Admin] Error fetching lifetime code details:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch code details');
  }
});

/**
 * PATCH /admin/lifetime-codes/:id
 *
 * Update a lifetime code
 */
admin.patch('/lifetime-codes/:id', requireAdmin, async (c) => {
  const db = c.get('db');
  const codeId = c.req.param('id')!;

  try {
    const body = await c.req.json();
    const { name, maxRedemptions, expiresAt, notes, isActive } = body;

    const result = await updateLifetimeCode(db, codeId, {
      name,
      maxRedemptions,
      expiresAt,
      notes,
      isActive,
    });

    if (!result.success) {
      return badRequest(c, ErrorCodes.INVALID_INPUT, result.error || 'Failed to update code');
    }

    return success(c, { message: 'Code updated successfully' });
  } catch (error) {
    console.error('[Admin] Error updating lifetime code:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to update code');
  }
});

/**
 * DELETE /admin/lifetime-codes/:id
 *
 * Deactivate a lifetime code (soft delete)
 */
admin.delete('/lifetime-codes/:id', requireAdmin, async (c) => {
  const db = c.get('db');
  const codeId = c.req.param('id')!;

  try {
    const result = await deactivateLifetimeCode(db, codeId);

    if (!result.success) {
      return badRequest(c, ErrorCodes.INVALID_INPUT, result.error || 'Failed to deactivate code');
    }

    return success(c, { message: 'Code deactivated successfully' });
  } catch (error) {
    console.error('[Admin] Error deactivating lifetime code:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to deactivate code');
  }
});

// =============================================================================
// USER DELETION MANAGEMENT (Phase 6: Admin Dashboard Updates)
// =============================================================================

/**
 * GET /admin/deletion-stats
 *
 * Get statistics about user deletions (admin only)
 * Returns total deletions, breakdown by requestor (user vs admin),
 * and recent deletion activity.
 *
 * Query params:
 * - since: ISO date string (default: 30 days ago)
 */
admin.get('/deletion-stats', requireAdmin, async (c) => {
  const db = c.get('db');

  try {
    // Parse optional since date
    const sinceParam = c.req.query('since');
    const since = sinceParam ? new Date(sinceParam) : undefined;

    // Validate date if provided
    if (sinceParam && isNaN(since!.getTime())) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Invalid date format for "since" parameter');
    }

    const stats = await getDeletionStats(db, since);

    // Also get all-time total for context
    const allTimeResult = await db.query(
      `SELECT COUNT(*) as count FROM users WHERE account_status = 'deleted'`
    );
    const allTimeTotal = parseInt(allTimeResult.rows[0]?.count || '0');

    return success(c, {
      ...stats,
      allTimeTotal,
      queryPeriod: {
        since: since || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        isDefaultPeriod: !sinceParam,
      },
    });
  } catch (error) {
    console.error('[Admin] Error fetching deletion stats:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch deletion statistics');
  }
});

/**
 * POST /admin/check-email-hash
 *
 * Check if an email matches a previously deleted account (fraud detection)
 * This is an admin-only tool for investigating potential abuse.
 *
 * Request body:
 * - email: The email address to check
 *
 * Returns:
 * - matched: boolean
 * - gracefulExitId: string | null (if matched)
 * - deletedAt: ISO date string | null (if matched)
 */
admin.post('/check-email-hash', requireAdmin, async (c) => {
  const db = c.get('db');
  const adminId = c.get('adminId');

  try {
    const body = await c.req.json();
    const { email } = body;

    if (!email || typeof email !== 'string') {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Email is required');
    }

    // Basic email format validation
    if (!email.includes('@')) {
      return badRequest(c, ErrorCodes.VALIDATION_ERROR, 'Invalid email format');
    }

    const result = await checkEmailHashMatch(db, email);

    // Log this lookup in the audit log (security-sensitive action)
    const ipAddress =
      (c.req.header('x-forwarded-for')?.split(',')[0] ?? '').trim() ||
      c.req.header('x-real-ip') ||
      c.req.header('cf-connecting-ip') ||
      '';

    await db.query(
      `INSERT INTO admin_audit_log (action, resource_type, resource_id, admin_user_id, ip_address, new_values)
       VALUES ('email_hash_lookup', 'fraud_detection', $1, $2, $3, $4)`,
      [
        result.gracefulExitId || 'no_match',
        adminId,
        ipAddress,
        JSON.stringify({
          matched: result.matched,
          // Don't log the actual email for privacy - just note if it was found
          lookupPerformed: true,
        }),
      ]
    );

    return success(c, {
      matched: result.matched,
      gracefulExitId: result.gracefulExitId,
      deletedAt: result.deletedAt,
      message: result.matched
        ? `This email was previously associated with deleted account ${result.gracefulExitId}`
        : 'No matching deleted account found',
    });
  } catch (error) {
    console.error('[Admin] Error checking email hash:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to check email hash');
  }
});

/**
 * GET /admin/deleted-users
 *
 * List all deleted users with their GracefulExit IDs
 * Convenience endpoint for browsing deleted accounts
 *
 * Query params:
 * - page: number (default: 1)
 * - pageSize: number (default: 50, max: 100)
 * - search: string (search by GracefulExit ID)
 */
admin.get('/deleted-users', requireAdmin, async (c) => {
  const db = c.get('db');

  const search = c.req.query('search')?.toLowerCase();
  const page = parseInt(c.req.query('page') || '1');
  const pageSize = Math.min(parseInt(c.req.query('pageSize') || '50'), 100);
  const offset = (page - 1) * pageSize;

  try {
    // Build search condition
    const conditions: string[] = [`account_status = 'deleted'`];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (search) {
      conditions.push(`LOWER(graceful_exit_id) LIKE $${paramIndex}`);
      params.push(`%${search}%`);
      paramIndex++;
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    // Get total count
    const countResult = await db.query(
      `SELECT COUNT(*) FROM users ${whereClause}`,
      params
    );
    const total = parseInt(countResult.rows[0].count);

    // Get deleted users
    const result = await db.query(
      `SELECT
        id,
        graceful_exit_id,
        support_key,
        deleted_at,
        deletion_reason,
        deletion_requested_by,
        deletion_admin_id,
        email_hash,
        created_at,
        last_login_at
       FROM users
       ${whereClause}
       ORDER BY deleted_at DESC
       LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, pageSize, offset]
    );

    // Get admin names for admin-initiated deletions
    const adminIds = [...new Set(result.rows.map(r => r.deletion_admin_id).filter(Boolean))];
    let adminNames: Record<string, string> = {};
    if (adminIds.length > 0) {
      const adminResult = await db.query(
        `SELECT id, first_name, last_name FROM admin_users WHERE id = ANY($1)`,
        [adminIds]
      );
      adminNames = Object.fromEntries(
        adminResult.rows.map(a => [a.id, `${a.first_name} ${a.last_name}`])
      );
    }

    return success(c, {
      deletedUsers: result.rows.map(row => ({
        id: row.id,
        gracefulExitId: row.graceful_exit_id,
        supportKey: row.support_key,
        deletedAt: row.deleted_at,
        deletionReason: row.deletion_reason,
        deletionRequestedBy: row.deletion_requested_by,
        deletionAdminId: row.deletion_admin_id,
        deletionAdminName: row.deletion_admin_id ? adminNames[row.deletion_admin_id] || null : null,
        emailHash: row.email_hash, // For fraud investigation
        createdAt: row.created_at,
        lastLoginAt: row.last_login_at,
      })),
      pagination: {
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      },
    });
  } catch (error) {
    console.error('[Admin] Error fetching deleted users:', error);
    return badRequest(c, ErrorCodes.INTERNAL_ERROR, 'Failed to fetch deleted users');
  }
});

export default admin;
