/**
 * Encrypted Backup Service Tests
 *
 * Tests for backup and restore functionality per S7-4.
 * Verifies encryption, decryption, validation, and error handling.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BackupService } from './backupService';
import type { EncryptedBackup } from './backupService';
import { db } from '../../db';

/**
 * Helper to read Blob content as text.
 * Uses the polyfilled blob.text() from test setup.
 */
async function readBlobAsText(blob: Blob): Promise<string> {
  return blob.text();
}

// Mock the database
vi.mock('../../db', () => ({
  db: {
    exportAllData: vi.fn(),
    importAllData: vi.fn(),
    getStatistics: vi.fn(),
  },
}));

// Mock logger
vi.mock('../../utils/logger', () => ({
  logger: {
    child: () => ({
      info: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
    }),
  },
}));

describe('BackupService', () => {
  // Test passphrase
  const testPassphrase = 'test-passphrase-123456';

  // Mock database export (v3 format with dynamic tables)
  const mockDbExport = {
    version: 3,
    exported_at: Date.now(),
    tables: {
      accounts: [
        { id: '1', name: 'Cash', type: 'ASSET', company_id: 'company-1' },
        { id: '2', name: 'Revenue', type: 'INCOME', company_id: 'company-1' },
      ],
      transactions: [
        { id: 't1', date: '2024-01-01', company_id: 'company-1' },
      ],
      transactionLineItems: [
        { id: 'li1', transaction_id: 't1', account_id: '1', amount: 10000 },
      ],
      contacts: [
        { id: 'c1', name: 'Customer A', type: 'CUSTOMER', company_id: 'company-1' },
      ],
      products: [
        { id: 'p1', name: 'Product A', company_id: 'company-1' },
      ],
      users: [
        { id: 'u1', email: 'test@example.com' },
      ],
      companies: [
        { id: 'company-1', name: 'Test Company' },
      ],
      companyUsers: [
        { id: 'cu1', company_id: 'company-1', user_id: 'u1', role: 'admin' },
      ],
      auditLogs: [],
    },
    excludedTables: ['sessions', 'devices'],
    totalRecords: 9,
    // Legacy v1 data structure for backward compatibility in restore
    data: {
      accounts: [
        { id: '1', name: 'Cash', type: 'ASSET', company_id: 'company-1' },
        { id: '2', name: 'Revenue', type: 'INCOME', company_id: 'company-1' },
      ],
      transactions: [
        { id: 't1', date: '2024-01-01', company_id: 'company-1' },
      ],
      transactionLineItems: [
        { id: 'li1', transaction_id: 't1', account_id: '1', amount: 10000 },
      ],
      contacts: [
        { id: 'c1', name: 'Customer A', type: 'CUSTOMER', company_id: 'company-1' },
      ],
      products: [
        { id: 'p1', name: 'Product A', company_id: 'company-1' },
      ],
      users: [
        { id: 'u1', email: 'test@example.com' },
      ],
      companies: [
        { id: 'company-1', name: 'Test Company' },
      ],
      companyUsers: [
        { id: 'cu1', company_id: 'company-1', user_id: 'u1', role: 'admin' },
      ],
      auditLogs: [],
      sessions: [],
      devices: [],
    },
  };

  // Mock database statistics
  const mockStats = {
    accounts: 2,
    transactions: 1,
    contacts: 1,
    products: 1,
    companies: 1,
    auditLogs: 0,
    estimatedSizeBytes: 50000,
  };

  beforeEach(() => {
    // Reset mocks
    vi.clearAllMocks();

    // Setup default mock implementations
    vi.mocked(db.exportAllData).mockResolvedValue(mockDbExport as Awaited<ReturnType<typeof db.exportAllData>>);
    vi.mocked(db.getStatistics).mockResolvedValue(mockStats);
    vi.mocked(db.importAllData).mockResolvedValue(undefined as unknown as Awaited<ReturnType<typeof db.importAllData>>);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('createBackup', () => {
    it('should create encrypted backup successfully', async () => {
      const result = await BackupService.createBackup(testPassphrase);

      expect(result.success).toBe(true);
      expect(result.blob).toBeDefined();
      expect(result.filename).toBeDefined();
      expect(result.filename).toMatch(/^audacious-backup-.*\.gbbackup$/);
      expect(result.backup).toBeDefined();

      // Verify backup structure
      const backup = result.backup!;
      expect(backup.version).toBe(3); // v3 format
      expect(backup.createdAt).toBeGreaterThan(0);
      expect(backup.encryptedData).toBeDefined();
      expect(backup.keyDerivationParams).toBeDefined();
      expect(backup.keyDerivationParams.salt).toBeDefined();
      expect(backup.statistics).toBeDefined();
    });

    it('should fail with empty passphrase', async () => {
      const result = await BackupService.createBackup('');

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.error).toContain('passphrase is required');
    });

    it('should fail with whitespace-only passphrase', async () => {
      const result = await BackupService.createBackup('   ');

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('should include database statistics in backup', async () => {
      const result = await BackupService.createBackup(testPassphrase);

      expect(result.success).toBe(true);
      const stats = result.backup?.statistics;
      expect(stats?.accounts).toBe(2);
      expect(stats?.transactions).toBe(1);
      expect(stats?.contacts).toBe(1);
      expect(stats?.products).toBe(1);
      expect(stats?.companies).toBe(1);
      expect(stats?.totalTables).toBeGreaterThanOrEqual(0);
      expect(stats?.totalRecords).toBeGreaterThanOrEqual(0);
      // CPG stats should be present (even if 0)
      expect(stats?.cpgCategories).toBeDefined();
      expect(stats?.cpgVendors).toBeDefined();
    });

    it('should create valid JSON blob', async () => {
      const result = await BackupService.createBackup(testPassphrase);

      expect(result.success).toBe(true);
      expect(result.blob).toBeDefined();

      // Read and parse blob
      const text = await readBlobAsText(result.blob!);
      const parsed = JSON.parse(text);

      expect(parsed.version).toBe(3); // v3 format
      expect(parsed.encryptedData).toBeDefined();
    });

    it('should produce valid encrypted bundle, NOT an error object', async () => {
      // This test catches the bug where generateBackupBundle was called with
      // wrong arguments and wrote an error object to the file instead of a backup.
      // The error object looked like: { error: "...", message: "..." }
      // A valid backup has: encryptedData, keyDerivationParams, statistics, etc.
      const result = await BackupService.createBackup(testPassphrase);

      expect(result.success).toBe(true);
      expect(result.blob).toBeDefined();

      const text = await readBlobAsText(result.blob!);
      const parsed = JSON.parse(text);

      // MUST have backup structure
      expect(parsed.version).toBeDefined();
      expect(parsed.encryptedData).toBeDefined();
      expect(parsed.keyDerivationParams).toBeDefined();
      expect(parsed.statistics).toBeDefined();
      expect(parsed.createdAt).toBeDefined();

      // MUST NOT be an error object
      // (The old bug serialized error objects with these fields)
      expect(parsed.error).toBeUndefined();
      expect(parsed.message).toBeUndefined();
      expect(parsed.stack).toBeUndefined();
      expect(parsed.code).toBeUndefined();
    });

    it('should handle database export errors gracefully', async () => {
      vi.mocked(db.exportAllData).mockRejectedValue(
        new Error('Database export failed')
      );

      const result = await BackupService.createBackup(testPassphrase);

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.error).toContain('Database export failed');
    });
  });

  describe('validateBackup', () => {
    let mockBackupFile: File;

    beforeEach(async () => {
      // Create a valid backup for testing
      const backupResult = await BackupService.createBackup(testPassphrase);
      const backupText = await readBlobAsText(backupResult.blob!);
      mockBackupFile = new File([backupText], 'test-backup.gbbackup', {
        type: 'application/json',
      });
    });

    it('should validate correct backup file', async () => {
      const result = await BackupService.validateBackup(mockBackupFile);

      expect(result.valid).toBe(true);
      expect(result.backup).toBeDefined();
      expect(result.error).toBeUndefined();
    });

    it('should validate and test decryption with correct passphrase', async () => {
      const result = await BackupService.validateBackup(
        mockBackupFile,
        testPassphrase
      );

      expect(result.valid).toBe(true);
      expect(result.canDecrypt).toBe(true);
    });

    it('should detect incorrect passphrase', async () => {
      const result = await BackupService.validateBackup(
        mockBackupFile,
        'wrong-passphrase'
      );

      expect(result.valid).toBe(true);
      expect(result.canDecrypt).toBe(false);
    });

    it('should reject invalid JSON', async () => {
      const invalidFile = new File(['not json'], 'invalid.gbbackup', {
        type: 'application/json',
      });

      const result = await BackupService.validateBackup(invalidFile);

      expect(result.valid).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.error).toContain('valid backup file');
    });

    it('should reject backup with missing fields', async () => {
      const incompleteBackup = {
        version: 1,
        // Missing createdAt and encryptedData
      };

      const file = new File([JSON.stringify(incompleteBackup)], 'incomplete.gbbackup', {
        type: 'application/json',
      });

      const result = await BackupService.validateBackup(file);

      expect(result.valid).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.error).toContain('missing required information');
    });

    it('should reject unsupported backup version', async () => {
      const futureBackup: EncryptedBackup = {
        version: 999,
        createdAt: Date.now(),
        encryptedData: 'encrypted',
        keyDerivationParams: {
          salt: 'salt',
          memoryCost: 65536,
          timeCost: 3,
          parallelism: 4,
        },
        statistics: {
          accounts: 0,
          transactions: 0,
          contacts: 0,
          products: 0,
          companies: 0,
          totalTables: 0,
        },
        appVersion: '999.0.0',
      };

      const file = new File([JSON.stringify(futureBackup)], 'future.gbbackup', {
        type: 'application/json',
      });

      const result = await BackupService.validateBackup(file);

      expect(result.valid).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.error).toContain('newer version');
    });
  });

  describe('restoreBackup', () => {
    let mockBackupFile: File;

    beforeEach(async () => {
      // Create a valid backup for testing
      const backupResult = await BackupService.createBackup(testPassphrase);
      const backupText = await readBlobAsText(backupResult.blob!);
      mockBackupFile = new File([backupText], 'test-backup.gbbackup', {
        type: 'application/json',
      });
    });

    it('should restore backup successfully', async () => {
      const result = await BackupService.restoreBackup(
        mockBackupFile,
        testPassphrase
      );

      expect(result.success).toBe(true);
      expect(result.recordsRestored).toBeGreaterThan(0);
      expect(result.details).toBeDefined();
      expect(result.details?.accounts).toBe(2);
      expect(result.details?.transactions).toBe(1);
    });

    it('should fail with empty passphrase', async () => {
      const result = await BackupService.restoreBackup(mockBackupFile, '');

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.error).toContain('passphrase is required');
    });

    it('should fail with incorrect passphrase', async () => {
      const result = await BackupService.restoreBackup(
        mockBackupFile,
        'wrong-passphrase'
      );

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.error).toContain('decrypt');
    });

    it('should call database import with correct data', async () => {
      await BackupService.restoreBackup(mockBackupFile, testPassphrase);

      expect(db.importAllData).toHaveBeenCalledTimes(1);
      const mockCalls = vi.mocked(db.importAllData).mock.calls;
      const firstCall = mockCalls[0];
      expect(firstCall).toBeDefined();
      if (!firstCall) return;
      const importedData = firstCall[0];
      // v3 format uses tables, v1/v2 uses data - check for either
      const accounts = importedData.tables?.accounts || importedData.data?.accounts;
      const transactions = importedData.tables?.transactions || importedData.data?.transactions;
      expect(accounts).toEqual(mockDbExport.tables.accounts);
      expect(transactions).toEqual(mockDbExport.tables.transactions);
    });

    it('should handle decryption errors gracefully', async () => {
      // Create a backup with corrupted encrypted data
      const backupResult = await BackupService.createBackup(testPassphrase);
      const backup = backupResult.backup!;
      backup.encryptedData = 'corrupted-data';

      const corruptedFile = new File(
        [JSON.stringify(backup)],
        'corrupted.gbbackup',
        { type: 'application/json' }
      );

      const result = await BackupService.restoreBackup(
        corruptedFile,
        testPassphrase
      );

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('should handle database import errors gracefully', async () => {
      vi.mocked(db.importAllData).mockRejectedValue(
        new Error('Import failed')
      );

      const result = await BackupService.restoreBackup(
        mockBackupFile,
        testPassphrase
      );

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });
  });

  describe('downloadBackup', () => {
    // Skip: URL.createObjectURL not fully supported in jsdom
    it.skip('should trigger download', () => {
      const blob = new Blob(['test content'], { type: 'application/json' });
      const filename = 'test-backup.gbbackup';

      // Mock document methods
      const createElementSpy = vi.spyOn(document, 'createElement');
      const appendChildSpy = vi.spyOn(document.body, 'appendChild');
      const removeChildSpy = vi.spyOn(document.body, 'removeChild');

      // Mock HTMLAnchorElement click
      const mockAnchor = {
        click: vi.fn(),
        style: {},
      } as unknown as HTMLAnchorElement;

      createElementSpy.mockReturnValue(mockAnchor);

      BackupService.downloadBackup(blob, filename);

      expect(createElementSpy).toHaveBeenCalledWith('a');
      expect(appendChildSpy).toHaveBeenCalled();
      expect(mockAnchor.click).toHaveBeenCalled();

      // Cleanup
      createElementSpy.mockRestore();
      appendChildSpy.mockRestore();
      removeChildSpy.mockRestore();
    });
  });

  describe('encryption security', () => {
    it('should use different salt for each backup', async () => {
      const result1 = await BackupService.createBackup(testPassphrase);
      const result2 = await BackupService.createBackup(testPassphrase);

      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);

      const salt1 = result1.backup!.keyDerivationParams.salt;
      const salt2 = result2.backup!.keyDerivationParams.salt;

      expect(salt1).not.toBe(salt2);
    });

    it('should produce different encrypted data for same input', async () => {
      const result1 = await BackupService.createBackup(testPassphrase);
      const result2 = await BackupService.createBackup(testPassphrase);

      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);

      const encrypted1 = result1.backup!.encryptedData;
      const encrypted2 = result2.backup!.encryptedData;

      // Different salts and IVs should produce different ciphertext
      expect(encrypted1).not.toBe(encrypted2);
    });

    it('should not decrypt with different passphrase', async () => {
      const backupResult = await BackupService.createBackup(testPassphrase);
      const backupText = await readBlobAsText(backupResult.blob!);
      const backupFile = new File([backupText], 'test.gbbackup', {
        type: 'application/json',
      });

      const restoreResult = await BackupService.restoreBackup(
        backupFile,
        'different-passphrase'
      );

      expect(restoreResult.success).toBe(false);
    });
  });

  describe('data integrity', () => {
    it('should preserve all data through backup and restore cycle', async () => {
      // Create backup
      const backupResult = await BackupService.createBackup(testPassphrase);
      expect(backupResult.success).toBe(true);

      // Create file from backup
      const backupText = await readBlobAsText(backupResult.blob!);
      const backupFile = new File([backupText], 'test.gbbackup', {
        type: 'application/json',
      });

      // Restore backup
      const restoreResult = await BackupService.restoreBackup(
        backupFile,
        testPassphrase
      );

      expect(restoreResult.success).toBe(true);

      // Verify importAllData was called with correct data (v3 format uses tables)
      const importCalls = vi.mocked(db.importAllData).mock.calls;
      const importCall = importCalls[0];
      expect(importCall).toBeDefined();
      if (!importCall) return;
      const importedData = importCall[0];
      const accounts = importedData.tables?.accounts || importedData.data?.accounts;
      const transactions = importedData.tables?.transactions || importedData.data?.transactions;
      const contacts = importedData.tables?.contacts || importedData.data?.contacts;
      const products = importedData.tables?.products || importedData.data?.products;
      expect(accounts).toEqual(mockDbExport.tables.accounts);
      expect(transactions).toEqual(mockDbExport.tables.transactions);
      expect(contacts).toEqual(mockDbExport.tables.contacts);
      expect(products).toEqual(mockDbExport.tables.products);
    });

    it('should maintain record count accuracy', async () => {
      const backupResult = await BackupService.createBackup(testPassphrase);
      const backupText = await readBlobAsText(backupResult.blob!);
      const backupFile = new File([backupText], 'test.gbbackup', {
        type: 'application/json',
      });

      const restoreResult = await BackupService.restoreBackup(
        backupFile,
        testPassphrase
      );

      expect(restoreResult.success).toBe(true);
      expect(restoreResult.recordsRestored).toBe(9); // Based on v3 mock data totalRecords
      expect(restoreResult.details?.accounts).toBe(2);
      expect(restoreResult.details?.transactions).toBe(1);
      expect(restoreResult.details?.contacts).toBe(1);
    });
  });

  describe('restoreBackupWithMismatchHandling', () => {
    describe('company_id mismatch detection', () => {
      it('should detect mismatch when backup companyId differs from session', async () => {
        // Create backup with company-1
        const backupResult = await BackupService.createBackup(testPassphrase);
        expect(backupResult.success).toBe(true);

        const backupText = await readBlobAsText(backupResult.blob!);
        const backupFile = new File([backupText], 'test.gbbackup', {
          type: 'application/json',
        });

        // Try to restore with different session companyId
        const restoreResult = await BackupService.restoreBackupWithMismatchHandling(
          backupFile,
          testPassphrase,
          'different-company-id', // Different from company-1 in backup
          'Different Company',
          'detect'
        );

        expect(restoreResult.success).toBe(false);
        expect(restoreResult.mismatchInfo).toBeDefined();
        expect(restoreResult.mismatchInfo?.hasMismatch).toBe(true);
        expect(restoreResult.error).toContain('different account');
      });

      it('should NOT detect mismatch when backup companyId matches session', async () => {
        // Create backup with company-1
        const backupResult = await BackupService.createBackup(testPassphrase);
        expect(backupResult.success).toBe(true);

        const backupText = await readBlobAsText(backupResult.blob!);
        const backupFile = new File([backupText], 'test.gbbackup', {
          type: 'application/json',
        });

        // Restore with matching session companyId
        const restoreResult = await BackupService.restoreBackupWithMismatchHandling(
          backupFile,
          testPassphrase,
          'company-1', // Matches the company in mockDbExport
          'Test Company',
          'detect'
        );

        expect(restoreResult.success).toBe(true);
        expect(restoreResult.mismatchInfo?.hasMismatch).toBe(false);
      });

      it('should rewrite company IDs when mode is claim', async () => {
        // Create backup with company-1
        const backupResult = await BackupService.createBackup(testPassphrase);
        expect(backupResult.success).toBe(true);

        const backupText = await readBlobAsText(backupResult.blob!);
        const backupFile = new File([backupText], 'test.gbbackup', {
          type: 'application/json',
        });

        // Restore with 'claim' mode to rewrite IDs
        const restoreResult = await BackupService.restoreBackupWithMismatchHandling(
          backupFile,
          testPassphrase,
          'new-company-id',
          'New Company',
          'claim'
        );

        expect(restoreResult.success).toBe(true);

        // Verify importAllData was called with rewritten company IDs
        const claimCalls = vi.mocked(db.importAllData).mock.calls;
        const claimCall = claimCalls[0];
        expect(claimCall).toBeDefined();
        if (!claimCall) return;
        const importedData = claimCall[0];
        const accounts = importedData.tables?.accounts || [];

        // All accounts should have the new company ID
        for (const account of accounts as Array<{ companyId?: string }>) {
          if (account.companyId) {
            expect(account.companyId).toBe('new-company-id');
          }
        }
      });
    });

    describe('mismatch detection coverage', () => {
      /**
       * CRITICAL TEST: Ensures mismatch detection cannot be bypassed.
       * This test should fail if any restore path skips mismatch detection.
       */
      it('should ALWAYS return mismatchInfo when restoreBackupWithMismatchHandling is called', async () => {
        const backupResult = await BackupService.createBackup(testPassphrase);
        expect(backupResult.success).toBe(true);

        const backupText = await readBlobAsText(backupResult.blob!);
        const backupFile = new File([backupText], 'test.gbbackup', {
          type: 'application/json',
        });

        // Test with matching company (success case)
        const matchResult = await BackupService.restoreBackupWithMismatchHandling(
          backupFile,
          testPassphrase,
          'company-1',
          'Test Company',
          'detect'
        );

        // Even on success, mismatchInfo must be returned to prove detection ran
        expect(matchResult.mismatchInfo).toBeDefined();
        expect(matchResult.mismatchInfo?.sessionCompanyId).toBe('company-1');
        expect(matchResult.mismatchInfo?.backupCompanies.length).toBeGreaterThan(0);
      });
    });
  });
});
