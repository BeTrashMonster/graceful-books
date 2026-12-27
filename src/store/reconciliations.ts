/**
 * Reconciliations Data Access Layer
 *
 * Provides CRUD operations for bank reconciliations with:
 * - Statement parsing and storage
 * - Transaction matching
 * - CRDT version vector management
 * - Encryption integration points
 */

import { db } from './database';
import {
  ReconciliationStatus,
  type Reconciliation,
} from '../types/database.types';
import type {
  DatabaseResult,
  DatabaseError,
} from './receipts';
import type {
  ParsedStatement,
  TransactionMatch,
} from '../types/reconciliation.types';
import { logger } from '../utils/logger';
import { ErrorCode } from '../utils/errors';
import { getDeviceId, generateId } from '../utils/device';
import { incrementVersionVector as incrementVV } from '../utils/versionVector';

/**
 * Create a new reconciliation
 */
export async function createReconciliation(data: {
  companyId: string;
  accountId: string;
  statement: ParsedStatement;
  isFirstReconciliation: boolean;
}): Promise<DatabaseResult<Reconciliation>> {
  try {
    const now = new Date();
    const deviceId = getDeviceId();

    // Calculate opening and closing balances
    const openingBalance = data.statement.openingBalance || 0;
    const closingBalance = data.statement.closingBalance || 0;

    const reconciliation: Reconciliation = {
      id: generateId(),
      company_id: data.companyId,
      account_id: data.accountId,
      statement_period_start: new Date(data.statement.statementPeriod.startDate).getTime(),
      statement_period_end: new Date(data.statement.statementPeriod.endDate).getTime(),
      opening_balance: String(openingBalance),
      closing_balance: String(closingBalance),
      status: ReconciliationStatus.DRAFT,
      statement_data: JSON.stringify(data.statement), // Should be encrypted
      matched_transactions: JSON.stringify([]), // Should be encrypted
      unmatched_statement_items: JSON.stringify(
        data.statement.transactions.map(t => t.id)
      ), // Should be encrypted
      unmatched_system_items: JSON.stringify([]), // Should be encrypted
      discrepancy: '0',
      is_first_reconciliation: data.isFirstReconciliation,
      completed_at: null,
      notes: null,
      created_at: now.getTime(),
      updated_at: now.getTime(),
      version_vector: { [deviceId]: 1 },
      deleted_at: null,
    };

    await db.reconciliations.add(reconciliation);

    logger.info('Created reconciliation', { id: reconciliation.id });

    return {
      success: true,
      data: reconciliation,
    };
  } catch (error) {
    logger.error('Error creating reconciliation:', error);

    return {
      success: false,
      error: {
        code: ErrorCode.UNKNOWN_ERROR,
        message: 'We had trouble starting this reconciliation. Please try again.',
        details: error,
      } as DatabaseError,
    };
  }
}

/**
 * Update reconciliation with matches
 */
export async function updateReconciliationMatches(
  id: string,
  matches: TransactionMatch[],
  unmatchedStatementIds: string[],
  unmatchedSystemIds: string[]
): Promise<DatabaseResult<Reconciliation>> {
  try {
    const reconciliation = await db.reconciliations.get(id);

    if (!reconciliation) {
      return {
        success: false,
        error: {
          code: ErrorCode.NOT_FOUND,
          message: 'Reconciliation not found',
        } as DatabaseError,
      };
    }

    const now = new Date();

    const updated: Reconciliation = {
      ...reconciliation,
      matched_transactions: JSON.stringify(matches), // Should be encrypted
      unmatched_statement_items: JSON.stringify(unmatchedStatementIds), // Should be encrypted
      unmatched_system_items: JSON.stringify(unmatchedSystemIds), // Should be encrypted
      updated_at: now.getTime(),
      version_vector: incrementVV(reconciliation.version_vector),
    };

    await db.reconciliations.put(updated);

    logger.info('Updated reconciliation matches', {
      id,
      matchedCount: matches.length,
    });

    return {
      success: true,
      data: updated,
    };
  } catch (error) {
    logger.error('Error updating reconciliation matches:', error);

    return {
      success: false,
      error: {
        code: ErrorCode.UNKNOWN_ERROR,
        message: 'We had trouble saving your matches. Please try again.',
        details: error,
      } as DatabaseError,
    };
  }
}

/**
 * Complete a reconciliation
 */
export async function completeReconciliation(
  id: string,
  discrepancy: number,
  notes?: string
): Promise<DatabaseResult<Reconciliation>> {
  try {
    const reconciliation = await db.reconciliations.get(id);

    if (!reconciliation) {
      return {
        success: false,
        error: {
          code: ErrorCode.NOT_FOUND,
          message: 'Reconciliation not found',
        } as DatabaseError,
      };
    }

    const now = new Date();

    const updated: Reconciliation = {
      ...reconciliation,
      status: ReconciliationStatus.COMPLETED,
      discrepancy: String(discrepancy),
      notes: notes ?? null,
      completed_at: now.getTime(),
      updated_at: now.getTime(),
      version_vector: incrementVV(reconciliation.version_vector),
    };

    await db.reconciliations.put(updated);

    logger.info('Completed reconciliation', { id, discrepancy });

    return {
      success: true,
      data: updated,
    };
  } catch (error) {
    logger.error('Error completing reconciliation:', error);

    return {
      success: false,
      error: {
        code: ErrorCode.UNKNOWN_ERROR,
        message: 'We had trouble completing this reconciliation. Please try again.',
        details: error,
      } as DatabaseError,
    };
  }
}

/**
 * Get reconciliation by ID
 */
export async function getReconciliation(
  id: string
): Promise<DatabaseResult<Reconciliation>> {
  try {
    const reconciliation = await db.reconciliations.get(id);

    if (!reconciliation || reconciliation.deleted_at) {
      return {
        success: false,
        error: {
          code: ErrorCode.NOT_FOUND,
          message: 'Reconciliation not found',
        } as DatabaseError,
      };
    }

    return {
      success: true,
      data: reconciliation,
    };
  } catch (error) {
    logger.error('Error getting reconciliation:', error);

    return {
      success: false,
      error: {
        code: ErrorCode.UNKNOWN_ERROR,
        message: 'We had trouble loading this reconciliation.',
        details: error,
      } as DatabaseError,
    };
  }
}

/**
 * Get all reconciliations for an account
 */
export async function getReconciliationsByAccount(
  companyId: string,
  accountId: string
): Promise<DatabaseResult<Reconciliation[]>> {
  try {
    const reconciliations = await db.reconciliations
      .where('[company_id+account_id]')
      .equals([companyId, accountId])
      .and(r => !r.deleted_at)
      .reverse()
      .sortBy('statement_period_end');

    return {
      success: true,
      data: reconciliations,
    };
  } catch (error) {
    logger.error('Error getting reconciliations by account:', error);

    return {
      success: false,
      error: {
        code: ErrorCode.UNKNOWN_ERROR,
        message: 'We had trouble loading reconciliations.',
        details: error,
      } as DatabaseError,
    };
  }
}

/**
 * Check if user has completed any reconciliations
 */
export async function hasCompletedReconciliation(
  companyId: string
): Promise<boolean> {
  try {
    const count = await db.reconciliations
      .where('[company_id+status]')
      .equals([companyId, 'COMPLETED'])
      .and(r => !r.deleted_at)
      .count();

    return count > 0;
  } catch (error) {
    logger.error('Error checking for completed reconciliations:', error);
    return false;
  }
}

/**
 * Soft delete reconciliation
 */
export async function deleteReconciliation(
  id: string
): Promise<DatabaseResult<void>> {
  try {
    const reconciliation = await db.reconciliations.get(id);

    if (!reconciliation) {
      return {
        success: false,
        error: {
          code: ErrorCode.NOT_FOUND,
          message: 'Reconciliation not found',
        } as DatabaseError,
      };
    }

    const now = new Date();

    const updated: Reconciliation = {
      ...reconciliation,
      deleted_at: now.getTime(),
      updated_at: now.getTime(),
      version_vector: incrementVV(reconciliation.version_vector),
    };

    await db.reconciliations.put(updated);

    logger.info('Deleted reconciliation', { id });

    return {
      success: true,
      data: undefined,
    };
  } catch (error) {
    logger.error('Error deleting reconciliation:', error);

    return {
      success: false,
      error: {
        code: ErrorCode.UNKNOWN_ERROR,
        message: 'We had trouble deleting this reconciliation.',
        details: error,
      } as DatabaseError,
    };
  }
}
