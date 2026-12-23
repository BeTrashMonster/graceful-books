/**
 * Backup Testing Helper Functions
 *
 * Simplified wrappers for automated backup testing.
 * These make it easier to test backup integrity without complex setup.
 */

import { db } from '../../store/database';
import type { BackupData } from './BackupEncryption';
import type {
  TransactionEntity,
  AccountEntity,
  ContactEntity,
} from '../../store/types';
// Use the same Invoice/Bill types that the database uses
import type { Invoice } from '../../db/schema/invoices.schema';
import type { Bill } from '../../db/schema/bills.schema';

export interface BackupMetadata {
  companyId: string;
  createdAt: number;
  createdBy: string;
  version: string;
  totalRecords: number;
  reason?: string;
  isTest?: boolean;
  data?: BackupData;
}

export interface CreateBackupOptions {
  companyId: string;
  userId: string;
  reason?: string;
  isTest?: boolean;
}

export interface CreateBackupResult {
  success: boolean;
  backup?: BackupMetadata;
  error?: string;
}

export interface RestoreBackupOptions {
  companyId: string;
  userId: string;
  backupData: BackupData;
  isolated?: boolean;
  testMode?: boolean;
}

export interface RestoreBackupResult {
  success: boolean;
  recordsRestored?: number;
  errors?: string[];
}

/**
 * Create a backup for testing purposes
 * Simplified wrapper for automated backup testing
 */
export async function createBackup(
  options: CreateBackupOptions
): Promise<CreateBackupResult> {
  try {
    const { companyId, userId, reason, isTest } = options;

    // Get all company data
    const transactions = await db.transactions.where('companyId').equals(companyId).toArray();
    const accounts = await db.accounts.where('companyId').equals(companyId).toArray();
    const contacts = await db.contacts.where('companyId').equals(companyId).toArray();
    const invoices = await db.invoices.where('company_id').equals(companyId).toArray();
    const bills = await db.bills.where('company_id').equals(companyId).toArray();

    const backupData: BackupData = {
      transactions,
      accounts,
      contacts,
      invoices,
      bills,
      company: await db.companies.get(companyId),
    };

    const totalRecords =
      transactions.length +
      accounts.length +
      contacts.length +
      invoices.length +
      bills.length;

    const backup: BackupMetadata = {
      companyId,
      createdAt: Date.now(),
      createdBy: userId,
      version: '1.0.0',
      totalRecords,
      reason,
      isTest,
      data: backupData,
    };

    return {
      success: true,
      backup,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Restore from backup for testing purposes
 * Simplified wrapper for automated backup testing
 */
export async function restoreFromBackup(
  options: RestoreBackupOptions
): Promise<RestoreBackupResult> {
  try {
    const { companyId, backupData, isolated, testMode } = options;

    let recordsRestored = 0;

    // In test mode or isolated mode, we just verify the data exists
    // without actually writing to the database
    if (isolated || testMode) {
      recordsRestored =
        (backupData.transactions?.length || 0) +
        (backupData.accounts?.length || 0) +
        (backupData.contacts?.length || 0) +
        (backupData.invoices?.length || 0) +
        (backupData.bills?.length || 0);

      return {
        success: true,
        recordsRestored,
        errors: [],
      };
    }

    // In production mode, clear existing company data first, then restore
    // This prevents orphan records from persisting after restore
    await db.transaction(
      'rw',
      [db.transactions, db.accounts, db.contacts, db.invoices, db.bills],
      async () => {
        // Clear existing data for this company
        await Promise.all([
          db.transactions.where('companyId').equals(companyId).delete(),
          db.accounts.where('companyId').equals(companyId).delete(),
          db.contacts.where('companyId').equals(companyId).delete(),
          db.invoices.where('company_id').equals(companyId).delete(),
          db.bills.where('company_id').equals(companyId).delete(),
        ]);

        // Restore from backup
        // Type assertions are safe here as backup data has known structure
        if (backupData.transactions) {
          await db.transactions.bulkPut(backupData.transactions as TransactionEntity[]);
          recordsRestored += backupData.transactions.length;
        }

        if (backupData.accounts) {
          await db.accounts.bulkPut(backupData.accounts as AccountEntity[]);
          recordsRestored += backupData.accounts.length;
        }

        if (backupData.contacts) {
          await db.contacts.bulkPut(backupData.contacts as ContactEntity[]);
          recordsRestored += backupData.contacts.length;
        }

        if (backupData.invoices) {
          await db.invoices.bulkPut(backupData.invoices as Invoice[]);
          recordsRestored += backupData.invoices.length;
        }

        if (backupData.bills) {
          await db.bills.bulkPut(backupData.bills as Bill[]);
          recordsRestored += backupData.bills.length;
        }
      }
    );

    return {
      success: true,
      recordsRestored,
      errors: [],
    };
  } catch (error) {
    return {
      success: false,
      recordsRestored: 0,
      errors: [error instanceof Error ? error.message : 'Unknown error'],
    };
  }
}
