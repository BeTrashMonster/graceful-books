/**
 * Type Guards for Database Entities
 *
 * Runtime validation functions to ensure objects match expected type shapes.
 * Used for validating API responses, IndexedDB data, and backup/restore data.
 *
 * @module types/typeGuards
 */

import {
  AccountType,
  TransactionStatus,
  ContactType,
  ReconciliationStatus,
  CharityStatus,
  CharityCategory,
} from './database.types';
import type {
  Account,
  Transaction,
  Contact,
  Company,
  User,
  Receipt,
  Reconciliation,
  AuditLog,
  Charity,
  BaseEntity,
  VersionVector,
} from './database.types';

// =============================================================================
// HELPER GUARDS
// =============================================================================

/**
 * Check if a value is a non-null object
 */
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Check if a value is a string
 */
export function isString(value: unknown): value is string {
  return typeof value === 'string';
}

/**
 * Check if a value is a number
 */
export function isNumber(value: unknown): value is number {
  return typeof value === 'number' && !isNaN(value);
}

/**
 * Check if a value is a boolean
 */
export function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

/**
 * Check if a value is null
 */
export function isNull(value: unknown): value is null {
  return value === null;
}

/**
 * Check if a value is a string or null
 */
export function isStringOrNull(value: unknown): value is string | null {
  return isString(value) || isNull(value);
}

/**
 * Check if a value is a number or null
 */
export function isNumberOrNull(value: unknown): value is number | null {
  return isNumber(value) || isNull(value);
}

/**
 * Check if a value is a valid VersionVector
 */
export function isVersionVector(value: unknown): value is VersionVector {
  if (!isObject(value)) return false;
  return Object.entries(value).every(
    ([key, val]) => isString(key) && isNumber(val)
  );
}

// =============================================================================
// ENUM GUARDS
// =============================================================================

/**
 * Check if a value is a valid AccountType
 */
export function isAccountType(value: unknown): value is AccountType {
  return Object.values(AccountType).includes(value as AccountType);
}

/**
 * Check if a value is a valid TransactionStatus
 */
export function isTransactionStatus(value: unknown): value is TransactionStatus {
  return Object.values(TransactionStatus).includes(value as TransactionStatus);
}

/**
 * Check if a value is a valid ContactType
 */
export function isContactType(value: unknown): value is ContactType {
  return Object.values(ContactType).includes(value as ContactType);
}

/**
 * Check if a value is a valid ReconciliationStatus
 */
export function isReconciliationStatus(value: unknown): value is ReconciliationStatus {
  return Object.values(ReconciliationStatus).includes(value as ReconciliationStatus);
}

/**
 * Check if a value is a valid CharityStatus
 */
export function isCharityStatus(value: unknown): value is CharityStatus {
  return Object.values(CharityStatus).includes(value as CharityStatus);
}

/**
 * Check if a value is a valid CharityCategory
 */
export function isCharityCategory(value: unknown): value is CharityCategory {
  return Object.values(CharityCategory).includes(value as CharityCategory);
}

// =============================================================================
// ENTITY GUARDS
// =============================================================================

/**
 * Check if a value has valid BaseEntity fields
 */
export function hasBaseEntityFields(value: unknown): value is BaseEntity {
  if (!isObject(value)) return false;
  return (
    isString(value.id) &&
    isNumber(value.created_at) &&
    isNumber(value.updated_at) &&
    isNumberOrNull(value.deleted_at)
  );
}

/**
 * Type guard for Account entity
 */
export function isAccount(value: unknown): value is Account {
  if (!isObject(value)) return false;
  if (!hasBaseEntityFields(value)) return false;

  return (
    isString(value.company_id) &&
    isString(value.name) &&
    isStringOrNull(value.account_number) &&
    isAccountType(value.type) &&
    isStringOrNull(value.parent_id) &&
    isString(value.balance) &&
    isStringOrNull(value.description) &&
    isBoolean(value.active) &&
    isVersionVector(value.version_vector)
  );
}

/**
 * Type guard for Transaction entity
 */
export function isTransaction(value: unknown): value is Transaction {
  if (!isObject(value)) return false;
  if (!hasBaseEntityFields(value)) return false;

  return (
    isString(value.company_id) &&
    isNumber(value.date) &&
    isTransactionStatus(value.status) &&
    isStringOrNull(value.reference) &&
    isStringOrNull(value.memo) &&
    Array.isArray(value.lines) &&
    isVersionVector(value.version_vector)
  );
}

/**
 * Type guard for Contact entity
 */
export function isContact(value: unknown): value is Contact {
  if (!isObject(value)) return false;
  if (!hasBaseEntityFields(value)) return false;

  return (
    isString(value.company_id) &&
    isString(value.name) &&
    isContactType(value.type) &&
    isStringOrNull(value.email) &&
    isStringOrNull(value.phone) &&
    isStringOrNull(value.address) &&
    isBoolean(value.active) &&
    isVersionVector(value.version_vector)
  );
}

/**
 * Type guard for Company entity
 */
export function isCompany(value: unknown): value is Company {
  if (!isObject(value)) return false;
  if (!hasBaseEntityFields(value)) return false;

  return (
    isString(value.name) &&
    isStringOrNull(value.legal_name) &&
    isStringOrNull(value.tax_id) &&
    isStringOrNull(value.address) &&
    isStringOrNull(value.phone) &&
    isStringOrNull(value.email) &&
    isStringOrNull(value.website) &&
    isStringOrNull(value.fiscal_year_end)
  );
}

/**
 * Type guard for User entity
 */
export function isUser(value: unknown): value is User {
  if (!isObject(value)) return false;
  if (!hasBaseEntityFields(value)) return false;

  return (
    isString(value.email) &&
    isStringOrNull(value.name) &&
    isStringOrNull(value.avatar)
  );
}

/**
 * Type guard for Receipt entity
 */
export function isReceipt(value: unknown): value is Receipt {
  if (!isObject(value)) return false;
  if (!hasBaseEntityFields(value)) return false;

  return (
    isString(value.company_id) &&
    isStringOrNull(value.transaction_id) &&
    isStringOrNull(value.image_data) &&
    isStringOrNull(value.thumbnail_data) &&
    isStringOrNull(value.file_name) &&
    isStringOrNull(value.file_type) &&
    (isNumber(value.file_size) || isNull(value.file_size)) &&
    isNumber(value.upload_date) &&
    isVersionVector(value.version_vector)
  );
}

/**
 * Type guard for Reconciliation entity
 */
export function isReconciliation(value: unknown): value is Reconciliation {
  if (!isObject(value)) return false;
  if (!hasBaseEntityFields(value)) return false;

  return (
    isString(value.company_id) &&
    isString(value.account_id) &&
    isNumber(value.statement_period_start) &&
    isNumber(value.statement_period_end) &&
    isString(value.opening_balance) &&
    isString(value.closing_balance) &&
    isReconciliationStatus(value.status) &&
    isString(value.discrepancy) &&
    isBoolean(value.is_first_reconciliation) &&
    isVersionVector(value.version_vector)
  );
}

/**
 * Type guard for AuditLog entity
 */
export function isAuditLog(value: unknown): value is AuditLog {
  if (!isObject(value)) return false;

  return (
    isString(value.id) &&
    isString(value.company_id) &&
    isString(value.user_id) &&
    isString(value.action) &&
    isString(value.entity_type) &&
    isString(value.entity_id) &&
    isNumber(value.timestamp)
  );
}

/**
 * Type guard for Charity entity
 */
export function isCharity(value: unknown): value is Charity {
  if (!isObject(value)) return false;

  return (
    isString(value.id) &&
    isString(value.name) &&
    isString(value.ein) &&
    isStringOrNull(value.description) &&
    isCharityCategory(value.category) &&
    isString(value.website) &&
    isStringOrNull(value.logo) &&
    isCharityStatus(value.status) &&
    isNumber(value.created_at) &&
    isNumber(value.updated_at) &&
    isBoolean(value.active)
  );
}

// =============================================================================
// VALIDATION HELPERS
// =============================================================================

/**
 * Validate an entity and return validation errors
 */
export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validate an Account and return detailed errors
 */
export function validateAccount(value: unknown): ValidationResult {
  const errors: string[] = [];

  if (!isObject(value)) {
    return { valid: false, errors: ['Value is not an object'] };
  }

  if (!isString(value.id)) errors.push('id must be a string');
  if (!isString(value.company_id)) errors.push('company_id must be a string');
  if (!isString(value.name)) errors.push('name must be a string');
  if (!isAccountType(value.type)) errors.push('type must be a valid AccountType');
  if (!isString(value.balance)) errors.push('balance must be a string');
  if (!isBoolean(value.active)) errors.push('active must be a boolean');
  if (!isNumber(value.created_at)) errors.push('created_at must be a number');
  if (!isNumber(value.updated_at)) errors.push('updated_at must be a number');
  if (!isVersionVector(value.version_vector)) errors.push('version_vector must be a valid VersionVector');

  return { valid: errors.length === 0, errors };
}

/**
 * Validate a Transaction and return detailed errors
 */
export function validateTransaction(value: unknown): ValidationResult {
  const errors: string[] = [];

  if (!isObject(value)) {
    return { valid: false, errors: ['Value is not an object'] };
  }

  if (!isString(value.id)) errors.push('id must be a string');
  if (!isString(value.company_id)) errors.push('company_id must be a string');
  if (!isNumber(value.date)) errors.push('date must be a number');
  if (!isTransactionStatus(value.status)) errors.push('status must be a valid TransactionStatus');
  if (!Array.isArray(value.lines)) errors.push('lines must be an array');
  if (!isNumber(value.created_at)) errors.push('created_at must be a number');
  if (!isNumber(value.updated_at)) errors.push('updated_at must be a number');
  if (!isVersionVector(value.version_vector)) errors.push('version_vector must be a valid VersionVector');

  return { valid: errors.length === 0, errors };
}

/**
 * Validate a Contact and return detailed errors
 */
export function validateContact(value: unknown): ValidationResult {
  const errors: string[] = [];

  if (!isObject(value)) {
    return { valid: false, errors: ['Value is not an object'] };
  }

  if (!isString(value.id)) errors.push('id must be a string');
  if (!isString(value.company_id)) errors.push('company_id must be a string');
  if (!isString(value.name)) errors.push('name must be a string');
  if (!isContactType(value.type)) errors.push('type must be a valid ContactType');
  if (!isBoolean(value.active)) errors.push('active must be a boolean');
  if (!isNumber(value.created_at)) errors.push('created_at must be a number');
  if (!isNumber(value.updated_at)) errors.push('updated_at must be a number');
  if (!isVersionVector(value.version_vector)) errors.push('version_vector must be a valid VersionVector');

  return { valid: errors.length === 0, errors };
}
