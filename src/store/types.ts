/**
 * Common Store Types
 *
 * Shared type definitions for data access layer operations.
 * These types are used across multiple store modules.
 */

// Re-export VersionVector from canonical source
export type { VersionVector } from '../types/database.types';

/**
 * Database error with code and message
 */
export interface DatabaseError {
  code: string;
  message: string;
  details?: unknown;
}

/**
 * Generic database operation result with discriminated union for proper type narrowing
 */
export type DatabaseResult<T> =
  | { success: true; data: T; error?: never }
  | { success: false; data?: never; error: DatabaseError };

/**
 * Encryption context for encrypting/decrypting data
 */
export interface EncryptionContext {
  encryptionService?: {
    encrypt: (data: string) => Promise<string>;
    decrypt: (data: string) => Promise<string>;
  };
}

/**
 * Batch operation result
 */
export interface BatchResult<T> {
  successful: T[];
  failed: Array<{ item: T; error: DatabaseError }>;
}

/**
 * Product filter for queries
 */
export interface ProductFilter {
  company_id?: string;
  type?: string;
  active?: boolean;
  searchTerm?: string;
  includeDeleted?: boolean;
}
