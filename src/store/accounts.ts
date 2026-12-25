/**
 * Accounts Data Access Layer
 *
 * Provides CRUD operations for the Chart of Accounts with:
 * - Encryption/decryption integration points
 * - CRDT version vector management
 * - Soft delete with tombstone markers
 * - Query builders for common operations
 */

import { nanoid } from 'nanoid'
import { db } from './database'
import type { DatabaseResult, DatabaseError, EncryptionContext, BatchResult } from './receipts'
import type { Account, VersionVector } from '../types/database.types'
import { AccountType } from '../types/database.types'
import { requireCompanyOwnership, validateCompanyId, type DatabaseError as AuthDatabaseError } from '../utils/authorization'

/**
 * Account filter for queries
 */
interface AccountFilter {
  type?: AccountType
  active?: boolean
  parent_id?: string | null
  includeDeleted?: boolean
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
 * Convert input to Account entity (adds CRDT fields)
 */
function toAccount(
  account: Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'version_vector'> & {
    id?: string
    created_at?: number
    updated_at?: number
  }
): Account {
  const now = Date.now()

  return {
    id: account.id || nanoid(),
    company_id: account.company_id,
    name: account.name,
    account_number: account.account_number,
    type: account.type,
    subType: account.subType,
    parent_id: account.parent_id,
    description: account.description,
    active: account.active,
    balance: account.balance,
    created_at: account.created_at || now,
    updated_at: now,
    deleted_at: null,
    version_vector: initVersionVector(),
  }
}

/**
 * Convert Account entity to output format
 * Since we now use Account directly, this is an identity function
 * kept for backward compatibility with existing code patterns
 */
function fromAccount(entity: Account): Account {
  return entity
}

/**
 * Create a new account
 */
export async function createAccount(
  account: Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance' | 'version_vector'>,
  context?: EncryptionContext
): Promise<DatabaseResult<Account>> {
  try {
    // Validate account type
    const validTypes: AccountType[] = [
      AccountType.ASSET,
      AccountType.LIABILITY,
      AccountType.EQUITY,
      AccountType.INCOME,
      AccountType.EXPENSE,
      AccountType.COGS,
      AccountType.OTHER_INCOME,
      AccountType.OTHER_EXPENSE,
    ]

    if (!validTypes.includes(account.type)) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid account type: ${account.type}`,
        },
      }
    }

    // Validate parent account type matches if sub-account
    if (account.parent_id) {
      const parent = await db.accounts.get(account.parent_id)
      if (!parent) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Parent account not found',
          },
        }
      }
      // SECURITY: Verify parent account belongs to same company
      if (parent.company_id !== account.company_id) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Parent account not found',
          },
        }
      }
      if (parent.type !== account.type) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Sub-account type must match parent account type',
          },
        }
      }
    }

    // Create entity with CRDT fields
    let entity = toAccount({
      ...account,
      balance: '0', // Initial balance is always 0 (stored as string)
    })

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      entity = {
        ...entity,
        name: await encryptionService.encrypt(entity.name),
        description: entity.description
          ? await encryptionService.encrypt(entity.description)
          : null,
        balance: '0', // Balance encrypted as 0 initially
      }
    }

    // Store in database
    await db.accounts.add(entity)

    // Return decrypted account
    const result = fromAccount(entity)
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
 * Get account by ID
 *
 * SECURITY: Requires companyId for authorization to prevent IDOR attacks
 */
export async function getAccount(
  id: string,
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Account>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const entity = await db.accounts.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(entity, companyId)
    if (!authCheck.authorized) {
      return { success: false, error: (authCheck as { authorized: false; error: AuthDatabaseError }).error }
    }

    const authorizedEntity = authCheck.resource

    // Check if soft deleted
    if (authorizedEntity.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Account has been deleted: ${id}`,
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
        description: authorizedEntity.description
          ? await encryptionService.decrypt(authorizedEntity.description)
          : null,
      }
    }

    return { success: true, data: fromAccount(result) }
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
 * Update an existing account
 *
 * SECURITY: Requires companyId for authorization to prevent IDOR attacks
 */
export async function updateAccount(
  id: string,
  companyId: string,
  updates: Partial<Omit<Account, 'id' | 'company_id' | 'created_at'>>,
  context?: EncryptionContext
): Promise<DatabaseResult<Account>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const existing = await db.accounts.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(existing, companyId)
    if (!authCheck.authorized) {
      return { success: false, error: (authCheck as { authorized: false; error: AuthDatabaseError }).error }
    }

    const authorizedEntity = authCheck.resource

    if (authorizedEntity.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Account has been deleted: ${id}`,
        },
      }
    }

    // Validate type change (if changing type)
    if (updates.type && updates.type !== authorizedEntity.type) {
      // Check if account has children
      const children = await db.accounts
        .where('parent_id')
        .equals(id)
        .and((acc) => !acc.deleted_at)
        .count()

      if (children > 0) {
        return {
          success: false,
          error: {
            code: 'CONSTRAINT_VIOLATION',
            message: 'Cannot change account type when sub-accounts exist',
          },
        }
      }
    }

    // Prepare updated entity
    const now = Date.now()

    const updated: Account = {
      ...authorizedEntity,
      ...updates,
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
      if (updates.description !== undefined) {
        updated.description = updates.description
          ? await encryptionService.encrypt(updates.description)
          : null
      }
      if (updates.balance !== undefined) {
        updated.balance = updates.balance // Balance encryption handled separately
      }
    }

    // Update in database
    await db.accounts.put(updated)

    // Decrypt for return
    let result = updated
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...updated,
        name: await encryptionService.decrypt(updated.name),
        description: updated.description
          ? await encryptionService.decrypt(updated.description)
          : null,
      }
    }

    return { success: true, data: fromAccount(result) }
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
 * Delete an account (soft delete with tombstone)
 *
 * SECURITY: Requires companyId for authorization to prevent IDOR attacks
 */
export async function deleteAccount(
  id: string,
  companyId: string
): Promise<DatabaseResult<void>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const existing = await db.accounts.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(existing, companyId)
    if (!authCheck.authorized) {
      return { success: false, error: (authCheck as { authorized: false; error: AuthDatabaseError }).error }
    }

    const authorizedEntity = authCheck.resource

    if (authorizedEntity.deleted_at) {
      return { success: true, data: undefined } // Already deleted
    }

    // Check for sub-accounts
    const children = await db.accounts
      .where('parent_id')
      .equals(id)
      .and((acc) => !acc.deleted_at)
      .count()

    if (children > 0) {
      return {
        success: false,
        error: {
          code: 'CONSTRAINT_VIOLATION',
          message: 'Cannot delete account with active sub-accounts',
        },
      }
    }

    // Check for transactions
    const transactionCount = await db.transactions
      .filter((txn) => {
        return (
          !txn.deleted_at &&
          (txn.lines?.some((line) => line.account_id === id) === true)
        )
      })
      .count()

    if (transactionCount > 0) {
      return {
        success: false,
        error: {
          code: 'CONSTRAINT_VIOLATION',
          message: 'Cannot delete account with existing transactions',
        },
      }
    }

    // Soft delete with tombstone marker
    const now = Date.now()

    await db.accounts.update(id, {
      deleted_at: now,
      version_vector: incrementVersionVector(authorizedEntity.version_vector),
      updated_at: now,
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
 * Query accounts with filters
 *
 * SECURITY: Requires companyId as mandatory parameter to prevent unauthorized cross-company access
 */
export async function queryAccounts(
  companyId: string,
  filter?: Omit<AccountFilter, 'companyId'>,
  context?: EncryptionContext
): Promise<DatabaseResult<Account[]>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    let query = db.accounts.toCollection()

    // SECURITY: Always filter by company_id first (required)
    if (filter?.type) {
      // Use compound index for company_id+type
      query = db.accounts
        .where('[company_id+type]')
        .equals([companyId, filter.type])
    } else {
      // Use single company_id index
      query = db.accounts.where('company_id').equals(companyId)
    }

    // Chain additional filters using .and() - avoid boolean compound indexes
    if (filter?.active !== undefined) {
      query = query.and((acc) => acc.active === filter.active)
    }

    if (filter?.parent_id !== undefined) {
      query = query.and((acc) => acc.parent_id === filter.parent_id)
    }

    // Filter out deleted unless explicitly requested
    if (!filter?.includeDeleted) {
      query = query.and((acc) => !acc.deleted_at)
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
          description: entity.description
            ? await encryptionService.decrypt(entity.description)
            : null,
        }))
      )
    }

    return {
      success: true,
      data: results.map(fromAccount),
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
 * Get all accounts for a company (hierarchical structure)
 */
export async function getAccountsHierarchy(
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Account[]>> {
  const result = await queryAccounts(
    companyId,
    { includeDeleted: false },
    context
  )

  if (!result.success || !result.data) {
    return result
  }

  // Sort by type and account number
  const sorted = result.data.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type.localeCompare(b.type)
    }
    if (a.account_number && b.account_number) {
      return a.account_number.localeCompare(b.account_number)
    }
    return a.name.localeCompare(b.name)
  })

  return { success: true, data: sorted }
}

/**
 * Batch create accounts
 *
 * SECURITY: Validates all accounts have same company_id to prevent bulk unauthorized writes
 */
export async function batchCreateAccounts(
  companyId: string,
  accounts: Array<Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance' | 'version_vector'>>,
  context?: EncryptionContext
): Promise<BatchResult<Account>> {
  const successful: Account[] = []
  const failed: Array<{ item: Account; error: DatabaseError }> = []

  // SECURITY: Validate companyId is provided
  const companyIdError = validateCompanyId(companyId)
  if (companyIdError) {
    const now = Date.now()
    // Return all items as failed with validation error
    return {
      successful: [],
      failed: accounts.map((account) => ({
        item: { ...account, id: '', created_at: now, updated_at: now, deleted_at: null, balance: '0', version_vector: {} },
        error: companyIdError,
      })),
    }
  }

  // SECURITY: Verify all accounts have correct company_id before processing
  const invalidItems = accounts.filter((account) => account.company_id !== companyId)
  if (invalidItems.length > 0) {
    const mismatchError: DatabaseError = {
      code: 'VALIDATION_ERROR',
      message: `Company ID mismatch detected in batch operation. All items must belong to company: ${companyId}`,
    }
    const now = Date.now()
    // Return all items as failed - reject entire batch
    return {
      successful: [],
      failed: accounts.map((account) => ({
        item: { ...account, id: '', created_at: now, updated_at: now, deleted_at: null, balance: '0', version_vector: {} },
        error: mismatchError,
      })),
    }
  }

  // All items validated - proceed with batch creation
  for (const account of accounts) {
    const result = await createAccount(account, context)
    if (result.success && result.data) {
      successful.push(result.data)
    } else {
      const now = Date.now()
      failed.push({
        item: { ...account, id: '', created_at: now, updated_at: now, deleted_at: null, balance: '0', version_vector: {} },
        error: result.error!,
      })
    }
  }

  return { successful, failed }
}
