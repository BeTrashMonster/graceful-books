/**
 * Tests for Receipts Store
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  uploadReceipt,
  getReceipt,
  linkToTransaction,
  unlinkFromTransaction,
  deleteReceipt,
} from './receipts'
import { db } from './database'

// Mock the database
vi.mock('./database', () => ({
  db: {
    receipts: {
      add: vi.fn(),
      get: vi.fn(),
      where: vi.fn(() => ({
        equals: vi.fn(() => ({
          toArray: vi.fn(() => Promise.resolve([])),
          and: vi.fn(() => ({
            toArray: vi.fn(() => Promise.resolve([])),
          })),
        })),
      })),
      toCollection: vi.fn(() => ({
        toArray: vi.fn(() => Promise.resolve([])),
        and: vi.fn(() => ({
          toArray: vi.fn(() => Promise.resolve([])),
        })),
      })),
      update: vi.fn(),
    },
  },
}))

// Mock localStorage
const localStorageMock = (() => {
  let store: Record<string, string> = {}

  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value
    },
    clear: () => {
      store = {}
    },
  }
})()

Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
})

// Mock FileReader
class FileReaderMock {
  result: string | null = null
  onload: ((this: FileReader, ev: ProgressEvent<FileReader>) => void) | null = null
  onerror: ((this: FileReader, ev: ProgressEvent<FileReader>) => void) | null = null

  readAsDataURL(_blob: Blob) {
    setTimeout(() => {
      this.result = 'data:image/jpeg;base64,mockImageData'
      if (this.onload) {
        this.onload.call(this as unknown as FileReader, {} as ProgressEvent<FileReader>)
      }
    }, 0)
  }
}

global.FileReader = FileReaderMock as unknown as typeof FileReader

// Mock Image
class ImageMock {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  width = 800
  height = 600
  private _src = ''

  get src(): string {
    return this._src
  }

  set src(value: string) {
    this._src = value
    setTimeout(() => {
      if (this.onload) {
        this.onload()
      }
    }, 0)
  }
}

global.Image = ImageMock as unknown as typeof Image

// Mock canvas
const mockCanvas = {
  getContext: vi.fn(() => ({
    drawImage: vi.fn(),
  })),
  toDataURL: vi.fn(() => 'data:image/jpeg;base64,compressedImageData'),
  width: 0,
  height: 0,
}

global.document.createElement = vi.fn((tagName: string) => {
  if (tagName === 'canvas') {
    return mockCanvas as unknown as HTMLCanvasElement
  }
  return {} as unknown as HTMLElement
})

describe('Receipts Store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorageMock.clear()
  })

  describe('uploadReceipt', () => {
    it('should upload a valid receipt', async () => {
      const mockFile = new File(['test'], 'receipt.jpg', { type: 'image/jpeg' })
      const metadata = {
        company_id: 'company-1',
        file_name: 'receipt.jpg',
        mime_type: 'image/jpeg' as const,
        file_size: 1024,
      }

      vi.mocked(db.receipts.add).mockResolvedValue('receipt-id-1')

      const result = await uploadReceipt(mockFile, metadata)

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data!.file_name).toBe('receipt.jpg')
        expect(result.data!.company_id).toBe('company-1')
      }
    })

    it('should reject invalid file type', async () => {
      const mockFile = new File(['test'], 'file.txt', { type: 'text/plain' })
      const metadata = {
        company_id: 'company-1',
        file_name: 'file.txt',
        mime_type: 'text/plain' as unknown as 'image/jpeg',
        file_size: 1024,
      }

      const result = await uploadReceipt(mockFile, metadata)

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error!.code).toBe('VALIDATION_ERROR')
        expect(result.error!.message).toContain('Unsupported file type')
      }
    })

    it('should reject files larger than 10MB', async () => {
      const mockFile = new File(['test'], 'large.jpg', { type: 'image/jpeg' })
      const metadata = {
        company_id: 'company-1',
        file_name: 'large.jpg',
        mime_type: 'image/jpeg' as const,
        file_size: 11 * 1024 * 1024, // 11MB
      }

      const result = await uploadReceipt(mockFile, metadata)

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error!.code).toBe('VALIDATION_ERROR')
        expect(result.error!.message).toContain('10MB')
      }
    })
  })

  describe('getReceipt', () => {
    it('should retrieve a receipt by ID', async () => {
      const mockReceipt = {
        id: 'receipt-1',
        company_id: 'company-1',
        transaction_id: undefined,
        file_name: 'receipt.jpg',
        mime_type: 'image/jpeg' as const,
        file_size: 1024,
        upload_date: Date.now(),
        image_data: 'encrypted-data',
        thumbnail_data: undefined,
        notes: undefined,
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: undefined,
        version_vector: { 'device-1': 1 },
        _encrypted: {
          image_data: true,
          thumbnail_data: true,
          notes: true,
        },
      }

      vi.mocked(db.receipts.get).mockResolvedValue(mockReceipt)

      const result = await getReceipt('receipt-1')

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data!.id).toBe('receipt-1')
        expect(result.data!.file_name).toBe('receipt.jpg')
      }
    })

    it('should return NOT_FOUND for non-existent receipt', async () => {
      vi.mocked(db.receipts.get).mockResolvedValue(undefined)

      const result = await getReceipt('non-existent')

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error!.code).toBe('NOT_FOUND')
      }
    })
  })

  describe('linkToTransaction', () => {
    it('should link receipt to transaction', async () => {
      const mockReceipt = {
        id: 'receipt-1',
        company_id: 'company-1',
        transaction_id: undefined,
        file_name: 'receipt.jpg',
        mime_type: 'image/jpeg' as const,
        file_size: 1024,
        upload_date: Date.now(),
        image_data: 'encrypted-data',
        thumbnail_data: undefined,
        notes: undefined,
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: undefined,
        version_vector: { 'device-1': 1 },
        _encrypted: {
          image_data: true,
          thumbnail_data: true,
          notes: true,
        },
      }

      const updatedReceipt = {
        ...mockReceipt,
        transaction_id: 'txn-1',
        version_vector: { 'device-1': 2 },
      }

      vi.mocked(db.receipts.get).mockResolvedValueOnce(mockReceipt)
      vi.mocked(db.receipts.update).mockResolvedValue(1)
      vi.mocked(db.receipts.get).mockResolvedValueOnce(updatedReceipt)

      const result = await linkToTransaction('receipt-1', 'txn-1')

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data!.transaction_id).toBe('txn-1')
      }
    })
  })

  describe('unlinkFromTransaction', () => {
    it('should unlink receipt from transaction', async () => {
      const mockReceipt = {
        id: 'receipt-1',
        company_id: 'company-1',
        transaction_id: 'txn-1',
        file_name: 'receipt.jpg',
        mime_type: 'image/jpeg' as const,
        file_size: 1024,
        upload_date: Date.now(),
        image_data: 'encrypted-data',
        thumbnail_data: undefined,
        notes: undefined,
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: undefined,
        version_vector: { 'device-1': 1 },
        _encrypted: {
          image_data: true,
          thumbnail_data: true,
          notes: true,
        },
      }

      const updatedReceipt = {
        ...mockReceipt,
        transaction_id: undefined,
        version_vector: { 'device-1': 2 },
      }

      vi.mocked(db.receipts.get).mockResolvedValueOnce(mockReceipt)
      vi.mocked(db.receipts.update).mockResolvedValue(1)
      vi.mocked(db.receipts.get).mockResolvedValueOnce(updatedReceipt)

      const result = await unlinkFromTransaction('receipt-1')

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data!.transaction_id).toBeUndefined()
      }
    })
  })

  describe('deleteReceipt', () => {
    it('should soft delete a receipt', async () => {
      const mockReceipt = {
        id: 'receipt-1',
        company_id: 'company-1',
        transaction_id: undefined,
        file_name: 'receipt.jpg',
        mime_type: 'image/jpeg' as const,
        file_size: 1024,
        upload_date: Date.now(),
        image_data: 'encrypted-data',
        thumbnail_data: undefined,
        notes: undefined,
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: undefined,
        version_vector: { 'device-1': 1 },
        _encrypted: {
          image_data: true,
          thumbnail_data: true,
          notes: true,
        },
      }

      vi.mocked(db.receipts.get).mockResolvedValue(mockReceipt)
      vi.mocked(db.receipts.update).mockResolvedValue(1)

      const result = await deleteReceipt('receipt-1')

      expect(result.success).toBe(true)
      expect(db.receipts.update).toHaveBeenCalledWith(
        'receipt-1',
        expect.objectContaining({
          deleted_at: expect.any(Number),
        })
      )
    })
  })
})
