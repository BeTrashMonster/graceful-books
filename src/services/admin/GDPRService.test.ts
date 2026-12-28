/**
 * GDPR Service Tests
 *
 * Tests for GDPR Right to Erasure (Article 17) implementation.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  processGDPRErasureRequest,
  checkErasureEligibility,
  type GDPRErasureRequest,
} from './GDPRService'
import { db } from '../../db/database'
import type { User } from '../../types/database.types'
import * as RetentionService from '../retention.service'
import * as UserRevocationService from './UserRevocationService'

// Mock database
vi.mock('../../db/database', () => ({
  db: {
    users: {
      get: vi.fn(),
    },
    transactions: {
      get: vi.fn(),
      where: vi.fn(),
      toArray: vi.fn(),
      put: vi.fn(),
    },
    contacts: {
      get: vi.fn(),
      where: vi.fn(),
      toArray: vi.fn(),
      put: vi.fn(),
    },
    invoices: {
      get: vi.fn(),
      where: vi.fn(),
      toArray: vi.fn(),
      put: vi.fn(),
    },
    receipts: {
      get: vi.fn(),
      where: vi.fn(),
      toArray: vi.fn(),
      put: vi.fn(),
    },
  },
}))

// Mock retention service
vi.mock('../retention.service', () => ({
  purgeRecord: vi.fn(),
  getRetentionPolicy: vi.fn(),
}))

// Mock user revocation service - export a mock function even though the actual function may be private
vi.mock('./UserRevocationService', () => ({
  revokeUserAccess: vi.fn(),
  createRevocationAuditLog: vi.fn(), // For test purposes
}))

// Mock retention types
vi.mock('../../types/retention.types', async () => {
  const actual = await vi.importActual('../../types/retention.types')
  return {
    ...actual,
    LEGAL_MINIMUM_RETENTION_DAYS: 2555, // 7 years
    isEligibleForPurge: vi.fn(),
  }
})

import * as RetentionTypes from '../../types/retention.types'

describe('GDPRService', () => {
  const mockAdminUser: Partial<User> = {
    id: 'admin-1',
    name: 'Admin User',
    email: 'admin@company.com',
    created_at: Date.parse('2024-01-01'),
    updated_at: Date.parse('2024-01-01'),
    deleted_at: null,
    version_vector: {},
  }

  const mockTargetUser: Partial<User> = {
    id: 'user-123',
    name: 'John Doe',
    email: 'john@example.com',
    created_at: Date.parse('2024-01-01'),
    updated_at: Date.parse('2024-01-01'),
    deleted_at: null,
    version_vector: {},
  }

  beforeEach(() => {
    vi.clearAllMocks()

    // Mock users.get
    vi.mocked(db.users.get).mockImplementation(async (id) => {
      if (id === 'admin-1') return mockAdminUser as User
      if (id === 'user-123') return mockTargetUser as User
      return undefined
    })

    // Mock getRetentionPolicy
    vi.mocked(RetentionService.getRetentionPolicy).mockResolvedValue({
      id: 'policy-1',
      company_id: 'company-1',
      entity_type: 'TRANSACTION',
      retention_days: 365,
      enforce_minimum: true,
      is_active: true,
      created_by: 'admin-1',
      created_at: Date.now(),
      updated_at: Date.now(),
      deleted_at: null,
      last_modified_by: 'admin-1',
      description: '',
    })

    // Mock createRevocationAuditLog
    const mockCreateRevocationAuditLog = UserRevocationService as unknown as { createRevocationAuditLog: ReturnType<typeof vi.fn> }
    vi.mocked(mockCreateRevocationAuditLog.createRevocationAuditLog).mockResolvedValue({
      success: true,
    })

    // Mock purgeRecord
    vi.mocked(RetentionService.purgeRecord).mockResolvedValue({
      entity_id: 'record-1',
      entity_type: 'TRANSACTION',
      success: true,
      error: null,
      deletion_method: 'SECURE_DELETE',
    })

    // Mock database queries
    const mockWhere = {
      equals: vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      }),
    }

    vi.mocked(db.transactions.where).mockReturnValue(mockWhere as ReturnType<typeof db.transactions.where>)
    vi.mocked(db.contacts.where).mockReturnValue(mockWhere as ReturnType<typeof db.contacts.where>)
    vi.mocked(db.invoices.where).mockReturnValue(mockWhere as ReturnType<typeof db.invoices.where>)
    vi.mocked(db.receipts.where).mockReturnValue(mockWhere as ReturnType<typeof db.receipts.where>)
  })

  describe('processGDPRErasureRequest', () => {
    it('should require admin role to process erasure request', async () => {
      const nonAdminUser: Partial<User> = {
        ...mockAdminUser,
        id: 'manager-1',
      }

      vi.mocked(db.users.get).mockImplementation(async (id) => {
        if (id === 'manager-1') return nonAdminUser as User
        if (id === 'user-123') return mockTargetUser as User
        return undefined
      })

      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'user-123',
        userEmail: 'john@example.com',
        requestedBy: 'manager-1', // Non-admin
        reason: 'User requested deletion',
      }

      const result = await processGDPRErasureRequest(request)

      expect(result.success).toBe(false)
      expect(result.error).toContain('Only admins')
    })

    it('should verify user exists', async () => {
      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'non-existent-user',
        userEmail: 'fake@example.com',
        requestedBy: 'admin-1',
      }

      const result = await processGDPRErasureRequest(request)

      expect(result.success).toBe(false)
      expect(result.error).toContain('User not found')
    })

    it('should delete eligible records', async () => {
      // Mock a soft-deleted transaction that's eligible for purge
      const oldTransaction = {
        id: 'txn-1',
        company_id: 'company-1',
        created_by: 'user-123',
        deleted_at: Date.now() - 366 * 24 * 60 * 60 * 1000, // 1+ year ago
        amount: 100,
      }

      vi.mocked(db.transactions.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([oldTransaction]),
        }),
      } as unknown as ReturnType<typeof db.transactions.where>)

      vi.mocked(RetentionTypes.isEligibleForPurge).mockReturnValue(true)

      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'user-123',
        userEmail: 'john@example.com',
        requestedBy: 'admin-1',
        reason: 'User requested deletion',
      }

      const result = await processGDPRErasureRequest(request)

      expect(result.success).toBe(true)
      expect(result.recordsDeleted).toBeGreaterThan(0)
      expect(RetentionService.purgeRecord).toHaveBeenCalled()
    })

    it('should anonymize protected records when requested', async () => {
      // Mock a recent soft-deleted transaction (protected by 7-year rule)
      const recentTransaction = {
        id: 'txn-1',
        company_id: 'company-1',
        created_by: 'user-123',
        deleted_at: Date.now() - 30 * 24 * 60 * 60 * 1000, // 30 days ago
        amount: 100,
        name: 'John Doe',
        memo: 'Payment from John',
      }

      vi.mocked(db.transactions.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([recentTransaction]),
        }),
      } as unknown as ReturnType<typeof db.transactions.where>)

      // Mock get/put for anonymization
      vi.mocked(db.transactions.get).mockResolvedValue(recentTransaction as Awaited<ReturnType<typeof db.transactions.get>>)
      vi.mocked(db.transactions.put).mockResolvedValue('txn-1')

      vi.mocked(RetentionTypes.isEligibleForPurge).mockReturnValue(false)

      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'user-123',
        userEmail: 'john@example.com',
        requestedBy: 'admin-1',
        reason: 'User requested deletion',
        anonymize: true,
      }

      const result = await processGDPRErasureRequest(request)

      expect(result.success).toBe(true)
      expect(result.recordsProtected).toBeGreaterThan(0)
      expect(result.warnings?.some((w) => w.includes('7-year retention'))).toBe(true)
    })

    it('should create audit log for erasure request', async () => {
      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'user-123',
        userEmail: 'john@example.com',
        requestedBy: 'admin-1',
        reason: 'User requested deletion',
      }

      await processGDPRErasureRequest(request)

      expect((UserRevocationService as unknown as { createRevocationAuditLog: ReturnType<typeof vi.fn> }).createRevocationAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: 'company-1',
          action: 'GDPR_ERASURE_REQUEST_PROCESSED',
          userId: 'user-123',
          performedBy: 'admin-1',
        })
      )
    })

    it('should calculate days until full deletion', async () => {
      const recentTransaction = {
        id: 'txn-1',
        company_id: 'company-1',
        created_by: 'user-123',
        deleted_at: Date.now() - 100 * 24 * 60 * 60 * 1000, // 100 days ago
        amount: 100,
      }

      vi.mocked(db.transactions.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([recentTransaction]),
        }),
      } as unknown as ReturnType<typeof db.transactions.where>)

      // Mock get/put for anonymization
      vi.mocked(db.transactions.get).mockResolvedValue(recentTransaction as Awaited<ReturnType<typeof db.transactions.get>>)
      vi.mocked(db.transactions.put).mockResolvedValue('txn-1')

      vi.mocked(RetentionTypes.isEligibleForPurge).mockReturnValue(false)

      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'user-123',
        userEmail: 'john@example.com',
        requestedBy: 'admin-1',
      }

      const result = await processGDPRErasureRequest(request)

      expect(result.daysUntilFullDeletion).not.toBeNull()
      expect(result.daysUntilFullDeletion).toBeGreaterThan(0)
    })

    it('should provide detailed breakdown by entity type', async () => {
      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'user-123',
        userEmail: 'john@example.com',
        requestedBy: 'admin-1',
      }

      const result = await processGDPRErasureRequest(request)

      expect(result.details).toBeDefined()
      expect(result.details.length).toBeGreaterThan(0)
      expect(result.details[0]).toHaveProperty('entityType')
      expect(result.details[0]).toHaveProperty('deleted')
      expect(result.details[0]).toHaveProperty('anonymized')
      expect(result.details[0]).toHaveProperty('protected')
    })

    it('should skip non-soft-deleted records', async () => {
      // Mock an active (not soft-deleted) transaction
      const activeTransaction = {
        id: 'txn-1',
        company_id: 'company-1',
        created_by: 'user-123',
        deleted_at: null, // Not soft-deleted
        amount: 100,
      }

      vi.mocked(db.transactions.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([activeTransaction]),
        }),
      } as unknown as ReturnType<typeof db.transactions.where>)

      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'user-123',
        userEmail: 'john@example.com',
        requestedBy: 'admin-1',
      }

      const result = await processGDPRErasureRequest(request)

      // Should not attempt to delete active records
      expect(RetentionService.purgeRecord).not.toHaveBeenCalled()
      const firstDetail = result.details[0]
      expect(firstDetail).toBeDefined()
      if (firstDetail) expect(firstDetail.errors.length).toBeGreaterThan(0)
    })
  })

  describe('checkErasureEligibility', () => {
    it('should return true if all records are eligible', async () => {
      vi.mocked(db.transactions.toArray).mockResolvedValue([])
      vi.mocked(db.invoices.toArray).mockResolvedValue([])

      const result = await checkErasureEligibility('company-1', 'user-123')

      expect(result.canFullyDelete).toBe(true)
      expect(result.daysUntilEligible).toBeNull()
      expect(result.protectedRecords).toBe(0)
    })

    it('should return false if records within 7-year retention', async () => {
      const recentTransaction = {
        id: 'txn-1',
        company_id: 'company-1',
        created_by: 'user-123',
        deleted_at: Date.now() - 30 * 24 * 60 * 60 * 1000, // 30 days ago
      }

      vi.mocked(db.transactions.toArray).mockResolvedValue([recentTransaction])
      vi.mocked(db.invoices.toArray).mockResolvedValue([])

      const result = await checkErasureEligibility('company-1', 'user-123')

      expect(result.canFullyDelete).toBe(false)
      expect(result.protectedRecords).toBeGreaterThan(0)
      expect(result.daysUntilEligible).toBeGreaterThan(0)
    })

    it('should provide helpful details', async () => {
      const result = await checkErasureEligibility('company-1', 'user-123')

      expect(result.details).toBeDefined()
      expect(result.details.length).toBeGreaterThan(0)
    })
  })

  describe('GDPR Compliance', () => {
    it('should respect 7-year retention for financial records', async () => {
      const financialRecord = {
        id: 'txn-1',
        company_id: 'company-1',
        created_by: 'user-123',
        deleted_at: Date.now() - 365 * 24 * 60 * 60 * 1000, // 1 year ago
        amount: 1000,
      }

      vi.mocked(db.transactions.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([financialRecord]),
        }),
      } as unknown as ReturnType<typeof db.transactions.where>)

      // Mock get/put for anonymization
      vi.mocked(db.transactions.get).mockResolvedValue(financialRecord as Awaited<ReturnType<typeof db.transactions.get>>)
      vi.mocked(db.transactions.put).mockResolvedValue('txn-1')

      // Financial records protected for 7 years
      vi.mocked(RetentionTypes.isEligibleForPurge).mockReturnValue(false)

      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'user-123',
        userEmail: 'john@example.com',
        requestedBy: 'admin-1',
        anonymize: true,
      }

      const result = await processGDPRErasureRequest(request)

      expect(result.recordsDeleted).toBe(0)
      expect(result.recordsProtected).toBeGreaterThan(0)
      expect(result.warnings?.some((w) => w.includes('7-year'))).toBe(true)
    })

    it('should allow anonymization of protected records', async () => {
      const protectedRecord = {
        id: 'txn-1',
        company_id: 'company-1',
        created_by: 'user-123',
        deleted_at: Date.now() - 100 * 24 * 60 * 60 * 1000,
        name: 'John Doe',
        email: 'john@example.com',
        amount: 1000,
      }

      vi.mocked(db.transactions.where).mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([protectedRecord]),
        }),
      } as unknown as ReturnType<typeof db.transactions.where>)

      // Mock get for anonymization
      vi.mocked(db.transactions.get).mockResolvedValue(protectedRecord as Awaited<ReturnType<typeof db.transactions.get>>)

      // Mock put for anonymization
      vi.mocked(db.transactions.put).mockResolvedValue('txn-1')

      vi.mocked(RetentionTypes.isEligibleForPurge).mockReturnValue(false)

      const request: GDPRErasureRequest = {
        companyId: 'company-1',
        userId: 'user-123',
        userEmail: 'john@example.com',
        requestedBy: 'admin-1',
        anonymize: true,
      }

      const result = await processGDPRErasureRequest(request)

      expect(result.recordsAnonymized).toBeGreaterThan(0)
      expect(result.warnings?.some((w) => w.includes('anonymized'))).toBe(true)
    })
  })
})
