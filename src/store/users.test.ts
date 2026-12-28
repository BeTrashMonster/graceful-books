/**
 * Tests for Users Data Access Layer
 *
 * Tests CRUD operations, encryption integration, CRDT version vectors,
 * and soft delete functionality for the H1 Multi-User implementation.
 */

import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';
import type { UserProfile } from '../types';
import { BusinessPhase } from '../types';
import { UserRole } from '../types/database.types';

/**
 * Local EncryptionContext interface for test mocking
 * Matches the interface defined in the users.ts store
 */
interface EncryptionContext {
  companyId: string;
  userId: string;
  encryptionService: {
    encrypt: (data: string) => Promise<string>;
    decrypt: (data: string) => Promise<string>;
  };
}

/**
 * Database operation result types for test assertions
 */
interface DatabaseError {
  code: string;
  message: string;
  details?: unknown;
}

interface DatabaseResultSuccess<T> {
  success: true;
  data: T;
}

interface DatabaseResultError {
  success: false;
  error: DatabaseError;
}

type DatabaseResult<T> = DatabaseResultSuccess<T> | DatabaseResultError;

/**
 * Type for mock user entity used in tests
 */
interface MockUserEntity {
  id: string;
  companyId?: string;
  email?: string;
  name?: string;
  role?: UserRole;
  phase?: string;
  createdAt?: Date;
  updatedAt?: Date;
  deletedAt?: Date | undefined;
  versionVector?: Record<string, number>;
  lastModifiedBy?: string;
  lastModifiedAt?: Date;
  _encrypted?: { email: boolean; name: boolean };
  passwordHash?: string;
  salt?: string;
  encryptedMasterKey?: string;
  lastLoginAt?: Date;
}

/**
 * Mock encryption service interface
 */
interface MockEncryptionService {
  encrypt: Mock<(data: string) => Promise<string>>;
  decrypt: Mock<(data: string) => Promise<string>>;
  encryptField: Mock<(data: string) => Promise<string>>;
  decryptField: Mock<(data: string) => Promise<string>>;
}

/**
 * Type helper to extract data from DatabaseResult
 */
function getResultData<T>(result: DatabaseResult<T>): T {
  if (!result.success) {
    throw new Error('Expected success result');
  }
  return result.data;
}

/**
 * Type helper to extract error from DatabaseResult
 */
function getResultError(result: DatabaseResult<unknown>): DatabaseError {
  if (result.success) {
    throw new Error('Expected error result');
  }
  return result.error;
}

// Mock nanoid
vi.mock('nanoid', () => ({
  nanoid: vi.fn(() => 'test-id-' + Math.random().toString(36).substring(7)),
}));

// Mock database - must be defined in factory
vi.mock('./database', () => ({
  db: {
    users: {
      add: vi.fn(),
      get: vi.fn(),
      where: vi.fn(() => ({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            first: vi.fn(),
            toArray: vi.fn(),
            count: vi.fn(),
          })),
          first: vi.fn(),
          toArray: vi.fn(),
        })),
        toArray: vi.fn(),
      })),
      put: vi.fn(),
      update: vi.fn(),
    },
  },
}));

// Import after mocks are set up
const { db } = await import('./database');
const {
  createUser,
  getUser,
  getUserByEmail,
  updateUser,
  updateUserPassword,
  updateLastLogin,
  deleteUser,
  getCompanyUsers,
} = await import('./users');

describe('Users Data Access Layer', () => {
  let mockEncryptionService: MockEncryptionService;

  beforeEach(() => {
    // Reset all mocks
    vi.clearAllMocks();

    // Mock localStorage
    const localStorageMock = {
      getItem: vi.fn(() => 'test-device-id'),
      setItem: vi.fn(),
    };
    Object.defineProperty(global, 'localStorage', {
      value: localStorageMock,
      writable: true,
    });

    // Create mock encryption service
    mockEncryptionService = {
      encrypt: vi.fn((data: string) => Promise.resolve(`encrypted-${data}`)),
      decrypt: vi.fn((data: string) => Promise.resolve(data.replace('encrypted-', ''))),
      encryptField: vi.fn((data: string) => Promise.resolve(`encrypted-${data}`)),
      decryptField: vi.fn((data: string) => Promise.resolve(data.replace('encrypted-', ''))),
    };
  });

  describe('createUser', () => {
    it('should create user with encrypted fields', async () => {
      const userData: Omit<UserProfile, 'id' | 'createdAt' | 'updatedAt'> & {
        passwordHash?: string;
        salt?: string;
        encryptedMasterKey?: string;
      } = {
        companyId: 'company-1',
        email: 'test@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
        passwordHash: 'hash123',
        salt: 'salt123',
        encryptedMasterKey: 'encrypted-key',
      };

      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            first: vi.fn(() => Promise.resolve(null)),
          })),
        })),
      });

      vi.mocked(db.users.add).mockResolvedValue('user-id');

      const context: EncryptionContext = {
        companyId: 'company-1',
        userId: 'user-1',
        encryptionService: mockEncryptionService,
      };

      const result = await createUser(userData, context);

      expect(result.success).toBe(true);
      // createUser returns encrypted data when encryption context is provided
      if (result.success && result.data) {
        expect(result.data.email).toBe('encrypted-test@example.com');
        expect(result.data.name).toBe('encrypted-Test User');
      }
      expect(mockEncryptionService.encrypt).toHaveBeenCalledWith('test@example.com');
      expect(mockEncryptionService.encrypt).toHaveBeenCalledWith('Test User');
      expect(db.users.add).toHaveBeenCalled();
    });

    it('should validate email format', async () => {
      const userData: Omit<UserProfile, 'id' | 'createdAt' | 'updatedAt'> = {
        companyId: 'company-1',
        email: 'invalid-email',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
      };

      const result = await createUser(userData);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(getResultError(result).code).toBe('VALIDATION_ERROR');
        expect(getResultError(result).message).toContain('email');
      }
    });

    it('should reject duplicate email in same company', async () => {
      const userData: Omit<UserProfile, 'id' | 'createdAt' | 'updatedAt'> = {
        companyId: 'company-1',
        email: 'test@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
      };

      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            first: vi.fn(() => Promise.resolve({ id: 'existing-user' })),
          })),
        })),
      });

      const result = await createUser(userData);

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('CONSTRAINT_VIOLATION');
      expect(getResultError(result).message).toContain('Email already exists');
    });

    it('should initialize version vector with device ID', async () => {
      const userData: Omit<UserProfile, 'id' | 'createdAt' | 'updatedAt'> = {
        companyId: 'company-1',
        email: 'test@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
      };

      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            first: vi.fn(() => Promise.resolve(null)),
          })),
        })),
      });

      let savedEntity: MockUserEntity;
      vi.mocked(db.users.add).mockImplementation((entity: MockUserEntity) => {
        savedEntity = entity;
        return Promise.resolve('user-id');
      });

      await createUser(userData);

      expect(savedEntity.versionVector).toBeDefined();
      expect(savedEntity.versionVector['test-device-id']).toBe(1);
    });

    it('should work without encryption context', async () => {
      const userData: Omit<UserProfile, 'id' | 'createdAt' | 'updatedAt'> = {
        companyId: 'company-1',
        email: 'test@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
      };

      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            first: vi.fn(() => Promise.resolve(null)),
          })),
        })),
      });

      vi.mocked(db.users.add).mockResolvedValue('user-id');

      const result = await createUser(userData);

      expect(result.success).toBe(true);
      expect(mockEncryptionService.encrypt).not.toHaveBeenCalled();
    });

    it('should set timestamps correctly', async () => {
      const userData: Omit<UserProfile, 'id' | 'createdAt' | 'updatedAt'> = {
        companyId: 'company-1',
        email: 'test@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
      };

      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            first: vi.fn(() => Promise.resolve(null)),
          })),
        })),
      });

      let savedEntity: MockUserEntity;
      vi.mocked(db.users.add).mockImplementation((entity: MockUserEntity) => {
        savedEntity = entity;
        return Promise.resolve('user-id');
      });

      const before = new Date();
      await createUser(userData);
      const after = new Date();

      expect(savedEntity.createdAt).toBeInstanceOf(Date);
      expect(savedEntity.updatedAt).toBeInstanceOf(Date);
      expect(savedEntity.createdAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(savedEntity.createdAt.getTime()).toBeLessThanOrEqual(after.getTime());
    });
  });

  describe('getUser', () => {
    it('should get user by ID', async () => {
      const mockUser = {
        id: 'user-1',
        companyId: 'company-1',
        email: 'encrypted-test@example.com',
        name: 'encrypted-Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: undefined,
        versionVector: { 'device-1': 1 },
        lastModifiedBy: 'device-1',
        lastModifiedAt: new Date(),
        _encrypted: { email: true, name: true },
      };

      vi.mocked(db.users.get).mockResolvedValue(mockUser);

      const context: EncryptionContext = {
        companyId: 'company-1',
        userId: 'user-1',
        encryptionService: mockEncryptionService,
      };

      const result = await getUser('user-1', context);

      expect(result.success).toBe(true);
      expect(getResultData(result).id).toBe('user-1');
      expect(getResultData(result).email).toBe('test@example.com');
      expect(getResultData(result).name).toBe('Test User');
      expect(mockEncryptionService.decrypt).toHaveBeenCalledWith('encrypted-test@example.com');
      expect(mockEncryptionService.decrypt).toHaveBeenCalledWith('encrypted-Test User');
    });

    it('should return error for non-existent user', async () => {
      vi.mocked(db.users.get).mockResolvedValue(null);

      const result = await getUser('non-existent-id');

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('NOT_FOUND');
    });

    it('should return error for soft-deleted user', async () => {
      const deletedUser = {
        id: 'user-1',
        deletedAt: new Date(),
      };

      vi.mocked(db.users.get).mockResolvedValue(deletedUser);

      const result = await getUser('user-1');

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('NOT_FOUND');
      expect(getResultError(result).message).toContain('deleted');
    });

    it('should work without encryption context', async () => {
      const mockUser = {
        id: 'user-1',
        companyId: 'company-1',
        email: 'test@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: undefined,
        versionVector: { 'device-1': 1 },
        lastModifiedBy: 'device-1',
        lastModifiedAt: new Date(),
        _encrypted: { email: true, name: true },
      };

      vi.mocked(db.users.get).mockResolvedValue(mockUser);

      const result = await getUser('user-1');

      expect(result.success).toBe(true);
      expect(mockEncryptionService.decrypt).not.toHaveBeenCalled();
    });
  });

  describe('getUserByEmail', () => {
    it('should find user by email', async () => {
      const mockUsers = [
        {
          id: 'user-1',
          companyId: 'company-1',
          email: 'encrypted-test@example.com',
          name: 'encrypted-Test User',
          role: UserRole.ADMIN,
          phase: BusinessPhase.ORGANIZE,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: undefined,
          passwordHash: 'hash',
          salt: 'salt',
          encryptedMasterKey: 'key',
          versionVector: { 'device-1': 1 },
          lastModifiedBy: 'device-1',
          lastModifiedAt: new Date(),
          _encrypted: { email: true, name: true },
        },
      ];

      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            toArray: vi.fn(() => Promise.resolve(mockUsers)),
          })),
        })),
      });

      const context: EncryptionContext = {
        companyId: 'company-1',
        userId: 'user-1',
        encryptionService: mockEncryptionService,
      };

      const result = await getUserByEmail('company-1', 'test@example.com', context);

      expect(result.success).toBe(true);
      expect(getResultData(result).email).toBe('test@example.com');
      expect(getResultData(result).passwordHash).toBe('hash');
      expect(getResultData(result).salt).toBe('salt');
    });

    it('should return error when email not found', async () => {
      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            toArray: vi.fn(() => Promise.resolve([])),
          })),
        })),
      });

      const context: EncryptionContext = {
        companyId: 'company-1',
        userId: 'user-1',
        encryptionService: mockEncryptionService,
      };

      const result = await getUserByEmail('company-1', 'notfound@example.com', context);

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('NOT_FOUND');
    });

    it('should filter out deleted users', async () => {
      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn((filterFn: (user: MockUserEntity) => boolean) => {
            const users = [
              { id: 'user-1', deletedAt: undefined },
              { id: 'user-2', deletedAt: new Date() },
            ];
            const filtered = users.filter(filterFn);
            return {
              toArray: vi.fn(() => Promise.resolve(filtered)),
            };
          }),
        })),
      });

      await getUserByEmail('company-1', 'test@example.com');

      expect(db.users.where).toHaveBeenCalledWith('companyId');
    });
  });

  describe('updateUser', () => {
    it('should update user fields', async () => {
      const existingUser = {
        id: 'user-1',
        companyId: 'company-1',
        email: 'old@example.com',
        name: 'Old Name',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        deletedAt: undefined,
        versionVector: { 'device-1': 1 },
        lastModifiedBy: 'device-1',
        lastModifiedAt: new Date('2024-01-01'),
        _encrypted: { email: true, name: true },
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);
      vi.mocked(db.users.put).mockResolvedValue('user-1');

      const updates = {
        name: 'New Name',
        phase: BusinessPhase.BUILD,
      };

      const result = await updateUser('user-1', updates);

      expect(result.success).toBe(true);
      expect(getResultData(result).name).toBe('New Name');
      expect(getResultData(result).phase).toBe(BusinessPhase.BUILD);
      expect(db.users.put).toHaveBeenCalled();
    });

    it('should increment version vector', async () => {
      const existingUser = {
        id: 'user-1',
        companyId: 'company-1',
        email: 'test@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: undefined,
        versionVector: { 'device-1': 2, 'device-2': 1 },
        lastModifiedBy: 'device-1',
        lastModifiedAt: new Date(),
        _encrypted: { email: true, name: true },
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);

      let updatedEntity: MockUserEntity;
      vi.mocked(db.users.put).mockImplementation((entity: MockUserEntity) => {
        updatedEntity = entity;
        return Promise.resolve('user-1');
      });

      await updateUser('user-1', { name: 'Updated' });

      expect(updatedEntity.versionVector['test-device-id']).toBe(1);
      expect(updatedEntity.versionVector['device-1']).toBe(2);
    });

    it('should preserve immutable fields', async () => {
      const existingUser = {
        id: 'user-1',
        companyId: 'company-1',
        email: 'test@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        deletedAt: undefined,
        versionVector: { 'device-1': 1 },
        lastModifiedBy: 'device-1',
        lastModifiedAt: new Date(),
        _encrypted: { email: true, name: true },
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);

      let updatedEntity: MockUserEntity;
      vi.mocked(db.users.put).mockImplementation((entity: MockUserEntity) => {
        updatedEntity = entity;
        return Promise.resolve('user-1');
      });

      await updateUser('user-1', { name: 'Updated' });

      expect(updatedEntity.id).toBe('user-1');
      expect(updatedEntity.companyId).toBe('company-1');
      expect(updatedEntity.createdAt).toEqual(existingUser.createdAt);
    });

    it('should reject updates to deleted user', async () => {
      const deletedUser = {
        id: 'user-1',
        deletedAt: new Date(),
      };

      vi.mocked(db.users.get).mockResolvedValue(deletedUser);

      const result = await updateUser('user-1', { name: 'New Name' });

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('NOT_FOUND');
    });

    it('should validate email on update', async () => {
      const existingUser = {
        id: 'user-1',
        companyId: 'company-1',
        email: 'test@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: undefined,
        versionVector: { 'device-1': 1 },
        lastModifiedBy: 'device-1',
        lastModifiedAt: new Date(),
        _encrypted: { email: true, name: true },
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);

      const result = await updateUser('user-1', { email: 'invalid-email' });

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('VALIDATION_ERROR');
    });

    it('should check for duplicate email on update', async () => {
      const existingUser = {
        id: 'user-1',
        companyId: 'company-1',
        email: 'old@example.com',
        name: 'Test User',
        role: UserRole.ADMIN,
        phase: BusinessPhase.ORGANIZE,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: undefined,
        versionVector: { 'device-1': 1 },
        lastModifiedBy: 'device-1',
        lastModifiedAt: new Date(),
        _encrypted: { email: true, name: true },
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);
      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            first: vi.fn(() => Promise.resolve({ id: 'user-2' })),
          })),
        })),
      });

      const result = await updateUser('user-1', { email: 'taken@example.com' });

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('CONSTRAINT_VIOLATION');
    });
  });

  describe('updateUserPassword', () => {
    it('should update password hash and salt', async () => {
      const existingUser = {
        id: 'user-1',
        versionVector: { 'device-1': 1 },
        deletedAt: undefined,
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);
      vi.mocked(db.users.update).mockResolvedValue(1);

      const result = await updateUserPassword('user-1', 'newhash', 'newsalt', 'newkey');

      expect(result.success).toBe(true);
      expect(db.users.update).toHaveBeenCalledWith('user-1', expect.objectContaining({
        passwordHash: 'newhash',
        salt: 'newsalt',
        encryptedMasterKey: 'newkey',
      }));
    });

    it('should increment version vector', async () => {
      const existingUser = {
        id: 'user-1',
        versionVector: { 'device-1': 2 },
        deletedAt: undefined,
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);
      vi.mocked(db.users.update).mockResolvedValue(1);

      await updateUserPassword('user-1', 'hash', 'salt');

      expect(db.users.update).toHaveBeenCalledWith('user-1', expect.objectContaining({
        versionVector: expect.objectContaining({
          'test-device-id': 1,
        }),
      }));
    });

    it('should reject update for deleted user', async () => {
      const deletedUser = {
        id: 'user-1',
        deletedAt: new Date(),
      };

      vi.mocked(db.users.get).mockResolvedValue(deletedUser);

      const result = await updateUserPassword('user-1', 'hash', 'salt');

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('NOT_FOUND');
    });
  });

  describe('updateLastLogin', () => {
    it('should update last login timestamp', async () => {
      const existingUser = {
        id: 'user-1',
        lastLoginAt: undefined,
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);
      vi.mocked(db.users.update).mockResolvedValue(1);

      const result = await updateLastLogin('user-1');

      expect(result.success).toBe(true);
      expect(db.users.update).toHaveBeenCalledWith('user-1', expect.objectContaining({
        lastLoginAt: expect.any(Date),
      }));
    });

    it('should return error for non-existent user', async () => {
      vi.mocked(db.users.get).mockResolvedValue(null);

      const result = await updateLastLogin('non-existent-id');

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('NOT_FOUND');
    });
  });

  describe('deleteUser', () => {
    it('should soft delete user', async () => {
      const existingUser = {
        id: 'user-1',
        companyId: 'company-1',
        role: UserRole.ACCOUNTANT,
        deletedAt: undefined,
        versionVector: { 'device-1': 1 },
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);
      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            count: vi.fn(() => Promise.resolve(2)),
          })),
        })),
      });
      vi.mocked(db.users.update).mockResolvedValue(1);

      const result = await deleteUser('user-1');

      expect(result.success).toBe(true);
      expect(db.users.update).toHaveBeenCalledWith('user-1', expect.objectContaining({
        deletedAt: expect.any(Date),
      }));
    });

    it('should prevent deleting last admin', async () => {
      const adminUser = {
        id: 'user-1',
        companyId: 'company-1',
        role: UserRole.ADMIN,
        deletedAt: undefined,
        versionVector: { 'device-1': 1 },
      };

      vi.mocked(db.users.get).mockResolvedValue(adminUser);
      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            count: vi.fn(() => Promise.resolve(1)),
          })),
        })),
      });

      const result = await deleteUser('user-1');

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('CONSTRAINT_VIOLATION');
      expect(getResultError(result).message).toContain('last admin');
    });

    it('should increment version vector on delete', async () => {
      const existingUser = {
        id: 'user-1',
        companyId: 'company-1',
        role: UserRole.VIEW_ONLY,
        deletedAt: undefined,
        versionVector: { 'device-1': 3 },
      };

      vi.mocked(db.users.get).mockResolvedValue(existingUser);
      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            count: vi.fn(() => Promise.resolve(2)),
          })),
        })),
      });
      vi.mocked(db.users.update).mockResolvedValue(1);

      await deleteUser('user-1');

      expect(db.users.update).toHaveBeenCalledWith('user-1', expect.objectContaining({
        versionVector: expect.objectContaining({
          'test-device-id': 1,
        }),
      }));
    });

    it('should return success for already deleted user', async () => {
      const deletedUser = {
        id: 'user-1',
        deletedAt: new Date(),
      };

      vi.mocked(db.users.get).mockResolvedValue(deletedUser);

      const result = await deleteUser('user-1');

      expect(result.success).toBe(true);
      expect(db.users.update).not.toHaveBeenCalled();
    });

    it('should return error for non-existent user', async () => {
      vi.mocked(db.users.get).mockResolvedValue(null);

      const result = await deleteUser('non-existent-id');

      expect(result.success).toBe(false);
      expect(getResultError(result).code).toBe('NOT_FOUND');
    });
  });

  describe('getCompanyUsers', () => {
    it('should get all active users for a company', async () => {
      const mockUsers = [
        {
          id: 'user-1',
          companyId: 'company-1',
          email: 'test1@example.com',
          name: 'User 1',
          role: UserRole.ADMIN,
          phase: BusinessPhase.ORGANIZE,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: undefined,
          versionVector: { 'device-1': 1 },
          lastModifiedBy: 'device-1',
          lastModifiedAt: new Date(),
          _encrypted: { email: true, name: true },
        },
        {
          id: 'user-2',
          companyId: 'company-1',
          email: 'test2@example.com',
          name: 'User 2',
          role: UserRole.VIEW_ONLY,
          phase: BusinessPhase.STABILIZE,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: undefined,
          versionVector: { 'device-1': 1 },
          lastModifiedBy: 'device-1',
          lastModifiedAt: new Date(),
          _encrypted: { email: true, name: true },
        },
      ];

      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            toArray: vi.fn(() => Promise.resolve(mockUsers)),
          })),
          toArray: vi.fn(() => Promise.resolve(mockUsers)),
        })),
      });

      const result = await getCompanyUsers('company-1');

      expect(result.success).toBe(true);
      expect(getResultData(result)).toHaveLength(2);
      expect(getResultData(result)[0].id).toBe('user-1');
      expect(getResultData(result)[1].id).toBe('user-2');
    });

    it('should decrypt user fields when encryption context provided', async () => {
      const mockUsers = [
        {
          id: 'user-1',
          companyId: 'company-1',
          email: 'encrypted-test@example.com',
          name: 'encrypted-Test User',
          role: UserRole.ADMIN,
          phase: BusinessPhase.ORGANIZE,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: undefined,
          versionVector: { 'device-1': 1 },
          lastModifiedBy: 'device-1',
          lastModifiedAt: new Date(),
          _encrypted: { email: true, name: true },
        },
      ];

      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            toArray: vi.fn(() => Promise.resolve(mockUsers)),
          })),
          toArray: vi.fn(() => Promise.resolve(mockUsers)),
        })),
      });

      const context: EncryptionContext = {
        companyId: 'company-1',
        userId: 'user-1',
        encryptionService: mockEncryptionService,
      };

      const result = await getCompanyUsers('company-1', false, context);

      expect(result.success).toBe(true);
      expect(getResultData(result)[0].email).toBe('test@example.com');
      expect(getResultData(result)[0].name).toBe('Test User');
    });

    it('should exclude deleted users by default', async () => {
      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn((filterFn: (user: MockUserEntity) => boolean) => {
            const users = [
              { id: 'user-1', deletedAt: undefined },
              { id: 'user-2', deletedAt: new Date() },
            ];
            const filtered = users.filter(filterFn);
            return {
              toArray: vi.fn(() => Promise.resolve(filtered)),
            };
          }),
        })),
      });

      const result = await getCompanyUsers('company-1', false);

      expect(result.success).toBe(true);
    });

    it('should include deleted users when requested', async () => {
      const mockUsers = [
        { id: 'user-1', deletedAt: undefined },
        { id: 'user-2', deletedAt: new Date() },
      ];

      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          toArray: vi.fn(() => Promise.resolve(mockUsers)),
        })),
      });

      const result = await getCompanyUsers('company-1', true);

      expect(result.success).toBe(true);
    });

    it('should return empty array when no users found', async () => {
      vi.mocked(db.users.where).mockReturnValue({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            toArray: vi.fn(() => Promise.resolve([])),
          })),
          toArray: vi.fn(() => Promise.resolve([])),
        })),
      });

      const result = await getCompanyUsers('company-1');

      expect(result.success).toBe(true);
      expect(getResultData(result)).toEqual([]);
    });
  });
});
