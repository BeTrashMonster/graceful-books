/**
 * useTransactions Hook
 *
 * Custom hook for managing transactions with CRUD operations,
 * validation, and state management.
 *
 * Requirements: B2 - Transaction Entry - Basic
 */

import { useState, useCallback } from 'react'
import { nanoid } from 'nanoid'
import { useAuth } from '../contexts/AuthContext'
import type { JournalEntry, JournalEntryLine } from '../types'
import { TransactionStatus } from '../types'
import { validateTransaction, calculateBalance } from '../utils/transactionValidation'
import {
  createTransaction,
  getTransaction,
  updateTransaction,
  deleteTransaction,
  queryTransactions,
  postTransaction as postTransactionAPI,
  voidTransaction as voidTransactionAPI,
} from '../store/transactions'

/**
 * Filter options for querying transactions
 */
export interface TransactionFilter {
  companyId: string
  status?: TransactionStatus
  fromDate?: Date
  toDate?: Date
  accountId?: string
  includeDeleted?: boolean
}

/**
 * Hook return type
 */
export interface UseTransactionsReturn {
  // State
  transactions: JournalEntry[]
  currentTransaction: JournalEntry | null
  isLoading: boolean
  error: string | null

  // CRUD operations
  loadTransactions: (filter: TransactionFilter) => Promise<void>
  loadTransaction: (id: string, companyId?: string) => Promise<void>
  createNewTransaction: (transaction: Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>) => Promise<JournalEntry | null>
  updateExistingTransaction: (id: string, updates: Partial<JournalEntry>, overrideCompanyId?: string) => Promise<JournalEntry | null>
  removeTransaction: (id: string, overrideCompanyId?: string) => Promise<boolean>
  postTransaction: (id: string) => Promise<boolean>
  voidTransaction: (id: string, overrideCompanyId?: string) => Promise<boolean>

  // Validation helpers
  validateCurrentTransaction: () => ReturnType<typeof validateTransaction>
  getBalance: () => ReturnType<typeof calculateBalance>

  // State management
  setCurrentTransaction: (transaction: JournalEntry | null) => void
  clearError: () => void
}

/**
 * Custom hook for transaction operations
 */
export function useTransactions(): UseTransactionsReturn {
  const { companyId } = useAuth()
  const [transactions, setTransactions] = useState<JournalEntry[]>([])
  const [currentTransaction, setCurrentTransaction] = useState<JournalEntry | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /**
   * Load all transactions with filters
   */
  const loadTransactions = useCallback(async (filter: TransactionFilter) => {
    setIsLoading(true)
    setError(null)

    try {
      // SECURITY: Require companyId for authorization
      const targetCompanyId = filter.companyId || companyId
      console.log('[useTransactions] loadTransactions called with:', {
        filterCompanyId: filter.companyId,
        authCompanyId: companyId,
        targetCompanyId,
        status: filter.status,
        accountId: filter.accountId,
      })
      if (!targetCompanyId) {
        setError('Not authenticated - companyId required')
        return
      }

      // Remove companyId from filter as it's now a required parameter
      const { companyId: _, ...filterWithoutCompanyId } = filter
      const result = await queryTransactions(targetCompanyId, filterWithoutCompanyId)
      console.log('[useTransactions] queryTransactions result:', {
        success: result.success,
        count: result.success && result.data ? result.data.length : 0,
        error: !result.success ? result.error : null,
      })

      if (result.success && result.data) {
        setTransactions(result.data)
      } else if (!result.success && result.error) {
        setError(result.error.message)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load transactions')
    } finally {
      setIsLoading(false)
    }
  }, [companyId])

  /**
   * Load a single transaction by ID
   * @param id - Transaction ID
   * @param overrideCompanyId - Optional company ID (uses auth context if not provided)
   */
  const loadTransaction = useCallback(async (id: string, overrideCompanyId?: string) => {
    setIsLoading(true)
    setError(null)

    try {
      // SECURITY: Require companyId for authorization
      const targetCompanyId = overrideCompanyId || companyId
      if (!targetCompanyId) {
        setError('Not authenticated - companyId required')
        return
      }

      const result = await getTransaction(id, targetCompanyId)

      if (result.success && result.data) {
        setCurrentTransaction(result.data)
      } else if (!result.success && result.error) {
        setError(result.error.message)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load transaction')
    } finally {
      setIsLoading(false)
    }
  }, [companyId])

  /**
   * Create a new transaction
   */
  const createNewTransaction = useCallback(
    async (
      transaction: Omit<JournalEntry, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>
    ): Promise<JournalEntry | null> => {
      setIsLoading(true)
      setError(null)

      try {
        // Validate before creating
        const validation = validateTransaction(transaction.lines)
        if (!validation.isValid) {
          setError(validation.errors.join(', '))
          return null
        }

        const result = await createTransaction(transaction)

        if (result.success && result.data) {
          setCurrentTransaction(result.data)
          return result.data
        } else if (!result.success && result.error) {
          setError(result.error.message)
          return null
        } else {
          return null
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to create transaction')
        return null
      } finally {
        setIsLoading(false)
      }
    },
    []
  )

  /**
   * Update an existing transaction
   * @param id - Transaction ID
   * @param updates - Partial transaction updates
   * @param overrideCompanyId - Optional company ID (uses auth context if not provided)
   */
  const updateExistingTransaction = useCallback(
    async (id: string, updates: Partial<JournalEntry>, overrideCompanyId?: string): Promise<JournalEntry | null> => {
      setIsLoading(true)
      setError(null)

      const effectiveCompanyId = overrideCompanyId || companyId

      try {
        // SECURITY: Require companyId for authorization
        if (!effectiveCompanyId) {
          setError('Not authenticated - companyId required')
          return null
        }

        // If updating lines, validate them
        if (updates.lines) {
          const validation = validateTransaction(updates.lines)
          if (!validation.isValid) {
            setError(validation.errors.join(', '))
            return null
          }
        }

        const result = await updateTransaction(id, effectiveCompanyId, updates)

        if (result.success && result.data) {
          setCurrentTransaction(result.data)
          return result.data
        } else if (!result.success && result.error) {
          setError(result.error.message)
          return null
        } else {
          return null
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to update transaction')
        return null
      } finally {
        setIsLoading(false)
      }
    },
    [companyId]
  )

  /**
   * Delete a transaction (soft delete)
   * @param id - Transaction ID
   * @param overrideCompanyId - Optional company ID (uses auth context if not provided)
   */
  const removeTransaction = useCallback(async (id: string, overrideCompanyId?: string): Promise<boolean> => {
    setIsLoading(true)
    setError(null)

    try {
      // SECURITY: Require companyId for authorization
      const targetCompanyId = overrideCompanyId || companyId
      console.log('[useTransactions] removeTransaction called with id:', id, 'companyId:', targetCompanyId)
      if (!targetCompanyId) {
        console.error('[useTransactions] No companyId available')
        setError('Not authenticated - companyId required')
        return false
      }

      const result = await deleteTransaction(id, targetCompanyId)
      console.log('[useTransactions] deleteTransaction result:', result)

      if (result.success) {
        if (currentTransaction?.id === id) {
          setCurrentTransaction(null)
        }
        return true
      } else if (result.error) {
        console.error('[useTransactions] Delete failed:', result.error)
        setError(result.error.message)
        return false
      } else {
        return false
      }
    } catch (err) {
      console.error('[useTransactions] Delete exception:', err)
      setError(err instanceof Error ? err.message : 'Failed to delete transaction')
      return false
    } finally {
      setIsLoading(false)
    }
  }, [companyId, currentTransaction])

  /**
   * Post a transaction (change status from draft to posted)
   */
  const postTransaction = useCallback(async (id: string): Promise<boolean> => {
    setIsLoading(true)
    setError(null)

    try {
      // SECURITY: Require companyId for authorization
      if (!companyId) {
        setError('Not authenticated - companyId required')
        return false
      }

      const result = await postTransactionAPI(id, companyId)

      if (result.success && result.data) {
        setCurrentTransaction(result.data)
        return true
      } else if (!result.success && result.error) {
        setError(result.error.message)
        return false
      } else {
        return false
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post transaction')
      return false
    } finally {
      setIsLoading(false)
    }
  }, [companyId])

  /**
   * Void a transaction
   * @param id - Transaction ID
   * @param overrideCompanyId - Optional company ID (uses auth context if not provided)
   */
  const voidTransaction = useCallback(async (id: string, overrideCompanyId?: string): Promise<boolean> => {
    setIsLoading(true)
    setError(null)

    try {
      // SECURITY: Require companyId for authorization
      const targetCompanyId = overrideCompanyId || companyId
      if (!targetCompanyId) {
        setError('Not authenticated - companyId required')
        return false
      }

      const result = await voidTransactionAPI(id, targetCompanyId)

      if (result.success && result.data) {
        setCurrentTransaction(result.data)
        return true
      } else if (!result.success && result.error) {
        setError(result.error.message)
        return false
      } else {
        return false
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to void transaction')
      return false
    } finally {
      setIsLoading(false)
    }
  }, [companyId])

  /**
   * Validate the current transaction
   */
  const validateCurrentTransaction = useCallback(() => {
    if (!currentTransaction) {
      return {
        isValid: false,
        errors: ['No transaction to validate'],
        warnings: [],
        totalDebits: 0,
        totalCredits: 0,
        difference: 0,
      }
    }

    return validateTransaction(currentTransaction.lines)
  }, [currentTransaction])

  /**
   * Get balance of current transaction
   */
  const getBalance = useCallback(() => {
    if (!currentTransaction) {
      return {
        totalDebits: 0,
        totalCredits: 0,
        difference: 0,
        isBalanced: true,
      }
    }

    return calculateBalance(currentTransaction.lines)
  }, [currentTransaction])

  /**
   * Clear error state
   */
  const clearError = useCallback(() => {
    setError(null)
  }, [])

  return {
    // State
    transactions,
    currentTransaction,
    isLoading,
    error,

    // CRUD operations
    loadTransactions,
    loadTransaction,
    createNewTransaction,
    updateExistingTransaction,
    removeTransaction,
    postTransaction,
    voidTransaction,

    // Validation helpers
    validateCurrentTransaction,
    getBalance,

    // State management
    setCurrentTransaction,
    clearError,
  }
}

/**
 * Helper function to create a new blank transaction template
 * Note: This is NOT a hook - it's a factory function. Named without "use" prefix.
 */
export function createBlankTransaction(companyId: string, userId: string): JournalEntry {
  return {
    id: nanoid(),
    companyId,
    date: new Date(),
    status: TransactionStatus.DRAFT,
    lines: [],
    createdBy: userId,
    createdAt: new Date(),
    updatedAt: new Date(),
  }
}

/**
 * Helper function to create a new blank line item
 * Note: This is NOT a hook - it's a factory function. Named without "use" prefix.
 */
export function createNewLineItem(): JournalEntryLine {
  return {
    id: nanoid(),
    accountId: '',
    debit: 0,
    credit: 0,
  }
}
