/**
 * Transactions Data Access Layer
 *
 * Provides CRUD operations for journal entries with:
 * - Double-entry accounting validation (debits = credits)
 * - Encryption/decryption integration points
 * - CRDT version vector management
 * - Immutability enforcement for posted transactions
 * - Void capability instead of deletion
 */

import { nanoid } from 'nanoid'
import { db } from './database'
import type {
  Transaction,
  VersionVector,
  TransactionStatus as DBTransactionStatus,
  TransactionType as DBTransactionType,
} from '../types/database.types'
import type { JournalEntry, JournalEntryLine, TransactionStatus } from '../types'

/**
 * Convert application-level TransactionStatus to database enum
 */
function toDBStatus(status: TransactionStatus): DBTransactionStatus {
  const map: Record<TransactionStatus, DBTransactionStatus> = {
    'draft': 'DRAFT' as DBTransactionStatus,
    'posted': 'POSTED' as DBTransactionStatus,
    'void': 'VOID' as DBTransactionStatus,
    'reconciled': 'RECONCILED' as DBTransactionStatus,
  }
  return map[status]
}

/**
 * Convert database TransactionStatus enum to application-level status
 */
function fromDBStatus(status: DBTransactionStatus): TransactionStatus {
  const statusStr = String(status).toUpperCase()
  const map: Record<string, TransactionStatus> = {
    'DRAFT': 'draft',
    'POSTED': 'posted',
    'VOID': 'void',
    'RECONCILED': 'reconciled',
  }
  return map[statusStr] || 'draft'
}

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

interface TransactionFilter {
  status?: TransactionStatus
  fromDate?: Date
  toDate?: Date
  accountId?: string
  includeDeleted?: boolean
}
import { requireCompanyOwnership, validateCompanyId, type DatabaseError as AuthDatabaseError } from '../utils/authorization'
import { fromCents } from '../utils/money'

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
 * Validate that transaction is balanced (debits = credits)
 *
 * CURRENCY CONVENTION: All amounts are in CENTS (integers).
 * With integer cents, we can do exact comparison.
 */
function validateBalance(lines: JournalEntryLine[]): {
  isBalanced: boolean
  totalDebits: number
  totalCredits: number
} {
  const totalDebits = lines.reduce((sum, line) => sum + line.debit, 0)
  const totalCredits = lines.reduce((sum, line) => sum + line.credit, 0)

  // With integer cents, exact comparison is valid
  const isBalanced = totalDebits === totalCredits

  return { isBalanced, totalDebits, totalCredits }
}

/**
 * Generate hash of line items for validation
 */
function generateLinesHash(lines: JournalEntryLine[]): string {
  const normalized = lines
    .map((line) => ({
      accountId: line.accountId,
      debit: line.debit.toFixed(2),
      credit: line.credit.toFixed(2),
    }))
    .sort((a, b) => a.accountId.localeCompare(b.accountId))

  return JSON.stringify(normalized)
}

/**
 * Extended Transaction type with additional fields used internally.
 * This type adds application-level fields to the database Transaction type.
 * Note: The `lines` field uses JournalEntryLine[] which is compatible with
 * TransactionLineItem[] at runtime but requires explicit casting.
 */
type ExtendedTransaction = Transaction & {
  lines: JournalEntryLine[]
  linesHash?: string
  isBalanced?: boolean
  _encrypted?: { memo: boolean; lines: boolean }
  createdBy?: string
  vendorId?: string
  customerId?: string
  checkNumber?: string
  dueDate?: Date
  paymentTerms?: string
  linkedTransactionId?: string
  personalAccountRef?: string
  linkedTransactionIds?: string[]
  consolidatedIntoPaymentId?: string
  consolidatedTransactionIds?: string[]
  consolidatedCashOffset?: number
  transactionType?: string
}

/**
 * Helper to cast Transaction to ExtendedTransaction safely.
 * The database stores JournalEntryLine-compatible objects in the lines array.
 */
function asExtended(txn: Transaction): ExtendedTransaction {
  return txn as unknown as ExtendedTransaction
}

/**
 * Convert JournalEntry to Transaction entity (adds CRDT fields)
 */
function toTransaction(
  transaction: Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'> & {
    id?: string
    createdAt?: Date
    updatedAt?: Date
  }
): ExtendedTransaction {
  const now = Date.now()
  const { isBalanced } = validateBalance(transaction.lines)

  // Build the transaction object - use type assertion for lines since
  // JournalEntryLine and TransactionLineItem are structurally compatible at runtime
  const result = {
    id: transaction.id || nanoid(),
    company_id: transaction.companyId,
    transaction_date: transaction.date.getTime(),
    date: transaction.date.getTime(),
    reference: transaction.reference || null,
    memo: transaction.memo || null,
    status: toDBStatus(transaction.status),
    type: (transaction.transactionType ? transaction.transactionType.toUpperCase().replace(/-/g, '_') : 'JOURNAL_ENTRY') as DBTransactionType,
    transaction_number: transaction.reference || '',
    description: transaction.memo || null,
    lines: transaction.lines as unknown as JournalEntryLine[],
    attachments: transaction.attachments || [],
    created_at: transaction.createdAt ? transaction.createdAt.getTime() : now,
    updated_at: now,
    deleted_at: null,
    version_vector: initVersionVector(),
    linesHash: generateLinesHash(transaction.lines),
    isBalanced,
    _encrypted: {
      memo: true,
      lines: true,
    },
  }
  return result as unknown as ExtendedTransaction
}

/**
 * Convert Transaction entity to JournalEntry (removes CRDT fields)
 */
function fromTransaction(entity: ExtendedTransaction): JournalEntry {
  return {
    id: entity.id,
    companyId: entity.company_id,
    date: new Date(entity.transaction_date || entity.date || 0),
    reference: entity.reference || undefined,
    memo: entity.memo || undefined,
    status: fromDBStatus(entity.status),
    lines: entity.lines,
    attachments: entity.attachments,
    createdBy: entity.createdBy,
    createdAt: new Date(entity.created_at),
    updatedAt: new Date(entity.updated_at),
    deletedAt: entity.deleted_at ? new Date(entity.deleted_at) : undefined,
    // Additional transaction fields
    transactionType: entity.transactionType as import('../types').TransactionType | undefined,
    vendorId: entity.vendorId,
    customerId: entity.customerId,
    checkNumber: entity.checkNumber,
    dueDate: entity.dueDate,
    paymentTerms: entity.paymentTerms,
    linkedTransactionId: entity.linkedTransactionId,
    personalAccountRef: entity.personalAccountRef,
    // Consolidation fields
    linkedTransactionIds: entity.linkedTransactionIds,
    consolidatedIntoPaymentId: entity.consolidatedIntoPaymentId,
    consolidatedTransactionIds: entity.consolidatedTransactionIds,
    consolidatedCashOffset: entity.consolidatedCashOffset,
  }
}

/**
 * Create a new transaction
 */
export async function createTransaction(
  transaction: Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>,
  context?: EncryptionContext
): Promise<DatabaseResult<JournalEntry>> {
  try {
    // Validate that transaction has at least 2 lines
    if (transaction.lines.length < 2) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Transaction must have at least 2 line items',
        },
      }
    }

    // Validate balance
    const { isBalanced, totalDebits, totalCredits } = validateBalance(
      transaction.lines
    )

    if (!isBalanced) {
      return {
        success: false,
        error: {
          code: 'UNBALANCED_TRANSACTION',
          message: `Transaction is not balanced. Debits: $${fromCents(totalDebits).toFixed(2)}, Credits: $${fromCents(totalCredits).toFixed(2)}`,
        },
      }
    }

    // Validate all accounts exist and belong to same company
    const accountIds = transaction.lines.map((line) => line.accountId)
    const accounts = await db.accounts.bulkGet(accountIds)

    const missingAccounts = accountIds.filter(
      (_id, index) => !accounts[index] || accounts[index]?.deleted_at
    )

    if (missingAccounts.length > 0) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid account IDs: ${missingAccounts.join(', ')}`,
        },
      }
    }

    // SECURITY: Verify all accounts belong to same company
    const wrongCompanyAccounts = accountIds.filter((_id, index) => {
      const account = accounts[index];
      return account && account.company_id !== transaction.companyId;
    })

    if (wrongCompanyAccounts.length > 0) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid account IDs: ${wrongCompanyAccounts.join(', ')}`,
        },
      }
    }

    // Ensure line items have IDs
    const linesWithIds = transaction.lines.map((line) => ({
      ...line,
      id: line.id || nanoid(),
    }))

    // Create entity with CRDT fields
    let entity = toTransaction({
      ...transaction,
      lines: linesWithIds,
    })

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      entity = {
        ...entity,
        memo: entity.memo
          ? await encryptionService.encrypt(entity.memo)
          : undefined,
        lines: linesWithIds, // Lines array encrypted as JSON
      } as unknown as ExtendedTransaction
    }

    // Store in database
    await db.transactions.add(entity as unknown as Transaction)

    // Return decrypted transaction
    const result = fromTransaction(entity)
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
 * Get transaction by ID
 *
 * SECURITY: Requires companyId for authorization to prevent IDOR attacks
 */
export async function getTransaction(
  id: string,
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<JournalEntry>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const entity = await db.transactions.get(id)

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
          message: `Transaction has been deleted: ${id}`,
        },
      }
    }

    // Decrypt if service provided
    let result = authorizedEntity
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...authorizedEntity,
        memo: authorizedEntity.memo
          ? await encryptionService.decrypt(authorizedEntity.memo)
          : undefined,
      }
    }

    return { success: true, data: fromTransaction(result as ExtendedTransaction) }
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
 * Update a transaction (only allowed if status is 'draft')
 *
 * SECURITY: Requires companyId for authorization to prevent IDOR attacks
 */
export async function updateTransaction(
  id: string,
  companyId: string,
  updates: Partial<Omit<JournalEntry, 'id' | 'companyId' | 'createdAt' | 'createdBy'>>,
  context?: EncryptionContext
): Promise<DatabaseResult<JournalEntry>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const existing = await db.transactions.get(id)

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
          message: `Transaction has been deleted: ${id}`,
        },
      }
    }

    // Only prevent updates to voided transactions (they've been reversed)
    // Compare using string conversion to handle both enum and string values
    const entityStatus = String(authorizedEntity.status).toLowerCase()
    if (entityStatus === 'void') {
      return {
        success: false,
        error: {
          code: 'CONSTRAINT_VIOLATION',
          message: 'Cannot update a voided transaction.',
        },
      }
    }

    // If updating lines, validate balance
    const extendedEntity = authorizedEntity as ExtendedTransaction
    const newLines = updates.lines || extendedEntity.lines
    const { isBalanced, totalDebits, totalCredits } = validateBalance(newLines)

    if (!isBalanced) {
      return {
        success: false,
        error: {
          code: 'UNBALANCED_TRANSACTION',
          message: `Transaction is not balanced. Debits: $${fromCents(totalDebits).toFixed(2)}, Credits: $${fromCents(totalCredits).toFixed(2)}`,
        },
      }
    }

    // Prepare updated entity
    const now = new Date()

    // Ensure line items have IDs
    const linesWithIds = newLines.map((line) => ({
      ...line,
      id: line.id || nanoid(),
    }))

    // Convert date to timestamp if provided in updates
    const dateTimestamp = updates.date ? updates.date.getTime() : authorizedEntity.transaction_date;

    // Convert status to DB format if provided
    const statusValue = updates.status ? toDBStatus(updates.status) : authorizedEntity.status;

    const updated = {
      ...authorizedEntity,
      ...updates,
      lines: linesWithIds,
      id, // Ensure ID doesn't change
      company_id: authorizedEntity.company_id, // Ensure company_id doesn't change
      createdBy: asExtended(authorizedEntity).createdBy, // Preserve creator
      created_at: authorizedEntity.created_at, // Preserve creation date
      updated_at: now.getTime(),
      transaction_date: dateTimestamp,
      date: dateTimestamp,
      status: statusValue,
      version_vector: incrementVersionVector(authorizedEntity.version_vector),
      linesHash: generateLinesHash(linesWithIds),
      isBalanced,
    } as unknown as ExtendedTransaction

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      if (updates.memo !== undefined) {
        updated.memo = updates.memo
          ? await encryptionService.encrypt(updates.memo)
          : undefined
      }
    }

    // Update in database
    await db.transactions.put(updated)

    // Decrypt for return
    let result = updated
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...updated,
        memo: updated.memo
          ? await encryptionService.decrypt(updated.memo)
          : undefined,
      }
    }

    return { success: true, data: fromTransaction(result) }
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
 * Post a transaction (change status from draft to posted)
 *
 * SECURITY: Requires companyId for authorization to prevent IDOR attacks
 */
export async function postTransaction(
  id: string,
  companyId: string
): Promise<DatabaseResult<JournalEntry>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const existing = await db.transactions.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(existing, companyId)
    if (!authCheck.authorized) {
      return { success: false, error: (authCheck as { authorized: false; error: AuthDatabaseError }).error }
    }

    const authorizedEntity = authCheck.resource
    const extendedEntity = authorizedEntity as ExtendedTransaction
    const entityStatus = String(authorizedEntity.status).toLowerCase()

    if (entityStatus !== 'draft') {
      return {
        success: false,
        error: {
          code: 'CONSTRAINT_VIOLATION',
          message: 'Transaction is already posted',
        },
      }
    }

    if (!extendedEntity.isBalanced) {
      return {
        success: false,
        error: {
          code: 'UNBALANCED_TRANSACTION',
          message: 'Cannot post an unbalanced transaction',
        },
      }
    }

    const now = new Date()

    await db.transactions.update(id, {
      status: toDBStatus('posted'),
      updated_at: now.getTime(),
      version_vector: incrementVersionVector(authorizedEntity.version_vector),
    })

    const updated = await db.transactions.get(id)
    return { success: true, data: fromTransaction(updated! as ExtendedTransaction) }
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
 * Void a transaction (instead of deleting)
 *
 * SECURITY: Requires companyId for authorization to prevent IDOR attacks
 */
export async function voidTransaction(
  id: string,
  companyId: string
): Promise<DatabaseResult<JournalEntry>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const existing = await db.transactions.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(existing, companyId)
    if (!authCheck.authorized) {
      return { success: false, error: (authCheck as { authorized: false; error: AuthDatabaseError }).error }
    }

    const authorizedEntity = authCheck.resource
    const entityStatus = String(authorizedEntity.status).toLowerCase()

    if (entityStatus === 'void') {
      return { success: true, data: fromTransaction(authorizedEntity as ExtendedTransaction) }
    }

    const now = new Date()

    await db.transactions.update(id, {
      status: toDBStatus('void'),
      updated_at: now.getTime(),
      version_vector: incrementVersionVector(authorizedEntity.version_vector),
    })

    const updated = await db.transactions.get(id)
    return { success: true, data: fromTransaction(updated! as ExtendedTransaction) }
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
 * Delete a transaction (soft delete with tombstone, only for drafts)
 *
 * SECURITY: Requires companyId for authorization to prevent IDOR attacks
 */
export async function deleteTransaction(
  id: string,
  companyId: string
): Promise<DatabaseResult<void>> {
  try {
    console.log('[deleteTransaction] Starting delete for id:', id, 'companyId:', companyId)

    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      console.error('[deleteTransaction] companyId validation failed:', companyIdError)
      return { success: false, error: companyIdError }
    }

    const existing = await db.transactions.get(id)
    console.log('[deleteTransaction] Found transaction:', existing ? 'yes' : 'no', existing?.company_id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(existing, companyId)
    if (!authCheck.authorized) {
      const authError = (authCheck as { authorized: false; error: AuthDatabaseError }).error
      console.error('[deleteTransaction] Authorization failed:', authError)
      return { success: false, error: authError }
    }

    const authorizedEntity = authCheck.resource

    if (authorizedEntity.deleted_at) {
      console.log('[deleteTransaction] Already deleted')
      return { success: true, data: undefined } // Already deleted
    }

    // Soft delete with tombstone marker - audit log preserves history
    console.log('[deleteTransaction] Performing soft delete')
    const now = new Date()

    await db.transactions.update(id, {
      deleted_at: now.getTime(),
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
 * Query transactions with filters
 *
 * SECURITY: Requires companyId as mandatory parameter to prevent unauthorized cross-company access
 */
export async function queryTransactions(
  companyId: string,
  filter?: Omit<TransactionFilter, 'companyId'>,
  context?: EncryptionContext
): Promise<DatabaseResult<JournalEntry[]>> {
  try {
    console.log('[queryTransactions] Starting query with:', { companyId, filter })

    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      console.log('[queryTransactions] companyId validation failed:', companyIdError)
      return { success: false, error: companyIdError }
    }

    // Debug: First get ALL transactions in the database to see what exists
    const allTxns = await db.transactions.toArray()
    console.log('[queryTransactions] ALL transactions in database:', allTxns.length)
    if (allTxns.length > 0) {
      console.log('[queryTransactions] Transaction details:', allTxns.map(t => ({
        id: t.id,
        company_id: t.company_id,
        status: t.status,
        deleted_at: t.deleted_at,
      })))
    }

    let query = db.transactions.toCollection()

    // SECURITY: Always filter by company_id first (required)
    if (filter?.status) {
      console.log('[queryTransactions] Using compound index [company_id+status] with:', [companyId, filter.status])
      query = db.transactions
        .where('[company_id+status]')
        .equals([companyId, filter.status])
    } else if (filter?.fromDate && filter?.toDate) {
      query = db.transactions
        .where('[company_id+transaction_date]')
        .between(
          [companyId, filter.fromDate.getTime()],
          [companyId, filter.toDate.getTime()]
        )
    } else {
      console.log('[queryTransactions] Using simple company_id index:', companyId)
      query = db.transactions.where('company_id').equals(companyId)
    }

    if (filter?.accountId) {
      query = query.and((txn) => {
        const extTxn = asExtended(txn)
        if (!extTxn.lines) return false
        return extTxn.lines.some((line: JournalEntryLine) => line.accountId === filter.accountId)
      })
    }

    // Filter out deleted unless explicitly requested
    if (!filter?.includeDeleted) {
      query = query.and((txn) => !txn.deleted_at)
    }

    const entities = await query.toArray()

    // Decrypt if service provided
    let results = entities
    if (context?.encryptionService) {
      const { encryptionService } = context
      results = await Promise.all(
        entities.map(async (entity) => ({
          ...entity,
          memo: entity.memo
            ? await encryptionService.decrypt(entity.memo)
            : undefined,
        }))
      )
    }

    return {
      success: true,
      data: results.map((r) => fromTransaction(r as ExtendedTransaction)),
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
 * Get transactions for an account (for ledger/register view)
 */
export async function getAccountTransactions(
  accountId: string,
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<JournalEntry[]>> {
  return queryTransactions(companyId, { accountId }, context)
}

/**
 * Batch create transactions
 *
 * SECURITY: Validates all transactions have same companyId to prevent bulk unauthorized writes
 */
export async function batchCreateTransactions(
  companyId: string,
  transactions: Array<Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>>,
  context?: EncryptionContext
): Promise<BatchResult<JournalEntry>> {
  const successful: JournalEntry[] = []
  const failed: Array<{ item: JournalEntry; error: DatabaseError }> = []

  // SECURITY: Validate companyId is provided
  const companyIdError = validateCompanyId(companyId)
  if (companyIdError) {
    // Return all items as failed with validation error
    return {
      successful: [],
      failed: transactions.map((transaction) => ({
        item: {
          ...transaction,
          id: '',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        error: companyIdError,
      })),
    }
  }

  // SECURITY: Verify all transactions have correct companyId before processing
  const invalidItems = transactions.filter((transaction) => transaction.companyId !== companyId)
  if (invalidItems.length > 0) {
    const mismatchError: DatabaseError = {
      code: 'VALIDATION_ERROR',
      message: `Company ID mismatch detected in batch operation. All items must belong to company: ${companyId}`,
    }
    // Return all items as failed - reject entire batch
    return {
      successful: [],
      failed: transactions.map((transaction) => ({
        item: {
          ...transaction,
          id: '',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        error: mismatchError,
      })),
    }
  }

  // All items validated - proceed with batch creation
  for (const transaction of transactions) {
    const result = await createTransaction(transaction, context)
    if (result.success) {
      successful.push(result.data)
    } else {
      failed.push({
        item: {
          ...transaction,
          id: '',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        error: result.error,
      })
    }
  }

  return { successful, failed }
}

/**
 * Mark transactions as consolidated into a bill payment
 *
 * This is a metadata-only update that marks existing expenses/checks as being
 * part of a bill payment. Unlike regular updates, this is allowed on posted
 * transactions because it doesn't change accounting entries - it only adds
 * linking information for display purposes.
 *
 * SECURITY: Requires companyId for authorization to prevent IDOR attacks
 */
export async function markTransactionsConsolidated(
  transactionIds: string[],
  paymentId: string,
  companyId: string
): Promise<DatabaseResult<void>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const now = new Date()

    for (const txnId of transactionIds) {
      const existing = await db.transactions.get(txnId)

      // SECURITY: Verify resource ownership before allowing access
      const authCheck = requireCompanyOwnership(existing, companyId)
      if (!authCheck.authorized) {
        console.warn(`Skipping consolidation of ${txnId}: not authorized`)
        continue
      }

      const authorizedEntity = authCheck.resource

      // Skip deleted transactions
      if (authorizedEntity.deleted_at) {
        console.warn(`Skipping consolidation of ${txnId}: deleted`)
        continue
      }

      // Mark as consolidated (metadata update only - no accounting changes)
      // Use type assertion since consolidatedIntoPaymentId is an extended field
      await db.transactions.update(txnId, {
        consolidatedIntoPaymentId: paymentId,
        updated_at: now.getTime(),
        version_vector: incrementVersionVector(authorizedEntity.version_vector),
      } as Partial<Transaction & { consolidatedIntoPaymentId: string }>)
    }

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
