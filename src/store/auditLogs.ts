/**
 * Audit Logs Data Access Layer
 *
 * Provides operations for audit logging with:
 * - Immutable audit trail (no updates or deletes)
 * - Encryption/decryption integration points
 * - Query builders for audit history
 * - Automatic logging hooks
 */

import { nanoid } from 'nanoid'
import { db } from './database'
import type {
  AuditLog,
  AuditAction,
  AuditEntityType,
} from '../types/database.types'

/**
 * Database operation result types
 */
interface DatabaseResult<T> {
  success: boolean
  data?: T
  error?: DatabaseError
}

interface DatabaseError {
  code: string
  message: string
  details?: unknown
}

interface EncryptionContext {
  encryptionService?: {
    encrypt: (data: string) => Promise<string>
    decrypt: (data: string) => Promise<string>
  }
}

/**
 * Filter options for querying audit logs
 */
interface AuditLogFilter {
  company_id?: string
  user_id?: string
  entity_type?: AuditEntityType
  entity_id?: string
  action?: AuditAction
  from_date?: Date
  to_date?: Date
}

/**
 * Generate current device ID (stored in localStorage)
 */
function getDeviceId(): string {
  let deviceId = localStorage.getItem('deviceId')
  if (!deviceId) {
    deviceId = nanoid()
    localStorage.setItem('deviceId', deviceId)
  }
  return deviceId
}

/**
 * Create an audit log entry
 * Note: Audit logs are immutable - they cannot be updated or deleted
 */
export async function createAuditLog(
  log: Omit<AuditLog, 'id' | 'timestamp' | 'device_id' | 'created_at' | 'updated_at' | 'deleted_at'> & {
    device_id?: string
  },
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog>> {
  try {
    const device_id = log.device_id || getDeviceId()
    const now = Date.now()

    // Create audit log entity
    let entity: AuditLog = {
      id: nanoid(),
      company_id: log.company_id,
      timestamp: now,
      user_id: log.user_id,
      device_id,
      entity_type: log.entity_type,
      entity_id: log.entity_id,
      action: log.action,
      before_value: log.before_value,
      after_value: log.after_value,
      changed_fields: log.changed_fields,
      ip_address: log.ip_address,
      user_agent: log.user_agent,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    }

    // Apply encryption if service provided
    if (context?.encryptionService) {
      const { encryptionService } = context
      entity = {
        ...entity,
        before_value: entity.before_value
          ? await encryptionService.encrypt(entity.before_value)
          : null,
        after_value: entity.after_value
          ? await encryptionService.encrypt(entity.after_value)
          : null,
      }
    }

    // Store in database (immutable - add only, no put)
    await db.auditLogs.add(entity)

    return { success: true, data: entity }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}

/**
 * Get audit log by ID
 */
export async function getAuditLog(
  id: string,
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog>> {
  try {
    const entity = await db.auditLogs.get(id)

    if (!entity) {
      return {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Audit log not found: ${id}`,
        },
      }
    }

    // Decrypt if service provided
    let result = entity
    if (context?.encryptionService) {
      const { encryptionService } = context
      result = {
        ...entity,
        before_value: entity.before_value
          ? await encryptionService.decrypt(entity.before_value)
          : null,
        after_value: entity.after_value
          ? await encryptionService.decrypt(entity.after_value)
          : null,
      }
    }

    return { success: true, data: result }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}

/**
 * Query audit logs with filters
 */
export async function queryAuditLogs(
  filter: AuditLogFilter,
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog[]>> {
  try {
    let query = db.auditLogs.toCollection()

    // Apply filters
    if (filter.company_id) {
      query = db.auditLogs.where('company_id').equals(filter.company_id)
    }

    if (filter.entity_type && filter.company_id) {
      query = db.auditLogs
        .where('[company_id+entity_type]')
        .equals([filter.company_id, filter.entity_type])
    }

    if (filter.entity_id && filter.company_id) {
      query = db.auditLogs
        .where('[company_id+entity_id]')
        .equals([filter.company_id, filter.entity_id])
    }

    if (filter.user_id && filter.company_id) {
      query = db.auditLogs
        .where('[company_id+user_id]')
        .equals([filter.company_id, filter.user_id])
    }

    if (filter.from_date && filter.to_date && filter.company_id) {
      query = db.auditLogs
        .where('[company_id+timestamp]')
        .between(
          [filter.company_id, filter.from_date.getTime()],
          [filter.company_id, filter.to_date.getTime()]
        )
    }

    if (filter.action) {
      query = query.and((log) => log.action === filter.action)
    }

    // Order by timestamp descending (most recent first)
    const entities = await query.reverse().sortBy('timestamp')

    // Decrypt if service provided
    let results = entities
    if (context?.encryptionService) {
      const { encryptionService } = context
      results = await Promise.all(
        entities.map(async (entity) => ({
          ...entity,
          before_value: entity.before_value
            ? await encryptionService.decrypt(entity.before_value)
            : null,
          after_value: entity.after_value
            ? await encryptionService.decrypt(entity.after_value)
            : null,
        }))
      )
    }

    return { success: true, data: results }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}

/**
 * Get audit history for a specific entity
 */
export async function getEntityAuditHistory(
  entity_type: AuditEntityType,
  entity_id: string,
  company_id: string,
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog[]>> {
  return queryAuditLogs(
    { company_id, entity_type, entity_id },
    context
  )
}

/**
 * Get recent audit logs for a company
 */
export async function getRecentAuditLogs(
  company_id: string,
  limit: number = 50,
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog[]>> {
  try {
    const entities = await db.auditLogs
      .where('company_id')
      .equals(company_id)
      .reverse()
      .sortBy('timestamp')

    const limited = entities.slice(0, limit)

    // Decrypt if service provided
    let results = limited
    if (context?.encryptionService) {
      const { encryptionService } = context
      results = await Promise.all(
        limited.map(async (entity) => ({
          ...entity,
          before_value: entity.before_value
            ? await encryptionService.decrypt(entity.before_value)
            : null,
          after_value: entity.after_value
            ? await encryptionService.decrypt(entity.after_value)
            : null,
        }))
      )
    }

    return { success: true, data: results }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}

/**
 * Get audit logs for a specific user
 */
export async function getUserAuditLogs(
  company_id: string,
  user_id: string,
  from_date?: Date,
  to_date?: Date,
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog[]>> {
  return queryAuditLogs(
    { company_id, user_id, from_date, to_date },
    context
  )
}

/**
 * Get audit logs for a specific action type
 */
export async function getAuditLogsByAction(
  company_id: string,
  action: AuditAction,
  from_date?: Date,
  to_date?: Date,
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog[]>> {
  return queryAuditLogs(
    { company_id, action, from_date, to_date },
    context
  )
}

/**
 * Helper function to log entity creation
 */
export async function logCreate(
  company_id: string,
  user_id: string,
  entity_type: AuditEntityType,
  entity_id: string,
  after_value: Record<string, unknown>,
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog>> {
  return createAuditLog(
    {
      company_id,
      user_id,
      entity_type,
      entity_id,
      action: 'CREATE' as AuditAction,
      after_value: JSON.stringify(after_value),
      before_value: null,
      changed_fields: [],
      ip_address: null,
      user_agent: navigator.userAgent,
    },
    context
  )
}

/**
 * Helper function to log entity update
 */
export async function logUpdate(
  company_id: string,
  user_id: string,
  entity_type: AuditEntityType,
  entity_id: string,
  before_value: Record<string, unknown>,
  after_value: Record<string, unknown>,
  changed_fields: string[],
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog>> {
  return createAuditLog(
    {
      company_id,
      user_id,
      entity_type,
      entity_id,
      action: 'UPDATE' as AuditAction,
      before_value: JSON.stringify(before_value),
      after_value: JSON.stringify(after_value),
      changed_fields,
      ip_address: null,
      user_agent: navigator.userAgent,
    },
    context
  )
}

/**
 * Helper function to log entity deletion
 */
export async function logDelete(
  company_id: string,
  user_id: string,
  entity_type: AuditEntityType,
  entity_id: string,
  before_value: Record<string, unknown>,
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog>> {
  return createAuditLog(
    {
      company_id,
      user_id,
      entity_type,
      entity_id,
      action: 'DELETE' as AuditAction,
      before_value: JSON.stringify(before_value),
      after_value: null,
      changed_fields: [],
      ip_address: null,
      user_agent: navigator.userAgent,
    },
    context
  )
}

/**
 * Helper function to log transaction void
 */
export async function logVoid(
  company_id: string,
  user_id: string,
  entity_id: string,
  before_value: Record<string, unknown>,
  context?: EncryptionContext
): Promise<DatabaseResult<AuditLog>> {
  return createAuditLog(
    {
      company_id,
      user_id,
      entity_type: 'TRANSACTION' as AuditEntityType,
      entity_id,
      action: 'DELETE' as AuditAction, // Using DELETE for void since VOID is not in AuditAction enum
      before_value: JSON.stringify(before_value),
      after_value: null,
      changed_fields: [],
      ip_address: null,
      user_agent: navigator.userAgent,
    },
    context
  )
}

/**
 * Get audit statistics for a company
 */
export async function getAuditStats(
  company_id: string,
  from_date?: Date,
  to_date?: Date
): Promise<DatabaseResult<{
  total: number
  byAction: Record<AuditAction, number>
  byEntityType: Record<AuditEntityType, number>
  byUser: Record<string, number>
}>> {
  try {
    let query = db.auditLogs.where('company_id').equals(company_id)

    if (from_date && to_date) {
      query = query.and((log) => log.timestamp >= from_date.getTime() && log.timestamp <= to_date.getTime())
    }

    const logs = await query.toArray()

    const stats = {
      total: logs.length,
      byAction: {} as Record<AuditAction, number>,
      byEntityType: {} as Record<AuditEntityType, number>,
      byUser: {} as Record<string, number>,
    }

    for (const log of logs) {
      // Count by action
      stats.byAction[log.action] = (stats.byAction[log.action] || 0) + 1

      // Count by entity type
      stats.byEntityType[log.entity_type] = (stats.byEntityType[log.entity_type] || 0) + 1

      // Count by user
      stats.byUser[log.user_id] = (stats.byUser[log.user_id] || 0) + 1
    }

    return { success: true, data: stats }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        details: error,
      },
    }
  }
}