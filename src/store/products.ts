/**
 * Products Data Access Layer
 *
 * Provides CRUD operations for products and services with:
 * - Encryption/decryption integration points
 * - CRDT version vector management
 * - Soft delete with tombstone markers
 * - Query builders for common operations
 */

import { nanoid } from 'nanoid'
import { db } from './database'
import type {
  Product,
  VersionVector,
} from '../types/database.types'
import type {
  ProductFilter,
  DatabaseResult,
  DatabaseError,
  EncryptionContext,
  BatchResult,
} from './types'
import { requireCompanyOwnership, validateCompanyId } from '../utils/authorization'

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
 * Re-export Product type from database types
 */
export type { Product } from '../types/database.types'

/**
 * Convert input to Product entity (adds CRDT fields)
 */
function toProduct(
  product: Omit<Product, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'version_vector'> & {
    id?: string
    created_at?: number
    updated_at?: number
  }
): Product {
  const now = Date.now()

  return {
    id: product.id || nanoid(),
    company_id: product.company_id,
    name: product.name,
    description: product.description ?? null,
    type: product.type,
    sku: product.sku ?? null,
    unit_price: product.unit_price,
    cost: product.cost ?? null,
    income_account_id: product.income_account_id,
    expense_account_id: product.expense_account_id,
    taxable: product.taxable,
    active: product.active,
    created_at: product.created_at || now,
    updated_at: now,
    deleted_at: null,
    version_vector: initVersionVector(),
  }
}

/**
 * Since we now use the unified Product type, this is an identity function
 * kept for compatibility with existing code patterns
 */
function fromProduct(entity: Product): Product {
  return entity
}

/**
 * Create a new product
 */
export async function createProduct(
  product: Omit<Product, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'version_vector'>,
  context?: EncryptionContext
): Promise<DatabaseResult<Product>> {
  try {
    // Validate product type
    if (product.type !== 'PRODUCT' && product.type !== 'SERVICE') {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid product type: ${product.type}`,
        },
      }
    }

    // Validate price is non-negative
    const unitPrice = parseFloat(product.unit_price)
    if (unitPrice < 0) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Price cannot be negative',
        },
      }
    }

    // Validate cost is non-negative if provided
    if (product.cost !== null) {
      const cost = parseFloat(product.cost)
      if (cost < 0) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Cost cannot be negative',
          },
        }
      }
    }

    // Validate income account exists and belongs to same company
    if (product.income_account_id) {
      const incomeAccount = await db.accounts.get(product.income_account_id)
      if (!incomeAccount || incomeAccount.deleted_at) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid income account ID',
          },
        }
      }

      // SECURITY: Verify income account belongs to same company
      if (incomeAccount.company_id !== product.company_id) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid income account ID',
          },
        }
      }
    }

    // Validate expense account if provided
    if (product.expense_account_id) {
      const expenseAccount = await db.accounts.get(product.expense_account_id)
      if (!expenseAccount || expenseAccount.deleted_at) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid expense account ID',
          },
        }
      }

      // SECURITY: Verify expense account belongs to same company
      if (expenseAccount.company_id !== product.company_id) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid expense account ID',
          },
        }
      }
    }

    // Check for duplicate SKU if provided
    if (product.sku) {
      const existing = await db.products
        .where('sku')
        .equals(product.sku)
        .and((p) => p.company_id === product.company_id && !p.deleted_at)
        .first()

      if (existing) {
        return {
          success: false,
          error: {
            code: 'CONSTRAINT_VIOLATION',
            message: `SKU already exists: ${product.sku}`,
          },
        }
      }
    }

    // Create entity with CRDT fields
    let entity = toProduct(product)

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      entity = {
        ...entity,
        name: await encryptionService.encrypt(entity.name),
        description: entity.description
          ? await encryptionService.encrypt(entity.description)
          : null,
        unit_price: entity.unit_price, // Price encryption handled separately
        cost: entity.cost, // Cost encryption handled separately
      }
    }

    // Store in database
    await db.products.add(entity)

    // Return decrypted product
    const result = fromProduct(entity)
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
 * Get product by ID
 *
 * SECURITY: Requires company_id for authorization to prevent IDOR attacks
 */
export async function getProduct(
  id: string,
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Product>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const entity = await db.products.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(entity, companyId)
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error }
    }

    const authorizedEntity = authCheck.resource

    // Check if soft deleted
    if (authorizedEntity.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Product has been deleted: ${id}`,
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

    return { success: true, data: fromProduct(result) }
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
 * Update an existing product
 *
 * SECURITY: Requires company_id for authorization to prevent IDOR attacks
 */
export async function updateProduct(
  id: string,
  companyId: string,
  updates: Partial<Omit<Product, 'id' | 'company_id' | 'created_at'>>,
  context?: EncryptionContext
): Promise<DatabaseResult<Product>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const existing = await db.products.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(existing, companyId)
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error }
    }

    const authorizedEntity = authCheck.resource

    if (authorizedEntity.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Product has been deleted: ${id}`,
        },
      }
    }

    // Validate price if provided
    if (updates.unit_price !== undefined) {
      const unitPrice = parseFloat(updates.unit_price)
      if (unitPrice < 0) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Price cannot be negative',
          },
        }
      }
    }

    // Validate cost if provided
    if (updates.cost !== undefined && updates.cost !== null) {
      const cost = parseFloat(updates.cost)
      if (cost < 0) {
        return {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Cost cannot be negative',
          },
        }
      }
    }

    // Check for duplicate SKU if updating SKU
    if (updates.sku && updates.sku !== authorizedEntity.sku) {
      const duplicate = await db.products
        .where('sku')
        .equals(updates.sku)
        .and((p) => p.company_id === authorizedEntity.company_id && p.id !== id && !p.deleted_at)
        .first()

      if (duplicate) {
        return {
          success: false,
          error: {
            code: 'CONSTRAINT_VIOLATION',
            message: `SKU already exists: ${updates.sku}`,
          },
        }
      }
    }

    // Prepare updated entity
    const now = Date.now()

    const updated: Product = {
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
    }

    // Update in database
    await db.products.put(updated)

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

    return { success: true, data: fromProduct(result) }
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
 * Delete a product (soft delete with tombstone)
 *
 * SECURITY: Requires company_id for authorization to prevent IDOR attacks
 */
export async function deleteProduct(
  id: string,
  companyId: string
): Promise<DatabaseResult<void>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    const existing = await db.products.get(id)

    // SECURITY: Verify resource ownership before allowing access
    const authCheck = requireCompanyOwnership(existing, companyId)
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error }
    }

    const authorizedEntity = authCheck.resource

    if (authorizedEntity.deleted_at) {
      return { success: true, data: undefined } // Already deleted
    }

    // Soft delete with tombstone marker
    const now = Date.now()

    await db.products.update(id, {
      deleted_at: now,
      updated_at: now,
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
 * Query products with filters
 *
 * SECURITY: Requires company_id as mandatory parameter to prevent unauthorized cross-company access
 */
export async function queryProducts(
  companyId: string,
  filter?: Omit<ProductFilter, 'company_id'>,
  context?: EncryptionContext
): Promise<DatabaseResult<Product[]>> {
  try {
    // SECURITY: Validate companyId is provided
    const companyIdError = validateCompanyId(companyId)
    if (companyIdError) {
      return { success: false, error: companyIdError }
    }

    let query = db.products.toCollection()

    // SECURITY: Always filter by company_id first (required)
    if (filter?.type) {
      query = db.products
        .where('[company_id+type]')
        .equals([companyId, filter.type])
    } else if (filter?.active !== undefined) {
      query = db.products
        .where('company_id')
        .equals(companyId)
        .filter((product) => product.active === filter.active)
    } else {
      query = db.products.where('company_id').equals(companyId)
    }

    // Filter out deleted unless explicitly requested
    if (!filter?.includeDeleted) {
      query = query.and((product) => !product.deleted_at)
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
      data: results.map(fromProduct),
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
 * Get all products for a company
 */
export async function getProducts(
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Product[]>> {
  return queryProducts(
    companyId,
    { type: 'PRODUCT', active: true },
    context
  )
}

/**
 * Get all services for a company
 */
export async function getServices(
  companyId: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Product[]>> {
  return queryProducts(
    companyId,
    { type: 'SERVICE', active: true },
    context
  )
}

/**
 * Get product by SKU
 */
export async function getProductBySKU(
  companyId: string,
  sku: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Product>> {
  try {
    const entity = await db.products
      .where('sku')
      .equals(sku)
      .and((p) => p.company_id === companyId && !p.deleted_at)
      .first()

    if (!entity) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Product not found with SKU: ${sku}`,
        },
      }
    }

    // Decrypt if service provided
    let result = entity
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...entity,
        name: await encryptionService.decrypt(entity.name),
        description: entity.description
          ? await encryptionService.decrypt(entity.description)
          : null,
      }
    }

    return { success: true, data: fromProduct(result) }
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
 * Batch create products
 *
 * SECURITY: Validates all products have same company_id to prevent bulk unauthorized writes
 */
export async function batchCreateProducts(
  companyId: string,
  products: Array<Omit<Product, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'version_vector'>>,
  context?: EncryptionContext
): Promise<BatchResult<Product>> {
  const successful: Product[] = []
  const failed: Array<{ item: Product; error: DatabaseError }> = []

  // SECURITY: Validate companyId is provided
  const companyIdError = validateCompanyId(companyId)
  if (companyIdError) {
    const now = Date.now()
    // Return all items as failed with validation error
    return {
      successful: [],
      failed: products.map((product) => ({
        item: {
          ...product,
          id: '',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          version_vector: {},
        },
        error: companyIdError,
      })),
    }
  }

  // SECURITY: Verify all products have correct company_id before processing
  const invalidItems = products.filter((product) => product.company_id !== companyId)
  if (invalidItems.length > 0) {
    const now = Date.now()
    const mismatchError: DatabaseError = {
      code: 'VALIDATION_ERROR',
      message: `Company ID mismatch detected in batch operation. All items must belong to company: ${companyId}`,
    }
    // Return all items as failed - reject entire batch
    return {
      successful: [],
      failed: products.map((product) => ({
        item: {
          ...product,
          id: '',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          version_vector: {},
        },
        error: mismatchError,
      })),
    }
  }

  // All items validated - proceed with batch creation
  for (const product of products) {
    const result = await createProduct(product, context)
    if (result.success) {
      successful.push(result.data)
    } else {
      const now = Date.now()
      failed.push({
        item: {
          ...product,
          id: '',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          version_vector: {},
        },
        error: result.error,
      })
    }
  }

  return { successful, failed }
}
