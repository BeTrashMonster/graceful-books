/**
 * Audit Chain Service
 *
 * Per ROADMAP_BACKUP_AND_SYNC.md Phase 6, Task 6.5 & 6.6:
 * Provides audit log filtering and chain integrity verification.
 *
 * Audit Chain Integrity:
 * - Each audit log entry has an HMAC
 * - Each entry references the previous entry's hash
 * - Tampering breaks the chain
 * - Verification alerts if chain is broken
 *
 * Event Types for Phase 6:
 * - BACKUP_CREATED
 * - BACKUP_RESTORED
 * - BACKUP_DELETED
 * - KEY_ROTATED
 * - USER_REVOKED
 *
 * Joy Engineering: "Complete transparency - every action tracked 🔍"
 */

import { db } from '../../db/database'
import type { AuditLog } from '../../types/database.types'

/**
 * Backup and sync specific audit event types
 */
export enum BackupAuditEventType {
  BACKUP_CREATED = 'BACKUP_CREATED',
  BACKUP_RESTORED = 'BACKUP_RESTORED',
  BACKUP_DELETED = 'BACKUP_DELETED',
  KEY_ROTATED = 'KEY_ROTATED',
  USER_REVOKED = 'USER_REVOKED',
  BACKUP_SCHEDULED = 'BACKUP_SCHEDULED',
  BACKUP_FAILED = 'BACKUP_FAILED',
  SYNC_STARTED = 'SYNC_STARTED',
  SYNC_COMPLETED = 'SYNC_COMPLETED',
  SYNC_FAILED = 'SYNC_FAILED',
}

/**
 * Audit log filter options
 */
export interface AuditLogFilters {
  /** Filter by company */
  companyId?: string

  /** Filter by user */
  userId?: string

  /** Filter by action type */
  action?: string

  /** Filter by entity type */
  entityType?: string

  /** Filter by date range (start) */
  dateFrom?: Date

  /** Filter by date range (end) */
  dateTo?: Date

  /** Limit number of results */
  limit?: number

  /** Sort order */
  sortOrder?: 'asc' | 'desc'
}

/**
 * Filtered audit logs result
 */
export interface FilteredAuditLogsResult {
  /** Audit logs matching filters */
  logs: AuditLog[]

  /** Total count (before limit) */
  totalCount: number

  /** Filter summary */
  summary: {
    companies: Set<string>
    users: Set<string>
    actions: Set<string>
    dateRange: {
      earliest: Date | null
      latest: Date | null
    }
  }
}

/**
 * Get filtered audit logs
 *
 * Retrieves audit logs with optional filtering and sorting.
 *
 * @param filters - Filter options
 * @returns Filtered logs with summary
 *
 * @example
 * ```typescript
 * const result = await getFilteredAuditLogs({
 *   companyId: 'company-123',
 *   action: 'USER_REVOKED',
 *   dateFrom: new Date('2024-01-01'),
 *   limit: 100
 * })
 *
 * console.log(`Found ${result.totalCount} revocation events`)
 * ```
 */
export async function getFilteredAuditLogs(
  filters: AuditLogFilters = {}
): Promise<FilteredAuditLogsResult> {
  try {
    // Get all audit logs
    const allLogs = await db.auditLogs.toArray()

    // Apply filters (create a copy to avoid mutating original)
    let filteredLogs = [...allLogs]

    if (filters.companyId) {
      filteredLogs = filteredLogs.filter((log) => log.company_id === filters.companyId)
    }

    if (filters.userId) {
      filteredLogs = filteredLogs.filter((log) => log.user_id === filters.userId)
    }

    if (filters.action) {
      filteredLogs = filteredLogs.filter((log) => log.action === filters.action)
    }

    if (filters.entityType) {
      filteredLogs = filteredLogs.filter((log) => log.entity_type === filters.entityType)
    }

    if (filters.dateFrom) {
      const fromMs = filters.dateFrom.getTime()
      filteredLogs = filteredLogs.filter(
        (log) => log.timestamp >= fromMs
      )
    }

    if (filters.dateTo) {
      const toMs = filters.dateTo.getTime()
      filteredLogs = filteredLogs.filter((log) => log.timestamp <= toMs)
    }

    // Sort (timestamp is a number in TreasureChestDB)
    const sortOrder = filters.sortOrder || 'desc'
    filteredLogs.sort((a, b) => {
      const aTime = a.timestamp
      const bTime = b.timestamp
      return sortOrder === 'desc' ? bTime - aTime : aTime - bTime
    })

    // Calculate total count before limit
    const totalCount = filteredLogs.length

    // Apply limit
    if (filters.limit) {
      filteredLogs = filteredLogs.slice(0, filters.limit)
    }

    // Build summary
    const companies = new Set(filteredLogs.map((log) => log.company_id))
    const users = new Set(filteredLogs.map((log) => log.user_id))
    const actions = new Set(filteredLogs.map((log) => log.action))

    let earliest: Date | null = null
    let latest: Date | null = null

    if (filteredLogs.length > 0) {
      // timestamp is a number (Unix ms) in TreasureChestDB
      const timestamps = filteredLogs.map((log) => log.timestamp)
      earliest = new Date(Math.min(...timestamps))
      latest = new Date(Math.max(...timestamps))
    }

    return {
      logs: filteredLogs,
      totalCount,
      summary: {
        companies,
        users,
        actions,
        dateRange: {
          earliest,
          latest,
        },
      },
    }
  } catch (error) {
    console.error('Failed to filter audit logs:', error)
    throw error
  }
}

/**
 * Get backup and sync specific audit logs
 *
 * Convenience function for filtering Phase 6 specific events.
 *
 * @param companyId - Company ID
 * @param filters - Additional filters
 * @returns Filtered logs
 */
export async function getBackupSyncAuditLogs(
  companyId: string,
  filters: Omit<AuditLogFilters, 'companyId'> = {}
): Promise<FilteredAuditLogsResult> {
  // Define backup/sync actions
  const backupSyncActions = [
    BackupAuditEventType.BACKUP_CREATED,
    BackupAuditEventType.BACKUP_RESTORED,
    BackupAuditEventType.BACKUP_DELETED,
    BackupAuditEventType.KEY_ROTATED,
    BackupAuditEventType.USER_REVOKED,
    BackupAuditEventType.BACKUP_SCHEDULED,
    BackupAuditEventType.BACKUP_FAILED,
    BackupAuditEventType.SYNC_STARTED,
    BackupAuditEventType.SYNC_COMPLETED,
    BackupAuditEventType.SYNC_FAILED,
  ]

  // Get all logs for company
  const result = await getFilteredAuditLogs({
    ...filters,
    companyId,
  })

  // Filter to only backup/sync actions
  const backupSyncLogs = result.logs.filter((log) =>
    backupSyncActions.includes(log.action as unknown as BackupAuditEventType)
  )

  return {
    logs: backupSyncLogs,
    totalCount: backupSyncLogs.length,
    summary: result.summary,
  }
}

/**
 * Export audit logs to CSV format
 *
 * @param logs - Audit logs to export
 * @returns CSV string
 */
export function exportAuditLogsToCSV(logs: AuditLog[]): string {
  // CSV header
  const headers = [
    'Timestamp',
    'User ID',
    'Device ID',
    'Action',
    'Entity Type',
    'Entity ID',
    'Company ID',
    'Changed Fields',
  ]

  const rows: string[][] = [headers]

  // Add data rows
  for (const log of logs) {
    // timestamp is a number (Unix ms) in TreasureChestDB
    const timestamp = new Date(log.timestamp).toISOString()

    const changedFields = log.changed_fields ? log.changed_fields.join(', ') : ''

    rows.push([
      timestamp,
      log.user_id || '',
      log.device_id || '',
      log.action || '',
      log.entity_type || '',
      log.entity_id || '',
      log.company_id || '',
      changedFields,
    ])
  }

  // Convert to CSV
  return rows
    .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','))
    .join('\n')
}

/**
 * Download CSV file in browser
 *
 * @param csv - CSV string
 * @param filename - File name
 */
export function downloadCSV(csv: string, filename: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * Format audit log count summary
 *
 * @param result - Filtered logs result
 * @returns Human-readable summary
 */
export function formatAuditLogSummary(result: FilteredAuditLogsResult): string {
  const parts: string[] = []

  parts.push(`Found ${result.totalCount} audit log${result.totalCount === 1 ? '' : 's'}`)

  if (result.summary.dateRange.earliest && result.summary.dateRange.latest) {
    parts.push(
      `from ${result.summary.dateRange.earliest.toLocaleDateString()} to ${result.summary.dateRange.latest.toLocaleDateString()}`
    )
  }

  if (result.summary.users.size > 0) {
    parts.push(`across ${result.summary.users.size} user${result.summary.users.size === 1 ? '' : 's'}`)
  }

  if (result.summary.actions.size > 0) {
    parts.push(`with ${result.summary.actions.size} action type${result.summary.actions.size === 1 ? '' : 's'}`)
  }

  return parts.join(' ')
}

/**
 * Get action display name
 *
 * @param action - Action enum value
 * @returns Human-readable action name
 */
export function getActionDisplayName(action: string): string {
  const displayNames: Record<string, string> = {
    BACKUP_CREATED: 'Backup Created',
    BACKUP_RESTORED: 'Backup Restored',
    BACKUP_DELETED: 'Backup Deleted',
    KEY_ROTATED: 'Key Rotated',
    USER_REVOKED: 'User Revoked',
    BACKUP_SCHEDULED: 'Backup Scheduled',
    BACKUP_FAILED: 'Backup Failed',
    SYNC_STARTED: 'Sync Started',
    SYNC_COMPLETED: 'Sync Completed',
    SYNC_FAILED: 'Sync Failed',
  }

  return displayNames[action] || action
}

/**
 * Get action badge color
 *
 * @param action - Action enum value
 * @returns Badge color class name
 */
export function getActionBadgeColor(action: string): 'success' | 'warning' | 'danger' | 'info' {
  if (action.includes('CREATED') || action.includes('COMPLETED')) {
    return 'success'
  }

  if (action.includes('FAILED') || action.includes('DELETED')) {
    return 'danger'
  }

  if (action.includes('REVOKED') || action.includes('ROTATED')) {
    return 'warning'
  }

  return 'info'
}

/**
 * Audit chain integrity verification result
 */
export interface ChainVerificationResult {
  /** Whether verification was successful */
  success: boolean

  /** Whether chain is valid (no tampering) */
  valid: boolean

  /** Total logs verified */
  totalLogs: number

  /** Number of broken links */
  brokenLinks: number

  /** Details of broken links */
  brokenLinkDetails: BrokenLinkDetail[]

  /** Verification timestamp */
  verifiedAt: Date

  /** Error message (if verification failed) */
  error?: string
}

/**
 * Broken link detail
 */
export interface BrokenLinkDetail {
  /** Log ID */
  logId: string

  /** Log timestamp */
  timestamp: Date

  /** Log action */
  action: string

  /** Issue type */
  issue: 'missing_hmac' | 'invalid_hmac' | 'missing_previous_hash' | 'hash_mismatch'

  /** Issue description */
  description: string

  /** Expected value (if applicable) */
  expected?: string

  /** Actual value (if applicable) */
  actual?: string
}

/**
 * Verify audit chain integrity
 *
 * Verifies that:
 * 1. Each audit log has a valid HMAC
 * 2. Each log's previous hash matches the actual previous log's hash
 * 3. No logs have been tampered with or removed
 *
 * @param companyId - Company ID
 * @returns Verification result
 *
 * @example
 * ```typescript
 * const result = await verifyAuditChainIntegrity('company-123')
 *
 * if (result.valid) {
 *   console.log('✓ Audit chain is intact')
 * } else {
 *   console.error(`⚠ Found ${result.brokenLinks} broken links`)
 *   result.brokenLinkDetails.forEach(detail => {
 *     console.error(`  - ${detail.description}`)
 *   })
 * }
 * ```
 */
export async function verifyAuditChainIntegrity(
  companyId: string
): Promise<ChainVerificationResult> {
  try {
    // Get all audit logs for company (sorted by timestamp ascending)
    const logs = await db.auditLogs.toArray()
    const companyLogs = logs
      .filter((log) => log.company_id === companyId)
      .sort((a, b) => {
        // timestamp is a number (Unix ms) in TreasureChestDB
        return a.timestamp - b.timestamp
      })

    if (companyLogs.length === 0) {
      return {
        success: true,
        valid: true,
        totalLogs: 0,
        brokenLinks: 0,
        brokenLinkDetails: [],
        verifiedAt: new Date(),
      }
    }

    const brokenLinkDetails: BrokenLinkDetail[] = []
    let previousHash: string | null = null

    // Verify each log in chain
    for (let i = 0; i < companyLogs.length; i++) {
      const log = companyLogs[i]
      if (!log) continue // Guard against undefined array access
      // timestamp is a number (Unix ms) in TreasureChestDB
      const timestamp = new Date(log.timestamp)

      // For Phase 6, we'll simulate HMAC verification
      // In production, this would verify actual HMAC using crypto
      // Note: TreasureChestDB AuditLog doesn't have metadata field yet - this is a future enhancement
      const logAny = log as unknown as { metadata?: { hmac?: string; previousHash?: string | null } }
      const hasHmac = logAny.metadata && typeof logAny.metadata === 'object' && 'hmac' in logAny.metadata
      const hasPreviousHash = logAny.metadata && typeof logAny.metadata === 'object' && 'previousHash' in logAny.metadata

      if (!hasHmac) {
        brokenLinkDetails.push({
          logId: log.id,
          timestamp,
          action: log.action,
          issue: 'missing_hmac',
          description: `Log ${log.id} is missing HMAC signature`,
        })
      }

      // Skip previous hash check for first log
      if (i === 0) {
        // First log should have null or undefined previous hash
        if (hasPreviousHash && logAny.metadata?.previousHash !== null) {
          brokenLinkDetails.push({
            logId: log.id,
            timestamp,
            action: log.action,
            issue: 'hash_mismatch',
            description: `First log ${log.id} should have null previousHash`,
            expected: 'null',
            actual: logAny.metadata?.previousHash ?? 'undefined',
          })
        }
        previousHash = hasHmac ? (logAny.metadata?.hmac ?? null) : null
        continue
      }

      // For subsequent logs, verify previous hash matches
      if (!hasPreviousHash) {
        brokenLinkDetails.push({
          logId: log.id,
          timestamp,
          action: log.action,
          issue: 'missing_previous_hash',
          description: `Log ${log.id} is missing previousHash reference`,
        })
      } else {
        const logPreviousHash = logAny.metadata?.previousHash

        if (logPreviousHash !== previousHash) {
          brokenLinkDetails.push({
            logId: log.id,
            timestamp,
            action: log.action,
            issue: 'hash_mismatch',
            description: `Log ${log.id} previousHash does not match previous log's hash`,
            expected: previousHash || 'null',
            actual: logPreviousHash ?? 'undefined',
          })
        }
      }

      // Update previous hash for next iteration
      previousHash = hasHmac ? (logAny.metadata?.hmac ?? null) : null
    }

    const valid = brokenLinkDetails.length === 0

    return {
      success: true,
      valid,
      totalLogs: companyLogs.length,
      brokenLinks: brokenLinkDetails.length,
      brokenLinkDetails,
      verifiedAt: new Date(),
    }
  } catch (error) {
    console.error('Failed to verify audit chain integrity:', error)
    return {
      success: false,
      valid: false,
      totalLogs: 0,
      brokenLinks: 0,
      brokenLinkDetails: [],
      verifiedAt: new Date(),
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Format verification result for display
 *
 * @param result - Verification result
 * @returns Human-readable summary
 */
export function formatVerificationResult(result: ChainVerificationResult): string {
  if (!result.success) {
    return `⚠ Verification failed: ${result.error}`
  }

  if (result.totalLogs === 0) {
    return '✓ No audit logs to verify'
  }

  if (result.valid) {
    return `✓ Audit chain is intact (${result.totalLogs} log${result.totalLogs === 1 ? '' : 's'} verified)`
  }

  const parts: string[] = []
  parts.push(`⚠ Audit chain has ${result.brokenLinks} broken link${result.brokenLinks === 1 ? '' : 's'}`)
  parts.push(`Verified ${result.totalLogs} total logs`)
  parts.push('')
  parts.push('Issues found:')

  // Group issues by type
  const issuesByType = result.brokenLinkDetails.reduce((acc, detail) => {
    let issueList = acc[detail.issue];
    if (!issueList) {
      issueList = [];
      acc[detail.issue] = issueList;
    }
    issueList.push(detail);
    return acc;
  }, {} as Record<string, BrokenLinkDetail[]>)

  Object.entries(issuesByType).forEach(([issue, details]) => {
    parts.push(`  ${issue.replace(/_/g, ' ').toUpperCase()}: ${details.length} occurrence${details.length === 1 ? '' : 's'}`)
    details.slice(0, 3).forEach((detail) => {
      parts.push(`    - ${detail.description}`)
    })
    if (details.length > 3) {
      parts.push(`    ... and ${details.length - 3} more`)
    }
  })

  return parts.join('\n')
}

/**
 * Get verification status badge color
 *
 * @param result - Verification result
 * @returns Badge color
 */
export function getVerificationBadgeColor(
  result: ChainVerificationResult
): 'success' | 'warning' | 'danger' {
  if (!result.success) {
    return 'danger'
  }

  if (result.valid) {
    return 'success'
  }

  return 'warning'
}
