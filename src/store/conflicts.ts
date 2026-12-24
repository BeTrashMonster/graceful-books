/**
 * Conflict History and Notification Store
 *
 * Dexie store for tracking conflict history, notifications, and resolution audit trail.
 *
 * Requirements:
 * - ARCH-004: CRDT conflict resolution
 * - Group I, Item I1: Conflict history tracking and notifications
 */

import { db } from '../db/database';
import { nanoid } from 'nanoid';
import { logger } from '../utils/logger';
import type {
  DetectedConflict,
  ConflictResolution,
  ConflictHistoryEntry,
  ConflictNotification,
  CRDTEntity,
} from '../types/crdt.types';

// ============================================================================
// Conflict History Operations
// ============================================================================

/**
 * Save conflict to history
 */
export async function saveConflictHistory<T extends CRDTEntity>(
  conflict: DetectedConflict<T>,
  resolution: ConflictResolution<T> | null = null
): Promise<void> {
  const historyEntry: ConflictHistoryEntry = {
    id: nanoid(),
    conflict_id: conflict.id,
    entity_type: conflict.entity_type,
    entity_id: conflict.entity_id,
    conflict_type: conflict.conflict_type,
    severity: conflict.severity,
    detected_at: conflict.detected_at,
    resolved_at: resolution ? resolution.resolved_at : null,
    resolution,
    local_snapshot: JSON.stringify(conflict.local_version),
    remote_snapshot: JSON.stringify(conflict.remote_version),
    resolved_snapshot: resolution ? JSON.stringify(resolution.resolved_entity) : null,
    user_viewed: false,
    user_dismissed: false,
  };

  try {
    await db.table('conflict_history').add(historyEntry);

    logger.info('Conflict history saved', {
      conflict_id: conflict.id,
      entity_type: conflict.entity_type,
      entity_id: conflict.entity_id,
    });
  } catch (error) {
    logger.error('Failed to save conflict history', {
      conflict_id: conflict.id,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/**
 * Update conflict resolution in history
 */
export async function updateConflictResolution<T extends CRDTEntity>(
  conflictId: string,
  resolution: ConflictResolution<T>
): Promise<void> {
  try {
    await db.table('conflict_history').where('conflict_id').equals(conflictId).modify({
      resolved_at: resolution.resolved_at,
      resolution,
      resolved_snapshot: JSON.stringify(resolution.resolved_entity),
    });

    logger.info('Conflict resolution updated in history', {
      conflict_id: conflictId,
    });
  } catch (error) {
    logger.error('Failed to update conflict resolution', {
      conflict_id: conflictId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/**
 * Get conflict history for entity
 */
export async function getConflictHistoryForEntity(
  entityType: string,
  entityId: string
): Promise<ConflictHistoryEntry[]> {
  return db
    .table('conflict_history')
    .where('[entity_type+entity_id]')
    .equals([entityType, entityId])
    .reverse()
    .sortBy('detected_at');
}

/**
 * Get all unresolved conflicts
 */
export async function getUnresolvedConflicts(): Promise<ConflictHistoryEntry[]> {
  return db
    .table('conflict_history')
    .filter(entry => entry.resolved_at === null)
    .reverse()
    .sortBy('detected_at');
}

/**
 * Get conflict history by ID
 */
export async function getConflictHistoryById(
  conflictId: string
): Promise<ConflictHistoryEntry | undefined> {
  return db.table('conflict_history').where('conflict_id').equals(conflictId).first();
}

/**
 * Mark conflict as viewed by user
 */
export async function markConflictViewed(conflictId: string): Promise<void> {
  await db.table('conflict_history').where('conflict_id').equals(conflictId).modify({
    user_viewed: true,
  });
}

/**
 * Mark conflict as dismissed by user
 */
export async function markConflictDismissed(conflictId: string): Promise<void> {
  await db.table('conflict_history').where('conflict_id').equals(conflictId).modify({
    user_dismissed: true,
  });
}

/**
 * Delete old conflict history (cleanup)
 */
export async function deleteOldConflictHistory(
  retentionDays: number = 90
): Promise<number> {
  const cutoffTime = Date.now() - retentionDays * 24 * 60 * 60 * 1000;

  const deleted = await db
    .table('conflict_history')
    .where('detected_at')
    .below(cutoffTime)
    .delete();

  logger.info('Old conflict history deleted', {
    deleted,
    retentionDays,
  });

  return deleted;
}

// ============================================================================
// Conflict Notifications
// ============================================================================

/**
 * Create conflict notification
 */
export async function createConflictNotification<T extends CRDTEntity>(
  conflict: DetectedConflict<T>
): Promise<ConflictNotification> {
  // Generate user-friendly entity description
  const entity_description = generateEntityDescription(conflict);

  // Generate Steadiness-style message
  const message = generateConflictMessage(conflict, entity_description);

  const notification: ConflictNotification = {
    id: nanoid(),
    conflict_id: conflict.id,
    entity_type: conflict.entity_type,
    entity_id: conflict.entity_id,
    entity_description,
    severity: conflict.severity,
    message,
    detected_at: conflict.detected_at,
    read: false,
    dismissed: false,
    requires_action: conflict.severity === ('critical' as const),
  };

  try {
    await db.table('conflict_notifications').add(notification);

    logger.info('Conflict notification created', {
      notification_id: notification.id,
      conflict_id: conflict.id,
      severity: conflict.severity,
    });

    return notification;
  } catch (error) {
    logger.error('Failed to create conflict notification', {
      conflict_id: conflict.id,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/**
 * Generate entity description for notification
 */
function generateEntityDescription<T extends CRDTEntity>(
  conflict: DetectedConflict<T>
): string {
  const { entity_type, local_version } = conflict;

  // Extract meaningful identifiers based on entity type
  switch (entity_type) {
    case 'Transaction': {
      const txn = local_version as Record<string, unknown>;
      return `Transaction ${txn.transaction_number || txn.id}`;
    }

    case 'Account': {
      const account = local_version as Record<string, unknown>;
      return `Account: ${account.name || account.id}`;
    }

    case 'Contact': {
      const contact = local_version as Record<string, unknown>;
      return `Contact: ${contact.name || contact.id}`;
    }

    case 'Product': {
      const product = local_version as Record<string, unknown>;
      return `Product: ${product.name || product.id}`;
    }

    case 'Invoice': {
      const invoice = local_version as Record<string, unknown>;
      return `Invoice ${invoice.invoice_number || invoice.id}`;
    }

    default:
      return `${entity_type} ${conflict.entity_id.substring(0, 8)}`;
  }
}

/**
 * Generate Steadiness-style conflict message
 */
function generateConflictMessage<T extends CRDTEntity>(
  conflict: DetectedConflict<T>,
  entity_description: string
): string {
  const { severity, conflict_type } = conflict;

  // Base message using Steadiness communication style
  let message = `Heads up: ${entity_description} was updated in two places at once. `;

  if (severity === ('critical' as const)) {
    message += "We'd like your help choosing which version to keep.";
  } else if (severity === ('high' as const)) {
    message += "We've combined the changes, but you might want to review them.";
  } else {
    message += "We've automatically merged the changes for you.";
  }

  // Add context based on conflict type
  if (conflict_type === ('delete_update' as const)) {
    message += ' One version was deleted while the other was updated.';
  }

  return message;
}

/**
 * Get unread conflict notifications
 */
export async function getUnreadConflictNotifications(): Promise<ConflictNotification[]> {
  return db
    .table('conflict_notifications')
    .where('read')
    .equals(0) // Dexie boolean index
    .and(n => !n.dismissed)
    .reverse()
    .sortBy('detected_at');
}

/**
 * Get all conflict notifications
 */
export async function getAllConflictNotifications(
  limit: number = 50
): Promise<ConflictNotification[]> {
  return db
    .table('conflict_notifications')
    .orderBy('detected_at')
    .reverse()
    .limit(limit)
    .toArray();
}

/**
 * Mark notification as read
 */
export async function markNotificationRead(notificationId: string): Promise<void> {
  await db
    .table('conflict_notifications')
    .where('id')
    .equals(notificationId)
    .modify({
      read: true,
    });
}

/**
 * Dismiss notification
 */
export async function dismissNotification(notificationId: string): Promise<void> {
  await db
    .table('conflict_notifications')
    .where('id')
    .equals(notificationId)
    .modify({
      dismissed: true,
    });
}

/**
 * Delete old notifications (cleanup)
 */
export async function deleteOldNotifications(retentionDays: number = 30): Promise<number> {
  const cutoffTime = Date.now() - retentionDays * 24 * 60 * 60 * 1000;

  const deleted = await db
    .table('conflict_notifications')
    .where('detected_at')
    .below(cutoffTime)
    .and(n => n.read && n.dismissed)
    .delete();

  logger.info('Old notifications deleted', {
    deleted,
    retentionDays,
  });

  return deleted;
}

// ============================================================================
// Statistics & Reporting
// ============================================================================

/**
 * Get conflict statistics
 */
export async function getConflictStatistics(
  startDate?: number,
  endDate?: number
): Promise<{
  total: number;
  resolved: number;
  unresolved: number;
  byType: Record<string, number>;
  bySeverity: Record<string, number>;
  avgResolutionTimeMs: number;
}> {
  let conflicts = await db.table('conflict_history').toArray();

  // Filter by date range if provided
  if (startDate) {
    conflicts = conflicts.filter(c => c.detected_at >= startDate);
  }

  if (endDate) {
    conflicts = conflicts.filter(c => c.detected_at <= endDate);
  }

  const total = conflicts.length;
  const resolved = conflicts.filter(c => c.resolved_at !== null).length;
  const unresolved = total - resolved;

  const byType: Record<string, number> = {};
  const bySeverity: Record<string, number> = {};

  for (const conflict of conflicts) {
    byType[conflict.conflict_type] = (byType[conflict.conflict_type] || 0) + 1;
    bySeverity[conflict.severity] = (bySeverity[conflict.severity] || 0) + 1;
  }

  const resolutionTimes = conflicts
    .filter(c => c.resolved_at !== null)
    .map(c => c.resolved_at! - c.detected_at);

  const avgResolutionTimeMs =
    resolutionTimes.length > 0
      ? resolutionTimes.reduce((sum, time) => sum + time, 0) / resolutionTimes.length
      : 0;

  return {
    total,
    resolved,
    unresolved,
    byType,
    bySeverity,
    avgResolutionTimeMs,
  };
}
