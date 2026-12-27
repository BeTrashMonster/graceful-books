/**
 * Users Data Access Layer
 *
 * Provides CRUD operations for user profiles with:
 * - Encryption/decryption integration points
 * - Password hashing support (Argon2)
 * - CRDT version vector management
 * - Soft delete with tombstone markers
 */

import { nanoid } from 'nanoid'
import type { Table } from 'dexie'
import { db } from './database'
import type { VersionVector } from '../types/database.types'
import { UserRole } from '../types/database.types'
import type { UserProfile } from '../types'

/**
 * Database operation result types
 */
interface DatabaseResult<T> {
  success: boolean
  data?: T
  error?: DatabaseError
}

interface DatabaseError {
  code: string
  message: string
  details?: unknown
}

interface EncryptionContext {
  encryptionService?: {
    encrypt: (data: string) => Promise<string>
    decrypt: (data: string) => Promise<string>
  }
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
 * Internal User entity with additional fields for database storage
 * This interface combines the canonical User type fields with additional
 * fields needed for UserProfile compatibility in the store layer.
 *
 * Note: The User type from database.types.ts doesn't include company_id,
 * role, or phase directly - those are in CompanyUser. This store layer
 * maintains these fields for backward compatibility with UserProfile.
 */
interface UserEntity {
  // Core fields from BaseEntity
  id: string
  created_at: number
  updated_at: number
  deleted_at: number | null

  // User-specific fields
  email: string
  name: string
  passphrase_hash: string
  master_key_encrypted: string
  preferences: {
    language: string
    timezone: string
    date_format: string
    currency_display: string
    theme: 'light' | 'dark' | 'auto'
    reduced_motion: boolean
    high_contrast: boolean
  }
  selected_charity_id: string | null
  version_vector: VersionVector

  // Additional fields for UserProfile compatibility (store layer only)
  company_id?: string
  role?: UserRole
  phase?: string

  // Legacy auth fields (transitional)
  passwordHash?: string
  salt?: string
  encryptedMasterKey?: string

  // Encryption markers
  _encrypted?: {
    email: boolean
    name: boolean
  }
}

/**
 * Type-safe accessor for users table
 * The database table is typed as Table<User> but our store layer uses UserEntity
 * which includes additional fields for UserProfile compatibility.
 */
const usersTable = db.users as unknown as Table<UserEntity, string>

/**
 * Convert UserProfile to UserEntity (adds CRDT fields)
 */
function toUserEntity(
  user: Omit<UserProfile, 'id' | 'createdAt' | 'updatedAt'> & {
    id?: string
    createdAt?: Date
    updatedAt?: Date
    passwordHash?: string
    salt?: string
    encryptedMasterKey?: string
  }
): UserEntity {
  const now = Date.now()

  return {
    id: user.id || nanoid(),
    company_id: user.companyId,
    email: user.email,
    name: user.name,
    role: user.role,
    phase: user.phase,
    passphrase_hash: '',
    master_key_encrypted: user.encryptedMasterKey || '',
    preferences: {
      language: 'en',
      timezone: 'America/New_York',
      date_format: 'MM/DD/YYYY',
      currency_display: '$1,000.00',
      theme: 'light',
      reduced_motion: false,
      high_contrast: false,
    },
    selected_charity_id: null,
    created_at: user.createdAt ? user.createdAt.getTime() : now,
    updated_at: now,
    deleted_at: null,
    version_vector: initVersionVector(),
    passwordHash: user.passwordHash,
    salt: user.salt,
    encryptedMasterKey: user.encryptedMasterKey,
    _encrypted: {
      email: true,
      name: true,
    },
  }
}

/**
 * Convert UserEntity to UserProfile (removes CRDT and auth fields)
 */
function fromUserEntity(entity: UserEntity): UserProfile {
  return {
    id: entity.id,
    companyId: entity.company_id || '',
    email: entity.email,
    name: entity.name,
    role: entity.role || UserRole.VIEW_ONLY,
    phase: (entity.phase as UserProfile['phase']) || 'stabilize',
    createdAt: new Date(entity.created_at),
    updatedAt: new Date(entity.updated_at),
  }
}

/**
 * Create a new user
 */
export async function createUser(
  user: Omit<UserProfile, 'id' | 'createdAt' | 'updatedAt'> & {
    passwordHash?: string
    salt?: string
    encryptedMasterKey?: string
  },
  context?: EncryptionContext
): Promise<DatabaseResult<UserProfile>> {
  try {
    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailRegex.test(user.email)) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid email format',
        },
      }
    }

    // Check for duplicate email in the same company
    const existing = await usersTable
      .where('[company_id+email]')
      .equals([user.companyId, user.email])
      .and((u) => !u.deleted_at)
      .first()

    if (existing) {
      return {
        success: false,
        error: {
          code: 'CONSTRAINT_VIOLATION',
          message: 'Email already exists in this company',
        },
      }
    }

    // Create entity with CRDT fields
    let entity = toUserEntity(user)

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      entity = {
        ...entity,
        email: await encryptionService.encrypt(entity.email),
        name: await encryptionService.encrypt(entity.name),
      }
    }

    // Store in database
    await usersTable.add(entity)

    // Return decrypted user
    const result = fromUserEntity(entity)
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
 * Get user by ID
 */
export async function getUser(
  id: string,
  context?: EncryptionContext
): Promise<DatabaseResult<UserProfile>> {
  try {
    const entity = await usersTable.get(id)

    if (!entity) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `User not found: ${id}`,
        },
      }
    }

    // Check if soft deleted
    if (entity.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `User has been deleted: ${id}`,
        },
      }
    }

    // Decrypt if service provided
    let result = entity
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...entity,
        email: await encryptionService.decrypt(entity.email),
        name: await encryptionService.decrypt(entity.name),
      }
    }

    return { success: true, data: fromUserEntity(result) }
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
 * Get user by email (for authentication)
 */
export async function getUserByEmail(
  companyId: string,
  email: string,
  context?: EncryptionContext
): Promise<DatabaseResult<UserProfile & { passwordHash?: string; salt?: string; encryptedMasterKey?: string }>> {
  try {
    // Note: This requires email to be in plaintext or searchable encrypted format
    // For production, consider using a hash-based lookup
    const entities = await usersTable
      .where('company_id')
      .equals(companyId)
      .and((u) => !u.deleted_at)
      .toArray()

    let found: UserEntity | undefined

    if (context?.encryptionService) {
      // Decrypt each email to find match
      const { encryptionService } = context
      for (const entity of entities) {
        const decryptedEmail = await encryptionService.decrypt(entity.email)
        if (decryptedEmail === email) {
          found = entity
          break
        }
      }
    } else {
      // Direct match if not encrypted
      found = entities.find((u) => u.email === email)
    }

    if (!found) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'User not found with this email',
        },
      }
    }

    // Decrypt if service provided
    let result = found
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...found,
        email: await encryptionService.decrypt(found.email),
        name: await encryptionService.decrypt(found.name),
      }
    }

    return {
      success: true,
      data: {
        ...fromUserEntity(result),
        passwordHash: result.passwordHash,
        salt: result.salt,
        encryptedMasterKey: result.encryptedMasterKey,
      },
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
 * Update an existing user
 */
export async function updateUser(
  id: string,
  updates: Partial<Omit<UserProfile, 'id' | 'companyId' | 'createdAt'>>,
  context?: EncryptionContext
): Promise<DatabaseResult<UserProfile>> {
  try {
    const existing = await usersTable.get(id)

    if (!existing) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `User not found: ${id}`,
        },
      }
    }

    if (existing.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `User has been deleted: ${id}`,
        },
      }
    }

    // Validate email format if updating email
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

      // Check for duplicate email if changing
      if (updates.email !== existing.email) {
        const duplicate = await usersTable
          .where('[company_id+email]')
          .equals([existing.company_id ?? '', updates.email])
          .and((u) => u.id !== id && !u.deleted_at)
          .first()

        if (duplicate) {
          return {
            success: false,
            error: {
              code: 'CONSTRAINT_VIOLATION',
              message: 'Email already exists in this company',
            },
          }
        }
      }
    }

    // Prepare updated entity
    const now = Date.now()

    const updated: UserEntity = {
      ...existing,
      ...updates,
      id, // Ensure ID doesn't change
      company_id: existing.company_id, // Ensure company_id doesn't change
      created_at: existing.created_at, // Preserve creation date
      updated_at: now,
      version_vector: incrementVersionVector(existing.version_vector),
    }

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      if (updates.email) {
        updated.email = await encryptionService.encrypt(updates.email)
      }
      if (updates.name) {
        updated.name = await encryptionService.encrypt(updates.name)
      }
    }

    // Update in database
    await usersTable.put(updated)

    // Decrypt for return
    let result = updated
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...updated,
        email: await encryptionService.decrypt(updated.email),
        name: await encryptionService.decrypt(updated.name),
      }
    }

    return { success: true, data: fromUserEntity(result) }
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
 * Update user password hash and salt
 */
export async function updateUserPassword(
  id: string,
  passwordHash: string,
  salt: string,
  encryptedMasterKey?: string
): Promise<DatabaseResult<void>> {
  try {
    const existing = await usersTable.get(id)

    if (!existing) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `User not found: ${id}`,
        },
      }
    }

    if (existing.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `User has been deleted: ${id}`,
        },
      }
    }

    const now = Date.now()

    await usersTable.update(id, {
      passwordHash,
      salt,
      encryptedMasterKey,
      updated_at: now,
      version_vector: incrementVersionVector(existing.version_vector),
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
 * Update last login timestamp
 */
export async function updateLastLogin(id: string): Promise<DatabaseResult<void>> {
  try {
    const existing = await usersTable.get(id)

    if (!existing) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `User not found: ${id}`,
        },
      }
    }

    await usersTable.update(id, {
      updated_at: Date.now(),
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
 * Delete a user (soft delete with tombstone)
 */
export async function deleteUser(
  id: string
): Promise<DatabaseResult<void>> {
  try {
    const existing = await usersTable.get(id)

    if (!existing) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `User not found: ${id}`,
        },
      }
    }

    if (existing.deleted_at) {
      return { success: true, data: undefined } // Already deleted
    }

    // Check if this is the last admin user in the company
    const adminCount = await usersTable
      .where('company_id')
      .equals(existing.company_id ?? '')
      .and((u) => u.role === UserRole.ADMIN && !u.deleted_at)
      .count()

    if (existing.role === UserRole.ADMIN && adminCount <= 1) {
      return {
        success: false,
        error: {
          code: 'CONSTRAINT_VIOLATION',
          message: 'Cannot delete the last admin user',
        },
      }
    }

    // Soft delete with tombstone marker
    const now = Date.now()

    await usersTable.update(id, {
      deleted_at: now,
      version_vector: incrementVersionVector(existing.version_vector),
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
 * Get all users for a company
 */
export async function getCompanyUsers(
  companyId: string,
  includeDeleted: boolean = false,
  context?: EncryptionContext
): Promise<DatabaseResult<UserProfile[]>> {
  try {
    let query = usersTable.where('company_id').equals(companyId)

    if (!includeDeleted) {
      query = query.and((u) => !u.deleted_at)
    }

    const entities = await query.toArray()

    // Decrypt if service provided
    let results = entities
    if (context?.encryptionService) {
      const { encryptionService } = context
      results = await Promise.all(
        entities.map(async (entity) => ({
          ...entity,
          email: await encryptionService.decrypt(entity.email),
          name: await encryptionService.decrypt(entity.name),
        }))
      )
    }

    return {
      success: true,
      data: results.map(fromUserEntity),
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
