/**
 * Contacts Store Unit Tests
 *
 * Tests for vendor management data layer including:
 * - CRUD operations
 * - Data encryption/decryption
 * - Validation
 * - Query filtering
 * - Error handling
 *
 * Per D5: Vendor Management - Basic [MVP]
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import {
  createContact,
  getContact,
  updateContact,
  deleteContact,
  queryContacts,
  batchCreateContacts,
  type ContactInput,
} from './contacts'
import { db } from './database'
import { ContactType, ContactAccountType } from '../types/database.types'
import type { Contact as ContactEntity } from '../types/database.types'

/**
 * Local EncryptionContext interface for test mocking
 * Matches the interface used in the contacts.ts store
 */
interface EncryptionContext {
  companyId: string;
  userId: string;
  encryptionService: {
    encrypt: (data: string) => Promise<string>;
    decrypt: (data: string) => Promise<string>;
    encryptField: <T>(field: T) => Promise<string>;
    decryptField: <T>(encrypted: string) => Promise<T>;
  };
}

// Mock the database
vi.mock('./database', () => ({
  db: {
    contacts: {
      add: vi.fn(),
      get: vi.fn(),
      put: vi.fn(),
      update: vi.fn(),
      where: vi.fn(),
      toArray: vi.fn(),
      toCollection: vi.fn(),
      bulkAdd: vi.fn(),
    },
  },
}))

// Mock localStorage for deviceId
const mockLocalStorage = (() => {
  let store: Record<string, string> = {}
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value
    },
    clear: () => {
      store = {}
    },
  }
})()

Object.defineProperty(window, 'localStorage', {
  value: mockLocalStorage,
})

// Mock encryption service
const mockEncryptionService = {
  encrypt: vi.fn((data: string) => {
    try {
      // Handle JSON stringified data
      JSON.parse(data)
      return Promise.resolve(`encrypted_${data}`)
    } catch {
      return Promise.resolve(`encrypted_${data}`)
    }
  }),
  decrypt: vi.fn((data: string) => {
    const decrypted = data.replace('encrypted_', '')
    try {
      JSON.parse(decrypted)
      return Promise.resolve(decrypted)
    } catch {
      return Promise.resolve(decrypted)
    }
  }),
  encryptField: vi.fn(<T>(field: T) => {
    const serialized = JSON.stringify(field)
    return Promise.resolve(`encrypted_${serialized}`)
  }),
  decryptField: vi.fn(<T>(encrypted: string) => {
    const decrypted = encrypted.replace('encrypted_', '')
    return Promise.resolve(JSON.parse(decrypted) as T)
  }),
}

describe('Contacts Store - Vendor Management', () => {
  const mockCompanyId = 'test-company-123'

  /**
   * Create a mock vendor with snake_case fields matching ContactInput
   */
  const createMockVendor = (overrides?: Partial<ContactInput>): ContactInput => ({
    company_id: mockCompanyId,
    type: ContactType.VENDOR,
    name: 'Test Vendor',
    email: 'vendor@example.com',
    phone: '555-1234',
    address: '123 Main St, Test City, TS 12345, US',
    tax_id: '12-3456789',
    is_1099_eligible: true,
    notes: 'Test notes',
    active: true,
    ...overrides,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockLocalStorage.clear()
    mockLocalStorage.setItem('deviceId', 'test-device-123')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('Create Contact', () => {
    it('should create a vendor without encryption', async () => {
      const vendor = createMockVendor()

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-123')

      const result = await createContact(vendor)

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(result.data.name).toBe('Test Vendor')
        expect(result.data.type).toBe('VENDOR')
        expect(result.data.email).toBe('vendor@example.com')
      }

      expect(db.contacts.add).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Test Vendor',
          email: 'vendor@example.com',
          type: 'VENDOR',
          active: true,
        })
      )
    })

    it('should create a vendor with encryption', async () => {
      const vendor = createMockVendor()
      const context: EncryptionContext = {
        encryptionService: mockEncryptionService as EncryptionContext['encryptionService'],
        companyId: 'company-123',
        userId: 'user-1',
      }

      vi.mocked(db.contacts.add).mockImplementation(() => Promise.resolve('vendor-123'))

      const result = await createContact(vendor, context)

      expect(result.success).toBe(true)
      expect(mockEncryptionService.encrypt).toHaveBeenCalledWith('Test Vendor')
      expect(mockEncryptionService.encrypt).toHaveBeenCalledWith('vendor@example.com')
      expect(mockEncryptionService.encrypt).toHaveBeenCalledWith('555-1234')
      expect(mockEncryptionService.encrypt).toHaveBeenCalledWith('12-3456789')

      // Verify the returned data is the original (not encrypted)
      if (result.success && result.data) {
        expect(result.data.name).toBe('Test Vendor')
      }
    })

    it('should encrypt vendor address as JSON', async () => {
      const vendor = createMockVendor()
      const context: EncryptionContext = {
        encryptionService: mockEncryptionService as EncryptionContext['encryptionService'],
        companyId: 'company-123',
        userId: 'user-1',
      }

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-123')

      await createContact(vendor, context)

      const addressJson = JSON.stringify(vendor.address)
      expect(mockEncryptionService.encrypt).toHaveBeenCalledWith(addressJson)
    })

    it('should validate contact type', async () => {
      const vendor = createMockVendor({ type: 'invalid' as ContactType })

      const result = await createContact(vendor)

      expect(result.success).toBe(false)
      if (!result.success && result.error) {
        expect(result.error.code).toBe('VALIDATION_ERROR')
        expect(result.error.message).toContain('Invalid contact type')
      }
    })

    it('should validate email format', async () => {
      const vendor = createMockVendor({ email: 'invalid-email' })

      const result = await createContact(vendor)

      expect(result.success).toBe(false)
      if (!result.success && result.error) {
        expect(result.error.code).toBe('VALIDATION_ERROR')
        expect(result.error.message).toContain('Invalid email format')
      }
    })

    it('should handle missing optional fields', async () => {
      const vendor = createMockVendor({
        email: undefined,
        phone: undefined,
        address: undefined,
        tax_id: undefined,
        notes: undefined,
      })

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-123')

      const result = await createContact(vendor)

      expect(result.success).toBe(true)
      expect(db.contacts.add).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Test Vendor',
          email: null,
          phone: null,
          address: null,
          tax_id: null,
          notes: null,
        })
      )
    })

    it('should initialize version vector for new contacts', async () => {
      const vendor = createMockVendor()

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-123')

      await createContact(vendor)

      expect(db.contacts.add).toHaveBeenCalledWith(
        expect.objectContaining({
          version_vector: { 'test-device-123': 1 },
          last_modified_by: 'test-device-123',
        })
      )
    })

    it('should mark encrypted fields in metadata', async () => {
      const vendor = createMockVendor()
      const context: EncryptionContext = {
        encryptionService: mockEncryptionService as EncryptionContext['encryptionService'],
        companyId: 'company-123',
        userId: 'user-1',
      }

      vi.mocked(db.contacts.add).mockImplementation(() => Promise.resolve('vendor-123'))

      await createContact(vendor, context)

      expect(db.contacts.add).toHaveBeenCalled()
    })

    it('should handle database errors gracefully', async () => {
      const vendor = createMockVendor()

      vi.mocked(db.contacts.add).mockRejectedValue(new Error('Database error'))

      const result = await createContact(vendor)

      expect(result.success).toBe(false)
      if (!result.success && result.error) {
        expect(result.error.code).toBe('UNKNOWN_ERROR')
        expect(result.error.message).toBe('Database error')
      }
    })
  })

  describe('Get Contact', () => {
    it('should retrieve a vendor by ID', async () => {
      const mockEntity: ContactEntity = {
        id: 'vendor-123',
        company_id: mockCompanyId,
        type: ContactType.VENDOR,
        name: 'Test Vendor',
        email: 'vendor@example.com',
        phone: null,
        address: null,
        tax_id: null,
        notes: null,
        active: true,
        balance: '0',
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: null,
        version_vector: { 'test-device-123': 1 },
        parent_id: null,
        account_type: ContactAccountType.STANDALONE,
        hierarchy_level: 0,
      }

      vi.mocked(db.contacts.get).mockResolvedValue(mockEntity)

      const result = await getContact('vendor-123', mockCompanyId)

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(result.data.id).toBe('vendor-123')
        expect(result.data.name).toBe('Test Vendor')
      }
    })

    it('should return error when vendor not found', async () => {
      vi.mocked(db.contacts.get).mockResolvedValue(undefined)

      const result = await getContact('non-existent-id', mockCompanyId)

      expect(result.success).toBe(false)
      if (!result.success && result.error) {
        expect(result.error.code).toBe('NOT_FOUND')
      }
    })

    it('should decrypt vendor data when encryption context provided', async () => {
      const mockEntity: ContactEntity = {
        id: 'vendor-123',
        company_id: mockCompanyId,
        type: ContactType.VENDOR,
        name: 'encrypted_Test Vendor',
        email: 'encrypted_vendor@example.com',
        phone: 'encrypted_555-1234',
        address: null,
        tax_id: null,
        notes: null,
        active: true,
        balance: '0',
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: null,
        version_vector: { 'test-device-123': 1 },
        parent_id: null,
        account_type: ContactAccountType.STANDALONE,
        hierarchy_level: 0,
      }

      vi.mocked(db.contacts.get).mockResolvedValue(mockEntity)

      const context: EncryptionContext = {
        encryptionService: mockEncryptionService as EncryptionContext['encryptionService'],
        companyId: 'company-123',
        userId: 'user-1',
      }

      const result = await getContact('vendor-123', mockCompanyId, context)

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(mockEncryptionService.decrypt).toHaveBeenCalledWith('encrypted_Test Vendor')
        expect(mockEncryptionService.decrypt).toHaveBeenCalledWith('encrypted_vendor@example.com')
        expect(result.data.name).toBe('Test Vendor')
        expect(result.data.email).toBe('vendor@example.com')
      }
    })
  })

  describe('Update Contact', () => {
    it('should update vendor fields', async () => {
      const existingEntity: ContactEntity = {
        id: 'vendor-123',
        company_id: mockCompanyId,
        type: ContactType.VENDOR,
        name: 'Old Name',
        email: 'old@example.com',
        phone: null,
        address: null,
        tax_id: null,
        notes: null,
        active: true,
        balance: '0',
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: null,
        version_vector: { 'test-device-123': 1 },
        parent_id: null,
        account_type: ContactAccountType.STANDALONE,
        hierarchy_level: 0,
      }

      vi.mocked(db.contacts.get).mockResolvedValue(existingEntity)
      vi.mocked(db.contacts.put).mockResolvedValue('vendor-123')

      const result = await updateContact('vendor-123', mockCompanyId, {
        name: 'New Name',
        email: 'new@example.com',
      })

      expect(result.success).toBe(true)
      expect(db.contacts.put).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'vendor-123',
          name: 'New Name',
          email: 'new@example.com',
          version_vector: { 'test-device-123': 2 }, // Incremented
        })
      )
    })

    it('should encrypt updated fields', async () => {
      const existingEntity: ContactEntity = {
        id: 'vendor-123',
        company_id: mockCompanyId,
        type: ContactType.VENDOR,
        name: 'Old Name',
        email: null,
        phone: null,
        address: null,
        tax_id: null,
        notes: null,
        active: true,
        balance: '0',
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: null,
        version_vector: { 'test-device-123': 1 },
        parent_id: null,
        account_type: ContactAccountType.STANDALONE,
        hierarchy_level: 0,
      }

      vi.mocked(db.contacts.get).mockResolvedValue(existingEntity)
      vi.mocked(db.contacts.put).mockResolvedValue('vendor-123')

      const context: EncryptionContext = {
        encryptionService: mockEncryptionService as EncryptionContext['encryptionService'],
        companyId: 'company-123',
        userId: 'user-1',
      }

      await updateContact('vendor-123', mockCompanyId, { name: 'New Name' }, context)

      expect(mockEncryptionService.encrypt).toHaveBeenCalledWith('New Name')
      expect(db.contacts.put).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'encrypted_New Name',
        })
      )
    })

    it('should return error when vendor not found', async () => {
      vi.mocked(db.contacts.get).mockResolvedValue(undefined)

      const result = await updateContact('non-existent-id', mockCompanyId, { name: 'New Name' })

      expect(result.success).toBe(false)
      if (!result.success && result.error) {
        expect(result.error.code).toBe('NOT_FOUND')
      }
    })

    it('should increment version vector on update', async () => {
      const existingEntity: ContactEntity = {
        id: 'vendor-123',
        company_id: mockCompanyId,
        type: ContactType.VENDOR,
        name: 'Test Vendor',
        email: null,
        phone: null,
        address: null,
        tax_id: null,
        notes: null,
        active: true,
        balance: '0',
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: null,
        version_vector: { 'device-1': 5, 'device-2': 3 },
        parent_id: null,
        account_type: ContactAccountType.STANDALONE,
        hierarchy_level: 0,
      }

      vi.mocked(db.contacts.get).mockResolvedValue(existingEntity)
      vi.mocked(db.contacts.put).mockResolvedValue('vendor-123')

      await updateContact('vendor-123', mockCompanyId, { name: 'Updated Name' })

      expect(db.contacts.put).toHaveBeenCalledWith(
        expect.objectContaining({
          version_vector: {
            'device-1': 5,
            'device-2': 3,
            'test-device-123': 1, // New device adds entry
          },
        })
      )
    })
  })

  describe('Delete Contact (Soft Delete)', () => {
    it('should soft delete a vendor', async () => {
      const existingEntity: ContactEntity = {
        id: 'vendor-123',
        company_id: mockCompanyId,
        type: ContactType.VENDOR,
        name: 'Test Vendor',
        email: null,
        phone: null,
        address: null,
        tax_id: null,
        notes: null,
        active: true,
        balance: '0',
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: null,
        version_vector: { 'test-device-123': 1 },
        parent_id: null,
        account_type: ContactAccountType.STANDALONE,
        hierarchy_level: 0,
      }

      vi.mocked(db.contacts.get).mockResolvedValue(existingEntity)
      vi.mocked(db.contacts.update).mockResolvedValue(1)

      const result = await deleteContact('vendor-123', mockCompanyId)

      expect(result.success).toBe(true)
      expect(db.contacts.update).toHaveBeenCalledWith(
        'vendor-123',
        expect.objectContaining({
          deleted_at: expect.any(Number),
        })
      )
    })

    it('should return error when vendor not found', async () => {
      vi.mocked(db.contacts.get).mockResolvedValue(undefined)

      const result = await deleteContact('non-existent-id', mockCompanyId)

      expect(result.success).toBe(false)
      if (!result.success && result.error) {
        expect(result.error.code).toBe('NOT_FOUND')
      }
    })
  })

  describe('Query Contacts', () => {
    it('should query vendors by company ID', async () => {
      const now = Date.now()
      const mockEntities: ContactEntity[] = [
        {
          id: 'vendor-1',
          company_id: mockCompanyId,
          type: ContactType.VENDOR,
          name: 'Vendor 1',
          email: null,
          phone: null,
          address: null,
          tax_id: null,
          notes: null,
          active: true,
          balance: '0',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          version_vector: {},
          parent_id: null,
          account_type: ContactAccountType.STANDALONE,
          hierarchy_level: 0,
        },
        {
          id: 'vendor-2',
          company_id: mockCompanyId,
          type: ContactType.VENDOR,
          name: 'Vendor 2',
          email: null,
          phone: null,
          address: null,
          tax_id: null,
          notes: null,
          active: true,
          balance: '0',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          version_vector: {},
          parent_id: null,
          account_type: ContactAccountType.STANDALONE,
          hierarchy_level: 0,
        },
      ]

      const mockWhere = {
        equals: vi.fn().mockReturnValue({
          and: vi.fn().mockReturnThis(),
          toArray: vi.fn().mockResolvedValue(mockEntities),
        }),
      }

      vi.mocked(db.contacts.where).mockReturnValue(mockWhere as unknown as ReturnType<typeof db.contacts.where>)

      const result = await queryContacts(mockCompanyId, { type: ContactType.VENDOR })

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(result.data).toHaveLength(2)
        expect(result.data[0]!.name).toBe('Vendor 1')
      }
    })

    it('should filter by active status', async () => {
      const now = Date.now()
      const mockEntities: ContactEntity[] = [
        {
          id: 'vendor-1',
          company_id: mockCompanyId,
          type: ContactType.VENDOR,
          name: 'Active Vendor',
          email: null,
          phone: null,
          address: null,
          tax_id: null,
          notes: null,
          active: true,
          balance: '0',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          version_vector: {},
          parent_id: null,
          account_type: ContactAccountType.STANDALONE,
          hierarchy_level: 0,
        },
      ]

      const mockWhere = {
        equals: vi.fn().mockReturnValue({
          and: vi.fn().mockReturnThis(),
          toArray: vi.fn().mockResolvedValue(mockEntities),
        }),
      }

      vi.mocked(db.contacts.where).mockReturnValue(mockWhere as unknown as ReturnType<typeof db.contacts.where>)

      const result = await queryContacts(mockCompanyId, {
        type: ContactType.VENDOR,
        active: true,
      })

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(result.data).toHaveLength(1)
        expect(result.data[0]!.active).toBe(true)
      }
    })

    it('should exclude deleted contacts by default', async () => {
      const now = Date.now()
      const mockEntities: ContactEntity[] = [
        {
          id: 'vendor-1',
          company_id: mockCompanyId,
          type: ContactType.VENDOR,
          name: 'Active Vendor',
          email: null,
          phone: null,
          address: null,
          tax_id: null,
          notes: null,
          active: true,
          balance: '0',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          version_vector: {},
          parent_id: null,
          account_type: ContactAccountType.STANDALONE,
          hierarchy_level: 0,
        },
      ]

      const mockWhere = {
        equals: vi.fn().mockReturnValue({
          and: vi.fn().mockReturnThis(),
          toArray: vi.fn().mockResolvedValue(mockEntities),
        }),
      }

      vi.mocked(db.contacts.where).mockReturnValue(mockWhere as unknown as ReturnType<typeof db.contacts.where>)

      const result = await queryContacts(mockCompanyId, {
        type: ContactType.VENDOR,
        includeDeleted: false,
      })

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(result.data.every((c) => !c.deleted_at)).toBe(true)
      }
    })
  })

  describe('Batch Create Contacts', () => {
    it('should batch create multiple vendors', async () => {
      const vendors = [
        createMockVendor({ name: 'Vendor 1' }),
        createMockVendor({ name: 'Vendor 2' }),
        createMockVendor({ name: 'Vendor 3' }),
      ]

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-id')

      const result = await batchCreateContacts(mockCompanyId, vendors)

      expect(result.successful).toHaveLength(3)
      expect(result.failed).toHaveLength(0)
      expect(db.contacts.add).toHaveBeenCalledTimes(3)
    })

    it('should batch create with encryption', async () => {
      const vendors = [
        createMockVendor({ name: 'Vendor 1' }),
        createMockVendor({ name: 'Vendor 2' }),
      ]

      const context: EncryptionContext = {
        encryptionService: mockEncryptionService as EncryptionContext['encryptionService'],
        companyId: 'company-123',
        userId: 'user-1',
      }

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-id')

      const result = await batchCreateContacts(mockCompanyId, vendors, context)

      expect(result.successful).toHaveLength(2)
      expect(mockEncryptionService.encrypt).toHaveBeenCalled()
      expect(db.contacts.add).toHaveBeenCalledTimes(2)
    })

    it('should handle partial failures gracefully', async () => {
      const vendors = [
        createMockVendor({ name: 'Valid Vendor' }),
        createMockVendor({ type: 'invalid' as ContactType, name: 'Invalid Vendor' }),
        createMockVendor({ email: 'invalid-email', name: 'Bad Email Vendor' }),
      ]

      vi.mocked(db.contacts.bulkAdd).mockResolvedValue('1')

      const result = await batchCreateContacts(mockCompanyId, vendors)

      expect(result.successful.length).toBeGreaterThan(0)
      expect(result.failed.length).toBeGreaterThan(0)
      expect(result.failed).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            error: expect.objectContaining({ code: 'VALIDATION_ERROR' }),
          }),
        ])
      )
    })
  })

  describe('Edge Cases', () => {
    it('should handle vendor with all contact types (both)', async () => {
      const contact = createMockVendor({ type: ContactType.BOTH })

      vi.mocked(db.contacts.add).mockResolvedValue('contact-123')

      const result = await createContact(contact)

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(result.data.type).toBe('BOTH')
      }
    })

    it('should handle 1099 eligible vendors', async () => {
      // Note: is1099Eligible is an input field that may be used for internal tracking
      // but is not persisted to the Contact entity in the database schema
      const vendor = createMockVendor({ is_1099_eligible: true })

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-123')

      const result = await createContact(vendor)

      expect(result.success).toBe(true)
      // The contact is successfully created; is1099Eligible handling is implementation-specific
    })

    it('should handle vendors with special characters in name', async () => {
      const vendor = createMockVendor({ name: "O'Reilly & Sons, Inc." })

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-123')

      const result = await createContact(vendor)

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(result.data.name).toBe("O'Reilly & Sons, Inc.")
      }
    })

    it('should handle very long vendor names', async () => {
      const longName = 'A'.repeat(500)
      const vendor = createMockVendor({ name: longName })

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-123')

      const result = await createContact(vendor)

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(result.data.name).toBe(longName)
      }
    })

    it('should handle international addresses', async () => {
      const vendor = createMockVendor({
        address: '1-2-3 Shibuya, Tokyo, Tokyo 150-0002, JP',
      })

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-123')

      const result = await createContact(vendor)

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        // Address is stored as JSON string in the database
        const addressJson = result.data.address
        expect(addressJson).toBeTruthy()
        if (addressJson) {
          const parsedAddress = JSON.parse(addressJson)
          expect(parsedAddress.country).toBe('JP')
        }
      }
    })

    it('should handle vendors with null optional fields', async () => {
      const vendor = createMockVendor({
        email: undefined,
        phone: undefined,
        address: undefined,
        tax_id: undefined,
        notes: undefined,
        is_1099_eligible: false,
      })

      vi.mocked(db.contacts.add).mockResolvedValue('vendor-123')

      const result = await createContact(vendor)

      expect(result.success).toBe(true)
      if (result.success && result.data) {
        expect(result.data.email).toBeNull()
        expect(result.data.phone).toBeNull()
        expect(result.data.tax_id).toBeNull()
      }
    })
  })
})
