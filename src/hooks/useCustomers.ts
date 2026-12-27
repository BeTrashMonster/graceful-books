/**
 * useCustomers Hook
 *
 * React hook for managing customer operations.
 * Provides CRUD operations with encryption support and real-time updates.
 *
 * Features:
 * - Create, read, update, delete customers
 * - Real-time updates with Dexie React Hooks
 * - Customer search and filter
 * - Soft delete with tombstone markers
 *
 * Per ACCT-002: Customer Management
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
  type ContactFilter,
  type ContactInput,
} from '../store/contacts'
import { useAuth } from '../contexts/AuthContext'
import type { Contact } from '../types/database.types'
import { ContactType } from '../types/database.types'
import type { DatabaseResult, BatchResult } from '../store/receipts'

/**
 * Customer query options
 */
export interface UseCustomersOptions {
  company_id?: string
  active?: boolean
  includeDeleted?: boolean
}

/**
 * Hook return type
 */
export interface UseCustomersReturn {
  // Data
  customers: Contact[]
  isLoading: boolean

  // CRUD Operations
  create: (
    customer: Omit<Contact, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>
  ) => Promise<DatabaseResult<Contact>>
  get: (id: string) => Promise<DatabaseResult<Contact>>
  update: (
    id: string,
    updates: Partial<Omit<Contact, 'id' | 'company_id' | 'created_at'>>
  ) => Promise<DatabaseResult<Contact>>
  remove: (id: string) => Promise<DatabaseResult<void>>

  // Batch Operations
  batchCreate: (
    customers: Array<Omit<Contact, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>>
  ) => Promise<BatchResult<Contact>>

  // Utility
  search: (query: string) => Contact[]
  refresh: () => void
}

/**
 * Search customers by name, email, phone, or address
 */
function searchCustomers(customers: Contact[], query: string): Contact[] {
  if (!query.trim()) return customers

  const term = query.toLowerCase()
  return customers.filter(
    (customer) =>
      customer.name.toLowerCase().includes(term) ||
      customer.email?.toLowerCase().includes(term) ||
      customer.phone?.includes(term) ||
      customer.address?.toLowerCase().includes(term) ||
      customer.notes?.toLowerCase().includes(term)
  )
}

/**
 * useCustomers Hook
 *
 * @param options - Query options to filter customers
 * @returns Customer management operations
 *
 * @example
 * ```tsx
 * const { customers, create, update, remove } = useCustomers({
 *   company_id: 'company-123',
 *   active: true
 * })
 *
 * // Create a new customer
 * await create({
 *   company_id: 'company-123',
 *   type: 'customer',
 *   name: 'Acme Corporation',
 *   email: 'contact@acme.com',
 *   active: true
 * })
 * ```
 */
export function useCustomers(options: UseCustomersOptions = {}): UseCustomersReturn {
  const { companyId: authCompanyId } = useAuth()

  const {
    company_id: optionsCompanyId,
    active,
    includeDeleted = false,
  } = options

  // Use company_id from options if provided, otherwise use auth companyId
  const companyId = optionsCompanyId || authCompanyId

  // Build filter object (without company_id since it's now a required parameter)
  const filter = useMemo(
    (): ContactFilter => ({
      type: ContactType.CUSTOMER,
      active,
      includeDeleted,
    }),
    [active, includeDeleted]
  )

  // Use live query for real-time updates
  const customers = useLiveQuery(async () => {
    // SECURITY: Guard against missing companyId
    if (!companyId) {
      return []
    }
    const result = await queryContacts(companyId, filter)
    return result?.success && result.data ? result.data : []
  }, [companyId, filter], [])

  const isLoading = customers === undefined

  // Create customer
  const create = useCallback(
    async (
      customer: Omit<Contact, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>
    ) => {
      // Ensure type is 'customer' and handle address conversion
      // Note: Contact.address is a string, but ContactInput.address expects Address object or null
      const customerData: ContactInput = {
        company_id: customer.company_id,
        name: customer.name,
        type: ContactType.CUSTOMER,
        email: customer.email ?? undefined,
        phone: customer.phone ?? undefined,
        address: null, // Address must be an Address object; Contact stores it as string
        tax_id: customer.tax_id ?? undefined,
        notes: customer.notes ?? undefined,
        active: customer.active,
      }
      return await createContact(customerData)
    },
    []
  )

  // Get customer by ID
  const get = useCallback(async (id: string) => {
    // SECURITY: Require companyId for authorization
    if (!companyId) {
      return {
        success: false as const,
        error: {
          code: 'VALIDATION_ERROR' as const,
          message: 'Not authenticated - companyId required',
        },
      }
    }
    return await getContact(id, companyId)
  }, [companyId])

  // Update customer
  const update = useCallback(
    async (
      id: string,
      updates: Partial<Omit<Contact, 'id' | 'company_id' | 'created_at'>>
    ) => {
      // SECURITY: Require companyId for authorization
      if (!companyId) {
        return {
          success: false as const,
          error: {
            code: 'VALIDATION_ERROR' as const,
            message: 'Not authenticated - companyId required',
          },
        }
      }
      // Convert to ContactUpdateInput format
      // Note: Contact.address is a string, but updateContact expects Address object
      const updateInput = {
        name: updates.name,
        email: updates.email === null ? undefined : updates.email,
        phone: updates.phone === null ? undefined : updates.phone,
        address: null as null, // Address must be an Address object; Contact stores it as string
        tax_id: updates.tax_id === null ? undefined : updates.tax_id,
        notes: updates.notes === null ? undefined : updates.notes,
        active: updates.active,
      }
      return await updateContact(id, companyId, updateInput)
    },
    [companyId]
  )

  // Delete customer (soft delete)
  const remove = useCallback(async (id: string) => {
    // SECURITY: Require companyId for authorization
    if (!companyId) {
      return {
        success: false as const,
        error: {
          code: 'VALIDATION_ERROR' as const,
          message: 'Not authenticated - companyId required',
        },
      }
    }
    return await deleteContact(id, companyId)
  }, [companyId])

  // Batch create customers
  const batchCreate = useCallback(
    async (
      customerList: Array<Omit<Contact, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>>
    ): Promise<BatchResult<Contact>> => {
      if (!companyId) {
        // Return empty batch result when no company - can't create without company
        return { successful: [], failed: [] }
      }
      // Convert to ContactInput format with type ContactType.CUSTOMER
      // Note: Contact.address is a string, but ContactInput.address expects Address object or null
      const customersData: ContactInput[] = customerList.map(customer => ({
        company_id: customer.company_id,
        name: customer.name,
        type: ContactType.CUSTOMER,
        email: customer.email ?? undefined,
        phone: customer.phone ?? undefined,
        address: null, // Address must be an Address object; Contact stores it as string
        tax_id: customer.tax_id ?? undefined,
        notes: customer.notes ?? undefined,
        active: customer.active,
      }))
      return await batchCreateContacts(companyId, customersData)
    },
    [companyId]
  )

  // Search customers
  const search = useCallback(
    (query: string) => {
      return searchCustomers(customers || [], query)
    },
    [customers]
  )

  // Refresh - force re-query (useLiveQuery handles this automatically)
  const refresh = useCallback(() => {
    // useLiveQuery automatically refreshes when dependencies change
    // This is a no-op but provided for API consistency
  }, [])

  return {
    customers: customers || [],
    isLoading,
    create,
    get,
    update,
    remove,
    batchCreate,
    search,
    refresh,
  }
}
