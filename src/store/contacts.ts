/**
 * Contacts Data Access Layer
 *
 * Provides CRUD operations for customers and vendors with:
 * - Encryption/decryption integration points
 * - CRDT version vector management
 * - Soft delete with tombstone markers
 * - Query builders for common operations
 */

import { nanoid } from 'nanoid'
import { db } from './database'
import {
  ContactAccountType,
} from '../types/database.types'
import type {
  Contact,
  ContactType,
  VersionVector,
} from '../types/database.types'

/**
 * Database error type for local use
 */
interface DatabaseError {
  code: string
  message: string
  details?: unknown
}

/**
 * Authorization result type - failed
 */
interface AuthorizationFailed {
  authorized: false
  error: DatabaseError
}

/**
 * Authorization result type - success
 */
interface AuthorizationSuccess<T> {
  authorized: true
  resource: T
}

/**
 * Authorization result type
 */
type AuthorizationResult<T> = AuthorizationSuccess<T> | AuthorizationFailed

/**
 * Validate that a companyId parameter is provided
 */
function validateCompanyId(companyId: string | undefined | null): DatabaseError | undefined {
  if (!companyId || companyId.trim() === '') {
    return {
      code: 'VALIDATION_ERROR',
      message: 'Company ID is required for authorization',
    }
  }
  return undefined
}

/**
 * Require that a Contact resource belongs to the requesting company
 * Adapted for snake_case company_id field
 */
function requireCompanyOwnership(
  resource: Contact | null | undefined,
  requestingCompanyId: string
): AuthorizationResult<Contact> {
  if (!resource) {
    return {
      authorized: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Resource not found',
      },
    }
  }

  if (resource.company_id !== requestingCompanyId) {
    return {
      authorized: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Resource not found',
      },
    }
  }

  return {
    authorized: true,
    resource,
  }
}

/**
 * Database operation result types
 */
interface DatabaseResult<T> {
  success: boolean
  data?: T
  error?: DatabaseError
}

interface BatchResult<T> {
  successful: T[]
  failed: Array<{ item: T; error: DatabaseError }>
}

interface EncryptionContext {
  encryptionService?: {
    encrypt: (data: string) => Promise<string>
    decrypt: (data: string) => Promise<string>
  }
}

export interface ContactFilter {
  type?: ContactType
  active?: boolean
  includeDeleted?: boolean
}

/**
 * Address structure for contacts
 */
interface Address {
  line1: string
  line2?: string
  city: string
  state: string
  postalCode: string
  country: string
}

/**
 * Contact input type for create/update operations
 */
export interface ContactInput {
  company_id: string
  type: ContactType
  name: string
  email?: string | null
  phone?: string | null
  address?: Address | null
  tax_id?: string | null
  is1099Eligible?: boolean
  notes?: string | null
  active?: boolean
}

/**
 * Generate current device ID (stored in localStorage)
 */
function getDeviceId(): string {
  let deviceId = localStorage.getItem('deviceId')
  if (!deviceId) {
    deviceId = nanoid()
    localStorage.setItem('deviceId', deviceId)
  }
  return deviceId
}

/**
 * Initialize version vector for a new entity
 */
function initVersionVector(): VersionVector {
  const deviceId = getDeviceId()
  return { [deviceId]: 1 }
}

/**
 * Increment version vector for an update
 */
function incrementVersionVector(current: VersionVector): VersionVector {
  const deviceId = getDeviceId()
  return {
    ...current,
    [deviceId]: (current[deviceId] || 0) + 1,
  }
}

/**
 * Convert ContactInput to Contact (adds CRDT fields and timestamps)
 */
function toContact(
  input: ContactInput & {
    id?: string
    created_at?: number
    updated_at?: number
  }
): Contact {
  const now = Date.now()

  return {
    id: input.id || nanoid(),
    company_id: input.company_id,
    type: input.type,
    name: input.name,
    email: input.email ?? null,
    phone: input.phone ?? null,
    address: input.address ? JSON.stringify(input.address) : null,
    tax_id: input.tax_id ?? null,
    notes: input.notes ?? null,
    active: input.active ?? true,
    balance: '0',
    created_at: input.created_at ?? now,
    updated_at: now,
    deleted_at: null,
    version_vector: initVersionVector(),
    // Hierarchical fields
    parent_id: null,
    account_type: ContactAccountType.STANDALONE,
    hierarchy_level: 0,
  }
}

/**
 * Parse address from stored JSON string
 */
function parseAddress(addressJson: string | null): Address | undefined {
  if (!addressJson) return undefined
  try {
    return JSON.parse(addressJson) as Address
  } catch {
    return undefined
  }
}

/**
 * Create a new contact
 */
export async function createContact(
  input: ContactInput,
  context?: EncryptionContext
): Promise<DatabaseResult<Contact>> {
  try {
    // Validate contact type
    const validTypes = ['CUSTOMER', 'VENDOR', 'BOTH'] as ContactType[]
    if (!validTypes.includes(input.type)) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid contact type: ${input.type}`,
        },
      }
    }

    // Validate email format if provided
    if (input.email) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
      if (!emailRegex.test(input.email)) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid email format',
          },
        }
      }
    }

    // Create contact with CRDT fields
    let entity = toContact(input)

    // Keep original entity for return value
    const originalEntity = { ...entity }

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      const encryptedEntity: Contact = {
        ...entity,
        name: await encryptionService.encrypt(entity.name),
        email: entity.email
          ? await encryptionService.encrypt(entity.email)
          : null,
        phone: entity.phone
          ? await encryptionService.encrypt(entity.phone)
          : null,
        address: entity.address
          ? await encryptionService.encrypt(entity.address)
          : null,
        tax_id: entity.tax_id
          ? await encryptionService.encrypt(entity.tax_id)
          : null,
        notes: entity.notes
          ? await encryptionService.encrypt(entity.notes)
          : null,
      }
      entity = encryptedEntity
    }

    // Store in database
    await db.contacts.add(entity)

    // Return original unencrypted contact
    return { success: true, data: originalEntity }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}

/**
 * Get contact by ID
 *
 * SECURITY: Requires company_id for authorization to prevent IDOR attacks
 */
export async function getContact(
  id: string,
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Contact>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const entity = await db.contacts.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(entity, companyId)
    if (authCheck.authorized === false) {
      return { success: false, error: authCheck.error }
    }

    const authorizedEntity = authCheck.resource

    // Check if soft deleted
    if (authorizedEntity.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Contact has been deleted: ${id}`,
        },
      }
    }

    // Decrypt if service provided
    let result = authorizedEntity
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...authorizedEntity,
        name: await encryptionService.decrypt(authorizedEntity.name),
        email: authorizedEntity.email
          ? await encryptionService.decrypt(authorizedEntity.email)
          : null,
        phone: authorizedEntity.phone
          ? await encryptionService.decrypt(authorizedEntity.phone)
          : null,
        address: authorizedEntity.address
          ? await encryptionService.decrypt(authorizedEntity.address)
          : null,
        tax_id: authorizedEntity.tax_id
          ? await encryptionService.decrypt(authorizedEntity.tax_id)
          : null,
        notes: authorizedEntity.notes
          ? await encryptionService.decrypt(authorizedEntity.notes)
          : null,
      }
    }

    return { success: true, data: result }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}

/**
 * Contact update input type
 */
interface ContactUpdateInput {
  type?: ContactType
  name?: string
  email?: string | null
  phone?: string | null
  address?: Address | null
  tax_id?: string | null
  is1099Eligible?: boolean
  notes?: string | null
  active?: boolean
}

/**
 * Update an existing contact
 *
 * SECURITY: Requires company_id for authorization to prevent IDOR attacks
 */
export async function updateContact(
  id: string,
  companyId: string,
  updates: ContactUpdateInput,
  context?: EncryptionContext
): Promise<DatabaseResult<Contact>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const existing = await db.contacts.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(existing, companyId)
    if (authCheck.authorized === false) {
      return { success: false, error: authCheck.error }
    }

    const authorizedEntity = authCheck.resource

    if (authorizedEntity.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Contact has been deleted: ${id}`,
        },
      }
    }

    // Validate email format if provided
    if (updates.email) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
      if (!emailRegex.test(updates.email)) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid email format',
          },
        }
      }
    }

    // Prepare updated entity
    const now = Date.now()

    const updated: Contact = {
      ...authorizedEntity,
      ...(updates.type !== undefined && { type: updates.type }),
      ...(updates.name !== undefined && { name: updates.name }),
      ...(updates.email !== undefined && { email: updates.email }),
      ...(updates.phone !== undefined && { phone: updates.phone }),
      ...(updates.address !== undefined && { address: updates.address ? JSON.stringify(updates.address) : null }),
      ...(updates.tax_id !== undefined && { tax_id: updates.tax_id }),
      ...(updates.notes !== undefined && { notes: updates.notes }),
      ...(updates.active !== undefined && { active: updates.active }),
      id, // Ensure ID doesn't change
      company_id: authorizedEntity.company_id, // Ensure company_id doesn't change
      created_at: authorizedEntity.created_at, // Preserve creation date
      updated_at: now,
      version_vector: incrementVersionVector(authorizedEntity.version_vector),
    }

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      if (updates.name) {
        updated.name = await encryptionService.encrypt(updates.name)
      }
      if (updates.email !== undefined) {
        updated.email = updates.email
          ? await encryptionService.encrypt(updates.email)
          : null
      }
      if (updates.phone !== undefined) {
        updated.phone = updates.phone
          ? await encryptionService.encrypt(updates.phone)
          : null
      }
      if (updates.address !== undefined) {
        updated.address = updates.address
          ? await encryptionService.encrypt(JSON.stringify(updates.address))
          : null
      }
      if (updates.tax_id !== undefined) {
        updated.tax_id = updates.tax_id
          ? await encryptionService.encrypt(updates.tax_id)
          : null
      }
      if (updates.notes !== undefined) {
        updated.notes = updates.notes
          ? await encryptionService.encrypt(updates.notes)
          : null
      }
    }

    // Update in database
    await db.contacts.put(updated)

    // Decrypt for return
    let result = updated
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...updated,
        name: await encryptionService.decrypt(updated.name),
        email: updated.email
          ? await encryptionService.decrypt(updated.email)
          : null,
        phone: updated.phone
          ? await encryptionService.decrypt(updated.phone)
          : null,
        address: updated.address
          ? await encryptionService.decrypt(updated.address)
          : null,
        tax_id: updated.tax_id
          ? await encryptionService.decrypt(updated.tax_id)
          : null,
        notes: updated.notes
          ? await encryptionService.decrypt(updated.notes)
          : null,
      }
    }

    return { success: true, data: result }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}

/**
 * Delete a contact (soft delete with tombstone)
 *
 * SECURITY: Requires company_id for authorization to prevent IDOR attacks
 */
export async function deleteContact(
  id: string,
  companyId: string
): Promise<DatabaseResult<void>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const existing = await db.contacts.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(existing, companyId)
    if (authCheck.authorized === false) {
      return { success: false, error: authCheck.error }
    }

    const authorizedEntity = authCheck.resource

    if (authorizedEntity.deleted_at) {
      return { success: true, data: undefined } // Already deleted
    }

    // Soft delete with tombstone marker
    const now = Date.now()

    await db.contacts.update(id, {
      deleted_at: now,
      updated_at: now,
      version_vector: incrementVersionVector(authorizedEntity.version_vector),
    })

    return { success: true, data: undefined }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}

/**
 * Query contacts with filters
 *
 * SECURITY: Requires company_id as mandatory parameter to prevent unauthorized cross-company access
 */
export async function queryContacts(
  companyId: string,
  filter?: ContactFilter,
  context?: EncryptionContext
): Promise<DatabaseResult<Contact[]>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    let query = db.contacts.toCollection()

    // SECURITY: Always filter by company_id first (required)
    if (filter?.type) {
      query = db.contacts
        .where('[company_id+type]')
        .equals([companyId, filter.type])
    } else if (filter?.active !== undefined) {
      query = db.contacts
        .where('company_id')
        .equals(companyId)
        .filter((contact) => contact.active === filter.active)
    } else {
      query = db.contacts.where('company_id').equals(companyId)
    }

    // Filter out deleted unless explicitly requested
    if (!filter?.includeDeleted) {
      query = query.and((contact) => !contact.deleted_at)
    }

    const entities = await query.toArray()

    // Decrypt if service provided
    let results = entities
    if (context?.encryptionService) {
      const { encryptionService } = context
      results = await Promise.all(
        entities.map(async (entity) => ({
          ...entity,
          name: await encryptionService.decrypt(entity.name),
          email: entity.email
            ? await encryptionService.decrypt(entity.email)
            : null,
          phone: entity.phone
            ? await encryptionService.decrypt(entity.phone)
            : null,
          address: entity.address
            ? await encryptionService.decrypt(entity.address)
            : null,
          tax_id: entity.tax_id
            ? await encryptionService.decrypt(entity.tax_id)
            : null,
          notes: entity.notes
            ? await encryptionService.decrypt(entity.notes)
            : null,
        }))
      )
    }

    return {
      success: true,
      data: results,
    }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}

/**
 * Get all customers for a company
 */
export async function getCustomers(
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Contact[]>> {
  return queryContacts(
    companyId,
    { type: 'CUSTOMER' as ContactType, active: true },
    context
  )
}

/**
 * Get all vendors for a company
 */
export async function getVendors(
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Contact[]>> {
  return queryContacts(
    companyId,
    { type: 'VENDOR' as ContactType, active: true },
    context
  )
}

/**
 * Get 1099-eligible vendors for a company
 * Note: is1099Eligible tracking is managed separately; this filters active vendors
 */
export async function get1099Vendors(
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Contact[]>> {
  const result = await queryContacts(
    companyId,
    { type: 'VENDOR' as ContactType, active: true },
    context
  )

  if (!result.success) {
    return result
  }

  // Note: 1099 eligibility would be tracked via a separate field or related entity
  // For now, return all active vendors
  return { success: true, data: result.data }
}

/**
 * Batch create contacts
 *
 * SECURITY: Validates all contacts have same company_id to prevent bulk unauthorized writes
 */
export async function batchCreateContacts(
  companyId: string,
  contacts: ContactInput[],
  context?: EncryptionContext
): Promise<BatchResult<Contact>> {
  const successful: Contact[] = []
  const failed: Array<{ item: Contact; error: DatabaseError }> = []

  // SECURITY: Validate companyId is provided
  const companyIdError = validateCompanyId(companyId)
  if (companyIdError) {
    const now = Date.now()
    // Return all items as failed with validation error
    return {
      successful: [],
      failed: contacts.map((contact) => ({
        item: toContact({ ...contact, created_at: now, updated_at: now }),
        error: companyIdError,
      })),
    }
  }

  // SECURITY: Verify all contacts have correct company_id before processing
  const invalidItems = contacts.filter((contact) => contact.company_id !== companyId)
  if (invalidItems.length > 0) {
    const mismatchError: DatabaseError = {
      code: 'VALIDATION_ERROR',
      message: `Company ID mismatch detected in batch operation. All items must belong to company: ${companyId}`,
    }
    const now = Date.now()
    // Return all items as failed - reject entire batch
    return {
      successful: [],
      failed: contacts.map((contact) => ({
        item: toContact({ ...contact, created_at: now, updated_at: now }),
        error: mismatchError,
      })),
    }
  }

  // All items validated - proceed with batch creation
  for (const contact of contacts) {
    const result = await createContact(contact, context)
    if (result.success && result.data) {
      successful.push(result.data)
    } else {
      const errorInfo = result.error ?? { code: 'UNKNOWN_ERROR', message: 'Unknown error' }
      const now = Date.now()
      failed.push({
        item: toContact({ ...contact, created_at: now, updated_at: now }),
        error: errorInfo,
      })
    }
  }

  return { successful, failed }
}
