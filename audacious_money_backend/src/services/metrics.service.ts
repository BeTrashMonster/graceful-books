/**
 * Metrics Service
 *
 * Centralized metrics collection for observability.
 * Currently uses console.log as a placeholder - replace with real implementation
 * (StatsD, Prometheus, Datadog, etc.) in production.
 *
 * Usage:
 *   import { metrics } from './metrics.service.js';
 *   metrics.increment('user_deletion_started', { requestedBy: 'user' });
 *   metrics.histogram('deletion_duration_ms', 1234);
 *   metrics.gauge('deletion_stuck_count', 5);
 */

// =============================================================================
// TYPES
// =============================================================================

export interface MetricTags {
  [key: string]: string | number | boolean;
}

export interface MetricsClient {
  /**
   * Increment a counter metric
   */
  increment(name: string, tags?: MetricTags): void;

  /**
   * Set a gauge metric (point-in-time value)
   */
  gauge(name: string, value: number, tags?: MetricTags): void;

  /**
   * Record a histogram/timing metric
   */
  histogram(name: string, value: number, tags?: MetricTags): void;

  /**
   * Record a timing metric (alias for histogram)
   */
  timing(name: string, durationMs: number, tags?: MetricTags): void;
}

// =============================================================================
// CONSOLE METRICS (Development/Placeholder)
// =============================================================================

/**
 * Console-based metrics client for development
 * Logs metrics to console - replace with real implementation in production
 */
class ConsoleMetricsClient implements MetricsClient {
  private enabled: boolean;

  constructor() {
    // Disable verbose logging in test environment
    this.enabled = process.env.NODE_ENV !== 'test' && process.env.METRICS_VERBOSE === 'true';
  }

  increment(name: string, tags?: MetricTags): void {
    if (this.enabled) {
      console.log(`[Metrics:Counter] ${name}`, tags || {});
    }
    // In production, this would send to StatsD/Prometheus/etc.
  }

  gauge(name: string, value: number, tags?: MetricTags): void {
    if (this.enabled) {
      console.log(`[Metrics:Gauge] ${name}: ${value}`, tags || {});
    }
  }

  histogram(name: string, value: number, tags?: MetricTags): void {
    if (this.enabled) {
      console.log(`[Metrics:Histogram] ${name}: ${value}`, tags || {});
    }
  }

  timing(name: string, durationMs: number, tags?: MetricTags): void {
    this.histogram(name, durationMs, tags);
  }
}

// =============================================================================
// IN-MEMORY METRICS (For monitoring endpoints)
// =============================================================================

interface _MetricSnapshot {
  counters: Map<string, number>;
  gauges: Map<string, number>;
  lastUpdated: Date;
}

/**
 * In-memory metrics that can be queried via API
 * Useful for monitoring endpoints and health checks
 */
class InMemoryMetricsClient implements MetricsClient {
  private counters: Map<string, number> = new Map();
  private gauges: Map<string, number> = new Map();
  private histogramSums: Map<string, number> = new Map();
  private histogramCounts: Map<string, number> = new Map();

  increment(name: string, tags?: MetricTags): void {
    const key = this.buildKey(name, tags);
    const current = this.counters.get(key) || 0;
    this.counters.set(key, current + 1);
  }

  gauge(name: string, value: number, tags?: MetricTags): void {
    const key = this.buildKey(name, tags);
    this.gauges.set(key, value);
  }

  histogram(name: string, value: number, tags?: MetricTags): void {
    const key = this.buildKey(name, tags);
    const currentSum = this.histogramSums.get(key) || 0;
    const currentCount = this.histogramCounts.get(key) || 0;
    this.histogramSums.set(key, currentSum + value);
    this.histogramCounts.set(key, currentCount + 1);
  }

  timing(name: string, durationMs: number, tags?: MetricTags): void {
    this.histogram(name, durationMs, tags);
  }

  /**
   * Get current snapshot of all metrics
   */
  getSnapshot(): {
    counters: Record<string, number>;
    gauges: Record<string, number>;
    histograms: Record<string, { sum: number; count: number; avg: number }>;
  } {
    const counters: Record<string, number> = {};
    const gauges: Record<string, number> = {};
    const histograms: Record<string, { sum: number; count: number; avg: number }> = {};

    this.counters.forEach((value, key) => {
      counters[key] = value;
    });

    this.gauges.forEach((value, key) => {
      gauges[key] = value;
    });

    this.histogramSums.forEach((sum, key) => {
      const count = this.histogramCounts.get(key) || 1;
      histograms[key] = {
        sum,
        count,
        avg: sum / count,
      };
    });

    return { counters, gauges, histograms };
  }

  /**
   * Get a specific counter value
   */
  getCounter(name: string, tags?: MetricTags): number {
    const key = this.buildKey(name, tags);
    return this.counters.get(key) || 0;
  }

  /**
   * Get a specific gauge value
   */
  getGauge(name: string, tags?: MetricTags): number | undefined {
    const key = this.buildKey(name, tags);
    return this.gauges.get(key);
  }

  /**
   * Reset all metrics (useful for testing)
   */
  reset(): void {
    this.counters.clear();
    this.gauges.clear();
    this.histogramSums.clear();
    this.histogramCounts.clear();
  }

  private buildKey(name: string, tags?: MetricTags): string {
    if (!tags || Object.keys(tags).length === 0) {
      return name;
    }
    const tagStr = Object.entries(tags)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}:${v}`)
      .join(',');
    return `${name}{${tagStr}}`;
  }
}

// =============================================================================
// COMPOSITE METRICS CLIENT
// =============================================================================

/**
 * Composite metrics client that sends to multiple backends
 */
class CompositeMetricsClient implements MetricsClient {
  private clients: MetricsClient[];

  constructor(clients: MetricsClient[]) {
    this.clients = clients;
  }

  increment(name: string, tags?: MetricTags): void {
    this.clients.forEach(c => c.increment(name, tags));
  }

  gauge(name: string, value: number, tags?: MetricTags): void {
    this.clients.forEach(c => c.gauge(name, value, tags));
  }

  histogram(name: string, value: number, tags?: MetricTags): void {
    this.clients.forEach(c => c.histogram(name, value, tags));
  }

  timing(name: string, durationMs: number, tags?: MetricTags): void {
    this.clients.forEach(c => c.timing(name, durationMs, tags));
  }
}

// =============================================================================
// SINGLETON INSTANCES
// =============================================================================

// In-memory metrics for querying via API
export const inMemoryMetrics = new InMemoryMetricsClient();

// Console metrics for logging (development)
const consoleMetrics = new ConsoleMetricsClient();

// Combined metrics client - sends to both
export const metrics = new CompositeMetricsClient([
  inMemoryMetrics,
  consoleMetrics,
]);

// =============================================================================
// DELETION STATE MACHINE METRICS
// =============================================================================

/**
 * Pre-defined metric names for the deletion state machine
 * Use these constants for consistency
 */
export const DeletionMetrics = {
  // Counters
  DELETION_STARTED: 'deletion_started',
  DELETION_PENDING_ENTERED: 'deletion_pending_entered',
  DELETION_STRIPE_COMPLETED: 'deletion_stripe_completed',
  DELETION_STRIPE_PARTIAL_FAILURE: 'deletion_stripe_partial_failure',
  DELETION_STRIPE_FAILED: 'deletion_stripe_failed',
  DELETION_DB_FAILED_AFTER_STRIPE: 'deletion_db_failed_after_stripe',
  DELETION_COMPLETED: 'deletion_completed',
  DELETION_RESUMED: 'deletion_resumed',
  DELETION_RECOVERY_SUCCEEDED: 'deletion_recovery_succeeded',
  DELETION_RECOVERY_FAILED: 'deletion_recovery_failed',
  DELETION_RECOVERY_ESCALATED: 'deletion_recovery_escalated',
  DELETION_RECOVERY_JOB_STARTED: 'deletion_recovery_job_started',
  DELETION_RECOVERY_JOB_COMPLETED: 'deletion_recovery_job_completed',
  DELETION_RECOVERY_JOB_FAILED: 'deletion_recovery_job_failed',
  DELETION_ABORTED: 'deletion_aborted',
  DELETION_RETRY_FORCED: 'deletion_retry_forced',
  DELETION_ERROR_RECORDED: 'deletion_error_recorded',
  DELETION_RATE_LIMITED: 'deletion_rate_limited',
  DELETION_BLOCKED: 'deletion_blocked',
  DELETION_IDEMPOTENT: 'deletion_idempotent',

  // Gauges
  DELETION_STUCK_COUNT: 'deletion_stuck_count',
  DELETION_PENDING_COUNT: 'deletion_pending_count',
  DELETION_NEEDS_REVIEW_COUNT: 'deletion_needs_review_count',

  // Histograms
  DELETION_DURATION_MS: 'deletion_duration_ms',
  DELETION_STRIPE_DURATION_MS: 'deletion_stripe_duration_ms',
  DELETION_RECOVERY_DURATION_MS: 'deletion_recovery_duration_ms',
} as const;

/**
 * Get deletion metrics summary for monitoring endpoint
 */
export function getDeletionMetricsSummary(): {
  counters: Record<string, number>;
  gauges: Record<string, number>;
} {
  const snapshot = inMemoryMetrics.getSnapshot();

  // Filter to only deletion-related metrics
  const deletionCounters: Record<string, number> = {};
  const deletionGauges: Record<string, number> = {};

  Object.entries(snapshot.counters).forEach(([key, value]) => {
    if (key.startsWith('deletion_')) {
      deletionCounters[key] = value;
    }
  });

  Object.entries(snapshot.gauges).forEach(([key, value]) => {
    if (key.startsWith('deletion_')) {
      deletionGauges[key] = value;
    }
  });

  return {
    counters: deletionCounters,
    gauges: deletionGauges,
  };
}
