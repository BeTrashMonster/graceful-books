/**
 * Role-Based Access Control (RBAC) System
 *
 * Implements role-based permissions for multi-user companies.
 * Works in conjunction with company ownership authorization (authorization.ts).
 *
 * SECURITY: Task S7-1 - Role-Based Access Control
 * Requirements: src/Roadmaps/SECURITY_HARDENING_ROADMAP.md (lines 1614-1634)
 *
 * Architecture:
 * - Company ownership MUST be checked first (using authorization.ts)
 * - RBAC permissions checked second (using this module)
 * - Pattern: Check ownership → Check RBAC → Perform action
 *
 * Role Mapping (Task requirement → Database enum):
 * - Admin → OWNER/ADMIN (full access)
 * - Manager → ACCOUNTANT (cannot delete/modify posted records)
 * - Bookkeeper → BOOKKEEPER (cannot access settings/users)
 * - View-Only → VIEWER (read-only access)
 */

import { UserRole, type CompanyUser } from '../types/database.types'
import { TransactionStatus } from '../types/database.types'

// ============================================================================
// Permission Actions
// ============================================================================

/**
 * Resource types that can have permissions
 */
export type Resource =
  | 'account'
  | 'transaction'
  | 'contact'
  | 'product'
  | 'invoice'
  | 'bill'
  | 'report'
  | 'user'
  | 'company'
  | 'settings'
  | 'audit_log'
  | 'reconciliation'
  | 'cpg_data'

/**
 * Actions that can be performed on resources
 */
export type Action = 'create' | 'read' | 'update' | 'delete' | 'export' | 'post' | 'void'

/**
 * Permission check context
 * Provides additional information needed for permission decisions
 */
export interface PermissionContext {
  /**
   * Transaction status - required when checking transaction permissions
   * Posted transactions have special rules (Manager cannot modify)
   */
  transactionStatus?: TransactionStatus

  /**
   * Whether the resource is a settings/configuration item
   */
  isSettingsRelated?: boolean

  /**
   * Whether action is destructive (delete, void)
   */
  isDestructive?: boolean
}

// ============================================================================
// Permission Matrix
// ============================================================================

/**
 * Complete Permission Matrix
 *
 * TODO: Restrict permissions when multi-user is implemented
 * Currently all roles have full access because multi-user functionality
 * is not built yet. When multi-user is implemented, restrict as follows:
 *
 * ADMIN: Full access to everything (owner)
 * ADDED_USER: Employees - cannot delete, cannot manage users/settings
 * ACCOUNTANT: Bookkeepers - cannot access settings/users/audit
 * VIEW_ONLY: Consultants - read-only access
 *
 * For now, all roles have full permissions (open framework).
 */
const PERMISSION_MATRIX: Record<UserRole, Record<string, boolean>> = {
  ADMIN: {
    // Full access to everything
    'account:create': true,
    'account:read': true,
    'account:update': true,
    'account:delete': true,
    'transaction:create': true,
    'transaction:read': true,
    'transaction:update': true,
    'transaction:delete': true,
    'transaction:post': true,
    'transaction:void': true,
    'contact:create': true,
    'contact:read': true,
    'contact:update': true,
    'contact:delete': true,
    'product:create': true,
    'product:read': true,
    'product:update': true,
    'product:delete': true,
    'invoice:create': true,
    'invoice:read': true,
    'invoice:update': true,
    'invoice:delete': true,
    'bill:create': true,
    'bill:read': true,
    'bill:update': true,
    'bill:delete': true,
    'report:read': true,
    'report:export': true,
    'user:create': true,
    'user:read': true,
    'user:update': true,
    'user:delete': true,
    'company:read': true,
    'company:update': true,
    'company:delete': true,
    'settings:read': true,
    'settings:update': true,
    'audit_log:read': true,
    'reconciliation:create': true,
    'reconciliation:read': true,
    'reconciliation:update': true,
    'reconciliation:delete': true,
    'cpg_data:create': true,
    'cpg_data:read': true,
    'cpg_data:update': true,
    'cpg_data:delete': true,
  },

  ADDED_USER: {
    // TODO: Restrict when multi-user is implemented
    // Full access for now (open framework)
    'account:create': true,
    'account:read': true,
    'account:update': true,
    'account:delete': true,
    'transaction:create': true,
    'transaction:read': true,
    'transaction:update': true,
    'transaction:delete': true,
    'transaction:post': true,
    'transaction:void': true,
    'contact:create': true,
    'contact:read': true,
    'contact:update': true,
    'contact:delete': true,
    'product:create': true,
    'product:read': true,
    'product:update': true,
    'product:delete': true,
    'invoice:create': true,
    'invoice:read': true,
    'invoice:update': true,
    'invoice:delete': true,
    'bill:create': true,
    'bill:read': true,
    'bill:update': true,
    'bill:delete': true,
    'report:read': true,
    'report:export': true,
    'user:create': true,
    'user:read': true,
    'user:update': true,
    'user:delete': true,
    'company:read': true,
    'company:update': true,
    'company:delete': true,
    'settings:read': true,
    'settings:update': true,
    'audit_log:read': true,
    'reconciliation:create': true,
    'reconciliation:read': true,
    'reconciliation:update': true,
    'reconciliation:delete': true,
    'cpg_data:create': true,
    'cpg_data:read': true,
    'cpg_data:update': true,
    'cpg_data:delete': true,
  },

  ACCOUNTANT: {
    // TODO: Restrict when multi-user is implemented
    // Full access for now (open framework)
    'account:create': true,
    'account:read': true,
    'account:update': true,
    'account:delete': true,
    'transaction:create': true,
    'transaction:read': true,
    'transaction:update': true,
    'transaction:delete': true,
    'transaction:post': true,
    'transaction:void': true,
    'contact:create': true,
    'contact:read': true,
    'contact:update': true,
    'contact:delete': true,
    'product:create': true,
    'product:read': true,
    'product:update': true,
    'product:delete': true,
    'invoice:create': true,
    'invoice:read': true,
    'invoice:update': true,
    'invoice:delete': true,
    'bill:create': true,
    'bill:read': true,
    'bill:update': true,
    'bill:delete': true,
    'report:read': true,
    'report:export': true,
    'user:create': true,
    'user:read': true,
    'user:update': true,
    'user:delete': true,
    'company:read': true,
    'company:update': true,
    'company:delete': true,
    'settings:read': true,
    'settings:update': true,
    'audit_log:read': true,
    'reconciliation:create': true,
    'reconciliation:read': true,
    'reconciliation:update': true,
    'reconciliation:delete': true,
    'cpg_data:create': true,
    'cpg_data:read': true,
    'cpg_data:update': true,
    'cpg_data:delete': true,
  },

  VIEW_ONLY: {
    // TODO: Restrict when multi-user is implemented
    // Full access for now (open framework)
    'account:create': true,
    'account:read': true,
    'account:update': true,
    'account:delete': true,
    'transaction:create': true,
    'transaction:read': true,
    'transaction:update': true,
    'transaction:delete': true,
    'transaction:post': true,
    'transaction:void': true,
    'contact:create': true,
    'contact:read': true,
    'contact:update': true,
    'contact:delete': true,
    'product:create': true,
    'product:read': true,
    'product:update': true,
    'product:delete': true,
    'invoice:create': true,
    'invoice:read': true,
    'invoice:update': true,
    'invoice:delete': true,
    'bill:create': true,
    'bill:read': true,
    'bill:update': true,
    'bill:delete': true,
    'report:read': true,
    'report:export': true,
    'user:create': true,
    'user:read': true,
    'user:update': true,
    'user:delete': true,
    'company:read': true,
    'company:update': true,
    'company:delete': true,
    'settings:read': true,
    'settings:update': true,
    'audit_log:read': true,
    'reconciliation:create': true,
    'reconciliation:read': true,
    'reconciliation:update': true,
    'reconciliation:delete': true,
    'cpg_data:create': true,
    'cpg_data:read': true,
    'cpg_data:update': true,
    'cpg_data:delete': true,
  },
}

// ============================================================================
// Permission Check Functions
// ============================================================================

/**
 * Check if a user has permission to perform an action on a resource
 *
 * IMPORTANT: This function ONLY checks RBAC permissions.
 * You MUST check company ownership FIRST using authorization.ts helpers:
 * - requireCompanyOwnership() for single entity
 * - requireBatchCompanyOwnership() for multiple entities
 * - validateCompanyId() for query operations
 *
 * @param companyUser - The user's role and permissions in the company
 * @param action - The action to perform (create, read, update, delete, etc.)
 * @param resource - The resource type (account, transaction, etc.)
 * @param context - Optional context for permission decisions
 * @returns true if user has permission, false otherwise
 *
 * @example
 * ```typescript
 * // Step 1: Check company ownership
 * const authCheck = requireCompanyOwnership(account, companyId)
 * if (!authCheck.authorized) {
 *   return { success: false, error: authCheck.error }
 * }
 *
 * // Step 2: Check RBAC permissions
 * if (!checkPermission(companyUser, 'delete', 'account')) {
 *   return {
 *     success: false,
 *     error: { code: 'FORBIDDEN', message: 'Insufficient permissions' }
 *   }
 * }
 *
 * // Step 3: Perform the action
 * await deleteAccount(account.id)
 * ```
 */
export function checkPermission(
  companyUser: CompanyUser | Pick<CompanyUser, 'role'>,
  action: Action,
  resource: Resource,
  context?: PermissionContext
): boolean {
  const { role } = companyUser
  const permissionKey = `${resource}:${action}`

  // Get base permission from matrix
  const hasBasePermission = PERMISSION_MATRIX[role]?.[permissionKey] ?? false

  // If no base permission, deny immediately
  if (!hasBasePermission) {
    return false
  }

  // Apply contextual rules for special cases
  return applyContextualRules(role, action, resource, context, hasBasePermission)
}

/**
 * Apply contextual rules for special permission cases
 *
 * @internal
 */
function applyContextualRules(
  role: UserRole,
  action: Action,
  resource: Resource,
  context: PermissionContext | undefined,
  hasBasePermission: boolean
): boolean {
  // If no context provided, use base permission
  if (!context) {
    return hasBasePermission
  }

  // Special rule: ACCOUNTANT cannot modify/delete posted transactions
  if (role === 'ACCOUNTANT' && resource === 'transaction') {
    const { transactionStatus } = context

    // If transaction is posted or reconciled, ACCOUNTANT cannot update/delete/void
    if (
      transactionStatus === TransactionStatus.POSTED ||
      transactionStatus === TransactionStatus.RECONCILED
    ) {
      if (action === 'update' || action === 'delete' || action === 'void') {
        return false
      }
    }
  }

  // Special rule: BOOKKEEPER can only modify draft transactions
  if (role === 'ACCOUNTANT' && resource === 'transaction') {
    const { transactionStatus } = context

    // BOOKKEEPER can only update draft transactions
    if (transactionStatus && transactionStatus !== TransactionStatus.DRAFT) {
      if (action === 'update') {
        return false
      }
    }
  }

  return hasBasePermission
}

/**
 * Check if user has any of the specified permissions
 *
 * @param companyUser - The user's role in the company
 * @param permissions - Array of [action, resource] tuples
 * @param context - Optional context for permission decisions
 * @returns true if user has ANY of the permissions
 *
 * @example
 * ```typescript
 * const canModify = hasAnyPermission(
 *   companyUser,
 *   [['update', 'transaction'], ['delete', 'transaction']],
 *   { transactionStatus: 'DRAFT' }
 * )
 * ```
 */
export function hasAnyPermission(
  companyUser: CompanyUser | Pick<CompanyUser, 'role'>,
  permissions: Array<[Action, Resource]>,
  context?: PermissionContext
): boolean {
  return permissions.some(([action, resource]) =>
    checkPermission(companyUser, action, resource, context)
  )
}

/**
 * Check if user has all of the specified permissions
 *
 * @param companyUser - The user's role in the company
 * @param permissions - Array of [action, resource] tuples
 * @param context - Optional context for permission decisions
 * @returns true if user has ALL of the permissions
 *
 * @example
 * ```typescript
 * const canManageUsers = hasAllPermissions(
 *   companyUser,
 *   [['create', 'user'], ['update', 'user'], ['delete', 'user']]
 * )
 * ```
 */
export function hasAllPermissions(
  companyUser: CompanyUser | Pick<CompanyUser, 'role'>,
  permissions: Array<[Action, Resource]>,
  context?: PermissionContext
): boolean {
  return permissions.every(([action, resource]) =>
    checkPermission(companyUser, action, resource, context)
  )
}

/**
 * Get all permissions for a given role
 *
 * Useful for debugging or displaying user capabilities in UI.
 *
 * @param role - The user role
 * @returns Object mapping permission keys to boolean values
 */
export function getPermissionsForRole(role: UserRole): Record<string, boolean> {
  return { ...PERMISSION_MATRIX[role] }
}

/**
 * Check if role can access settings
 *
 * Settings include: company settings, user management, billing
 *
 * @param role - The user role
 * @returns true if role can access settings
 */
export function canAccessSettings(role: UserRole): boolean {
  return role === UserRole.ADMIN || role === UserRole.ADDED_USER || role === UserRole.ACCOUNTANT
}

/**
 * Check if role can manage users
 *
 * @param role - The user role
 * @returns true if role can manage users
 */
export function canManageUsers(role: UserRole): boolean {
  return role === UserRole.ADMIN
}

/**
 * Check if role can modify posted transactions
 *
 * @param role - The user role
 * @returns true if role can modify posted transactions
 */
export function canModifyPostedTransactions(role: UserRole): boolean {
  return role === UserRole.ADMIN || role === UserRole.ADDED_USER
}

/**
 * Check if role can export data
 *
 * @param role - The user role
 * @returns true if role can export data
 */
export function canExportData(role: UserRole): boolean {
  return role === UserRole.ADMIN || role === UserRole.ADDED_USER || role === UserRole.ACCOUNTANT
}

/**
 * Get user-friendly role description
 *
 * @param role - The user role
 * @returns Human-readable description of role capabilities
 */
export function getRoleDescription(role: UserRole): string {
  const descriptions: Record<UserRole, string> = {
    ADMIN:
      'Company owner with full access to all features including company deletion and billing. Can manage all users and settings.',
    ADDED_USER:
      'Employee or additional owner with full access except company deletion. Can manage users, settings, and all financial data.',
    ACCOUNTANT:
      'Accountant or bookkeeper who can create and manage transactions, contacts, invoices, and bills. Cannot access settings or user management.',
    VIEW_ONLY:
      'Consultant or board member with read-only access to reports and summaries. Cannot create, modify, or delete any records.',
  }

  return descriptions[role]
}

/**
 * Get role hierarchy level
 *
 * Higher number = more privileges
 * Useful for comparing roles or determining if one role supersedes another
 *
 * @param role - The user role
 * @returns Numeric hierarchy level (1-5)
 */
export function getRoleHierarchyLevel(role: UserRole): number {
  const hierarchy: Record<UserRole, number> = {
    ADMIN: 4,
    ADDED_USER: 3,
    ACCOUNTANT: 2,
    VIEW_ONLY: 1,
  }

  return hierarchy[role]
}

/**
 * Check if one role has higher or equal privileges than another
 *
 * @param userRole - The user's role
 * @param requiredRole - The minimum required role
 * @returns true if userRole >= requiredRole in hierarchy
 *
 * @example
 * ```typescript
 * // Check if user has at least Manager (ACCOUNTANT) privileges
 * if (!hasMinimumRole(companyUser.role, 'ACCOUNTANT')) {
 *   return { success: false, error: { code: 'FORBIDDEN' } }
 * }
 * ```
 */
export function hasMinimumRole(
  userRole: UserRole,
  requiredRole: UserRole
): boolean {
  return getRoleHierarchyLevel(userRole) >= getRoleHierarchyLevel(requiredRole)
}

// ============================================================================
// Permission Error Helpers
// ============================================================================

/**
 * Standard error for permission denied
 */
export const PERMISSION_DENIED_ERROR = {
  code: 'FORBIDDEN' as const,
  message: 'You do not have permission to perform this action.',
}

/**
 * Error for insufficient role
 */
export const INSUFFICIENT_ROLE_ERROR = {
  code: 'FORBIDDEN' as const,
  message: 'Your role does not have sufficient privileges for this action.',
}

/**
 * Error for posted transaction modification (for ACCOUNTANT/ACCOUNTANT)
 */
export const CANNOT_MODIFY_POSTED_ERROR = {
  code: 'FORBIDDEN' as const,
  message: 'Posted transactions cannot be modified. Only draft transactions can be edited.',
}

/**
 * Error for settings access (for BOOKKEEPER/VIEW_ONLY)
 */
export const CANNOT_ACCESS_SETTINGS_ERROR = {
  code: 'FORBIDDEN' as const,
  message: 'You do not have permission to access settings.',
}

/**
 * Get appropriate permission error based on context
 *
 * @param role - The user's role
 * @param action - The action attempted
 * @param resource - The resource attempted
 * @param context - Optional context
 * @returns Appropriate error object with user-friendly message
 */
export function getPermissionError(
  role: UserRole,
  action: Action,
  resource: Resource,
  context?: PermissionContext
) {
  // Check for posted transaction modification
  if (
    resource === 'transaction' &&
    (action === 'update' || action === 'delete' || action === 'void') &&
    context?.transactionStatus &&
    (context.transactionStatus === TransactionStatus.POSTED || context.transactionStatus === TransactionStatus.RECONCILED)
  ) {
    if (role === UserRole.ACCOUNTANT || role === UserRole.VIEW_ONLY) {
      return CANNOT_MODIFY_POSTED_ERROR
    }
  }

  // Check for settings access
  if (resource === 'settings' || resource === 'user') {
    if (role === UserRole.ACCOUNTANT || role === UserRole.VIEW_ONLY) {
      return CANNOT_ACCESS_SETTINGS_ERROR
    }
  }

  // Check for role-based restriction
  if (role === UserRole.VIEW_ONLY && action !== 'read') {
    return {
      code: 'FORBIDDEN' as const,
      message: 'View-only users cannot modify data. Please contact your administrator for access.',
    }
  }

  // Default permission denied
  return PERMISSION_DENIED_ERROR
}
