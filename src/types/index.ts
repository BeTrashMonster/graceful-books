/**
 * Core Type Definitions for Graceful Books
 *
 * This file contains the foundational TypeScript types used throughout
 * the application, based on the SPEC.md requirements.
 */

// =============================================================================
// User & Authentication Types
// =============================================================================

/**
 * User role determines permissions and encryption key access
 * Re-exported from database.types.ts for convenience
 */
import { UserRole } from './database.types'
export { UserRole }

/**
 * Business phase determines feature visibility and checklist content
 */
export type BusinessPhase = 'stabilize' | 'organize' | 'build' | 'grow'

/**
 * Legal entity type determines equity account structure
 *
 * IMPORTANT: C-Corp and S-Corp should ONLY use Retained Earnings.
 * Common Stock is NOT supported as this software targets small businesses
 * that would not have issued stock.
 */
export type EntityType =
  | 'sole-proprietorship'
  | 'single-member-llc'
  | 'multi-member-llc'
  | 'partnership'
  | 'c-corp'
  | 's-corp'

/**
 * Owner/Member information for equity account creation
 */
export interface Owner {
  id: string
  name: string
  ownershipPercentage: number
  email?: string
}

/**
 * Equity account configuration based on entity type
 *
 * - Sole Proprietorship: Owner's Capital
 * - Single-Member LLC: Member's Capital
 * - Multi-Member LLC: Individual Member Capital accounts (split by ownership %)
 * - Partnership: Individual Partner Capital accounts (split by ownership %)
 * - C-Corp/S-Corp: Retained Earnings ONLY (no Common Stock)
 */
export interface EntityConfiguration {
  entityType: EntityType
  owners: Owner[]
  fiscalYearEnd?: string // MM-DD format
}

/**
 * User profile stored locally (encrypted)
 */
export interface UserProfile {
  id: string
  companyId: string
  email: string
  name: string
  role: UserRole
  phase: BusinessPhase
  createdAt: Date
  updatedAt: Date
}

// =============================================================================
// Accounting Types
// =============================================================================

/**
 * Account types as per GAAP
 */
export type AccountType =
  | 'asset'
  | 'liability'
  | 'equity'
  | 'income'
  | 'expense'
  | 'cost-of-goods-sold'
  | 'other-income'
  | 'other-expense'

/**
 * Account sub-types for more granular categorization
 */
export type AccountSubType =
  | 'current-asset'
  | 'fixed-asset'
  | 'other-asset'
  | 'current-liability'
  | 'long-term-liability'
  | 'flex-account'

/**
 * Chart of Accounts - Individual Account
 */
export interface Account {
  id: string
  companyId: string
  name: string
  accountNumber?: string
  type: AccountType
  subType?: AccountSubType
  parentAccountId?: string
  description?: string
  isActive: boolean
  balance: number
  createdAt: Date
  updatedAt: Date
  deletedAt?: Date
}

/**
 * Transaction status
 */
export type TransactionStatus = 'draft' | 'posted' | 'void' | 'reconciled'

/**
 * Transaction type for categorization and workflow routing
 * This enables proper infrastructure for checks, bills, invoices, etc.
 */
export type TransactionType =
  | 'expense'           // Paid expense (any payment method)
  | 'check'             // Expense paid by check
  | 'bill'              // Unpaid expense (creates AP)
  | 'bill-payment'      // Payment of a bill
  | 'income'            // Money received
  | 'deposit'           // Bank deposit
  | 'invoice'           // Money owed to us (AR)
  | 'invoice-payment'   // Customer payment on invoice
  | 'transfer'          // Money moved between accounts
  | 'credit-card-payment' // Payment to credit card
  | 'liability-payment' // Payment to any liability account
  | 'journal-entry'     // Manual journal entry
  | 'opening-balance'   // Opening balance entry

/**
 * Journal Entry (base transaction type)
 */
export interface JournalEntry {
  id: string
  companyId: string
  date: Date
  reference?: string
  memo?: string
  status: TransactionStatus
  lines: JournalEntryLine[]
  attachments?: string[]
  createdBy: string
  createdAt: Date
  updatedAt: Date
  deletedAt?: Date

  // Transaction type and workflow fields
  transactionType?: TransactionType
  vendorId?: string          // Link to vendor (for expenses/bills)
  customerId?: string        // Link to customer (for income/invoices)
  checkNumber?: string       // For check transactions
  dueDate?: Date             // For bills/invoices
  paymentTerms?: string      // e.g., "Net 30", "Due on receipt"
  linkedTransactionId?: string  // Links bill-payment to bill, invoice-payment to invoice
  personalAccountRef?: string   // Reference to personal account used (for flex account transactions)

  // Consolidation fields for bill payments
  linkedTransactionIds?: string[]  // For payments that cover multiple bills
  linkedBillIds?: string[]  // Alternative to linkedTransactionIds for bill payments
  consolidatedIntoPaymentId?: string  // Marks expense/check as consolidated into a bill payment
  consolidatedTransactionIds?: string[]  // IDs of expenses/checks absorbed into this payment (separate - already hit cash)
  consolidatedCashOffset?: number  // Amount of cash already recorded by consolidated transactions
  voidTransactionIds?: string[]  // IDs of expenses/checks to void (included - merge into this payment)

  // Description field for journal entries
  description?: string  // User-friendly description for the transaction
}

/**
 * Individual line item in a journal entry
 */
export interface JournalEntryLine {
  id: string
  accountId: string
  debit: number
  credit: number
  memo?: string
  description?: string
  classId?: string
  categoryId?: string
  tags?: string[]
  isLocked?: boolean  // True if line is locked for reconciliation
}

/**
 * Accounting method
 */
export type AccountingMethod = 'cash' | 'accrual'

// =============================================================================
// Contact Types (Customers & Vendors)
// =============================================================================

export type ContactType = 'customer' | 'vendor' | 'both'

/**
 * Account type for hierarchical contacts
 * - standalone: Independent contact with no parent or children
 * - parent: Parent account that can have multiple child accounts
 * - child: Child account associated with a parent account
 */
export type ContactHierarchyType = 'standalone' | 'parent' | 'child'

export interface Contact {
  id: string
  companyId: string
  type: ContactType
  name: string
  email?: string
  phone?: string
  address?: Address
  taxId?: string
  is1099Eligible?: boolean
  notes?: string
  isActive: boolean
  // Hierarchical relationship fields (G3)
  parentId?: string | null
  accountType?: ContactHierarchyType
  hierarchyLevel?: number
  createdAt: Date
  updatedAt: Date
  deletedAt?: Date
}

export interface Address {
  line1: string
  line2?: string
  city: string
  state: string
  postalCode: string
  country: string
}

// =============================================================================
// Invoice & Bill Types
// =============================================================================

export type InvoiceStatus =
  | 'draft'
  | 'sent'
  | 'viewed'
  | 'partial'
  | 'paid'
  | 'overdue'
  | 'void'

/**
 * Bill status lifecycle
 */
export type BillStatus = 'draft' | 'due' | 'overdue' | 'paid' | 'void'

/**
 * Consolidation type for invoices
 * - individual: Standard invoice for a single account
 * - consolidated: Combined invoice for parent account with multiple sub-accounts
 */
export type InvoiceConsolidationType = 'individual' | 'consolidated'

/**
 * Display mode for consolidated invoices
 * - itemized: Shows all line items for each sub-account
 * - totaled: Shows only subtotals per sub-account
 * - hybrid: Shows totals with expandable detail
 */
export type ConsolidatedDisplayMode = 'itemized' | 'totaled' | 'hybrid'

export interface Invoice {
  id: string
  companyId: string
  customerId: string
  contactId?: string // Alternative name for customerId
  invoiceNumber: string
  date: Date
  dueDate: Date
  status: InvoiceStatus
  lineItems: InvoiceLineItem[]
  subtotal: number
  taxAmount: number
  total: number
  amountPaid: number
  amountDue: number
  notes?: string
  terms?: string
  templateId?: string
  // Consolidated invoice fields
  consolidationType: InvoiceConsolidationType
  parentAccountId?: string | null
  displayMode?: ConsolidatedDisplayMode
  sections?: InvoiceSubAccountSection[]
  createdAt: Date
  updatedAt: Date
  sentAt?: Date
  paidAt?: Date
  deletedAt?: Date
}

export interface InvoiceLineItem {
  id: string
  description: string
  quantity: number
  rate: number
  amount: number
  accountId: string
  taxable: boolean
  classId?: string
  categoryId?: string
  tags?: string[]
}

/**
 * Sub-account section for consolidated invoices
 * Groups line items and calculations by sub-account
 */
export interface InvoiceSubAccountSection {
  subaccountId: string
  subaccountName: string
  lineItems: InvoiceLineItem[]
  subtotal: number
  taxAmount: number
  total: number
}

/**
 * Bill (Accounts Payable)
 */
export interface Bill {
  id: string
  companyId: string
  vendorId: string
  billNumber: string
  date: Date
  dueDate: Date
  status: BillStatus
  lineItems: BillLineItem[]
  subtotal: number
  taxAmount: number
  total: number
  amountPaid: number
  amountDue: number
  notes?: string
  internalMemo?: string
  transactionId?: string
  createdAt: Date
  updatedAt: Date
  paidAt?: Date
  deletedAt?: Date
}

export interface BillLineItem {
  id: string
  description: string
  quantity: number
  rate: number
  amount: number
  accountId: string
  taxable: boolean
  classId?: string
  categoryId?: string
  tags?: string[]
}

// =============================================================================
// Receipt Types
// =============================================================================

/**
 * Supported receipt file types
 */
export type ReceiptMimeType = 'image/jpeg' | 'image/png' | 'image/heic' | 'application/pdf'

/**
 * Receipt entity for storing uploaded receipt images
 */
export interface Receipt {
  id: string
  companyId: string
  transactionId?: string
  fileName: string
  mimeType: ReceiptMimeType
  fileSize: number
  uploadDate: Date
  imageData: string
  thumbnailData?: string
  notes?: string
  createdAt: Date
  updatedAt: Date
  deletedAt?: Date
}

// =============================================================================
// Database Types
// =============================================================================

/**
 * Sync status for offline-first architecture
 */
export type SyncStatus = 'synced' | 'pending' | 'error'

/**
 * Base interface for all database entities
 */
export interface BaseEntity {
  id: string
  companyId: string
  createdAt: Date
  updatedAt: Date
  deletedAt?: Date
  syncStatus?: SyncStatus
  version?: number
}

// =============================================================================
// Encryption Types
// =============================================================================

export interface EncryptedPayload {
  iv: string
  data: string
  authTag: string
}

export interface MasterKey {
  salt: string
  iterations: number
  keyHash: string
}

// =============================================================================
// Authentication & Session Types
// =============================================================================

/**
 * Session information for authenticated users
 */
export interface Session {
  sessionId: string
  userId: string
  companyId: string
  token: string
  expiresAt: Date
  issuedAt: Date
  deviceId?: string
}

/**
 * Authentication state
 */
export interface AuthState {
  isAuthenticated: boolean
  session: Session | null
  user: UserProfile | null
}

/**
 * Login credentials
 */
export interface LoginCredentials {
  email: string
  passphrase: string
  companyId: string
  rememberDevice?: boolean
}

// =============================================================================
// Utility Types
// =============================================================================

/**
 * Generic result type for operations that may fail
 */
export type Result<T, E = Error> =
  | { success: true; data: T }
  | { success: false; error: E }

/**
 * Pagination parameters
 */
export interface PaginationParams {
  page: number
  pageSize: number
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
}

/**
 * Paginated response
 */
export interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

// =============================================================================
// Re-export reconciliation types
// =============================================================================

export * from './reconciliation.types'

// =============================================================================
// Re-export CRDT conflict resolution types
// =============================================================================

export * from './crdt.types'
