/**
 * Integration tests for database importAllData
 *
 * Tests the restore-into-non-empty-database scenario to verify:
 * - Clear + bulkAdd works atomically
 * - Overlapping IDs don't cause duplicate key errors
 * - Final state matches exactly the backup data
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { db, type DatabaseExport } from './index';
import { AccountType, ProductType, ContactType } from '../types/database.types';
import type { Account, Company, Contact, Product } from '../types/database.types';

describe('db.importAllData', () => {
  // Helper to create a minimal valid DatabaseExport
  function createBackupExport(overrides: Partial<DatabaseExport['data']> = {}): DatabaseExport {
    return {
      version: 1,
      exported_at: Date.now(),
      data: {
        accounts: [],
        transactions: [],
        transactionLineItems: [],
        contacts: [],
        products: [],
        users: [],
        companies: [],
        companyUsers: [],
        auditLogs: [],
        sessions: [],
        devices: [],
        ...overrides,
      },
    };
  }

  beforeEach(async () => {
    // Clear all tables before each test
    await db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) {
        await table.clear();
      }
    });
  });

  afterEach(async () => {
    // Clean up after each test
    await db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) {
        await table.clear();
      }
    });
  });

  it('should restore backup into empty database', async () => {
    const backup = createBackupExport({
      accounts: [
        {
          id: 'acc-1',
          company_id: 'company-1',
          account_number: '1000',
          name: 'Cash',
          type: AccountType.ASSET,
          balance: '0',
          description: null,
          parent_id: null,
          active: true,
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
          version_vector: { 'device-1': 1 },
        } as unknown as Account,
      ],
      companies: [
        {
          id: 'company-1',
          name: 'Test Company',
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
          version_vector: { 'device-1': 1 },
        } as unknown as Company,
      ],
    });

    await db.importAllData(backup);

    const accounts = await db.accounts.toArray();
    expect(accounts).toHaveLength(1);
    const account0 = accounts[0]
    expect(account0).toBeDefined()
    if (!account0) return
    expect(account0.id).toBe('acc-1');
    expect(account0.name).toBe('Cash');

    const companies = await db.companies.toArray();
    expect(companies).toHaveLength(1);
    const company0 = companies[0]
    expect(company0).toBeDefined()
    if (!company0) return
    expect(company0.id).toBe('company-1');
  });

  it('should restore backup into non-empty database with OVERLAPPING IDs', async () => {
    // Seed database with existing data
    const existingAccount = {
      id: 'acc-1', // Same ID as backup - should be replaced
      company_id: 'company-1',
      account_number: '1000',
      name: 'OLD Cash Account',
      type: AccountType.ASSET,
      balance: '0',
      description: null,
      parent_id: null,
      active: true,
      created_at: Date.now() - 100000,
      updated_at: Date.now() - 100000,
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    };

    const existingOrphan = {
      id: 'acc-orphan', // NOT in backup - should be removed
      company_id: 'company-1',
      account_number: '9999',
      name: 'Orphan Account',
      type: AccountType.ASSET,
      balance: '0',
      description: null,
      parent_id: null,
      active: true,
      created_at: Date.now() - 100000,
      updated_at: Date.now() - 100000,
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    };

    await db.accounts.bulkAdd([existingAccount, existingOrphan] as unknown as Account[]);
    expect(await db.accounts.count()).toBe(2);

    // Backup contains acc-1 with updated name (overlapping ID)
    const backup = createBackupExport({
      accounts: [
        {
          id: 'acc-1', // Same ID as existing - tests duplicate handling
          company_id: 'company-1',
          account_number: '1000',
          name: 'NEW Cash Account', // Different name
          type: AccountType.ASSET,
          balance: '0',
          description: null,
          parent_id: null,
          active: true,
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
          version_vector: { 'device-1': 2 },
        } as unknown as Account,
      ],
    });

    // This is the critical test - should NOT throw ConstraintError
    await expect(db.importAllData(backup)).resolves.not.toThrow();

    // Verify final state matches backup exactly
    const accounts = await db.accounts.toArray();
    expect(accounts).toHaveLength(1); // Only 1 account (backup data)
    const account0 = accounts[0]
    expect(account0).toBeDefined()
    if (!account0) return
    expect(account0.id).toBe('acc-1');
    expect(account0.name).toBe('NEW Cash Account'); // Updated value
    // Orphan should be gone
  });

  it('should handle restore with multiple tables and overlapping IDs', async () => {
    // Seed multiple tables
    await db.companies.add({
      id: 'company-1',
      name: 'Old Company Name',
      created_at: Date.now() - 100000,
      updated_at: Date.now() - 100000,
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    } as unknown as Company);

    await db.accounts.add({
      id: 'acc-1',
      company_id: 'company-1',
      account_number: '1000',
      name: 'Old Account',
      type: AccountType.ASSET,
      balance: '0',
      description: null,
      parent_id: null,
      active: true,
      created_at: Date.now() - 100000,
      updated_at: Date.now() - 100000,
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    } as unknown as Account);

    await db.contacts.add({
      id: 'contact-1',
      company_id: 'company-1',
      name: 'Old Contact',
      type: ContactType.CUSTOMER,
      created_at: Date.now() - 100000,
      updated_at: Date.now() - 100000,
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    } as unknown as Contact);

    // Backup with overlapping IDs but different data
    const backup = createBackupExport({
      companies: [
        {
          id: 'company-1', // Same ID
          name: 'New Company Name', // Different data
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
          version_vector: { 'device-1': 2 },
        } as unknown as Company,
      ],
      accounts: [
        {
          id: 'acc-1', // Same ID
          company_id: 'company-1',
          account_number: '1000',
          name: 'New Account', // Different data
          type: AccountType.ASSET,
          balance: '0',
          description: null,
          parent_id: null,
          active: true,
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
          version_vector: { 'device-1': 2 },
        } as unknown as Account,
      ],
      contacts: [
        {
          id: 'contact-new', // Different ID
          company_id: 'company-1',
          name: 'New Contact',
          type: ContactType.VENDOR,
          created_at: Date.now(),
          updated_at: Date.now(),
          deleted_at: null,
          version_vector: { 'device-1': 1 },
        } as unknown as Contact,
      ],
    });

    await expect(db.importAllData(backup)).resolves.not.toThrow();

    // Verify all tables match backup
    const companies = await db.companies.toArray();
    expect(companies).toHaveLength(1);
    const company0 = companies[0]
    expect(company0).toBeDefined()
    if (!company0) return
    expect(company0.name).toBe('New Company Name');

    const accounts = await db.accounts.toArray();
    expect(accounts).toHaveLength(1);
    const account0 = accounts[0]
    expect(account0).toBeDefined()
    if (!account0) return
    expect(account0.name).toBe('New Account');

    const contacts = await db.contacts.toArray();
    expect(contacts).toHaveLength(1);
    const contact0 = contacts[0]
    expect(contact0).toBeDefined()
    if (!contact0) return
    expect(contact0.id).toBe('contact-new'); // Old contact-1 is gone
    expect(contact0.name).toBe('New Contact');
  });

  it('should be atomic - all or nothing (invalid data)', async () => {
    // Seed some data
    await db.accounts.add({
      id: 'acc-existing',
      company_id: 'company-1',
      account_number: '1000',
      name: 'Existing Account',
      type: AccountType.ASSET,
      balance: '0',
      description: null,
      parent_id: null,
      active: true,
      created_at: Date.now(),
      updated_at: Date.now(),
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    } as unknown as Account);

    const originalCount = await db.accounts.count();
    expect(originalCount).toBe(1);

    // Create invalid backup that will fail during bulkAdd
    // (missing required fields or invalid data)
    const invalidBackup: DatabaseExport = {
      version: 1,
      exported_at: Date.now(),
      data: {
        accounts: [
          { id: 'acc-1', name: 'Valid' } as unknown as Account,
          null as unknown as Account, // This should cause an error
        ],
        transactions: [],
        transactionLineItems: [],
        contacts: [],
        products: [],
        users: [],
        companies: [],
        companyUsers: [],
        auditLogs: [],
        sessions: [],
        devices: [],
      },
    };

    // Import should fail
    await expect(db.importAllData(invalidBackup)).rejects.toThrow();

    // Original data should be preserved (transaction rolled back)
    const afterCount = await db.accounts.count();
    expect(afterCount).toBe(1);

    const accounts = await db.accounts.toArray();
    const account0 = accounts[0]
    expect(account0).toBeDefined()
    if (!account0) return
    expect(account0.id).toBe('acc-existing');
    expect(account0.name).toBe('Existing Account');
  });

  it('should be FULLY atomic - failure on third table rolls back first two', async () => {
    /**
     * CRITICAL ATOMICITY TEST
     *
     * This test verifies that if restore fails PARTWAY THROUGH (after some tables
     * have been cleared and imported), the ENTIRE operation rolls back.
     *
     * Scenario:
     * 1. Seed database with data in accounts, contacts, AND products
     * 2. Attempt restore with valid accounts and contacts, but INVALID products
     * 3. The accounts and contacts tables should be cleared first, then fail on products
     * 4. If NOT atomic: accounts and contacts would be empty, products untouched
     * 5. If ATOMIC: ALL original data (accounts, contacts, products) should remain
     */

    // Seed original data in THREE tables
    const originalAccount = {
      id: 'original-account',
      company_id: 'company-1',
      account_number: '1000',
      name: 'ORIGINAL Account - Must Survive',
      type: AccountType.ASSET,
      balance: '0',
      description: null,
      parent_id: null,
      active: true,
      created_at: Date.now(),
      updated_at: Date.now(),
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    } as unknown as Account;

    const originalContact = {
      id: 'original-contact',
      company_id: 'company-1',
      name: 'ORIGINAL Contact - Must Survive',
      type: ContactType.VENDOR,
      created_at: Date.now(),
      updated_at: Date.now(),
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    } as unknown as Contact;

    const originalProduct = {
      id: 'original-product',
      company_id: 'company-1',
      name: 'ORIGINAL Product - Must Survive',
      type: ProductType.SERVICE,
      unit_price: '100',
      created_at: Date.now(),
      updated_at: Date.now(),
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    } as unknown as Product;

    await db.accounts.add(originalAccount);
    await db.contacts.add(originalContact);
    await db.products.add(originalProduct);

    // Verify original data exists
    expect(await db.accounts.count()).toBe(1);
    expect(await db.contacts.count()).toBe(1);
    expect(await db.products.count()).toBe(1);

    // Create backup where products table has INVALID data (null entry)
    // Tables are processed alphabetically, so: accounts → contacts → products
    // The import should succeed for accounts and contacts, then FAIL on products
    const backupWithBadProducts: DatabaseExport = {
      version: 3,
      exported_at: Date.now(),
      totalRecords: 5,
      tables: {
        accounts: [
          {
            id: 'backup-account',
            company_id: 'company-1',
            account_number: '2000',
            name: 'BACKUP Account',
            type: AccountType.LIABILITY,
            balance: '0',
            description: null,
            parent_id: null,
            active: true,
            created_at: Date.now(),
            updated_at: Date.now(),
            deleted_at: null,
            version_vector: { 'device-1': 1 },
          } as unknown as Account,
        ],
        contacts: [
          {
            id: 'backup-contact',
            company_id: 'company-1',
            name: 'BACKUP Contact',
            type: ContactType.CUSTOMER,
            created_at: Date.now(),
            updated_at: Date.now(),
            deleted_at: null,
            version_vector: { 'device-1': 1 },
          } as unknown as Contact,
        ],
        products: [
          {
            id: 'backup-product-1',
            company_id: 'company-1',
            name: 'BACKUP Product 1',
            type: ProductType.PRODUCT,
            unit_price: '200',
            created_at: Date.now(),
            updated_at: Date.now(),
            deleted_at: null,
            version_vector: { 'device-1': 1 },
          } as unknown as Product,
          null as unknown, // INVALID - will cause bulkAdd to fail
        ],
      },
    };

    // Import should fail
    await expect(db.importAllData(backupWithBadProducts)).rejects.toThrow();

    // CRITICAL ASSERTIONS: ALL original data must be intact
    // If atomicity is broken, accounts and contacts would be cleared/replaced
    // but products would have the original data

    const accountsAfter = await db.accounts.toArray();
    expect(accountsAfter).toHaveLength(1);
    const acc0 = accountsAfter[0]
    expect(acc0).toBeDefined()
    if (!acc0) return
    expect(acc0.id).toBe('original-account');
    expect(acc0.name).toBe('ORIGINAL Account - Must Survive');

    const contactsAfter = await db.contacts.toArray();
    expect(contactsAfter).toHaveLength(1);
    const con0 = contactsAfter[0]
    expect(con0).toBeDefined()
    if (!con0) return
    expect(con0.id).toBe('original-contact');
    expect(con0.name).toBe('ORIGINAL Contact - Must Survive');

    const productsAfter = await db.products.toArray();
    expect(productsAfter).toHaveLength(1);
    const prod0 = productsAfter[0]
    expect(prod0).toBeDefined()
    if (!prod0) return
    expect(prod0.id).toBe('original-product');
    expect(prod0.name).toBe('ORIGINAL Product - Must Survive');
  });

  it('should be FULLY atomic - failure during clear phase also rolls back', async () => {
    /**
     * Tests atomicity when the CLEAR phase fails (not the import phase).
     * This could happen with constraint violations or database errors.
     *
     * We simulate this by having a table that can't be cleared properly.
     * Note: This is harder to test directly, so we test via the import failure above.
     * This test documents the expected behavior.
     */

    // Seed original data
    await db.accounts.add({
      id: 'survivor-account',
      company_id: 'company-1',
      account_number: '3000',
      name: 'Survivor Account',
      type: AccountType.ASSET,
      balance: '0',
      description: null,
      parent_id: null,
      active: true,
      created_at: Date.now(),
      updated_at: Date.now(),
      deleted_at: null,
      version_vector: { 'device-1': 1 },
    } as unknown as Account);

    // Verify it exists
    const before = await db.accounts.count();
    expect(before).toBe(1);

    // Create backup with data that will fail during import
    // (duplicate key that would conflict after clear)
    const backupWithConflict: DatabaseExport = {
      version: 3,
      exported_at: Date.now(),
      totalRecords: 2,
      tables: {
        accounts: [
          { id: 'acc-1', name: 'First' } as unknown as Account,
          { id: 'acc-1', name: 'Duplicate ID!' } as unknown as Account, // Duplicate key
        ],
      },
    };

    // Import should fail due to duplicate key
    await expect(db.importAllData(backupWithConflict)).rejects.toThrow();

    // Original data must be preserved
    const after = await db.accounts.toArray();
    expect(after).toHaveLength(1);
    const acc0 = after[0]
    expect(acc0).toBeDefined()
    if (!acc0) return
    expect(acc0.id).toBe('survivor-account');
    expect(acc0.name).toBe('Survivor Account');
  });
});
