/**
 * Dexie Database Configuration
 *
 * This module sets up the IndexedDB database using Dexie.js with:
 * - All entity tables (accounts, transactions, contacts, products, users, audit logs, companies)
 * - Indexes for performance optimization
 * - Schema versioning
 * - CRDT support for offline-first architecture
 *
 * IMPORTANT: DUAL-DATABASE ARCHITECTURE
 * ======================================
 * This codebase has TWO separate IndexedDB databases by design:
 *
 * 1. GracefulBooksDB (THIS FILE: src/store/database.ts)
 *    - Product: Bookkeeping Suite (bookkeeping-suite)
 *    - Status: Unfinished, no users yet
 *    - Routes: /accounts, /vendors, etc. (gated by requireProduct="bookkeeping-suite")
 *    - Backup: NOT YET - must be built when bookkeeping ships
 *
 * 2. TreasureChest (src/db/database.ts)
 *    - Product: CPG Tool (cpu-cpg-calculator)
 *    - Status: In beta with real users
 *    - Routes: /cpg/* (gated by requireProduct="cpu-cpg-calculator")
 *    - Backup: YES - exportAllData() and backupService.ts use that db
 *
 * No cross-database reads/writes exist. Routes enforce product separation.
 * See docs/HANDOFF.md "Architecture Decisions" section 4 for details.
 */

import Dexie, { type Table } from 'dexie'
import type {
  Account,
  Transaction,
  Contact,
  Product,
  User,
  AuditLog,
  Company,
  Receipt,
  Reconciliation,
  Session,
} from '../types/database.types'
import type { Category } from '../db/schema/categories.schema'
import type { Tag, EntityTag } from '../db/schema/tags.schema'
import type { Invoice } from '../db/schema/invoices.schema'
import type { RecurringInvoice, GeneratedInvoice } from '../db/schema/recurringInvoices.schema'
import type { Bill } from '../db/schema/bills.schema'
import type { AssessmentResultEntity, AssessmentSessionEntity } from '../db/schema/assessmentResults.schema'
import type { ChecklistItem } from '../db/schema/checklistItems.schema'
import type { TutorialProgress } from '../types/tutorial.types'
import type { ReconciliationPattern, ReconciliationStreak, ReconciliationRecord } from '../types/reconciliation.types'
import { reconciliationPatternsSchema } from '../db/schema/reconciliationPatterns.schema'
import { reconciliationStreaksSchema } from '../db/schema/reconciliationStreaks.schema'
import type { RetentionPolicy, DeletionLog } from '../types/retention.types'
import { retentionPoliciesSchema, deletionLogsSchema } from '../db/schema/retention.schema'
import type { BackupPreference } from '../db/schema/backupPreferences.schema'
import { backupPreferencesSchema } from '../db/schema/backupPreferences.schema'
import type { RestorationToken } from '../db/schema/restorationTokens.schema'
import { restorationTokensSchema } from '../db/schema/restorationTokens.schema'
import type { InvoiceTemplateCustomization } from '../db/schema/invoiceTemplates.schema'
import type { EmailQueueEntity, EmailLogEntity, EmailNotificationPreferencesEntity } from '../db/schema/emailQueue.schema'
import type { CompanyUser } from '../types/database.types'

/**
 * GracefulBooksDB - Main database class extending Dexie
 *
 * Implements the local-first data store with IndexedDB as the primary storage.
 * All operations work offline by default. Sync capabilities are handled separately.
 */
export class GracefulBooksDB extends Dexie {
  // Table declarations - using snake_case types from database.types.ts
  accounts!: Table<Account, string>
  transactions!: Table<Transaction, string>
  contacts!: Table<Contact, string>
  products!: Table<Product, string>
  users!: Table<User, string>
  auditLogs!: Table<AuditLog, string>
  companies!: Table<Company, string>
  // discProfiles table removed - not needed (Steadiness communication style for all users)
  categories!: Table<Category, string>
  tags!: Table<Tag, string>
  entity_tags!: Table<EntityTag, string>
  invoices!: Table<Invoice, string>
  recurringInvoices!: Table<RecurringInvoice, string>
  generatedInvoices!: Table<GeneratedInvoice, string>
  bills!: Table<Bill, string>
  assessmentResults!: Table<AssessmentResultEntity, string>
  assessmentSessions!: Table<AssessmentSessionEntity, string>
  checklistItems!: Table<ChecklistItem, string>
  receipts!: Table<Receipt, string>
  tutorialProgress!: Table<TutorialProgress, string>
  reconciliations!: Table<Reconciliation, string>
  reconciliation_patterns!: Table<ReconciliationPattern, string>
  reconciliation_streaks!: Table<ReconciliationStreak, [string, string]>
  reconciliation_records!: Table<ReconciliationRecord, string>
  invoiceTemplates!: Table<InvoiceTemplateCustomization, string>
  emailQueue!: Table<EmailQueueEntity, string>
  emailLogs!: Table<EmailLogEntity, string>
  emailNotificationPreferences!: Table<EmailNotificationPreferencesEntity, string>
  companyUsers!: Table<CompanyUser, string>
  sessions!: Table<Session, string>
  retention_policies!: Table<RetentionPolicy, string>
  deletion_logs!: Table<DeletionLog, string>
  backupPreferences!: Table<BackupPreference, string>
  restorationTokens!: Table<RestorationToken, string>
  userFeaturePreferences!: Table<{ id: string; user_id: string; feature: string; enabled: boolean; settings?: Record<string, unknown> }, string>
  // Reports table for saved/generated reports (used by backup/restore)
  reports!: Table<{ id: string; company_id: string; type: string; name: string; data: unknown; created_at: number; updated_at: number }, string>

  constructor() {
    super('GracefulBooksDB')

    // Schema version 1 - Initial schema
    this.version(1).stores({
      // Accounts table
      // Primary index: id
      // Compound indexes for common queries
      accounts: `
        id,
        companyId,
        type,
        isActive,
        parentAccountId,
        [companyId+type],
        [companyId+isActive],
        [companyId+type+isActive],
        lastModifiedAt,
        deletedAt
      `,

      // Transactions table
      // Indexes for querying by company, status, date range, and account
      transactions: `
        id,
        companyId,
        status,
        date,
        [companyId+status],
        [companyId+date],
        [companyId+status+date],
        createdBy,
        lastModifiedAt,
        deletedAt
      `,

      // Contacts table
      // Indexes for querying by company, type, and active status
      contacts: `
        id,
        companyId,
        type,
        isActive,
        [companyId+type],
        [companyId+isActive],
        [companyId+type+isActive],
        lastModifiedAt,
        deletedAt
      `,

      // Products table
      // Indexes for querying by company, type, and active status
      products: `
        id,
        companyId,
        type,
        isActive,
        sku,
        [companyId+type],
        [companyId+isActive],
        [companyId+type+isActive],
        lastModifiedAt,
        deletedAt
      `,

      // Users table
      // Indexes for authentication and company access
      users: `
        id,
        companyId,
        email,
        [companyId+email],
        lastLoginAt,
        lastModifiedAt,
        deletedAt
      `,

      // Audit logs table
      // Indexes for querying by company, entity, user, and time range
      // Note: Audit logs are immutable and never deleted
      auditLogs: `
        id,
        company_id,
        entity_type,
        entity_id,
        user_id,
        timestamp,
        action,
        [company_id+timestamp],
        [company_id+entity_type],
        [company_id+entity_id],
        [company_id+user_id],
        [company_id+entity_type+entity_id],
        [entity_type+entity_id]
      `,

      // Companies table
      companies: `
        id,
        lastModifiedAt,
        deletedAt
      `,

      // DISC Profiles table removed - not needed (Steadiness communication style for all users)

      // Categories table
      // Indexes for querying by company, type, and hierarchical structure
      categories: `
        id,
        company_id,
        name,
        type,
        [company_id+type],
        [company_id+active],
        parent_id,
        updated_at,
        deleted_at
      `,

      // Tags table
      // Indexes for querying by company and usage count
      tags: `
        id,
        company_id,
        [company_id+usage_count],
        updated_at,
        deleted_at
      `,

      // Entity Tags table (many-to-many relationship)
      // Indexes for querying tags by entity and entities by tag
      entity_tags: `
        id,
        tag_id,
        entity_id,
        [entity_type+entity_id],
        [tag_id+entity_type],
        company_id,
        updated_at,
        deleted_at
      `,

      // Invoices table
      // Indexes for querying by company, customer, status, and date range
      invoices: `
        id,
        company_id,
        customer_id,
        status,
        [company_id+status],
        [company_id+customer_id],
        invoice_number,
        invoice_date,
        due_date,
        updated_at,
        deleted_at
      `,

      // Recurring Invoices table
      // Indexes for querying by company, customer, status, and next generation date
      recurringInvoices: `
        id,
        company_id,
        customer_id,
        status,
        [company_id+status],
        [company_id+customer_id],
        next_generation_date,
        updated_at,
        deleted_at
      `,

      // Generated Invoices table
      // Indexes for querying by recurring invoice and invoice
      generatedInvoices: `
        id,
        recurring_invoice_id,
        invoice_id,
        [recurring_invoice_id+generation_date],
        generation_date
      `,

      // Bills table
      // Indexes for querying by company, vendor, status, and date range
      bills: `
        id,
        company_id,
        vendor_id,
        status,
        [company_id+status],
        [company_id+vendor_id],
        bill_number,
        bill_date,
        due_date,
        updated_at,
        deleted_at
      `,

      // Assessment Results table
      // Indexes for querying by user and completion date
      assessmentResults: `
        id,
        user_id,
        completed_at,
        updated_at,
        deleted_at
      `,

      // Assessment Sessions table (in-progress assessments)
      // Indexes for querying by user and last update time
      assessmentSessions: `
        id,
        user_id,
        last_updated_at,
        updated_at,
        deleted_at
      `,

      // Checklist Items table
      // Indexes for querying by user, phase, category, and completion status
      checklistItems: `
        id,
        user_id,
        [user_id+phase],
        [user_id+category],
        [user_id+completed],
        completed_at,
        updated_at,
        deleted_at
      `,

      // Receipts table
      // Indexes for querying by company, transaction link, and upload date
      receipts: `
        id,
        companyId,
        transactionId,
        uploadDate,
        [companyId+uploadDate],
        [companyId+transactionId],
        lastModifiedAt,
        deletedAt
      `,

      // Tutorial Progress table
      // Indexes for querying by user, tutorial, and status
      tutorialProgress: `
        id,
        user_id,
        tutorial_id,
        status,
        [user_id+tutorial_id],
        [user_id+status],
        completed_at,
        updated_at,
        deleted_at
      `,

      // Reconciliations table
      // Indexes for querying by company, account, status, and date range
      reconciliations: `
        id,
        companyId,
        accountId,
        status,
        [companyId+accountId],
        [companyId+status],
        [companyId+accountId+status],
        statementPeriodEnd,
        completedAt,
        lastModifiedAt,
        deletedAt
      `,
    })

    // Schema version 2 - Add reconciliation patterns and streaks tables
    this.version(2).stores({
      // Reconciliation Patterns table
      // Indexes for querying by company, vendor name, and last matched date
      reconciliation_patterns: reconciliationPatternsSchema,

      // Reconciliation Streaks table
      // Indexes for querying by company+account (compound key), status, and due date
      reconciliation_streaks: reconciliationStreaksSchema,
    })

    // Version 3: Fix auditLogs and categories indexes to use snake_case field names
    this.version(3).stores({
      // Update auditLogs to use snake_case field names (matching actual data structure)
      // Phase 6: Added [company_id+action] index for audit log filtering
      auditLogs: `
        id,
        company_id,
        entity_type,
        entity_id,
        user_id,
        timestamp,
        action,
        [company_id+timestamp],
        [company_id+entity_type],
        [company_id+entity_id],
        [company_id+user_id],
        [company_id+action],
        [company_id+entity_type+entity_id],
        [entity_type+entity_id]
      `,

      // Add name index to categories table
      categories: `
        id,
        company_id,
        name,
        type,
        [company_id+type],
        [company_id+active],
        parent_id,
        updated_at,
        deleted_at
      `,
    })

    // Version 4: Add reconciliation_records table for historical reconciliation records
    this.version(4).stores({
      // Reconciliation Records table (historical records for pattern learning)
      // Indexes for querying by company, account, date range, and status
      reconciliation_records: `
        id,
        company_id,
        account_id,
        [company_id+account_id],
        reconciliation_date,
        [company_id+reconciliation_date],
        status,
        [company_id+status],
        user_id,
        updated_at,
        deleted_at
      `,
    })

    // Version 5: Add retention policies and deletion logs tables
    this.version(5).stores({
      // Retention Policies table (configurable data retention)
      // Indexes for querying by company, entity type, and active status
      retention_policies: retentionPoliciesSchema,

      // Deletion Logs table (audit trail for secure deletions)
      // Indexes for querying by company, entity type, entity, and deletion time
      deletion_logs: deletionLogsSchema,
    })

    // Version 6: Add backup preferences and user feature preferences tables
    this.version(6).stores({
      // Backup Preferences table (Phase 2: Local Filesystem Backup)
      // Indexes for querying by user, company, and last backup time
      backupPreferences: backupPreferencesSchema,

      // User Feature Preferences table (progressive disclosure)
      // Indexes for querying by user and feature activation
      userFeaturePreferences: 'id, user_id, [user_id+feature_name], is_active, updated_at',
    })

    // Version 7: Add restoration tokens table (Phase 3: Email Backup)
    this.version(7).stores({
      // Restoration Tokens table (Phase 3: Email Backup - Emergency Recovery)
      // Indexes for querying by user, company, backup, expiration, and usage status
      restorationTokens: restorationTokensSchema,

      // Reports table (saved/generated reports for backup/restore)
      // Indexes for querying by company, type, and creation date
      reports: `
        id,
        companyId,
        type,
        [companyId+type],
        createdAt,
        updatedAt
      `,
    })

    // Version 8: Type Consolidation - Convert all indexes to snake_case
    // All entity types now use snake_case field names from database.types.ts
    // No data migration needed - GracefulBooksDB has no production users
    this.version(8).stores({
      // Accounts table - snake_case indexes
      accounts: `
        id,
        company_id,
        type,
        active,
        parent_id,
        [company_id+type],
        [company_id+active],
        [company_id+type+active],
        updated_at,
        deleted_at
      `,

      // Transactions table - snake_case indexes
      transactions: `
        id,
        company_id,
        status,
        transaction_date,
        [company_id+status],
        [company_id+transaction_date],
        [company_id+status+transaction_date],
        updated_at,
        deleted_at
      `,

      // Contacts table - snake_case indexes
      contacts: `
        id,
        company_id,
        type,
        active,
        [company_id+type],
        [company_id+active],
        [company_id+type+active],
        updated_at,
        deleted_at
      `,

      // Products table - snake_case indexes
      products: `
        id,
        company_id,
        type,
        active,
        sku,
        [company_id+type],
        [company_id+active],
        [company_id+type+active],
        updated_at,
        deleted_at
      `,

      // Users table - snake_case indexes
      users: `
        id,
        email,
        updated_at,
        deleted_at
      `,

      // Companies table - snake_case indexes
      companies: `
        id,
        updated_at,
        deleted_at
      `,

      // Receipts table - snake_case indexes
      receipts: `
        id,
        company_id,
        transaction_id,
        upload_date,
        [company_id+upload_date],
        [company_id+transaction_id],
        updated_at,
        deleted_at
      `,

      // Reconciliations table - snake_case indexes
      reconciliations: `
        id,
        company_id,
        account_id,
        status,
        [company_id+account_id],
        [company_id+status],
        [company_id+account_id+status],
        statement_period_end,
        completed_at,
        updated_at,
        deleted_at
      `,

      // Sessions table - snake_case only (no more duplicate fields)
      sessions: `
        id,
        user_id,
        token,
        expires_at,
        updated_at,
        deleted_at
      `,

      // Reports table - snake_case indexes
      reports: `
        id,
        company_id,
        type,
        [company_id+type],
        created_at,
        updated_at
      `,

      // User Feature Preferences - snake_case indexes
      userFeaturePreferences: `
        id,
        user_id,
        [user_id+feature],
        enabled,
        updated_at
      `,
    })
  }

  /**
   * Clear all data (useful for logout or testing)
   */
  async clearAllData(): Promise<void> {
    await this.transaction('rw', this.tables, async () => {
      for (const table of this.tables) {
        await table.clear()
      }
    })
  }

  /**
   * Clear data for a specific company (useful for company deletion)
   */
  async clearCompanyData(companyId: string): Promise<void> {
    await this.transaction('rw', this.tables, async () => {
      await this.accounts.where('company_id').equals(companyId).delete()
      await this.transactions.where('company_id').equals(companyId).delete()
      await this.contacts.where('company_id').equals(companyId).delete()
      await this.products.where('company_id').equals(companyId).delete()
      await this.auditLogs.where('company_id').equals(companyId).delete()
      await this.companies.where('id').equals(companyId).delete()
    })
  }

  /**
   * Get database statistics
   */
  async getStats(): Promise<{
    accounts: number
    transactions: number
    contacts: number
    products: number
    users: number
    auditLogs: number
    companies: number
    totalSize?: number
  }> {
    const [
      accountsCount,
      transactionsCount,
      contactsCount,
      productsCount,
      usersCount,
      auditLogsCount,
      companiesCount,
    ] = await Promise.all([
      this.accounts.count(),
      this.transactions.count(),
      this.contacts.count(),
      this.products.count(),
      this.users.count(),
      this.auditLogs.count(),
      this.companies.count(),
    ])

    // Get database size estimate (if available)
    let totalSize: number | undefined
    if (navigator.storage && 'estimate' in navigator.storage) {
      const estimate = await navigator.storage.estimate()
      totalSize = estimate.usage
    }

    return {
      accounts: accountsCount,
      transactions: transactionsCount,
      contacts: contactsCount,
      products: productsCount,
      users: usersCount,
      auditLogs: auditLogsCount,
      companies: companiesCount,
      totalSize,
    }
  }

  /**
   * Get database statistics (alias for getStats)
   * Used by useDataRecovery hook to check if database is empty
   */
  async getStatistics(): Promise<{
    accounts: number
    transactions: number
    contacts: number
    products: number
    users: number
    auditLogs: number
    companies: number
    totalSize?: number
  }> {
    return this.getStats()
  }

  /**
   * Export all data (for backup or sync)
   */
  async exportAllData(): Promise<{
    accounts: Account[]
    transactions: Transaction[]
    contacts: Contact[]
    products: Product[]
    users: User[]
    auditLogs: AuditLog[]
    companies: Company[]
  }> {
    const [
      accounts,
      transactions,
      contacts,
      products,
      users,
      auditLogs,
      companies,
    ] = await Promise.all([
      this.accounts.toArray(),
      this.transactions.toArray(),
      this.contacts.toArray(),
      this.products.toArray(),
      this.users.toArray(),
      this.auditLogs.toArray(),
      this.companies.toArray(),
    ])

    return {
      accounts,
      transactions,
      contacts,
      products,
      users,
      auditLogs,
      companies,
    }
  }

  /**
   * Import data (for restore or initial sync)
   */
  async importData(data: {
    accounts?: Account[]
    transactions?: Transaction[]
    contacts?: Contact[]
    products?: Product[]
    users?: User[]
    auditLogs?: AuditLog[]
    companies?: Company[]
  }): Promise<void> {
    await this.transaction('rw', this.tables, async () => {
      if (data.accounts) {
        await this.accounts.bulkPut(data.accounts)
      }
      if (data.transactions) {
        await this.transactions.bulkPut(data.transactions)
      }
      if (data.contacts) {
        await this.contacts.bulkPut(data.contacts)
      }
      if (data.products) {
        await this.products.bulkPut(data.products)
      }
      if (data.users) {
        await this.users.bulkPut(data.users)
      }
      if (data.auditLogs) {
        await this.auditLogs.bulkPut(data.auditLogs)
      }
      if (data.companies) {
        await this.companies.bulkPut(data.companies)
      }
    })
  }
}

/**
 * Singleton database instance
 * Use this instance throughout the application
 */
export const db = new GracefulBooksDB()

/**
 * Type helper for database transactions
 */
export type DBTransaction = typeof db extends Dexie
  ? Parameters<(typeof db)['transaction']>[2]
  : never
