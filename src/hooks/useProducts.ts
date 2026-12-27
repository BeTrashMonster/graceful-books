/**
 * useProducts Hook
 *
 * React hook for managing products and services catalog.
 * Provides CRUD operations with encryption support and real-time updates.
 *
 * Features:
 * - Create, read, update, delete products/services
 * - Real-time updates with Dexie React Hooks
 * - Search and filter by type (product/service)
 * - Soft delete with tombstone markers
 */

import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useMemo } from 'react'
import {
  createProduct,
  getProduct,
  updateProduct,
  deleteProduct,
  queryProducts,
  batchCreateProducts,
} from '../store/products'
import { useAuth } from '../contexts/AuthContext'
import type { Product } from '../types/database.types'
import type { DatabaseResult, BatchResult } from '../store/receipts'

/**
 * Product query options
 */
export interface UseProductsOptions {
  companyId?: string
  type?: 'PRODUCT' | 'SERVICE'
  isActive?: boolean
  includeDeleted?: boolean
}

/**
 * Hook return type
 */
export interface UseProductsReturn {
  // Data
  products: Product[]
  services: Product[]
  all: Product[]
  isLoading: boolean

  // CRUD Operations
  create: (
    product: Omit<Product, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>
  ) => Promise<DatabaseResult<Product>>
  get: (id: string) => Promise<DatabaseResult<Product>>
  update: (
    id: string,
    updates: Partial<Omit<Product, 'id' | 'company_id' | 'created_at'>>
  ) => Promise<DatabaseResult<Product>>
  remove: (id: string) => Promise<DatabaseResult<void>>

  // Batch Operations
  batchCreate: (
    items: Array<Omit<Product, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>>
  ) => Promise<BatchResult<Product>>

  // Utility
  search: (query: string) => Product[]
  refresh: () => void
}

/**
 * Search products by name, SKU, or description
 */
function searchProducts(products: Product[], query: string): Product[] {
  if (!query.trim()) return products

  const term = query.toLowerCase()
  return products.filter(
    (product) =>
      product.name.toLowerCase().includes(term) ||
      product.sku?.toLowerCase().includes(term) ||
      product.description?.toLowerCase().includes(term)
  )
}

/**
 * useProducts Hook
 *
 * @param options - Query options to filter products
 * @returns Product management operations
 *
 * @example
 * ```tsx
 * const { products, services, all, create, update, remove } = useProducts({
 *   company_id: 'company-123',
 *   active: true
 * })
 *
 * // Create a new product
 * await create({
 *   company_id: 'company-123',
 *   type: 'product',
 *   name: 'Widget',
 *   unit_price: '29.99',
 *   income_account_id: 'account-123',
 *   taxable: true,
 *   active: true
 * })
 * ```
 */
export function useProducts(options: UseProductsOptions = {}): UseProductsReturn {
  const { companyId: authCompanyId } = useAuth()

  const {
    companyId: optionsCompanyId,
    type,
    isActive,
    includeDeleted = false,
  } = options

  // Use companyId from options if provided, otherwise use auth companyId
  const company_id = optionsCompanyId || authCompanyId

  // Build filter object
  const filter = useMemo(
    () => ({
      type,
      active: isActive,
      includeDeleted,
    }),
    [type, isActive, includeDeleted]
  )

  // Use live query for real-time updates
  const allItems = useLiveQuery(async () => {
    // SECURITY: Guard against missing company_id
    if (!company_id) {
      return []
    }
    const result = await queryProducts(company_id, filter)
    return result?.success ? result.data : []
  }, [company_id, filter], [])

  const isLoading = allItems === undefined

  // Split into products and services
  const products = useMemo(
    () => (allItems || []).filter((item: Product) => item.type === 'PRODUCT'),
    [allItems]
  )

  const services = useMemo(
    () => (allItems || []).filter((item: Product) => item.type === 'SERVICE'),
    [allItems]
  )

  // Create product
  const create = useCallback(
    async (
      product: Omit<Product, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>
    ) => {
      return await createProduct(product)
    },
    []
  )

  // Get product by ID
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
    return await getProduct(id, company_id)
  }, [company_id])

  // Update product
  const update = useCallback(
    async (
      id: string,
      updates: Partial<Omit<Product, 'id' | 'company_id' | 'created_at'>>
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
      return await updateProduct(id, company_id, updates)
    },
    [company_id]
  )

  // Delete product (soft delete)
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
    return await deleteProduct(id, company_id)
  }, [company_id])

  // Batch create products
  const batchCreate = useCallback(
    async (
      items: Array<Omit<Product, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>>
    ) => {
      if (!company_id) {
        return {
          successful: [],
          failed: items.map((item) => ({
            item: { ...item, id: '', created_at: Date.now(), updated_at: Date.now(), deleted_at: null },
            error: {
              code: 'VALIDATION_ERROR' as const,
              message: 'Not authenticated - company_id required',
            },
          })),
        }
      }
      return await batchCreateProducts(company_id, items)
    },
    [company_id]
  )

  // Search products
  const search = useCallback(
    (query: string) => {
      return searchProducts(allItems || [], query)
    },
    [allItems]
  )

  // Refresh - force re-query (useLiveQuery handles this automatically)
  const refresh = useCallback(() => {
    // useLiveQuery automatically refreshes when dependencies change
    // This is a no-op but provided for API consistency
  }, [])

  return {
    products,
    services,
    all: allItems || [],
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
