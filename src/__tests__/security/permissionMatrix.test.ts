/**
 * Permission Matrix Exhaustive Tests
 * Phase 1.4 - Foundation Security
 *
 * EVERY cell in the permission matrix must have a corresponding test.
 * This ensures 100% coverage of the permission model.
 *
 * @gate 1.4
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { UserRole, CompanyUser } from '../../types/database.types';
import { checkPermission, getPermissionsForRole, type Resource as _Resource, type Action as _Action } from '../../utils/rbac';
import {
  PermissionService,
  PermissionDeniedError,
  ALL_PERMISSIONS,
  ALL_ROLES,
  type RequestContext,
} from '../../services/permissions/permissionService';

// Expected permission matrix
// TODO: Update when multi-user is implemented with proper restrictions
// Currently all roles have full access (open framework)
const FULL_ACCESS_PERMISSIONS: Record<string, boolean> = {
  'transaction:create': true,
  'transaction:read': true,
  'transaction:update': true,
  'transaction:delete': true,
  'transaction:post': true,
  'transaction:void': true,
  'account:create': true,
  'account:read': true,
  'account:update': true,
  'account:delete': true,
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
};

const EXPECTED_PERMISSIONS: Record<UserRole, Record<string, boolean>> = {
  [UserRole.ADMIN]: { ...FULL_ACCESS_PERMISSIONS },
  [UserRole.ADDED_USER]: { ...FULL_ACCESS_PERMISSIONS },
  [UserRole.ACCOUNTANT]: { ...FULL_ACCESS_PERMISSIONS },
  [UserRole.VIEW_ONLY]: { ...FULL_ACCESS_PERMISSIONS },
};

// Helper to create mock company user
function createCompanyUser(role: UserRole): Pick<CompanyUser, 'role'> {
  return { role };
}

// Helper to create request context
function createRequestContext(role: UserRole, userId = 'user-1'): RequestContext {
  return {
    userId,
    sessionId: 'session-1',
    deviceId: 'device-1',
    companyId: 'company-1',
    companyUser: createCompanyUser(role),
  };
}

describe('GATE 1.4: Permission Matrix Exhaustive Tests', () => {
  describe('1.4.T.1: Role × Permission Matrix', () => {
    // Generate tests for every role × permission combination
    for (const role of ALL_ROLES) {
      describe(`Role: ${role}`, () => {
        for (const [action, resource] of ALL_PERMISSIONS) {
          const permission = `${resource}:${action}`;
          const shouldHave = EXPECTED_PERMISSIONS[role][permission] ?? false;

          it(`${shouldHave ? 'CAN' : 'CANNOT'} ${permission}`, () => {
            const companyUser = createCompanyUser(role);
            const result = checkPermission(companyUser, action, resource);

            expect(result).toBe(shouldHave);
          });
        }
      });
    }
  });

  describe('1.4.T.2: Permission Enforcement Location', () => {
    let permissionService: PermissionService;

    beforeEach(async () => {
      permissionService = new PermissionService('test-company');
      await permissionService.initialize();
    });

    // TODO: Enable when multi-user is implemented with proper restrictions
    // Currently all roles have full access (open framework)
    it.skip('permissions are checked at service layer (not just UI)', async () => {
      const context = createRequestContext(UserRole.VIEW_ONLY);

      // VIEWER trying to create transaction should throw
      await expect(
        permissionService.requirePermission(
          context,
          'create',
          'transaction',
          'txn-123',
          { amount: 100 }
        )
      ).rejects.toThrow(PermissionDeniedError);
    });

    // TODO: Enable when multi-user is implemented with proper restrictions
    it.skip('permission service returns proper error type', async () => {
      const context = createRequestContext(UserRole.ACCOUNTANT);

      try {
        await permissionService.requirePermission(
          context,
          'delete',
          'transaction',
          'txn-123'
        );
        expect.fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(PermissionDeniedError);
        expect((error as PermissionDeniedError).role).toBe('ACCOUNTANT');
        expect((error as PermissionDeniedError).permission).toBe('transaction:delete');
      }
    });

    // TODO: Update when multi-user is implemented
    // Currently all roles have full access, so hasPermission returns allowed=true
    it('permission check returns result object for soft checks', () => {
      const context = createRequestContext(UserRole.VIEW_ONLY);
      const result = permissionService.hasPermission(context, 'delete', 'account');

      // Open framework: all roles have full access
      expect(result.allowed).toBe(true);
      expect(result.role).toBe('VIEW_ONLY');
      expect(result.permission).toBe('account:delete');
    });

    it('allowed operations do not throw', async () => {
      const context = createRequestContext(UserRole.ADMIN);

      await expect(
        permissionService.requirePermission(
          context,
          'delete',
          'transaction',
          'txn-123',
          { id: 'txn-123' }
        )
      ).resolves.not.toThrow();
    });

    // Open framework: all roles can perform all operations
    it('all roles can perform operations (open framework)', async () => {
      for (const role of ALL_ROLES) {
        const context = createRequestContext(role);
        await expect(
          permissionService.requirePermission(
            context,
            'create',
            'transaction',
            'txn-open-framework'
          )
        ).resolves.not.toThrow();
      }
    });
  });

  describe('1.4.T.3: Sync Operation Permission Checks', () => {
    let permissionService: PermissionService;

    beforeEach(async () => {
      permissionService = new PermissionService('test-company');
      await permissionService.initialize();
    });

    // TODO: Enable when multi-user is implemented with proper restrictions
    // Currently all roles have full access (open framework)
    it.skip('validates sync operations against author role', async () => {
      const context = createRequestContext(UserRole.ADMIN);

      // VIEWER creating a sync operation should be rejected
      await expect(
        permissionService.validateSyncOperation(
          {
            author: 'viewer-user',
            authorRole: UserRole.VIEW_ONLY,
            action: 'create',
            resource: 'transaction',
            resourceId: 'txn-sync-123',
            timestamp: new Date().toISOString(),
            payload: { amount: 100 },
          },
          context
        )
      ).rejects.toThrow(PermissionDeniedError);
    });

    it('allows valid sync operations', async () => {
      const context = createRequestContext(UserRole.ADMIN);

      // ADMIN creating a sync operation should be allowed
      await expect(
        permissionService.validateSyncOperation(
          {
            author: 'admin-user',
            authorRole: UserRole.ADMIN,
            action: 'create',
            resource: 'transaction',
            resourceId: 'txn-sync-456',
            timestamp: new Date().toISOString(),
            payload: { amount: 200 },
          },
          context
        )
      ).resolves.not.toThrow();
    });

    // Open framework: all roles can sync operations
    it('all roles can sync operations (open framework)', async () => {
      const context = createRequestContext(UserRole.ADMIN);

      // VIEW_ONLY sync operation should be allowed in open framework
      await expect(
        permissionService.validateSyncOperation(
          {
            author: 'viewer-user',
            authorRole: UserRole.VIEW_ONLY,
            action: 'create',
            resource: 'transaction',
            resourceId: 'txn-sync-789',
            timestamp: new Date().toISOString(),
            payload: { amount: 300 },
          },
          context
        )
      ).resolves.not.toThrow();
    });

    // TODO: Enable when multi-user is implemented with proper restrictions
    it.skip('logs denied sync operations to audit trail', async () => {
      const context = createRequestContext(UserRole.ADMIN);

      try {
        await permissionService.validateSyncOperation(
          {
            author: 'viewer-user',
            authorRole: UserRole.VIEW_ONLY,
            action: 'delete',
            resource: 'account',
            resourceId: 'acct-sync-123',
            timestamp: new Date().toISOString(),
          },
          context
        );
      } catch {
        // Expected to throw
      }

      const auditChain = permissionService.getAuditChain();
      const entries = auditChain.getEntries();
      const deniedEntry = entries.find(e => e.policy_decision === 'denied');

      expect(deniedEntry).toBeDefined();
      expect(deniedEntry?.source).toBe('sync');
    });
  });

  describe('1.4.T.4: Violation Logging', () => {
    let permissionService: PermissionService;

    beforeEach(async () => {
      permissionService = new PermissionService('test-company');
      await permissionService.initialize();
    });

    // TODO: Enable when multi-user is implemented with proper restrictions
    // Currently all roles have full access (open framework), so no violations occur
    it.skip('all permission violations are logged to audit trail', async () => {
      const context = createRequestContext(UserRole.VIEW_ONLY);
      const auditChain = permissionService.getAuditChain();
      // const initialCount = auditChain.getEntries().length; // For future use

      // Attempt various violations
      const violations = [
        ['create', 'transaction'],
        ['update', 'account'],
        ['delete', 'contact'],
      ] as const;

      for (const [action, resource] of violations) {
        try {
          await permissionService.requirePermission(
            context,
            action,
            resource,
            `${resource}-test-${Date.now()}`
          );
        } catch {
          // Expected
        }
      }

      const entries = auditChain.getEntries();
      const deniedCount = entries.filter(e => e.policy_decision === 'denied').length;

      expect(deniedCount).toBe(violations.length);
    });

    // TODO: Enable when multi-user is implemented with proper restrictions
    it.skip('denied entries contain proper context', async () => {
      const context = createRequestContext(UserRole.ACCOUNTANT, 'bookkeeper-user-123');

      try {
        await permissionService.requirePermission(
          context,
          'delete',
          'transaction',
          'txn-to-delete-123'
        );
      } catch {
        // Expected
      }

      const auditChain = permissionService.getAuditChain();
      const entries = auditChain.getEntries();
      const deniedEntry = entries.find(e => e.policy_decision === 'denied');

      expect(deniedEntry).toBeDefined();
      expect(deniedEntry?.principal_chain).toContain('bookkeeper-user-123');
      expect(deniedEntry?.action).toBe('delete');
      expect(deniedEntry?.resource_type).toBe('transaction');
      expect(deniedEntry?.resource_id).toBe('txn-to-delete-123');
    });

    it('allowed entries are also logged', async () => {
      const context = createRequestContext(UserRole.ADMIN);

      await permissionService.requirePermission(
        context,
        'delete',
        'company',
        'company-123'
      );

      const auditChain = permissionService.getAuditChain();
      const entries = auditChain.getEntries();
      const allowedEntry = entries.find(
        e => e.policy_decision === 'allowed' && e.action === 'delete' && e.resource_type === 'company'
      );

      expect(allowedEntry).toBeDefined();
    });

    // Open framework: all operations are allowed and logged
    it('all operations logged as allowed (open framework)', async () => {
      const context = createRequestContext(UserRole.VIEW_ONLY);

      await permissionService.requirePermission(
        context,
        'create',
        'transaction',
        'txn-audit-test'
      );

      const auditChain = permissionService.getAuditChain();
      const entries = auditChain.getEntries();
      const allowedEntry = entries.find(
        e => e.policy_decision === 'allowed' && e.action === 'create' && e.resource_type === 'transaction'
      );

      expect(allowedEntry).toBeDefined();
    });
  });

  describe('1.4.T.5: Edge Cases', () => {
    let permissionService: PermissionService;

    beforeEach(async () => {
      permissionService = new PermissionService('test-company');
      await permissionService.initialize();
    });

    it('cannot escalate own permissions (self-escalation prevention)', () => {
      const context = createRequestContext(UserRole.ACCOUNTANT, 'user-123');

      // User trying to modify their own permissions
      const canModify = permissionService.canModifyOwnPermissions(context, 'user-123');

      expect(canModify).toBe(false);
    });

    it('can modify other users permissions if authorized', () => {
      const context = createRequestContext(UserRole.ADMIN, 'admin-user');

      // Admin modifying another user's permissions
      const canModify = permissionService.canModifyOwnPermissions(context, 'other-user');

      expect(canModify).toBe(true);
    });

    it('ADMIN can assign roles to others', () => {
      const context = createRequestContext(UserRole.ADMIN, 'owner-user');

      expect(permissionService.canAssignRole(context, UserRole.ADDED_USER)).toBe(true);
      expect(permissionService.canAssignRole(context, UserRole.ACCOUNTANT)).toBe(true);
      expect(permissionService.canAssignRole(context, UserRole.VIEW_ONLY)).toBe(true);
    });

    it('VIEW_ONLY cannot assign any role', () => {
      const context = createRequestContext(UserRole.VIEW_ONLY, 'viewer-user');

      expect(permissionService.canAssignRole(context, UserRole.VIEW_ONLY)).toBe(false);
      expect(permissionService.canAssignRole(context, UserRole.ACCOUNTANT)).toBe(false);
    });

    it('ACCOUNTANT cannot assign any role', () => {
      const context = createRequestContext(UserRole.ACCOUNTANT, 'accountant-user');

      expect(permissionService.canAssignRole(context, UserRole.VIEW_ONLY)).toBe(false);
    });

    // TODO: Restrict when multi-user is implemented
    // Open framework: all roles can delete company for now
    it('all roles can delete company (open framework)', () => {
      const adminUser = createCompanyUser(UserRole.ADMIN);
      const addedUser = createCompanyUser(UserRole.ADDED_USER);
      const accountantUser = createCompanyUser(UserRole.ACCOUNTANT);
      const viewOnlyUser = createCompanyUser(UserRole.VIEW_ONLY);

      // Open framework: all roles have full access
      expect(checkPermission(adminUser, 'delete', 'company')).toBe(true);
      expect(checkPermission(addedUser, 'delete', 'company')).toBe(true);
      expect(checkPermission(accountantUser, 'delete', 'company')).toBe(true);
      expect(checkPermission(viewOnlyUser, 'delete', 'company')).toBe(true);
    });
  });

  describe('1.4.T.6: Role Hierarchy (Open Framework)', () => {
    // TODO: Update these tests when multi-user is implemented
    // Currently all roles have equal permissions (open framework)

    it('all roles have equal permissions (open framework)', () => {
      const adminPerms = getPermissionsForRole(UserRole.ADMIN);
      const addedUserPerms = getPermissionsForRole(UserRole.ADDED_USER);
      const accountantPerms = getPermissionsForRole(UserRole.ACCOUNTANT);
      const viewOnlyPerms = getPermissionsForRole(UserRole.VIEW_ONLY);

      const adminCount = Object.values(adminPerms).filter(Boolean).length;
      const addedUserCount = Object.values(addedUserPerms).filter(Boolean).length;
      const accountantCount = Object.values(accountantPerms).filter(Boolean).length;
      const viewOnlyCount = Object.values(viewOnlyPerms).filter(Boolean).length;

      // Open framework: all roles have equal permissions
      expect(adminCount).toBe(addedUserCount);
      expect(addedUserCount).toBe(accountantCount);
      expect(accountantCount).toBe(viewOnlyCount);
    });

    it('ADMIN has more or equal permissions than ADDED_USER', () => {
      const adminPerms = getPermissionsForRole(UserRole.ADMIN);
      const addedUserPerms = getPermissionsForRole(UserRole.ADDED_USER);

      // Count true permissions
      const adminCount = Object.values(adminPerms).filter(Boolean).length;
      const addedUserCount = Object.values(addedUserPerms).filter(Boolean).length;

      expect(adminCount).toBeGreaterThanOrEqual(addedUserCount);
    });

    // TODO: Enable when multi-user is implemented with proper restrictions
    it.skip('ADDED_USER has more permissions than ACCOUNTANT', () => {
      const addedUserPerms = getPermissionsForRole(UserRole.ADDED_USER);
      const accountantPerms = getPermissionsForRole(UserRole.ACCOUNTANT);

      const addedUserCount = Object.values(addedUserPerms).filter(Boolean).length;
      const accountantCount = Object.values(accountantPerms).filter(Boolean).length;

      expect(addedUserCount).toBeGreaterThan(accountantCount);
    });

    // TODO: Enable when multi-user is implemented with proper restrictions
    it.skip('ACCOUNTANT has more permissions than VIEW_ONLY', () => {
      const accountantPerms = getPermissionsForRole(UserRole.ACCOUNTANT);
      const viewOnlyPerms = getPermissionsForRole(UserRole.VIEW_ONLY);

      const accountantCount = Object.values(accountantPerms).filter(Boolean).length;
      const viewOnlyCount = Object.values(viewOnlyPerms).filter(Boolean).length;

      expect(accountantCount).toBeGreaterThan(viewOnlyCount);
    });

    // TODO: Enable when multi-user is implemented with proper restrictions
    it.skip('VIEW_ONLY has minimal permissions (read-only)', () => {
      const viewerPerms = getPermissionsForRole(UserRole.VIEW_ONLY);

      // VIEW_ONLY should have no create/update/delete permissions
      const writePerms = Object.entries(viewerPerms)
        .filter(([key]) => key.includes(':create') || key.includes(':update') || key.includes(':delete'))
        .filter(([, value]) => value);

      expect(writePerms.length).toBe(0);
    });

    // Open framework: VIEW_ONLY has full permissions
    it('VIEW_ONLY has full permissions (open framework)', () => {
      const viewerPerms = getPermissionsForRole(UserRole.VIEW_ONLY);

      // Open framework: VIEW_ONLY has all permissions including write
      const writePerms = Object.entries(viewerPerms)
        .filter(([key]) => key.includes(':create') || key.includes(':update') || key.includes(':delete'))
        .filter(([, value]) => value);

      expect(writePerms.length).toBeGreaterThan(0);
    });
  });

  describe('1.4.T.7: Test Coverage Completeness', () => {
    it('all roles are tested', () => {
      const testedRoles = new Set(ALL_ROLES);

      expect(testedRoles.has(UserRole.ADMIN)).toBe(true);
      expect(testedRoles.has(UserRole.ADDED_USER)).toBe(true);
      expect(testedRoles.has(UserRole.ACCOUNTANT)).toBe(true);
      expect(testedRoles.has(UserRole.VIEW_ONLY)).toBe(true);
      expect(testedRoles.size).toBe(4);
    });

    it('all permissions are tested', () => {
      const testedPermissions = ALL_PERMISSIONS.map(([action, resource]) => `${resource}:${action}`);

      // Core permissions should be covered
      expect(testedPermissions).toContain('transaction:create');
      expect(testedPermissions).toContain('transaction:read');
      expect(testedPermissions).toContain('transaction:update');
      expect(testedPermissions).toContain('transaction:delete');
      expect(testedPermissions).toContain('account:create');
      expect(testedPermissions).toContain('user:create');
      expect(testedPermissions).toContain('settings:update');
      expect(testedPermissions).toContain('audit_log:read');
    });

    it('test count matches expected (roles × permissions)', () => {
      const expectedTestCount = ALL_ROLES.length * ALL_PERMISSIONS.length;

      // We should have at least this many permission tests
      // The actual count may be higher due to additional specific tests
      expect(expectedTestCount).toBe(4 * 42); // 4 roles × 42 permissions = 168
    });
  });
});
