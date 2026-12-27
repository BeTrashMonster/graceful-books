/**
 * Receipts Data Access Layer
 *
 * Provides CRUD operations for receipt images with:
 * - Image upload and compression
 * - Thumbnail generation
 * - Encryption/decryption integration points
 * - CRDT version vector management
 * - Soft delete with tombstone markers
 * - Transaction linking
 * - Query builders for common operations
 *
 * Requirements:
 * - ACCT-003: Receipt Capture
 */

import { nanoid } from 'nanoid'
import { db } from './database'
import type { Receipt, ReceiptMimeType, VersionVector } from '../types/database.types'

/**
 * Database result type for operations
 */
export interface DatabaseResult<T> {
  success: boolean
  data?: T
  error?: DatabaseError
}

/**
 * Database error type
 */
export interface DatabaseError {
  code: string
  message: string
  details?: unknown
}

/**
 * Encryption context for encrypting/decrypting data
 */
export interface EncryptionContext {
  encryptionService?: {
    encrypt: (data: string) => Promise<string>
    decrypt: (data: string) => Promise<string>
  }
}

/**
 * Batch operation result
 */
export interface BatchResult<T> {
  successful: T[]
  failed: Array<{ item: T; error: DatabaseError }>
}

/**
 * Receipt filter for queries
 */
export interface ReceiptFilter {
  company_id?: string
  transaction_id?: string
  fromDate?: Date
  toDate?: Date
  linkedOnly?: boolean
  unlinkedOnly?: boolean
  includeDeleted?: boolean
  searchTerm?: string
}

/**
 * Receipt upload metadata
 */
export interface ReceiptUploadMetadata {
  company_id: string
  file_name: string
  mime_type: ReceiptMimeType
  file_size: number
  notes?: string
  transaction_id?: string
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
 * Convert input data to Receipt entity (adds CRDT fields)
 */
function toReceiptEntity(
  receipt: Omit<Receipt, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'version_vector'> & {
    id?: string
    created_at?: number
    updated_at?: number
  }
): Receipt {
  const now = Date.now()

  return {
    id: receipt.id || nanoid(),
    company_id: receipt.company_id,
    transaction_id: receipt.transaction_id,
    file_name: receipt.file_name,
    mime_type: receipt.mime_type,
    file_size: receipt.file_size,
    upload_date: receipt.upload_date,
    image_data: receipt.image_data,
    thumbnail_data: receipt.thumbnail_data,
    notes: receipt.notes,
    created_at: receipt.created_at || now,
    updated_at: now,
    deleted_at: null,
    version_vector: initVersionVector(),
  }
}

/**
 * Convert Receipt entity to output format (identity function since we now use same type)
 */
function fromReceiptEntity(entity: Receipt): Receipt {
  return entity
}

/**
 * Compress image to reduce storage size
 * Uses canvas API to resize and compress
 */
async function compressImage(
  dataUrl: string,
  maxWidth: number = 1920,
  maxHeight: number = 1080,
  quality: number = 0.85
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      let { width, height } = img

      // Calculate new dimensions while maintaining aspect ratio
      if (width > maxWidth || height > maxHeight) {
        const aspectRatio = width / height
        if (width > height) {
          width = maxWidth
          height = width / aspectRatio
        } else {
          height = maxHeight
          width = height * aspectRatio
        }
      }

      canvas.width = width
      canvas.height = height

      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('Could not get canvas context'))
        return
      }

      ctx.drawImage(img, 0, 0, width, height)

      // Convert to JPEG for better compression
      const compressed = canvas.toDataURL('image/jpeg', quality)
      resolve(compressed)
    }
    img.onerror = () => reject(new Error('Failed to load image'))
    img.src = dataUrl
  })
}

/**
 * Generate thumbnail from image
 */
async function generateThumbnail(
  dataUrl: string,
  maxWidth: number = 200,
  maxHeight: number = 200
): Promise<string> {
  return compressImage(dataUrl, maxWidth, maxHeight, 0.7)
}

/**
 * Validate file type
 */
function validateFileType(mimeType: string): mimeType is ReceiptMimeType {
  const validTypes: ReceiptMimeType[] = [
    'image/jpeg',
    'image/png',
    'image/heic',
    'application/pdf',
  ]
  return validTypes.includes(mimeType as ReceiptMimeType)
}

/**
 * Upload and store a receipt
 */
export async function uploadReceipt(
  file: File,
  metadata: ReceiptUploadMetadata,
  context?: EncryptionContext
): Promise<DatabaseResult<Receipt>> {
  try {
    // Validate file type
    if (!validateFileType(file.type)) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Unsupported file type: ${file.type}. Supported types: JPEG, PNG, HEIC, PDF`,
        },
      }
    }

    // Validate file size (10MB max)
    const MAX_FILE_SIZE = 10 * 1024 * 1024
    if (metadata.file_size > MAX_FILE_SIZE) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `File size exceeds maximum of 10MB`,
        },
      }
    }

    // Read file as data URL
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = reject
      reader.readAsDataURL(file)
    })

    // Compress image if it's not a PDF
    let imageData = dataUrl
    let thumbnailData: string | undefined

    if (file.type.startsWith('image/')) {
      imageData = await compressImage(dataUrl)
      thumbnailData = await generateThumbnail(dataUrl)
    }

    // Create receipt entity
    const receipt: Omit<Receipt, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'version_vector'> = {
      company_id: metadata.company_id,
      transaction_id: metadata.transaction_id ?? null,
      file_name: metadata.file_name,
      mime_type: metadata.mime_type,
      file_size: metadata.file_size,
      upload_date: Date.now(),
      image_data: imageData,
      thumbnail_data: thumbnailData ?? null,
      notes: metadata.notes ?? null,
    }

    let entity = toReceiptEntity(receipt)

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      entity = {
        ...entity,
        image_data: await encryptionService.encrypt(entity.image_data),
        thumbnail_data: entity.thumbnail_data
          ? await encryptionService.encrypt(entity.thumbnail_data)
          : null,
        notes: entity.notes ? await encryptionService.encrypt(entity.notes) : null,
      }
    }

    // Store in database
    await db.receipts.add(entity)

    // Return decrypted receipt
    const result = fromReceiptEntity(entity)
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
 * Get receipt by ID
 */
export async function getReceipt(
  id: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Receipt>> {
  try {
    const entity = await db.receipts.get(id)

    if (!entity) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Receipt not found: ${id}`,
        },
      }
    }

    // Check if soft deleted
    if (entity.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Receipt has been deleted: ${id}`,
        },
      }
    }

    // Decrypt if service provided
    let result = entity
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...entity,
        image_data: await encryptionService.decrypt(entity.image_data),
        thumbnail_data: entity.thumbnail_data
          ? await encryptionService.decrypt(entity.thumbnail_data)
          : null,
        notes: entity.notes ? await encryptionService.decrypt(entity.notes) : null,
      }
    }

    return { success: true, data: fromReceiptEntity(result) }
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
 * Query receipts with filters
 */
export async function queryReceipts(
  filter: ReceiptFilter,
  context?: EncryptionContext
): Promise<DatabaseResult<Receipt[]>> {
  try {
    let query = db.receipts.toCollection()

    // Apply filters
    if (filter.company_id) {
      query = db.receipts.where('company_id').equals(filter.company_id)
    }

    if (filter.transaction_id) {
      query = db.receipts.where('transaction_id').equals(filter.transaction_id)
    }

    if (filter.fromDate && filter.toDate && filter.company_id) {
      query = db.receipts
        .where('[company_id+upload_date]')
        .between([filter.company_id, filter.fromDate.getTime()], [filter.company_id, filter.toDate.getTime()])
    }

    // Filter linked/unlinked
    if (filter.linkedOnly) {
      query = query.and((receipt) => receipt.transaction_id !== null)
    } else if (filter.unlinkedOnly) {
      query = query.and((receipt) => receipt.transaction_id === null)
    }

    // Filter out deleted unless explicitly requested
    if (!filter.includeDeleted) {
      query = query.and((receipt) => !receipt.deleted_at)
    }

    const entities = await query.toArray()

    // Apply search term filter
    let filtered = entities
    if (filter.searchTerm) {
      const term = filter.searchTerm.toLowerCase()
      filtered = entities.filter(
        (receipt) =>
          receipt.file_name.toLowerCase().includes(term) ||
          (receipt.notes && receipt.notes.toLowerCase().includes(term))
      )
    }

    // Decrypt if service provided
    let results = filtered
    if (context?.encryptionService) {
      const { encryptionService } = context
      results = await Promise.all(
        filtered.map(async (entity) => ({
          ...entity,
          image_data: await encryptionService.decrypt(entity.image_data),
          thumbnail_data: entity.thumbnail_data
            ? await encryptionService.decrypt(entity.thumbnail_data)
            : null,
          notes: entity.notes ? await encryptionService.decrypt(entity.notes) : null,
        }))
      )
    }

    return {
      success: true,
      data: results.map(fromReceiptEntity),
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
 * Get receipts for a company
 */
export async function getReceipts(
  company_id: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Receipt[]>> {
  return queryReceipts({ company_id }, context)
}

/**
 * Link a receipt to a transaction
 */
export async function linkToTransaction(
  receiptId: string,
  transaction_id: string
): Promise<DatabaseResult<Receipt>> {
  try {
    const existing = await db.receipts.get(receiptId)

    if (!existing) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Receipt not found: ${receiptId}`,
        },
      }
    }

    if (existing.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Receipt has been deleted: ${receiptId}`,
        },
      }
    }

    const now = Date.now()

    await db.receipts.update(receiptId, {
      transaction_id,
      updated_at: now,
      version_vector: incrementVersionVector(existing.version_vector),
    })

    const updated = await db.receipts.get(receiptId)
    return { success: true, data: fromReceiptEntity(updated!) }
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
 * Unlink a receipt from a transaction
 */
export async function unlinkFromTransaction(
  receiptId: string
): Promise<DatabaseResult<Receipt>> {
  try {
    const existing = await db.receipts.get(receiptId)

    if (!existing) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Receipt not found: ${receiptId}`,
        },
      }
    }

    const now = Date.now()

    await db.receipts.update(receiptId, {
      transaction_id: null,
      updated_at: now,
      version_vector: incrementVersionVector(existing.version_vector),
    })

    const updated = await db.receipts.get(receiptId)
    return { success: true, data: fromReceiptEntity(updated!) }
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
 * Update receipt notes
 */
export async function updateReceiptNotes(
  receiptId: string,
  notes: string,
  context?: EncryptionContext
): Promise<DatabaseResult<Receipt>> {
  try {
    const existing = await db.receipts.get(receiptId)

    if (!existing) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Receipt not found: ${receiptId}`,
        },
      }
    }

    if (existing.deleted_at) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Receipt has been deleted: ${receiptId}`,
        },
      }
    }

    const now = Date.now()

    let encryptedNotes = notes
    if (context?.encryptionService) {
      encryptedNotes = await context.encryptionService.encrypt(notes)
    }

    await db.receipts.update(receiptId, {
      notes: encryptedNotes,
      updated_at: now,
      version_vector: incrementVersionVector(existing.version_vector),
    })

    const updated = await db.receipts.get(receiptId)

    // Decrypt for return
    let result = updated!
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...updated!,
        notes: result.notes ? await encryptionService.decrypt(result.notes) : null,
      }
    }

    return { success: true, data: fromReceiptEntity(result) }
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
 * Delete a receipt (soft delete with tombstone)
 */
export async function deleteReceipt(receiptId: string): Promise<DatabaseResult<void>> {
  try {
    const existing = await db.receipts.get(receiptId)

    if (!existing) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Receipt not found: ${receiptId}`,
        },
      }
    }

    if (existing.deleted_at) {
      return { success: true, data: undefined } // Already deleted
    }

    // Soft delete with tombstone marker
    const now = Date.now()

    await db.receipts.update(receiptId, {
      deleted_at: now,
      version_vector: incrementVersionVector(existing.version_vector),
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
 * Batch delete receipts
 */
export async function batchDeleteReceipts(
  receiptIds: string[]
): Promise<BatchResult<void>> {
  const successful: void[] = []
  const failed: Array<{ item: void; error: DatabaseError }> = []

  for (const id of receiptIds) {
    const result = await deleteReceipt(id)
    if (result.success) {
      successful.push(undefined)
    } else {
      failed.push({
        item: undefined,
        error: result.error!,
      })
    }
  }

  return { successful, failed }
}
