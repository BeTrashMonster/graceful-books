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
  type Product,
} from '../store/products'
import { useAuth } from '../contexts/AuthContext'
import type {
  DatabaseResult,
  BatchResult,
} from '../store/types'

/**
 * Product query options
 */
export interface UseProductsOptions {
  companyId?: string
  type?: 'product' | 'service'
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
    product: Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>
  ) => Promise<DatabaseResult<Product>>
  get: (id: string) => Promise<DatabaseResult<Product>>
  update: (
    id: string,
    updates: Partial<Omit<Product, 'id' | 'companyId' | 'createdAt'>>
  ) => Promise<DatabaseResult<Product>>
  remove: (id: string) => Promise<DatabaseResult<void>>

  // Batch Operations
  batchCreate: (
    items: Array<Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>>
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
 *   companyId: 'company-123',
 *   isActive: true
 * })
 *
 * // Create a new product
 * await create({
 *   companyId: 'company-123',
 *   type: 'product',
 *   name: 'Widget',
 *   price: 29.99,
 *   incomeAccountId: 'account-123',
 *   taxable: true,
 *   isActive: true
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
  const companyId = optionsCompanyId || authCompanyId

  // Build filter object
  const filter = useMemo(
    () => ({
      type,
      isActive,
      includeDeleted,
    }),
    [type, isActive, includeDeleted]
  )

  // Use live query for real-time updates
  const allItems = useLiveQuery(async () => {
    // SECURITY: Guard against missing companyId
    if (!companyId) {
      return []
    }
    const result = await queryProducts(companyId, filter)
    return result?.success ? result.data : []
  }, [companyId, filter], [])

  const isLoading = allItems === undefined

  // Split into products and services
  const products = useMemo(
    () => (allItems || []).filter((item) => item.type === 'product'),
    [allItems]
  )

  const services = useMemo(
    () => (allItems || []).filter((item) => item.type === 'service'),
    [allItems]
  )

  // Create product
  const create = useCallback(
    async (
      product: Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>
    ) => {
      return await createProduct(product)
    },
    []
  )

  // Get product by ID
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
    return await getProduct(id, companyId)
  }, [companyId])

  // Update product
  const update = useCallback(
    async (
      id: string,
      updates: Partial<Omit<Product, 'id' | 'companyId' | 'createdAt'>>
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
      return await updateProduct(id, companyId, updates)
    },
    [companyId]
  )

  // Delete product (soft delete)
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
    return await deleteProduct(id, companyId)
  }, [companyId])

  // Batch create products
  const batchCreate = useCallback(
    async (
      items: Array<Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>>
    ) => {
      if (!companyId) {
        return {
          successful: [],
          failed: items.map((item) => ({
            item: { ...item, id: '', createdAt: new Date(), updatedAt: new Date() },
            error: {
              code: 'VALIDATION_ERROR' as const,
              message: 'Not authenticated - companyId required',
            },
          })),
        }
      }
      return await batchCreateProducts(companyId, items)
    },
    [companyId]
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
