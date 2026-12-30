/**
 * Security Dashboard Utilities
 *
 * Hooks and types for the Security Dashboard.
 * Separated from components to support React Fast Refresh.
 *
 * @security Phase 6.3 - Continuous Monitoring Dashboard
 * @see docs/governance/NIST_AI_RMF_IMPLEMENTATION.md
 */

import { useState, useEffect } from 'react';

/**
 * Dashboard metrics interface
 */
export interface DashboardMetrics {
  // AI Health
  ai_enabled: boolean;
  ai_active: boolean; // Whether AI features are actually implemented
  ai_accuracy_7d: number | null;
  ai_rejection_rate_7d: number | null;
  proof_gate_failure_rate_7d: number | null;

  // Threat Detection
  injection_attempts_24h: number;
  suspicious_imports_24h: number;
  quarantined_transactions: number;

  // Integration Health
  integration_errors_24h: number;
  token_expirations_upcoming: number;
  rate_limit_warnings_24h: number;

  // Audit
  audit_chain_integrity: 'valid' | 'broken' | 'unknown';
  last_audit_verification: string;
  permission_violations_24h: number;

  // Historical data for trends
  ai_accuracy_7d_history?: number[];
}

/**
 * Security alert interface
 */
export interface SecurityAlert {
  id: string;
  type: string;
  severity: 'info' | 'warning' | 'critical';
  message: string;
  timestamp: string;
  acknowledged: boolean;
}

/**
 * User context interface
 */
export interface UserContext {
  role: 'admin' | 'member' | 'viewer';
  id: string;
  name: string;
}

/**
 * Fetch metrics from API
 */
async function fetchMetrics(): Promise<DashboardMetrics> {
  try {
    const response = await fetch('/api/admin/security/metrics');
    if (response.ok) {
      return await response.json();
    }
  } catch (error) {
    console.error('Failed to fetch security metrics:', error);
  }

  // Return defaults if fetch fails (AI not active)
  return {
    ai_enabled: false,
    ai_active: false,
    ai_accuracy_7d: null,
    ai_rejection_rate_7d: null,
    proof_gate_failure_rate_7d: null,
    injection_attempts_24h: 0,
    suspicious_imports_24h: 0,
    quarantined_transactions: 0,
    integration_errors_24h: 0,
    token_expirations_upcoming: 0,
    rate_limit_warnings_24h: 0,
    audit_chain_integrity: 'valid',
    last_audit_verification: new Date().toISOString(),
    permission_violations_24h: 0,
  };
}

/**
 * Hook to fetch security metrics
 */
export function useSecurityMetrics(): DashboardMetrics {
  const [metrics, setMetrics] = useState<DashboardMetrics>({
    ai_enabled: false,
    ai_active: false, // AI features not yet implemented
    ai_accuracy_7d: null,
    ai_rejection_rate_7d: null,
    proof_gate_failure_rate_7d: null,
    injection_attempts_24h: 0,
    suspicious_imports_24h: 0,
    quarantined_transactions: 0,
    integration_errors_24h: 0,
    token_expirations_upcoming: 0,
    rate_limit_warnings_24h: 0,
    audit_chain_integrity: 'valid',
    last_audit_verification: new Date().toISOString(),
    permission_violations_24h: 0,
  });

  useEffect(() => {
    // Fetch initial metrics
    fetchMetrics().then(setMetrics);

    // Set up periodic refresh (every 30 seconds)
    const interval = setInterval(() => {
      fetchMetrics().then(setMetrics);
    }, 30000);

    return () => clearInterval(interval);
  }, []);

  return metrics;
}

/**
 * Fetch alerts from API
 */
async function fetchAlerts(): Promise<SecurityAlert[]> {
  try {
    const response = await fetch('/api/admin/security/alerts');
    if (response.ok) {
      return await response.json();
    }
  } catch (error) {
    console.error('Failed to fetch security alerts:', error);
  }
  return [];
}

/**
 * Hook to fetch security alerts
 */
export function useSecurityAlerts(): SecurityAlert[] {
  const [alerts, setAlerts] = useState<SecurityAlert[]>([]);

  useEffect(() => {
    fetchAlerts().then(setAlerts);

    const interval = setInterval(() => {
      fetchAlerts().then(setAlerts);
    }, 30000);

    return () => clearInterval(interval);
  }, []);

  return alerts;
}

/**
 * Hook to get current user context
 */
export function useCurrentUser(): UserContext {
  // In production, this would fetch from auth context
  return {
    role: 'admin',
    id: 'user-admin',
    name: 'Administrator',
  };
}

/**
 * Get overall system status based on metrics
 */
export function getOverallStatus(metrics: DashboardMetrics): 'good' | 'warning' | 'critical' {
  if (!metrics.ai_enabled) return 'warning';
  if (metrics.audit_chain_integrity === 'broken') return 'critical';
  if (metrics.proof_gate_failure_rate_7d !== null && metrics.proof_gate_failure_rate_7d > 0.1) return 'critical';
  if (metrics.injection_attempts_24h > 10) return 'warning';
  if (metrics.ai_accuracy_7d !== null && metrics.ai_accuracy_7d < 0.85) return 'warning';
  return 'good';
}

/**
 * Calculate trend from historical data
 */
export function calculateTrend(history?: number[]): 'up' | 'down' | 'stable' {
  if (!history || history.length < 2) return 'stable';
  const recent = history.slice(-3).reduce((a, b) => a + b, 0) / 3;
  const older = history.slice(0, 3).reduce((a, b) => a + b, 0) / 3;
  if (recent > older * 1.05) return 'up';
  if (recent < older * 0.95) return 'down';
  return 'stable';
}

/**
 * Format a metric value, showing N/A if null
 */
export function formatMetric(value: number | null, suffix = '%'): string {
  if (value === null) return 'N/A';
  return `${(value * 100).toFixed(1)}${suffix}`;
}
