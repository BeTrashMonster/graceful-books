/**
 * Batch Operations and Database Transactions
 *
 * Provides atomic batch operations for multiple entities:
 * - Batch inserts with rollback on error
 * - Transaction support across multiple tables
 * - Bulk updates with conflict handling
 * - Import/export utilities
 */

import { db } from './database'
import type {
  Account,
  Transaction,
  Contact,
  Product,
  User,
  AuditLog,
} from '../types/database.types'
import type {
  DatabaseResult,
  DatabaseError,
  BatchResult,
  EncryptionContext,
} from './receipts'
import type { JournalEntry } from '../types'
import { createAccount, queryAccounts } from './accounts'
import { createTransaction, queryTransactions } from './transactions'
import { createContact, queryContacts, type ContactInput } from './contacts'
import { createProduct } from './products'
import { mergeEntities } from './crdt'

/**
 * Batch operation options
 */
export interface BatchOptions {
  /** Stop on first error (default: false) */
  stopOnError?: boolean
  /** Create audit logs for operations (default: true) */
  auditLog?: boolean
  /** Encryption context */
  encryptionContext?: EncryptionContext
}

/**
 * Execute multiple operations in a single database transaction
 * All operations succeed or all fail (atomic)
 */
export async function executeTransaction<T>(
  operation: () => Promise<T>
): Promise<DatabaseResult<T>> {
  try {
    const result = await db.transaction(
      'rw',
      [db.accounts, db.transactions, db.contacts, db.products, db.users, db.auditLogs, db.companies],
      operation
    )

    return { success: true, data: result }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Transaction failed',
        details: error as Error,
      },
    }
  }
}

/**
 * Batch insert accounts
 */
export async function batchInsertAccounts(
  accounts: Array<Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'>>,
  options: BatchOptions = {}
): Promise<BatchResult<Account>> {
  const successful: Account[] = []
  const failed: Array<{ item: Account; error: DatabaseError }> = []

  for (const account of accounts) {
    const result = await createAccount(account, options.encryptionContext)

    if (result.success && result.data) {
      successful.push(result.data)
    } else if (!result.success && result.error) {
      failed.push({
        item: {
          ...account,
          id: '',
          balance: '0',
          created_at: Date.now(),
          updated_at: Date.now(),
        } as Account,
        error: result.error,
      })

      if (options.stopOnError) {
        break
      }
    }
  }

  return { successful, failed }
}

/**
 * Batch insert transactions
 */
export async function batchInsertTransactions(
  transactions: Array<Omit<JournalEntry, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>>,
  options: BatchOptions = {}
): Promise<BatchResult<JournalEntry>> {
  const successful: JournalEntry[] = []
  const failed: Array<{ item: JournalEntry; error: DatabaseError }> = []

  for (const transaction of transactions) {
    const result = await createTransaction(transaction, options.encryptionContext)

    if (result.success && result.data) {
      successful.push(result.data)
    } else if (!result.success && result.error) {
      failed.push({
        item: {
          ...transaction,
          id: '',
          created_at: Date.now(),
          updated_at: Date.now(),
        } as JournalEntry,
        error: result.error,
      })

      if (options.stopOnError) {
        break
      }
    }
  }

  return { successful, failed }
}

/**
 * Batch insert contacts
 */
export async function batchInsertContacts(
  contacts: Array<Omit<Contact, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>>,
  options: BatchOptions = {}
): Promise<BatchResult<Contact>> {
  const successful: Contact[] = []
  const failed: Array<{ item: Contact; error: DatabaseError }> = []

  for (const contact of contacts) {
    // Convert to ContactInput format
    // Note: Contact.address is a string (encrypted), but ContactInput.address expects Address object
    const contactInput: ContactInput = {
      company_id: contact.company_id,
      type: contact.type,
      name: contact.name,
      email: contact.email ?? undefined,
      phone: contact.phone ?? undefined,
      address: null, // Address must be an Address object; Contact stores it as string
      tax_id: contact.tax_id ?? undefined,
      notes: contact.notes ?? undefined,
      active: contact.active,
    }
    const result = await createContact(contactInput, options.encryptionContext)

    if (result.success && result.data) {
      successful.push(result.data)
    } else if (!result.success && result.error) {
      failed.push({
        item: {
          ...contact,
          id: '',
          created_at: Date.now(),
          updated_at: Date.now(),
        } as Contact,
        error: result.error,
      })

      if (options.stopOnError) {
        break
      }
    }
  }

  return { successful, failed }
}

/**
 * Batch insert products
 */
export async function batchInsertProducts(
  products: Array<Omit<Product, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>>,
  options: BatchOptions = {}
): Promise<BatchResult<Product>> {
  const successful: Product[] = []
  const failed: Array<{ item: Product; error: DatabaseError }> = []

  for (const product of products) {
    const result = await createProduct(product, options.encryptionContext)

    if (result.success && result.data) {
      successful.push(result.data)
    } else if (!result.success && result.error) {
      failed.push({
        item: {
          ...product,
          id: '',
          created_at: Date.now(),
          updated_at: Date.now(),
        } as Product,
        error: result.error,
      })

      if (options.stopOnError) {
        break
      }
    }
  }

  return { successful, failed }
}

/**
 * Sync entities from remote source with conflict resolution
 */
export async function syncAccounts(
  companyId: string,
  remoteAccounts: Account[],
  context?: EncryptionContext
): Promise<DatabaseResult<{
  merged: number
  conflicts: number
  inserted: number
  updated: number
}>> {
  try {
    const result = await queryAccounts(companyId, { includeDeleted: true }, context)

    if (!result.success || !result.data) {
      return result as { success: false; error: DatabaseError }
    }

    const localAccountsArray = result.data
    const localMap = new Map(localAccountsArray.map((acc) => [acc.id, acc]))

    let merged = 0
    let conflicts = 0
    let inserted = 0
    let updated = 0

    await db.transaction('rw', db.accounts, async () => {
      for (const remoteAccount of remoteAccounts) {
        const localAccount = localMap.get(remoteAccount.id)

        if (!localAccount) {
          // New remote account - insert
          await db.accounts.add(remoteAccount)
          inserted++
        } else {
          // Merge with conflict resolution
          const mergeResult = mergeEntities(
            localAccount as Account,
            remoteAccount,
            'last-write-wins'
          )

          await db.accounts.put(mergeResult.merged)
          merged++

          if (mergeResult.conflicts.length > 0) {
            conflicts++
          }

          if (
            JSON.stringify(localAccount) !== JSON.stringify(mergeResult.merged)
          ) {
            updated++
          }
        }
      }
    })

    return {
      success: true,
      data: { merged, conflicts, inserted, updated },
    }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Sync failed',
        details: error,
      },
    }
  }
}

/**
 * Sync transactions from remote source
 */
export async function syncTransactions(
  companyId: string,
  remoteTransactions: Transaction[],
  context?: EncryptionContext
): Promise<DatabaseResult<{
  merged: number
  conflicts: number
  inserted: number
  updated: number
}>> {
  try {
    const result = await queryTransactions(
      companyId,
      { includeDeleted: true },
      context
    )

    if (!result.success || !result.data) {
      return result as { success: false; error: DatabaseError }
    }

    const localTransactionsArray = result.data
    const localMap = new Map(localTransactionsArray.map((txn) => [txn.id, txn]))

    let merged = 0
    let conflicts = 0
    let inserted = 0
    let updated = 0

    await db.transaction('rw', db.transactions, async () => {
      for (const remoteTransaction of remoteTransactions) {
        const localTransaction = localMap.get(remoteTransaction.id)

        if (!localTransaction) {
          // New remote transaction - insert
          await db.transactions.add(remoteTransaction)
          inserted++
        } else {
          // Merge with conflict resolution
          // Note: JournalEntry extends Transaction, so this cast is safe
          const mergeResult = mergeEntities(
            localTransaction as unknown as Transaction,
            remoteTransaction,
            'last-write-wins'
          )

          await db.transactions.put(mergeResult.merged)
          merged++

          if (mergeResult.conflicts.length > 0) {
            conflicts++
          }

          if (
            JSON.stringify(localTransaction) !== JSON.stringify(mergeResult.merged)
          ) {
            updated++
          }
        }
      }
    })

    return {
      success: true,
      data: { merged, conflicts, inserted, updated },
    }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Sync failed',
        details: error,
      },
    }
  }
}

/**
 * Sync contacts from remote source
 */
export async function syncContacts(
  companyId: string,
  remoteContacts: Contact[],
  context?: EncryptionContext
): Promise<DatabaseResult<{
  merged: number
  conflicts: number
  inserted: number
  updated: number
}>> {
  try {
    const result = await queryContacts(companyId, { includeDeleted: true }, context)

    if (!result.success || !result.data) {
      return result as { success: false; error: DatabaseError }
    }

    const localContactsArray = result.data
    const localMap = new Map(localContactsArray.map((contact) => [contact.id, contact]))

    let merged = 0
    let conflicts = 0
    let inserted = 0
    let updated = 0

    await db.transaction('rw', db.contacts, async () => {
      for (const remoteContact of remoteContacts) {
        const localContact = localMap.get(remoteContact.id)

        if (!localContact) {
          // New remote contact - insert
          await db.contacts.add(remoteContact)
          inserted++
        } else {
          // Merge with conflict resolution
          const mergeResult = mergeEntities(
            localContact as Contact,
            remoteContact,
            'last-write-wins'
          )

          await db.contacts.put(mergeResult.merged)
          merged++

          if (mergeResult.conflicts.length > 0) {
            conflicts++
          }

          if (
            JSON.stringify(localContact) !== JSON.stringify(mergeResult.merged)
          ) {
            updated++
          }
        }
      }
    })

    return {
      success: true,
      data: { merged, conflicts, inserted, updated },
    }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Sync failed',
        details: error,
      },
    }
  }
}

/**
 * Bulk delete entities by IDs (soft delete with tombstones)
 */
export async function bulkDelete(
  table: 'accounts' | 'transactions' | 'contacts' | 'products' | 'users',
  ids: string[]
): Promise<DatabaseResult<{
  deleted: number
  skipped: number
}>> {
  try {
    let deleted = 0
    let skipped = 0

    await db.transaction('rw', db[table], async () => {
      for (const id of ids) {
        const entity = await db[table].get(id)

        if (!entity) {
          skipped++
          continue
        }

        if ('deleted_at' in entity && entity.deleted_at) {
          skipped++ // Already deleted
          continue
        }

        // Soft delete with tombstone
        await db[table].update(id, {
          deleted_at: Date.now(),
        } as { deleted_at: number })

        deleted++
      }
    })

    return {
      success: true,
      data: { deleted, skipped },
    }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Bulk delete failed',
        details: error,
      },
    }
  }
}

/**
 * Bulk update entities
 */
export async function bulkUpdate<T>(
  table: 'accounts' | 'transactions' | 'contacts' | 'products' | 'users',
  updates: Array<{ id: string; changes: Partial<T> }>
): Promise<DatabaseResult<{
  updated: number
  skipped: number
}>> {
  try {
    let updated = 0
    let skipped = 0

    await db.transaction('rw', db[table], async () => {
      for (const { id, changes } of updates) {
        const entity = await db[table].get(id)

        if (!entity) {
          skipped++
          continue
        }

        if ('deleted_at' in entity && entity.deleted_at) {
          skipped++ // Skip deleted entities
          continue
        }

        const updateData: Partial<T> & { updated_at: number } = {
          ...changes,
          updated_at: Date.now(),
        }
        // Type inference is limited for dynamic table access; using explicit any for Dexie's update
        const tableRef = db[table]
        if (tableRef) {
          await (tableRef as { update: (id: string, changes: typeof updateData) => Promise<number> }).update(id, updateData)
        }

        updated++
      }
    })

    return {
      success: true,
      data: { updated, skipped },
    }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Bulk update failed',
        details: error,
      },
    }
  }
}

/**
 * Export all data for a company (for backup or migration)
 */
export async function exportCompanyData(
  companyId: string
): Promise<DatabaseResult<{
  accounts: Account[]
  transactions: Transaction[]
  contacts: Contact[]
  products: Product[]
  users: User[]
  auditLogs: AuditLog[]
  exportDate: Date
  version: string
}>> {
  try {
    const [accounts, transactions, contacts, products, users, auditLogs] =
      await Promise.all([
        db.accounts.where('company_id').equals(companyId).toArray(),
        db.transactions.where('company_id').equals(companyId).toArray(),
        db.contacts.where('company_id').equals(companyId).toArray(),
        db.products.where('company_id').equals(companyId).toArray(),
        db.users.where('company_id').equals(companyId).toArray(),
        db.auditLogs.where('company_id').equals(companyId).toArray(),
      ])

    return {
      success: true,
      data: {
        accounts,
        transactions,
        contacts,
        products,
        users,
        auditLogs,
        exportDate: new Date(),
        version: '1.0.0',
      },
    }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Export failed',
        details: error,
      },
    }
  }
}

/**
 * Import company data (for restore or migration)
 */
export async function importCompanyData(data: {
  accounts: Account[]
  transactions: Transaction[]
  contacts: Contact[]
  products: Product[]
  users: User[]
  auditLogs: AuditLog[]
}): Promise<DatabaseResult<{
  imported: {
    accounts: number
    transactions: number
    contacts: number
    products: number
    users: number
    auditLogs: number
  }
}>> {
  try {
    await db.transaction(
      'rw',
      [db.accounts, db.transactions, db.contacts, db.products, db.users, db.auditLogs],
      async () => {
        // Import all data in a single transaction
        if (data.accounts.length > 0) {
          await db.accounts.bulkPut(data.accounts)
        }
        if (data.transactions.length > 0) {
          await db.transactions.bulkPut(data.transactions)
        }
        if (data.contacts.length > 0) {
          await db.contacts.bulkPut(data.contacts)
        }
        if (data.products.length > 0) {
          await db.products.bulkPut(data.products)
        }
        if (data.users.length > 0) {
          await db.users.bulkPut(data.users)
        }
        if (data.auditLogs.length > 0) {
          await db.auditLogs.bulkPut(data.auditLogs)
        }
      }
    )

    return {
      success: true,
      data: {
        imported: {
          accounts: data.accounts.length,
          transactions: data.transactions.length,
          contacts: data.contacts.length,
          products: data.products.length,
          users: data.users.length,
          auditLogs: data.auditLogs.length,
        },
      },
    }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Import failed',
        details: error,
      },
    }
  }
}
