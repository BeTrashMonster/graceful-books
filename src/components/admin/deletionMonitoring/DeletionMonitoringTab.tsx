/**
 * DeletionMonitoringTab Component
 *
 * Admin tab for monitoring user deletion state machine.
 * Displays health status, stuck deletions, and deletion funnel metrics.
 */

import { useState, useEffect, useCallback } from 'react';
import { API_URL } from '../../../config/api';
import styles from './DeletionMonitoringTab.module.css';

// Types for deletion dashboard data
interface DeletionHealth {
  status: 'healthy' | 'degraded' | 'critical';
  message: string;
  timestamp: string;
}

interface DeletionSummary {
  pending: number;
  stuck: number;
  needingReview: number;
}

interface FunnelStage {
  stage: string;
  count: number;
}

interface AttemptDistribution {
  attempts: number;
  count: number;
}

interface StuckDeletion {
  userId: string;
  gracefulExitId: string;
  initiatedAt: string;
  stripeCompleted: boolean;
  attemptCount: number;
  lastError: string | null;
  stuckDuration: string;
}

interface RecentCompletion {
  userId: string;
  gracefulExitId: string;
  deletedAt: string;
  attemptCount: number;
}

interface InMemoryMetrics {
  counters: Record<string, number>;
  gauges: Record<string, number>;
}

interface DeletionDashboardData {
  health: DeletionHealth;
  summary: DeletionSummary;
  funnel24h: FunnelStage[];
  attemptDistribution30d: AttemptDistribution[];
  stuckDeletions: StuckDeletion[];
  recentCompletions: RecentCompletion[];
  inMemoryMetrics: InMemoryMetrics;
}

export interface DeletionMonitoringTabProps {
  onRefresh?: () => void;
}

export function DeletionMonitoringTab({ onRefresh }: DeletionMonitoringTabProps) {
  const [data, setData] = useState<DeletionDashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isRetrying, setIsRetrying] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);

  const getSession = () => {
    const sessionData = sessionStorage.getItem('graceful_books_admin_session');
    return sessionData ? JSON.parse(sessionData) : null;
  };

  const fetchDashboard = useCallback(async () => {
    const session = getSession();
    if (!session) return;

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`${API_URL}/admin/deletion-dashboard`, {
        headers: {
          Authorization: `Bearer ${session.token}`,
        },
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error?.message || 'Failed to fetch deletion dashboard');
      }

      setData(result.data);
      setLastRefresh(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch dashboard');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Data fetching pattern: fetchDashboard is async and sets state in callback
    fetchDashboard();
    // Auto-refresh every 30 seconds
    const interval = setInterval(() => {
      fetchDashboard();
    }, 30000);
    return () => clearInterval(interval);
  }, [fetchDashboard]);

  const handleRetry = async (userId: string) => {
    const session = getSession();
    if (!session) return;

    setIsRetrying(userId);

    try {
      const response = await fetch(`${API_URL}/admin/pending-deletions/${userId}/retry`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.token}`,
        },
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error?.message || 'Failed to retry deletion');
      }

      // Refresh data
      await fetchDashboard();
      onRefresh?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to retry deletion');
    } finally {
      setIsRetrying(null);
    }
  };

  const handleAbort = async (userId: string) => {
    const session = getSession();
    if (!session) return;

    if (
      !window.confirm(
        'Are you sure you want to abort this deletion? The user account will be restored to active status.'
      )
    ) {
      return;
    }

    setIsRetrying(userId);

    try {
      const response = await fetch(`${API_URL}/admin/pending-deletions/${userId}/abort`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ reason: 'Admin aborted via monitoring dashboard' }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error?.message || 'Failed to abort deletion');
      }

      // Refresh data
      await fetchDashboard();
      onRefresh?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to abort deletion');
    } finally {
      setIsRetrying(null);
    }
  };

  const formatDate = (dateString: string): string => {
    return new Date(dateString).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  };

  const formatDuration = (duration: string): string => {
    // Parse PostgreSQL interval format like "00:15:30" or "1 day 02:30:00"
    if (duration.includes('day')) {
      const [days, time] = duration.split(' day');
      return `${days}d ${time?.split(':')[0] || '0'}h`;
    }
    const parts = duration.split(':');
    if (parts.length === 3 && parts[0] && parts[1]) {
      const hours = parseInt(parts[0], 10);
      const minutes = parseInt(parts[1], 10);
      if (hours > 0) return `${hours}h ${minutes}m`;
      return `${minutes}m`;
    }
    return duration;
  };

  const getHealthStatusClass = (status: string): string => {
    switch (status) {
      case 'healthy':
        return styles.healthHealthy || '';
      case 'degraded':
        return styles.healthDegraded || '';
      case 'critical':
        return styles.healthCritical || '';
      default:
        return '';
    }
  };

  if (isLoading && !data) {
    return <div className={styles.loading}>Loading deletion monitoring data...</div>;
  }

  return (
    <div className={styles.container}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <h2 className={styles.title}>Deletion Monitoring</h2>
          <p className={styles.subtitle}>
            Monitor user deletion state machine health and stuck deletions
          </p>
        </div>
        <div className={styles.headerRight}>
          {lastRefresh && (
            <span className={styles.lastRefresh}>
              Last updated: {lastRefresh.toLocaleTimeString()}
            </span>
          )}
          <button
            type="button"
            className={styles.refreshButton}
            onClick={fetchDashboard}
            disabled={isLoading}
          >
            {isLoading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div className={styles.error}>
          <p>{error}</p>
          <button type="button" onClick={fetchDashboard}>
            Try again
          </button>
        </div>
      )}

      {data && (
        <>
          {/* Health Status Banner */}
          <div className={`${styles.healthBanner} ${getHealthStatusClass(data.health.status)}`}>
            <div className={styles.healthContent}>
              <span className={styles.healthStatus}>{data.health.status.toUpperCase()}</span>
              <span className={styles.healthMessage}>{data.health.message}</span>
            </div>
          </div>

          {/* Summary Cards */}
          <div className={styles.summaryGrid}>
            <div className={styles.summaryCard}>
              <span className={styles.summaryLabel}>Pending Deletions</span>
              <span className={styles.summaryValue}>{data.summary.pending}</span>
            </div>
            <div
              className={`${styles.summaryCard} ${data.summary.stuck > 0 ? styles.summaryWarning : ''}`}
            >
              <span className={styles.summaryLabel}>Stuck</span>
              <span className={styles.summaryValue}>{data.summary.stuck}</span>
            </div>
            <div
              className={`${styles.summaryCard} ${data.summary.needingReview > 0 ? styles.summaryCritical : ''}`}
            >
              <span className={styles.summaryLabel}>Needs Review</span>
              <span className={styles.summaryValue}>{data.summary.needingReview}</span>
            </div>
          </div>

          {/* Two Column Layout */}
          <div className={styles.twoColumn}>
            {/* Deletion Funnel (24h) */}
            <div className={styles.section}>
              <h3 className={styles.sectionTitle}>Deletion Funnel (24h)</h3>
              <div className={styles.funnelContainer}>
                {data.funnel24h.length === 0 ? (
                  <p className={styles.emptyText}>No deletions in the last 24 hours</p>
                ) : (
                  data.funnel24h.map((stage) => (
                    <div key={stage.stage} className={styles.funnelStage}>
                      <span className={styles.funnelLabel}>{stage.stage}</span>
                      <div className={styles.funnelBar}>
                        <div
                          className={styles.funnelFill}
                          style={{
                            width: `${Math.min(100, (stage.count / Math.max(1, data.funnel24h[0]?.count || 1)) * 100)}%`,
                          }}
                        />
                      </div>
                      <span className={styles.funnelCount}>{stage.count}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Attempt Distribution (30d) */}
            <div className={styles.section}>
              <h3 className={styles.sectionTitle}>Attempt Distribution (30d)</h3>
              <div className={styles.distributionContainer}>
                {data.attemptDistribution30d.length === 0 ? (
                  <p className={styles.emptyText}>No completed deletions in the last 30 days</p>
                ) : (
                  data.attemptDistribution30d.map((item) => (
                    <div key={item.attempts} className={styles.distributionRow}>
                      <span className={styles.distributionLabel}>
                        {item.attempts === 1 ? '1 attempt' : `${item.attempts} attempts`}
                      </span>
                      <span className={styles.distributionCount}>{item.count}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Stuck Deletions Table */}
          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>
              Stuck Deletions
              {data.stuckDeletions.length > 0 && (
                <span className={styles.sectionBadge}>{data.stuckDeletions.length}</span>
              )}
            </h3>
            {data.stuckDeletions.length === 0 ? (
              <div className={styles.emptyState}>
                <p>No stuck deletions</p>
              </div>
            ) : (
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>User ID</th>
                      <th>Initiated</th>
                      <th>Stuck For</th>
                      <th>Stripe</th>
                      <th>Attempts</th>
                      <th>Last Error</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.stuckDeletions.map((deletion) => (
                      <tr key={deletion.userId}>
                        <td className={styles.userIdCell}>
                          <code>{deletion.gracefulExitId}</code>
                        </td>
                        <td>{formatDate(deletion.initiatedAt)}</td>
                        <td className={styles.durationCell}>{formatDuration(deletion.stuckDuration)}</td>
                        <td>
                          <span
                            className={
                              deletion.stripeCompleted ? styles.statusSuccess : styles.statusPending
                            }
                          >
                            {deletion.stripeCompleted ? 'Done' : 'Pending'}
                          </span>
                        </td>
                        <td className={styles.attemptsCell}>{deletion.attemptCount}</td>
                        <td className={styles.errorCell}>
                          {deletion.lastError ? (
                            <span title={deletion.lastError}>
                              {deletion.lastError.substring(0, 50)}
                              {deletion.lastError.length > 50 ? '...' : ''}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className={styles.actionsCell}>
                          <button
                            type="button"
                            className={styles.actionButton}
                            onClick={() => handleRetry(deletion.userId)}
                            disabled={isRetrying === deletion.userId}
                          >
                            {isRetrying === deletion.userId ? 'Retrying...' : 'Retry'}
                          </button>
                          <button
                            type="button"
                            className={`${styles.actionButton} ${styles.danger}`}
                            onClick={() => handleAbort(deletion.userId)}
                            disabled={isRetrying === deletion.userId}
                          >
                            Abort
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Recent Completions */}
          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>Recent Completions</h3>
            {data.recentCompletions.length === 0 ? (
              <div className={styles.emptyState}>
                <p>No recent deletions completed</p>
              </div>
            ) : (
              <div className={styles.completionsGrid}>
                {data.recentCompletions.map((completion) => (
                  <div key={completion.userId} className={styles.completionCard}>
                    <code className={styles.completionId}>{completion.gracefulExitId}</code>
                    <span className={styles.completionDate}>
                      Deleted {formatDate(completion.deletedAt)}
                    </span>
                    {completion.attemptCount > 1 && (
                      <span className={styles.completionAttempts}>
                        {completion.attemptCount} attempts
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* In-Memory Metrics (Collapsible) */}
          <details className={styles.metricsDetails}>
            <summary className={styles.metricsSummary}>In-Memory Metrics</summary>
            <div className={styles.metricsContent}>
              <div className={styles.metricsGrid}>
                <div className={styles.metricsSection}>
                  <h4>Counters</h4>
                  {Object.entries(data.inMemoryMetrics.counters).length === 0 ? (
                    <p className={styles.emptyText}>No counters recorded</p>
                  ) : (
                    <ul className={styles.metricsList}>
                      {Object.entries(data.inMemoryMetrics.counters).map(([key, value]) => (
                        <li key={key}>
                          <code>{key}</code>: {value}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className={styles.metricsSection}>
                  <h4>Gauges</h4>
                  {Object.entries(data.inMemoryMetrics.gauges).length === 0 ? (
                    <p className={styles.emptyText}>No gauges recorded</p>
                  ) : (
                    <ul className={styles.metricsList}>
                      {Object.entries(data.inMemoryMetrics.gauges).map(([key, value]) => (
                        <li key={key}>
                          <code>{key}</code>: {value}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
