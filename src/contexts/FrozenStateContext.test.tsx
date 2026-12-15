
/**
 * FrozenStateContext Tests
 *
 * Break-then-fix tests for access enforcement bugs:
 * 1. Trial expiry must re-evaluate on each render (useMemo caching bug)
 * 2. Workshop users with paused subscriptions must resolve to read-only
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { FrozenStateProvider, useFrozenState } from './FrozenStateContext';
import { SubscriptionProvider } from './SubscriptionContext';
import * as workshopsApi from '../services/workshops.api';
import type { WorkshopEnrollment } from '../services/workshops.api';
import * as billingApi from '../services/billing.api';
import type { Subscription } from '../services/billing.api';

// Test component that displays frozen state
function FrozenStateDisplay() {
  const { isFrozen, frozenReason, canPerformAction } = useFrozenState();
  return (
    <div>
      <div data-testid="is-frozen">{String(isFrozen)}</div>
      <div data-testid="frozen-reason">{frozenReason || 'none'}</div>
      <div data-testid="can-write">{String(canPerformAction('write'))}</div>
    </div>
  );
}

// Wrapper that provides both contexts
function TestWrapper({ children }: { children: React.ReactNode }) {
  return (
    <SubscriptionProvider>
      <FrozenStateProvider>{children}</FrozenStateProvider>
    </SubscriptionProvider>
  );
}

describe('FrozenStateContext - Bug Fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('Bug Fix 1: Trial expiry re-evaluates on render (useMemo caching fix)', () => {
    it('should detect trial expiry without page reload when trial expires while app is open', async () => {
      // Setup: Trial expires in 5 seconds
      const baseTime = new Date('2024-01-15T10:00:00Z').getTime();
      vi.setSystemTime(baseTime);

      const trialExpiresAt = new Date(baseTime + 5000).toISOString(); // Expires in 5 seconds

      const mockEnrollment = {
        id: 'test-enrollment',
        userId: 'test-user',
        workshopId: 'test-workshop',
        enrolledAt: new Date(baseTime - 86400000).toISOString(),
        trialStartedAt: new Date(baseTime - 86400000).toISOString(),
        trialExpiresAt,
        convertedToPaidAt: null,
        accessGranted: true,
        accessGrantedAt: new Date(baseTime - 86400000).toISOString(),
        workshop: {
          id: 'test-workshop',
          cohortName: 'Test Cohort',
          workshopName: 'Test Workshop',
          slug: 'test',
          workshopType: 'live',
          trialDurationDays: 14,
        },
      };

      vi.spyOn(workshopsApi, 'getMyWorkshopEnrollment').mockResolvedValue(mockEnrollment as unknown as WorkshopEnrollment);
      vi.spyOn(billingApi, 'getSubscription').mockResolvedValue(null);

      // Render component - trial is still active
      const { rerender } = render(
        <TestWrapper>
          <FrozenStateDisplay />
        </TestWrapper>
      );

      // Wait for initial load (advance timers for the async operations)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      // Should NOT be frozen yet (trial still active - 5 seconds remaining)
      expect(screen.getByTestId('is-frozen').textContent).toBe('false');
      expect(screen.getByTestId('can-write').textContent).toBe('true');

      // Advance time past trial expiry (6 seconds)
      await act(async () => {
        vi.setSystemTime(baseTime + 6000);
      });

      // Force a re-render (simulates user interaction causing re-render)
      rerender(
        <TestWrapper>
          <FrozenStateDisplay />
        </TestWrapper>
      );

      // After re-render, should now detect expiry
      // BUG (old code with useMemo): Would still show false because cached
      // FIX (new code without useMemo): Shows true because recalculates fresh
      expect(screen.getByTestId('is-frozen').textContent).toBe('true');
      expect(screen.getByTestId('frozen-reason').textContent).toBe('workshop_trial_expired');
      expect(screen.getByTestId('can-write').textContent).toBe('false');
    });
  });

  describe('Bug Fix 2: Workshop users with paused subscriptions resolve to read-only', () => {
    it('should mark workshop user as read-only when trial expired AND subscription is paused', async () => {
      const baseTime = new Date('2024-01-15T10:00:00Z').getTime();
      vi.setSystemTime(baseTime);

      // Workshop enrollment with EXPIRED trial (expired yesterday)
      const mockEnrollment = {
        id: 'test-enrollment',
        userId: 'test-user',
        workshopId: 'test-workshop',
        enrolledAt: new Date(baseTime - 86400000 * 15).toISOString(), // Enrolled 15 days ago
        trialStartedAt: new Date(baseTime - 86400000 * 15).toISOString(),
        trialExpiresAt: new Date(baseTime - 86400000).toISOString(), // Expired yesterday
        convertedToPaidAt: null, // Never converted
        accessGranted: true,
        accessGrantedAt: new Date(baseTime - 86400000 * 15).toISOString(),
        workshop: {
          id: 'test-workshop',
          cohortName: 'Test Cohort',
          workshopName: 'Test Workshop',
          slug: 'test',
          workshopType: 'live',
          trialDurationDays: 14,
        },
      };

      // Subscription is PAUSED
      const mockSubscription = {
        id: 'test-subscription',
        status: 'paused' as const,
        productId: 'test-product',
        trialEndsAt: null,
        trialConverted: false,
        pausedAt: new Date(baseTime - 3600000).toISOString(),
        gracePeriodEndsAt: null,
        currentPeriodEnd: null,
        stripeSubscriptionId: 'sub_test',
      };

      vi.spyOn(workshopsApi, 'getMyWorkshopEnrollment').mockResolvedValue(mockEnrollment as unknown as WorkshopEnrollment);
      vi.spyOn(billingApi, 'getSubscription').mockResolvedValue(mockSubscription as unknown as Subscription);

      render(
        <TestWrapper>
          <FrozenStateDisplay />
        </TestWrapper>
      );

      // Wait for load
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      // Workshop user with expired trial AND paused subscription should be read-only
      // First, trial expiry is detected (workshop_trial_expired)
      expect(screen.getByTestId('is-frozen').textContent).toBe('true');
      expect(screen.getByTestId('can-write').textContent).toBe('false');
    });

    it('should mark workshop user as read-only via subscriptionReadOnly fallback when trial has NULL expiry', async () => {
      const baseTime = new Date('2024-01-15T10:00:00Z').getTime();
      vi.setSystemTime(baseTime);

      // Workshop enrollment with NULL trialExpiresAt (pre-migration enrollment)
      const mockEnrollment = {
        id: 'test-enrollment',
        userId: 'test-user',
        workshopId: 'test-workshop',
        enrolledAt: new Date(baseTime - 86400000 * 15).toISOString(),
        trialStartedAt: null, // NULL - pre-migration
        trialExpiresAt: null, // NULL - pre-migration
        convertedToPaidAt: null,
        accessGranted: true,
        accessGrantedAt: new Date(baseTime - 86400000 * 15).toISOString(),
        workshop: {
          id: 'test-workshop',
          cohortName: 'Test Cohort',
          workshopName: 'Test Workshop',
          slug: 'test',
          workshopType: 'live',
          trialDurationDays: 14,
        },
      };

      // Subscription is PAUSED
      const mockSubscription = {
        id: 'test-subscription',
        status: 'paused' as const,
        productId: 'test-product',
        trialEndsAt: null,
        trialConverted: false,
        pausedAt: new Date(baseTime - 3600000).toISOString(),
        gracePeriodEndsAt: null,
        currentPeriodEnd: null,
        stripeSubscriptionId: 'sub_test',
      };

      vi.spyOn(workshopsApi, 'getMyWorkshopEnrollment').mockResolvedValue(mockEnrollment as unknown as WorkshopEnrollment);
      vi.spyOn(billingApi, 'getSubscription').mockResolvedValue(mockSubscription as unknown as Subscription);

      render(
        <TestWrapper>
          <FrozenStateDisplay />
        </TestWrapper>
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      // BUG (old code with !workshopEnrollment): Would show false because
      // workshop enrollment exists, so the subscriptionReadOnly fallback was skipped.
      // isWorkshopTrialExpired returns false (NULL trialExpiresAt), and the
      // !workshopEnrollment check prevented the fallback from firing.
      //
      // FIX (new code without !workshopEnrollment): Shows true because
      // subscriptionReadOnly check fires (paused = read-only), and the
      // !workshopEnrollment check is removed so workshop users can hit fallback.
      expect(screen.getByTestId('is-frozen').textContent).toBe('true');
      expect(screen.getByTestId('can-write').textContent).toBe('false');
    });

    it('should NOT mark workshop user as read-only when subscription is active', async () => {
      const baseTime = new Date('2024-01-15T10:00:00Z').getTime();
      vi.setSystemTime(baseTime);

      const mockEnrollment = {
        id: 'test-enrollment',
        userId: 'test-user',
        workshopId: 'test-workshop',
        enrolledAt: new Date(baseTime - 86400000).toISOString(),
        trialStartedAt: new Date(baseTime - 86400000).toISOString(),
        trialExpiresAt: new Date(baseTime + 86400000 * 7).toISOString(), // 7 days remaining
        convertedToPaidAt: null,
        accessGranted: true,
        accessGrantedAt: new Date(baseTime - 86400000).toISOString(),
        workshop: {
          id: 'test-workshop',
          cohortName: 'Test Cohort',
          workshopName: 'Test Workshop',
          slug: 'test',
          workshopType: 'live',
          trialDurationDays: 14,
        },
      };

      // Subscription is ACTIVE
      const mockSubscription = {
        id: 'test-subscription',
        status: 'active' as const,
        productId: 'test-product',
        trialEndsAt: null,
        trialConverted: true,
        pausedAt: null,
        gracePeriodEndsAt: null,
        currentPeriodEnd: new Date(baseTime + 86400000 * 30).toISOString(),
        stripeSubscriptionId: 'sub_test',
      };

      vi.spyOn(workshopsApi, 'getMyWorkshopEnrollment').mockResolvedValue(mockEnrollment as unknown as WorkshopEnrollment);
      vi.spyOn(billingApi, 'getSubscription').mockResolvedValue(mockSubscription as unknown as Subscription);

      render(
        <TestWrapper>
          <FrozenStateDisplay />
        </TestWrapper>
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      // Active subscription should NOT be frozen
      expect(screen.getByTestId('is-frozen').textContent).toBe('false');
      expect(screen.getByTestId('can-write').textContent).toBe('true');
    });
  });
});
