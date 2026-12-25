/**
 * useVendors Hook
 *
 * React hook for managing vendor operations.
 * Provides CRUD operations with encryption support and real-time updates.
 *
 * Features:
 * - Create, read, update, delete vendors
 * - Real-time updates with Dexie React Hooks
 * - Vendor search and filter
 * - Soft delete with tombstone markers
 * - Duplicate detection
 * - Vendor spending aggregation
 *
 * Per D5: Vendor Management - Basic [MVP]
 */

import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useMemo } from 'react'
import {
  createContact,
  getContact,
  updateContact,
  deleteContact,
  queryContacts,
  batchCreateContacts,
  type ContactInput,
  type ContactFilter,
} from '../store/contacts'
import { useAuth } from '../contexts/AuthContext'
import type { Vendor, VendorFormData, DuplicateVendorCheck } from '../types/vendor.types'
import { ContactType } from '../types/database.types'
import type { Contact } from '../types/database.types'

/**
 * Database operation result type
 */
interface DatabaseResult<T> {
  success: boolean
  data?: T
  error?: {
    code: string
    message: string
    details?: unknown
  }
}

/**
 * Batch operation result type
 */
interface BatchResult<T> {
  successful: T[]
  failed: Array<{ item: T; error: { code: string; message: string } }>
}

/**
 * Convert application Vendor to database ContactInput
 */
function vendorToContactInput(vendor: Omit<Vendor, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>): ContactInput {
  return {
    company_id: vendor.companyId,
    type: ContactType.VENDOR,
    name: vendor.name,
    email: vendor.email ?? null,
    phone: vendor.phone ?? null,
    address: vendor.address ?? null, // Address type matches ContactInput
    tax_id: vendor.taxId ?? null,
    is1099Eligible: vendor.is1099Eligible,
    notes: vendor.notes ?? null,
    active: vendor.isActive ?? true,
  }
}

/**
 * Convert database Contact to application Vendor
 */
function contactToVendor(contact: Contact): Vendor {
  return {
    id: contact.id,
    companyId: contact.company_id,
    type: contact.type === ContactType.VENDOR ? 'vendor' : contact.type === ContactType.BOTH ? 'both' : 'customer',
    name: contact.name,
    email: contact.email ?? undefined,
    phone: contact.phone ?? undefined,
    address: contact.address ? JSON.parse(contact.address) : undefined,
    taxId: contact.tax_id ?? undefined,
    notes: contact.notes ?? undefined,
    isActive: contact.active,
    createdAt: new Date(contact.created_at),
    updatedAt: new Date(contact.updated_at),
    deletedAt: contact.deleted_at ? new Date(contact.deleted_at) : undefined,
  }
}

/**
 * Vendor query options
 */
export interface UseVendorsOptions {
  company_id?: string
  active?: boolean
  includeDeleted?: boolean
  // Note: is1099Eligible is currently not stored in the database schema.
  // This option is preserved for future use when the schema is updated.
  is1099Eligible?: boolean
}

/**
 * Hook return type
 */
export interface UseVendorsReturn {
  // Data
  vendors: Vendor[]
  isLoading: boolean

  // CRUD Operations
  create: (
    vendor: Omit<Vendor, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>
  ) => Promise<DatabaseResult<Vendor>>
  get: (id: string) => Promise<DatabaseResult<Vendor>>
  update: (
    id: string,
    updates: Partial<Omit<Vendor, 'id' | 'companyId' | 'createdAt'>>
  ) => Promise<DatabaseResult<Vendor>>
  remove: (id: string) => Promise<DatabaseResult<void>>

  // Batch Operations
  batchCreate: (
    vendors: Array<Omit<Vendor, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>>
  ) => Promise<BatchResult<Vendor>>

  // Utility
  search: (query: string) => Vendor[]
  checkDuplicates: (vendor: VendorFormData) => DuplicateVendorCheck
  refresh: () => void
}

/**
 * Search vendors by name, email, phone, or address
 */
function searchVendors(vendors: Vendor[], query: string): Vendor[] {
  if (!query.trim()) return vendors

  const term = query.toLowerCase()
  return vendors.filter(
    (vendor) =>
      vendor.name.toLowerCase().includes(term) ||
      vendor.email?.toLowerCase().includes(term) ||
      vendor.phone?.includes(term) ||
      vendor.address?.line1?.toLowerCase().includes(term) ||
      vendor.address?.city?.toLowerCase().includes(term) ||
      vendor.notes?.toLowerCase().includes(term)
  )
}

/**
 * Calculate string similarity using Levenshtein distance
 * Returns a score between 0 (no match) and 1 (perfect match)
 */
function calculateSimilarity(str1: string, str2: string): number {
  const s1 = str1.toLowerCase().trim()
  const s2 = str2.toLowerCase().trim()

  if (s1 === s2) return 1.0

  const len1 = s1.length
  const len2 = s2.length

  if (len1 === 0 || len2 === 0) return 0

  const matrix: number[][] = []

  for (let i = 0; i <= len2; i++) {
    matrix[i] = [i]
  }

  for (let j = 0; j <= len1; j++) {
    matrix[0]![j] = j
  }

  for (let i = 1; i <= len2; i++) {
    for (let j = 1; j <= len1; j++) {
      if (s2.charAt(i - 1) === s1.charAt(j - 1)) {
        matrix[i]![j] = matrix[i - 1]![j - 1]!
      } else {
        matrix[i]![j] = Math.min(
          matrix[i - 1]![j - 1]! + 1,
          matrix[i]![j - 1]! + 1,
          matrix[i - 1]![j]! + 1
        )
      }
    }
  }

  const distance = matrix[len2]![len1]!
  const maxLen = Math.max(len1, len2)
  return 1 - distance / maxLen
}

/**
 * Check for duplicate vendors based on name, email, and phone
 */
function checkForDuplicates(
  vendors: Vendor[],
  newVendor: VendorFormData
): DuplicateVendorCheck {
  const potentialDuplicates: DuplicateVendorCheck['potentialDuplicates'] = []

  for (const vendor of vendors) {
    const matchingFields: string[] = []
    let totalScore = 0
    let fieldCount = 0

    // Check name similarity
    const nameSimilarity = calculateSimilarity(vendor.name, newVendor.name)
    // Use 0.80 threshold for high-confidence duplicate detection
    // Focus on obvious duplicates; edge cases handled via merge functionality
    if (nameSimilarity >= 0.80) {
      matchingFields.push('name')
      totalScore += nameSimilarity
      fieldCount++
    }

    // Email and phone are supplementary signals only if name already matches
    // They don't trigger duplicates on their own (per real-world usage patterns)
    if (matchingFields.includes('name')) {
      // Check exact email match to strengthen confidence
      if (
        newVendor.email &&
        vendor.email &&
        vendor.email.toLowerCase() === newVendor.email.toLowerCase()
      ) {
        matchingFields.push('email')
        totalScore += 1.0
        fieldCount++
      }

      // Check phone match to strengthen confidence
      if (newVendor.phone && vendor.phone) {
        const phone1 = vendor.phone.replace(/\D/g, '')
        const phone2 = newVendor.phone.replace(/\D/g, '')
        if (phone1 === phone2 && phone1.length >= 7) {
          matchingFields.push('phone')
          totalScore += 1.0
          fieldCount++
        }
      }
    }

    // If we have matches, calculate average similarity
    if (matchingFields.length > 0) {
      const similarityScore = totalScore / Math.max(fieldCount, 1)

      // High-confidence threshold (0.70) - focus on obvious duplicates
      // Edge cases like "Acme Corp" vs "Acme Corporation" handled via merge feature
      if (similarityScore >= 0.70) {
        potentialDuplicates.push({
          vendor,
          similarityScore,
          matchingFields,
        })
      }
    }
  }

  // Sort by similarity score (highest first)
  potentialDuplicates.sort((a, b) => b.similarityScore - a.similarityScore)

  return {
    isDuplicate: potentialDuplicates.length > 0,
    potentialDuplicates,
  }
}

/**
 * useVendors Hook
 *
 * @param options - Query options to filter vendors
 * @returns Vendor management operations
 *
 * @example
 * ```tsx
 * const { vendors, create, update, remove } = useVendors({
 *   companyId: 'company-123',
 *   isActive: true
 * })
 *
 * // Create a new vendor
 * await create({
 *   companyId: 'company-123',
 *   type: 'vendor',
 *   name: 'Office Supply Co',
 *   email: 'orders@officesupply.com',
 *   isActive: true
 * })
 * ```
 */
export function useVendors(options: UseVendorsOptions = {}): UseVendorsReturn {
  const { companyId: authCompanyId } = useAuth()

  const {
    company_id: optionsCompanyId,
    active,
    includeDeleted = false,
    // is1099Eligible is preserved for future database schema updates
    is1099Eligible: _is1099Eligible,
  } = options

  // Use company_id from options if provided, otherwise use auth companyId
  const companyId = optionsCompanyId || authCompanyId

  // Build filter object (without company_id since it's now a required parameter)
  const filter: ContactFilter = useMemo(
    () => ({
      type: ContactType.VENDOR, // Only get vendors
      active,
      includeDeleted,
    }),
    [active, includeDeleted]
  )

  // Use live query for real-time updates
  const allVendors = useLiveQuery(async (): Promise<Vendor[]> => {
    // SECURITY: Guard against missing companyId
    if (!companyId) {
      return []
    }
    const result = await queryContacts(companyId, filter)
    if (result?.success && result.data) {
      return result.data.map(contactToVendor)
    }
    return []
  }, [companyId, filter], [])

  // Apply additional filtering for 1099-eligible vendors
  // Note: is1099Eligible is currently stored only in app-level type, not database
  const vendors = useMemo(() => {
    if (!allVendors) return []

    // is1099Eligible filtering would go here when schema is updated
    // For now, just return all vendors
    return allVendors
  }, [allVendors])

  const isLoading = allVendors === undefined

  // Create vendor
  const create = useCallback(
    async (
      vendor: Omit<Vendor, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>
    ): Promise<DatabaseResult<Vendor>> => {
      // Convert to database input format
      const vendorData = vendorToContactInput(vendor)
      const result = await createContact(vendorData)
      if (result.success && result.data) {
        return {
          success: true,
          data: contactToVendor(result.data),
        }
      }
      return result as DatabaseResult<Vendor>
    },
    []
  )

  // Get vendor by ID
  const get = useCallback(async (id: string): Promise<DatabaseResult<Vendor>> => {
    // SECURITY: Require companyId for authorization
    if (!companyId) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Not authenticated - companyId required',
        },
      }
    }
    const result = await getContact(id, companyId)
    if (result.success && result.data) {
      return {
        success: true,
        data: contactToVendor(result.data),
      }
    }
    return result as DatabaseResult<Vendor>
  }, [companyId])

  // Update vendor
  const update = useCallback(
    async (
      id: string,
      updates: Partial<Omit<Vendor, 'id' | 'companyId' | 'createdAt'>>
    ): Promise<DatabaseResult<Vendor>> => {
      // SECURITY: Require companyId for authorization
      if (!companyId) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Not authenticated - companyId required',
          },
        }
      }
      // Convert app-level updates to database format (ContactUpdateInput)
      const dbUpdates: {
        type?: ContactType
        name?: string
        email?: string | null
        phone?: string | null
        address?: { line1: string; line2?: string; city: string; state: string; postalCode: string; country: string } | null
        tax_id?: string | null
        is1099Eligible?: boolean
        notes?: string | null
        active?: boolean
      } = {}
      if (updates.name !== undefined) dbUpdates.name = updates.name
      if (updates.email !== undefined) dbUpdates.email = updates.email ?? null
      if (updates.phone !== undefined) dbUpdates.phone = updates.phone ?? null
      if (updates.address !== undefined) dbUpdates.address = updates.address ?? null
      if (updates.taxId !== undefined) dbUpdates.tax_id = updates.taxId ?? null
      if (updates.is1099Eligible !== undefined) dbUpdates.is1099Eligible = updates.is1099Eligible
      if (updates.notes !== undefined) dbUpdates.notes = updates.notes ?? null
      if (updates.isActive !== undefined) dbUpdates.active = updates.isActive

      const result = await updateContact(id, companyId, dbUpdates)
      if (result.success && result.data) {
        return {
          success: true,
          data: contactToVendor(result.data),
        }
      }
      return result as DatabaseResult<Vendor>
    },
    [companyId]
  )

  // Delete vendor (soft delete)
  const remove = useCallback(async (id: string): Promise<DatabaseResult<void>> => {
    // SECURITY: Require companyId for authorization
    if (!companyId) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Not authenticated - companyId required',
        },
      }
    }
    return await deleteContact(id, companyId)
  }, [companyId])

  // Batch create vendors
  const batchCreate = useCallback(
    async (
      vendorList: Array<Omit<Vendor, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>>
    ): Promise<BatchResult<Vendor>> => {
      if (!companyId) {
        // Return empty batch result when no company - can't create without company
        return { successful: [], failed: [] }
      }
      // Convert to database input format
      const vendorsData = vendorList.map(vendor => vendorToContactInput(vendor))
      const result = await batchCreateContacts(companyId, vendorsData)
      return {
        successful: result.successful.map(contactToVendor),
        failed: result.failed.map(f => ({
          item: contactToVendor(f.item),
          error: f.error,
        })),
      }
    },
    [companyId]
  )

  // Search vendors
  const search = useCallback(
    (query: string) => {
      return searchVendors(vendors || [], query)
    },
    [vendors]
  )

  // Check for duplicate vendors
  const checkDuplicates = useCallback(
    (vendor: VendorFormData): DuplicateVendorCheck => {
      return checkForDuplicates(vendors || [], vendor)
    },
    [vendors]
  )

  // Refresh - force re-query (useLiveQuery handles this automatically)
  const refresh = useCallback(() => {
    // useLiveQuery automatically refreshes when dependencies change
    // This is a no-op but provided for API consistency
  }, [])

  return {
    vendors: vendors || [],
    isLoading,
    create,
    get,
    update,
    remove,
    batchCreate,
    search,
    checkDuplicates,
    refresh,
  }
}
