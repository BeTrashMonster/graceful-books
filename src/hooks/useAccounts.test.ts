/**
 * Tests for useAccounts Hook
 *
 * Tests account CRUD operations, hierarchical tree building, and error handling
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useAccounts } from './useAccounts'
import type { Account } from '../types/database.types'
import { AccountType } from '../types/database.types'
import * as accountStore from '../store/accounts'

// Mock the account store
vi.mock('../store/accounts', () => ({
  createAccount: vi.fn(),
  getAccount: vi.fn(),
  updateAccount: vi.fn(),
  deleteAccount: vi.fn(),
  queryAccounts: vi.fn(),
  getAccountsHierarchy: vi.fn(),
  batchCreateAccounts: vi.fn(),
}))

// Mock dexie-react-hooks
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: vi.fn((queryFn) => {
    // Execute the query function immediately for tests
    const result = queryFn()
    if (result instanceof Promise) {
      // Return empty array for initial render
      return []
    }
    return result
  }),
}))

describe('useAccounts Hook', () => {
  const mockCompanyId = 'company-123'

  const mockAccounts: Account[] = [
    {
      id: 'acc-1',
      company_id: mockCompanyId,
      name: 'Cash',
      account_number: '1000',
      type: AccountType.ASSET,
      active: true,
      balance: '10000',
      parent_id: null,
      description: null,
      version_vector: {},
      created_at: new Date('2024-01-01').getTime(),
      updated_at: new Date('2024-01-01').getTime(),
      deleted_at: null,
    },
    {
      id: 'acc-2',
      company_id: mockCompanyId,
      name: 'Accounts Receivable',
      account_number: '1200',
      type: AccountType.ASSET,
      active: true,
      balance: '5000',
      parent_id: null,
      description: null,
      version_vector: {},
      created_at: new Date('2024-01-01').getTime(),
      updated_at: new Date('2024-01-01').getTime(),
      deleted_at: null,
    },
    {
      id: 'acc-3',
      company_id: mockCompanyId,
      name: 'Petty Cash',
      account_number: '1010',
      type: AccountType.ASSET,
      parent_id: 'acc-1',
      active: true,
      balance: '500',
      description: null,
      version_vector: {},
      created_at: new Date('2024-01-01').getTime(),
      updated_at: new Date('2024-01-01').getTime(),
      deleted_at: null,
    },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('initialization', () => {
    it('should initialize with empty accounts', () => {
      const { result } = renderHook(() => useAccounts())

      expect(result.current.accounts).toEqual([])
      expect(result.current.isLoading).toBe(false)
    })

    it('should accept query options', () => {
      const { result } = renderHook(() =>
        useAccounts({
          company_id: mockCompanyId,
          active: true,
        })
      )

      expect(result.current.accounts).toBeDefined()
    })
  })

  describe('create operation', () => {
    it('should create a new account', async () => {
      const newAccount: Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'> = {
        company_id: mockCompanyId,
        name: 'New Account',
        account_number: '2000',
        type: AccountType.LIABILITY,
        active: true,
        parent_id: null,
        description: null,
        version_vector: {},
      }

      const createdAccount: Account = {
        ...newAccount,
        id: 'acc-new',
        balance: '0',
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: null,
      }

      vi.mocked(accountStore.createAccount).mockResolvedValue({
        success: true,
        data: createdAccount,
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.create(newAccount)

      expect(response.success).toBe(true)
      if (response.success && response.data) {
        expect(response.data.name).toBe('New Account')
        expect(response.data.type).toBe(AccountType.LIABILITY)
      }
      expect(accountStore.createAccount).toHaveBeenCalledWith(newAccount)
    })

    it('should handle create errors', async () => {
      const newAccount: Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'> = {
        company_id: mockCompanyId,
        name: 'Invalid Account',
        account_number: null,
        type: AccountType.ASSET,
        active: true,
        parent_id: null,
        description: null,
        version_vector: {},
      }

      vi.mocked(accountStore.createAccount).mockResolvedValue({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Account validation failed',
        },
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.create(newAccount)

      expect(response.success).toBe(false)
      if (!response.success && response.error) {
        expect(response.error.code).toBe('VALIDATION_ERROR')
      }
    })
  })

  describe('get operation', () => {
    it('should get account by ID', async () => {
      const mockAccount = mockAccounts[0]!

      vi.mocked(accountStore.getAccount).mockResolvedValue({
        success: true,
        data: mockAccount,
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.get('acc-1')

      expect(response.success).toBe(true)
      if (response.success && response.data) {
        expect(response.data.id).toBe('acc-1')
        expect(response.data.name).toBe('Cash')
      }
      expect(accountStore.getAccount).toHaveBeenCalledWith('acc-1')
    })

    it('should handle account not found', async () => {
      vi.mocked(accountStore.getAccount).mockResolvedValue({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Account not found',
        },
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.get('non-existent')

      expect(response.success).toBe(false)
      if (!response.success && response.error) {
        expect(response.error.code).toBe('NOT_FOUND')
      }
    })
  })

  describe('update operation', () => {
    it('should update an account', async () => {
      const updates = { name: 'Updated Cash Account' }
      const updatedAccount: Account = {
        ...mockAccounts[0]!,
        name: 'Updated Cash Account',
        updated_at: Date.now(),
      }

      vi.mocked(accountStore.updateAccount).mockResolvedValue({
        success: true,
        data: updatedAccount,
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.update('acc-1', updates)

      expect(response.success).toBe(true)
      if (response.success && response.data) {
        expect(response.data.name).toBe('Updated Cash Account')
      }
      expect(accountStore.updateAccount).toHaveBeenCalledWith('acc-1', updates)
    })

    it('should handle update errors', async () => {
      vi.mocked(accountStore.updateAccount).mockResolvedValue({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Account not found',
        },
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.update('non-existent', { name: 'New Name' })

      expect(response.success).toBe(false)
    })
  })

  describe('remove operation', () => {
    it('should delete an account', async () => {
      vi.mocked(accountStore.deleteAccount).mockResolvedValue({
        success: true,
        data: undefined,
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.remove('acc-1')

      expect(response.success).toBe(true)
      expect(accountStore.deleteAccount).toHaveBeenCalledWith('acc-1')
    })

    it('should handle delete errors', async () => {
      vi.mocked(accountStore.deleteAccount).mockResolvedValue({
        success: false,
        error: {
          code: 'CONSTRAINT_VIOLATION',
          message: 'Cannot delete account with transactions',
        },
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.remove('acc-1')

      expect(response.success).toBe(false)
      if (!response.success && response.error) {
        expect(response.error.code).toBe('CONSTRAINT_VIOLATION')
      }
    })
  })

  describe('batch operations', () => {
    it('should batch create multiple accounts', async () => {
      const newAccounts: Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'>[] = [
        {
          company_id: mockCompanyId,
          name: 'Account 1',
          account_number: null,
          type: AccountType.ASSET,
          active: true,
          parent_id: null,
          description: null,
          version_vector: {},
        },
        {
          company_id: mockCompanyId,
          name: 'Account 2',
          account_number: null,
          type: AccountType.LIABILITY,
          active: true,
          parent_id: null,
          description: null,
          version_vector: {},
        },
      ]

      vi.mocked(accountStore.batchCreateAccounts).mockResolvedValue({
        successful: [
          { ...newAccounts[0]!, id: 'acc-4', balance: '0', created_at: Date.now(), updated_at: Date.now(), deleted_at: null },
          { ...newAccounts[1]!, id: 'acc-5', balance: '0', created_at: Date.now(), updated_at: Date.now(), deleted_at: null },
        ],
        failed: [],
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.batchCreate(newAccounts)

      expect(response.successful).toHaveLength(2)
      expect(response.failed).toHaveLength(0)
    })

    it('should handle partial batch failures', async () => {
      const newAccounts: Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'>[] = [
        {
          company_id: mockCompanyId,
          name: 'Valid Account',
          account_number: null,
          type: AccountType.ASSET,
          active: true,
          parent_id: null,
          description: null,
          version_vector: {},
        },
        {
          company_id: mockCompanyId,
          name: 'Invalid Account',
          account_number: null,
          type: AccountType.ASSET,
          active: true,
          parent_id: null,
          description: null,
          version_vector: {},
        },
      ]

      vi.mocked(accountStore.batchCreateAccounts).mockResolvedValue({
        successful: [
          { ...newAccounts[0]!, id: 'acc-6', balance: '0', created_at: Date.now(), updated_at: Date.now(), deleted_at: null },
        ],
        failed: [
          {
            item: { ...newAccounts[1]!, id: '', balance: '0', created_at: Date.now(), updated_at: Date.now(), deleted_at: null },
            error: { code: 'VALIDATION_ERROR', message: 'Validation failed' },
          },
        ],
      })

      const { result } = renderHook(() => useAccounts())

      const response = await result.current.batchCreate(newAccounts)

      expect(response.successful).toHaveLength(1)
      expect(response.failed).toHaveLength(1)
    })
  })

  describe('hierarchy operations', () => {
    it('should get accounts hierarchy', async () => {
      vi.mocked(accountStore.getAccountsHierarchy).mockResolvedValue({
        success: true,
        data: mockAccounts,
      })

      const { result } = renderHook(() => useAccounts({ company_id: mockCompanyId }))

      const response = await result.current.getHierarchy()

      expect(response.success).toBe(true)
      if (response.success) {
        expect(response.data).toHaveLength(3)
      }
      expect(accountStore.getAccountsHierarchy).toHaveBeenCalledWith(mockCompanyId)
    })

    it('should require company ID for hierarchy', async () => {
      const { result } = renderHook(() => useAccounts())

      const response = await result.current.getHierarchy()

      expect(response.success).toBe(false)
      if (!response.success && response.error) {
        expect(response.error.code).toBe('VALIDATION_ERROR')
      }
    })

    it('should build tree structure from flat accounts', () => {
      const { result } = renderHook(() => useAccounts())

      const tree = result.current.buildTree(mockAccounts)

      expect(tree).toHaveLength(2) // Two root accounts (Cash and AR)
      expect(tree[0]!.name).toBe('Cash')
      expect(tree[0]!.children).toHaveLength(1) // Cash has one sub-account
      expect(tree[0]!.children![0]!.name).toBe('Petty Cash')
      expect(tree[0]!.children![0]!.level).toBe(1)
    })

    it('should handle accounts with no parent', () => {
      const flatAccounts: Account[] = [
        {
          id: 'acc-1',
          company_id: mockCompanyId,
          name: 'Root 1',
          account_number: null,
          type: AccountType.ASSET,
          active: true,
          balance: '0',
          parent_id: null,
          description: null,
          version_vector: {},
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
        },
        {
          id: 'acc-2',
          company_id: mockCompanyId,
          name: 'Root 2',
          account_number: null,
          type: AccountType.LIABILITY,
          active: true,
          balance: '0',
          parent_id: null,
          description: null,
          version_vector: {},
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
        },
      ]

      const { result } = renderHook(() => useAccounts())

      const tree = result.current.buildTree(flatAccounts)

      expect(tree).toHaveLength(2)
      expect(tree[0]!.level).toBe(0)
      expect(tree[1]!.level).toBe(0)
    })

    it('should sort accounts by account number and name', () => {
      const unsortedAccounts: Account[] = [
        {
          id: 'acc-3',
          company_id: mockCompanyId,
          name: 'C Account',
          account_number: '3000',
          type: AccountType.ASSET,
          active: true,
          balance: '0',
          parent_id: null,
          description: null,
          version_vector: {},
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
        },
        {
          id: 'acc-1',
          company_id: mockCompanyId,
          name: 'A Account',
          account_number: '1000',
          type: AccountType.ASSET,
          active: true,
          balance: '0',
          parent_id: null,
          description: null,
          version_vector: {},
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
        },
        {
          id: 'acc-2',
          company_id: mockCompanyId,
          name: 'B Account',
          account_number: '2000',
          type: AccountType.ASSET,
          active: true,
          balance: '0',
          parent_id: null,
          description: null,
          version_vector: {},
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
        },
      ]

      const { result } = renderHook(() => useAccounts())

      const tree = result.current.buildTree(unsortedAccounts)

      expect(tree[0]!.account_number).toBe('1000')
      expect(tree[1]!.account_number).toBe('2000')
      expect(tree[2]!.account_number).toBe('3000')
    })
  })

  describe('refresh operation', () => {
    it('should provide refresh function', () => {
      const { result } = renderHook(() => useAccounts())

      expect(typeof result.current.refresh).toBe('function')

      // Should not throw
      result.current.refresh()
    })
  })
})
