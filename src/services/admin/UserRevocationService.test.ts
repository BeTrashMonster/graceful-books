/**
 * User Revocation Service Tests
 *
 * Tests for complete user revocation with key rotation.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  revokeUserAccess,
  verifyRevocationSecurity,
  getRevocationHistory,
} from './UserRevocationService'
import { db } from '../../db/database'
import type { User, Company, AuditAction, Transaction, AuditLog } from '../../types/database.types'
import * as KeyRotationService from '../backup/KeyRotationService'
import { ErrorCode, ErrorCategory } from '../../utils/errors'

// Mock the KeyRotationService
vi.mock('../backup/KeyRotationService', () => ({
  incrementKeyRotationEpoch: vi.fn(),
}))

const mockCompany: Partial<Company> = {
  id: 'company-1',
  name: 'Test Company',
  legal_name: 'Test Company LLC',
  fiscal_year_end: '12-31',
  currency: 'USD',
  key_rotation_epoch: 0,
  created_at: Date.now(),
  updated_at: Date.now(),
  deleted_at: null,
  version_vector: {},
}

const mockAdminUser: Partial<User> = {
  id: 'admin-1',
  email: 'admin@test.com',
  name: 'Admin User',
  created_at: Date.parse('2024-01-01'),
  updated_at: Date.parse('2024-01-01'),
  deleted_at: null,
  version_vector: {},
}

const mockUserToRevoke: Partial<User> = {
  id: 'user-to-revoke',
  email: 'revoke@test.com',
  name: 'User To Revoke',
  created_at: Date.parse('2024-01-01'),
  updated_at: Date.parse('2024-01-01'),
  deleted_at: null,
  version_vector: {},
}

const mockRemainingUser: Partial<User> = {
  id: 'remaining-user',
  email: 'remaining@test.com',
  name: 'Remaining User',
  created_at: Date.parse('2024-01-01'),
  updated_at: Date.parse('2024-01-01'),
  deleted_at: null,
  version_vector: {},
}

describe('UserRevocationService', () => {
  beforeEach(async () => {
    // Clear database
    await db.users.clear()
    await db.companies.clear()
    await db.auditLogs.clear()
    await db.transactions.clear()
    await db.accounts.clear()
    await db.contacts.clear()
    await db.invoices.clear()

    // Add test data
    await db.companies.add(mockCompany as Company)
    await db.users.bulkAdd([mockAdminUser as User, mockUserToRevoke as User, mockRemainingUser as User])

    // Reset mocks
    vi.clearAllMocks()
  })

  afterEach(async () => {
    await db.users.clear()
    await db.companies.clear()
    await db.auditLogs.clear()
  })

  describe('revokeUserAccess', () => {
    it('should successfully revoke user access', async () => {
      // Mock epoch increment
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      const result = await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
        generateExport: false,
      })

      expect(result.success).toBe(true)
      expect(result.userId).toBe('user-to-revoke')
      expect(result.newEpoch).toBe(1)
      expect(result.reencryptedRecords).toBeGreaterThanOrEqual(0)
      expect(result.notifiedUsers).toBe(2) // Admin + remaining user
    })

    it('should mark user as deleted (soft delete)', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      const revokedUser = await db.users.get('user-to-revoke')
      expect(revokedUser).toBeDefined()
      if (!revokedUser) return
      expect(revokedUser.deleted_at).toBeDefined()
      expect(revokedUser.deleted_at).toBeGreaterThan(0)
    })

    it('should increment key rotation epoch', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 5,
      })

      await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      expect(KeyRotationService.incrementKeyRotationEpoch).toHaveBeenCalledWith('company-1')
    })

    it('should create audit log entry', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
        reason: 'Employee departed',
      })

      const auditLogs = await db.auditLogs.toArray()
      expect(auditLogs.length).toBe(1)

      const log = auditLogs[0]
      expect(log).toBeDefined()
      if (!log) return
      expect(log.action).toBe('USER_REVOKED')
      expect(log.user_id).toBe('admin-1')
      expect(log.entity_id).toBe('user-to-revoke')
      expect(log.entity_type).toBe('user')
    })

    it('should return error if user not found', async () => {
      const result = await revokeUserAccess({
        userId: 'nonexistent-user',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      expect(result.success).toBe(false)
      expect(result.errors).toBeDefined()
      const firstError = result.errors?.[0]
      expect(firstError).toContain('User not found')
    })

    it('should return warning if user already revoked', async () => {
      // First revocation
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      // Attempt second revocation
      const result = await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      expect(result.success).toBe(false)
      expect(result.warnings).toBeDefined()
      const firstWarning = result.warnings?.[0]
      expect(firstWarning).toContain('already revoked')
    })

    it('should validate required parameters', async () => {
      const result = await revokeUserAccess({
        userId: '',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      expect(result.success).toBe(false)
      expect(result.errors).toBeDefined()
      const firstError = result.errors?.[0]
      expect(firstError).toContain('Missing required parameters')
    })

    it('should handle epoch increment failure', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: false,
        error: {
          code: ErrorCode.DATABASE_ERROR,
          category: ErrorCategory.DATABASE,
          message: 'Failed to increment epoch',
        },
      })

      const result = await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      expect(result.success).toBe(false)
      expect(result.errors).toBeDefined()
      const firstError = result.errors?.[0]
      expect(firstError).toContain('Failed to increment epoch')
    })

    it('should count records for re-encryption', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      // Add some test records
      await db.transactions.bulkAdd([
        {
          id: 'txn-1',
          company_id: 'company-1',
          description: 'Test Transaction',
          transaction_date: Date.now(),
          status: 'DRAFT',
          type: 'JOURNAL_ENTRY',
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
          version_vector: {},
        },
        {
          id: 'txn-2',
          company_id: 'company-1',
          description: 'Test Transaction 2',
          transaction_date: Date.now(),
          status: 'DRAFT',
          type: 'JOURNAL_ENTRY',
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
          version_vector: {},
        },
      ] as Transaction[])

      const result = await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      expect(result.reencryptedRecords).toBeGreaterThanOrEqual(2)
    })

    it('should include revocation reason in audit log', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
        reason: 'Security concern',
      })

      const auditLogs = await db.auditLogs.toArray()
      const log = auditLogs[0]
      expect(log).toBeDefined()
      if (!log) return
      const afterValuesStr = log.after_value
      expect(afterValuesStr).toBeDefined()
      if (!afterValuesStr) return
      const afterValues = JSON.parse(afterValuesStr)
      expect(afterValues.reason).toBe('Security concern')
    })

    it('should track export generation request', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
        generateExport: true,
      })

      const auditLogs = await db.auditLogs.toArray()
      const log = auditLogs[0]
      expect(log).toBeDefined()
      if (!log) return
      const afterValuesStr = log.after_value
      expect(afterValuesStr).toBeDefined()
      if (!afterValuesStr) return
      const afterValues = JSON.parse(afterValuesStr)
      expect(afterValues.exportGenerated).toBe(true)
    })
  })

  describe('verifyRevocationSecurity', () => {
    it('should return false for revoked user', async () => {
      // Revoke user
      await db.users.update('user-to-revoke', {
        deleted_at: Date.now(),
      })

      const result = await verifyRevocationSecurity('user-to-revoke', 'company-1')

      expect(result.canAccessData).toBe(false)
      expect(result.reason).toContain('revoked')
    })

    it('should return true for active user', async () => {
      const result = await verifyRevocationSecurity('remaining-user', 'company-1')

      expect(result.canAccessData).toBe(true)
      expect(result.reason).toContain('granted')
    })

    it('should return false for nonexistent user', async () => {
      const result = await verifyRevocationSecurity('nonexistent', 'company-1')

      expect(result.canAccessData).toBe(false)
      expect(result.reason).toContain('not found')
    })

    it('should return false for user with deleted_at set', async () => {
      await db.users.update('user-to-revoke', {
        deleted_at: Date.now(),
      })

      const result = await verifyRevocationSecurity('user-to-revoke', 'company-1')

      expect(result.canAccessData).toBe(false)
      expect(result.reason).toBe('User is revoked (soft deleted)')
    })
  })

  describe('getRevocationHistory', () => {
    it('should return all revocation events for company', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      // Revoke first user
      await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      // Add another user and revoke them
      const anotherUser: Partial<User> = {
        id: 'another-user',
        email: 'another@test.com',
        name: 'Another User',
        created_at: Date.parse('2024-01-01'),
        updated_at: Date.parse('2024-01-01'),
        deleted_at: null,
        version_vector: {},
      }
      await db.users.add(anotherUser as User)

      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 2,
      })

      await revokeUserAccess({
        userId: 'another-user',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      const history = await getRevocationHistory('company-1')

      expect(history.length).toBe(2)
      const first = history[0]
      const second = history[1]
      expect(first).toBeDefined()
      expect(second).toBeDefined()
      if (!first || !second) return
      expect(first.action).toBe('USER_REVOKED')
      expect(second.action).toBe('USER_REVOKED')
    })

    it('should return empty array for company with no revocations', async () => {
      const history = await getRevocationHistory('company-1')
      expect(history.length).toBe(0)
    })

    it('should return revocations in reverse chronological order', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      // First revocation
      await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      // Wait a bit
      await new Promise((resolve) => setTimeout(resolve, 10))

      // Second revocation
      const anotherUser: Partial<User> = {
        id: 'another-user',
        email: 'another@test.com',
        name: 'Another User',
        created_at: Date.parse('2024-01-01'),
        updated_at: Date.parse('2024-01-01'),
        deleted_at: null,
        version_vector: {},
      }
      await db.users.add(anotherUser as User)

      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 2,
      })

      await revokeUserAccess({
        userId: 'another-user',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      const history = await getRevocationHistory('company-1')

      expect(history.length).toBe(2)
      const first = history[0]
      const second = history[1]
      expect(first).toBeDefined()
      expect(second).toBeDefined()
      if (!first || !second) return
      // Most recent first
      expect(first.entity_id).toBe('another-user')
      expect(second.entity_id).toBe('user-to-revoke')
    })

    it('should only return USER_REVOKED events', async () => {
      vi.mocked(KeyRotationService.incrementKeyRotationEpoch).mockResolvedValue({
        success: true,
        data: 1,
      })

      // Add a revocation
      await revokeUserAccess({
        userId: 'user-to-revoke',
        companyId: 'company-1',
        adminUserId: 'admin-1',
      })

      // Add a different type of audit log
      await db.auditLogs.add({
        id: 'audit-other',
        company_id: 'company-1',
        timestamp: Date.now(),
        user_id: 'admin-1',
        device_id: 'device-1',
        entity_type: 'TRANSACTION' as const,
        entity_id: 'txn-1',
        action: 'CREATE' as AuditAction,
        before_value: null,
        after_value: null,
        changed_fields: [],
        ip_address: null,
        user_agent: null,
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: null,
      } as AuditLog)

      const history = await getRevocationHistory('company-1')

      expect(history.length).toBe(1)
      const first = history[0]
      expect(first).toBeDefined()
      if (!first) return
      expect(first.action).toBe('USER_REVOKED')
    })
  })
})
