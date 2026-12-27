/**
 * useAccounts Hook
 *
 * React hook for managing Chart of Accounts operations.
 * Provides CRUD operations with encryption support and real-time updates.
 *
 * Features:
 * - Create, read, update, delete accounts
 * - Real-time updates with Dexie React Hooks
 * - Hierarchical account tree structure
 * - Account validation
 * - Soft delete with tombstone markers
 */

import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useMemo } from 'react'
import {
  createAccount,
  getAccount,
  updateAccount,
  deleteAccount,
  queryAccounts,
  getAccountsHierarchy,
  batchCreateAccounts,
} from '../store/accounts'
import { useAuth } from '../contexts/AuthContext'
import type { Account } from '../types/database.types'
import type { DatabaseResult, BatchResult } from '../store/receipts'

/**
 * Account query options
 */
export interface UseAccountsOptions {
  company_id?: string
  type?: Account['type']
  active?: boolean
  parent_id?: string | null
  includeDeleted?: boolean
}

/**
 * Account tree node for hierarchical display
 */
export interface AccountTreeNode {
  id: string
  company_id: string
  name: string
  account_number?: string | null
  type: Account['type']
  subType?: string | null
  parent_id?: string | null
  description?: string | null
  active: boolean
  balance: string
  created_at: number
  updated_at: number
  deleted_at?: number | null
  children: AccountTreeNode[]
  level: number
  path: string[]
}

/**
 * Hook return type
 */
export interface UseAccountsReturn {
  // Data
  accounts: Account[]
  isLoading: boolean

  // CRUD Operations
  create: (
    account: Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'>
  ) => Promise<DatabaseResult<Account>>
  get: (id: string) => Promise<DatabaseResult<Account>>
  update: (
    id: string,
    updates: Partial<Omit<Account, 'id' | 'company_id' | 'created_at'>>
  ) => Promise<DatabaseResult<Account>>
  remove: (id: string) => Promise<DatabaseResult<void>>

  // Batch Operations
  batchCreate: (
    accounts: Array<Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'>>
  ) => Promise<BatchResult<Account>>

  // Query Operations
  getHierarchy: () => Promise<DatabaseResult<Account[]>>
  buildTree: (accounts: Account[]) => AccountTreeNode[]

  // Utility
  refresh: () => void
}

/**
 * Build hierarchical tree structure from flat account list
 */
function buildAccountTree(accounts: Account[]): AccountTreeNode[] {
  const accountMap = new Map<string, AccountTreeNode>()
  const rootAccounts: AccountTreeNode[] = []

  // First pass: Create tree nodes
  accounts.forEach(account => {
    accountMap.set(account.id, {
      ...account,
      children: [],
      level: 0,
      path: [account.id],
    })
  })

  // Second pass: Build hierarchy
  accounts.forEach(account => {
    const node = accountMap.get(account.id)!

    if (account.parent_id) {
      const parent = accountMap.get(account.parent_id)
      if (parent) {
        node.level = parent.level + 1
        node.path = [...parent.path, account.id]
        parent.children.push(node)
      } else {
        // Parent not found, treat as root
        rootAccounts.push(node)
      }
    } else {
      rootAccounts.push(node)
    }
  })

  // Sort children recursively
  function sortChildren(nodes: AccountTreeNode[]): void {
    nodes.sort((a, b) => {
      // Sort by account number first, then name
      if (a.account_number && b.account_number) {
        return a.account_number.localeCompare(b.account_number)
      }
      return a.name.localeCompare(b.name)
    })

    nodes.forEach(node => {
      if (node.children.length > 0) {
        sortChildren(node.children)
      }
    })
  }

  sortChildren(rootAccounts)

  return rootAccounts
}

/**
 * useAccounts Hook
 *
 * @param options - Query options to filter accounts
 * @returns Account management operations
 *
 * @example
 * ```tsx
 * const { accounts, create, update, remove } = useAccounts({
 *   company_id: 'company-123',
 *   active: true
 * })
 *
 * // Create a new account
 * await create({
 *   company_id: 'company-123',
 *   name: 'Cash',
 *   type: 'asset',
 *   active: true
 * })
 * ```
 */
export function useAccounts(options: UseAccountsOptions = {}): UseAccountsReturn {
  const { companyId: authCompanyId } = useAuth()

  const {
    company_id: optionsCompanyId,
    type,
    active,
    parent_id,
    includeDeleted = false,
  } = options

  // Use company_id from options if provided, otherwise use auth company_id
  const company_id = optionsCompanyId || authCompanyId

  // Build filter object (without company_id since it's now a required parameter)
  const filter = useMemo(
    () => ({
      type,
      active,
      parent_id: parent_id === null ? undefined : parent_id,
      includeDeleted,
    }),
    [type, active, parent_id, includeDeleted]
  )

  // Use live query for real-time updates
  const accounts = useLiveQuery(async () => {
    // SECURITY: Guard against missing company_id
    if (!company_id) {
      return []
    }
    const result = await queryAccounts(company_id, filter)
    return result?.success ? result.data : []
  }, [company_id, filter], [])

  const isLoading = accounts === undefined

  // Create account
  const create = useCallback(
    async (
      account: Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'>
    ) => {
      return await createAccount(account)
    },
    []
  )

  // Get account by ID
  const get = useCallback(async (id: string) => {
    // SECURITY: Require company_id for authorization
    if (!company_id) {
      return {
        success: false as const,
        error: {
          code: 'VALIDATION_ERROR' as const,
          message: 'Not authenticated - company_id required',
        },
      }
    }
    return await getAccount(id, company_id)
  }, [company_id])

  // Update account
  const update = useCallback(
    async (
      id: string,
      updates: Partial<Omit<Account, 'id' | 'company_id' | 'created_at'>>
    ) => {
      // SECURITY: Require company_id for authorization
      if (!company_id) {
        return {
          success: false as const,
          error: {
            code: 'VALIDATION_ERROR' as const,
            message: 'Not authenticated - company_id required',
          },
        }
      }
      return await updateAccount(id, company_id, updates)
    },
    [company_id]
  )

  // Delete account (soft delete)
  const remove = useCallback(async (id: string) => {
    // SECURITY: Require company_id for authorization
    if (!company_id) {
      return {
        success: false as const,
        error: {
          code: 'VALIDATION_ERROR' as const,
          message: 'Not authenticated - company_id required',
        },
      }
    }
    return await deleteAccount(id, company_id)
  }, [company_id])

  // Batch create accounts
  const batchCreate = useCallback(
    async (
      accountList: Array<Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'>>
    ): Promise<BatchResult<Account>> => {
      if (!company_id) {
        // Return empty batch result when no company - can't create without company
        return { successful: [], failed: [] }
      }
      return await batchCreateAccounts(company_id, accountList)
    },
    [company_id]
  )

  // Get accounts hierarchy
  const getHierarchy = useCallback(async (): Promise<DatabaseResult<Account[]>> => {
    if (!company_id) {
      return {
        success: false as const,
        error: {
          code: 'VALIDATION_ERROR' as const,
          message: 'Company ID is required for hierarchy',
        },
      }
    }
    return await getAccountsHierarchy(company_id)
  }, [company_id])

  // Build tree structure
  const buildTree = useCallback((accountList: Account[]) => {
    return buildAccountTree(accountList)
  }, [])

  // Refresh - force re-query (useLiveQuery handles this automatically)
  const refresh = useCallback(() => {
    // useLiveQuery automatically refreshes when dependencies change
    // This is a no-op but provided for API consistency
  }, [])

  return {
    accounts: accounts || [],
    isLoading,
    create,
    get,
    update,
    remove,
    batchCreate,
    getHierarchy,
    buildTree,
    refresh,
  }
}
