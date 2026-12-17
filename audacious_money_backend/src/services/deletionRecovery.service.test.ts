/**
 * Deletion Recovery Service Tests
 *
 * Tests for the background job that recovers stuck deletions.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock anonymization service before importing
vi.mock('./anonymization.service.js', () => ({
  getStuckDeletions: vi.fn(),
  getDeletionsNeedingManualReview: vi.fn(),
  resumeDeletion: vi.fn(),
}));

import {
  processStuckDeletions,
  getRecoveryStatus,
  forceRetryDeletion,
  RECOVERY_CONFIG,
} from './deletionRecovery.service';
import {
  getStuckDeletions,
  getDeletionsNeedingManualReview,
  resumeDeletion,
} from './anonymization.service.js';

describe('Deletion Recovery Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('processStuckDeletions', () => {
    it('should return early when no stuck deletions found', async () => {
      vi.mocked(getDeletionsNeedingManualReview).mockResolvedValue([]);
      vi.mocked(getStuckDeletions).mockResolvedValue([]);

      const mockDb = createMockDb();

      const result = await processStuckDeletions(mockDb);

      expect(result.stuckCount).toBe(0);
      expect(result.recovered).toBe(0);
      expect(result.failed).toBe(0);
      expect(result.escalated).toBe(0);
    });

    it('should recover stuck deletions successfully', async () => {
      const stuckUser = createStuckUser('user-1');

      vi.mocked(getDeletionsNeedingManualReview).mockResolvedValue([]);
      vi.mocked(getStuckDeletions).mockResolvedValue([stuckUser]);
      vi.mocked(resumeDeletion).mockResolvedValue({
        status: 'deleted',
        gracefulExitId: stuckUser.gracefulExitId,
      });

      const mockDb = createMockDb();

      const result = await processStuckDeletions(mockDb);

      expect(result.stuckCount).toBe(1);
      expect(result.recovered).toBe(1);
      expect(result.failed).toBe(0);
      expect(result.escalated).toBe(0);

      expect(resumeDeletion).toHaveBeenCalledWith(
        mockDb,
        stuckUser,
        expect.objectContaining({
          requestedBy: 'admin',
          reason: 'Automated recovery of stuck deletion',
        })
      );
    });

    it('should track failed recovery attempts', async () => {
      const stuckUser = createStuckUser('user-fail');

      vi.mocked(getDeletionsNeedingManualReview).mockResolvedValue([]);
      vi.mocked(getStuckDeletions).mockResolvedValue([stuckUser]);
      vi.mocked(resumeDeletion).mockResolvedValue({
        status: 'pending',
        gracefulExitId: stuckUser.gracefulExitId,
        message: 'Stripe cancellation still failing',
      });

      const mockDb = createMockDb();

      const result = await processStuckDeletions(mockDb);

      expect(result.stuckCount).toBe(1);
      expect(result.recovered).toBe(0);
      expect(result.failed).toBe(1);
      expect(result.escalated).toBe(0);
    });

    it('should escalate when max attempts reached', async () => {
      const stuckUser = createStuckUser('user-escalate', {
        deletionAttemptCount: 2, // Will be attempt 3 (max)
      });

      vi.mocked(getDeletionsNeedingManualReview).mockResolvedValue([]);
      vi.mocked(getStuckDeletions).mockResolvedValue([stuckUser]);
      vi.mocked(resumeDeletion).mockResolvedValue({
        status: 'blocked',
        gracefulExitId: stuckUser.gracefulExitId,
        message: 'Maximum deletion attempts reached',
      });

      const mockDb = createMockDb();

      const result = await processStuckDeletions(mockDb);

      expect(result.stuckCount).toBe(1);
      expect(result.recovered).toBe(0);
      expect(result.failed).toBe(0);
      expect(result.escalated).toBe(1);

      // Should have marked user as needing attention
      expect(mockDb.query).toHaveBeenCalledWith(
        expect.stringContaining('needs_attention = TRUE'),
        expect.any(Array)
      );
    });

    it('should process multiple users in batch', async () => {
      const users = [
        createStuckUser('user-1'),
        createStuckUser('user-2'),
        createStuckUser('user-3'),
      ];

      vi.mocked(getDeletionsNeedingManualReview).mockResolvedValue([]);
      vi.mocked(getStuckDeletions).mockResolvedValue(users);
      vi.mocked(resumeDeletion)
        .mockResolvedValueOnce({ status: 'deleted', gracefulExitId: 'GracefulExit-00000001' })
        .mockResolvedValueOnce({ status: 'pending', gracefulExitId: 'GracefulExit-00000002', message: 'Failed' })
        .mockResolvedValueOnce({ status: 'deleted', gracefulExitId: 'GracefulExit-00000003' });

      const mockDb = createMockDb();

      const result = await processStuckDeletions(mockDb);

      expect(result.stuckCount).toBe(3);
      expect(result.recovered).toBe(2);
      expect(result.failed).toBe(1);
      expect(resumeDeletion).toHaveBeenCalledTimes(3);
    });

    it('should report users already needing manual review', async () => {
      const needingReview = [
        { userId: 'user-1', gracefulExitId: 'GE-1', attemptCount: 3, lastError: 'Error', initiatedAt: new Date(), stripeCompleted: false },
        { userId: 'user-2', gracefulExitId: 'GE-2', attemptCount: 4, lastError: 'Error', initiatedAt: new Date(), stripeCompleted: true },
      ];

      vi.mocked(getDeletionsNeedingManualReview).mockResolvedValue(needingReview);
      vi.mocked(getStuckDeletions).mockResolvedValue([]);

      const mockDb = createMockDb();

      const result = await processStuckDeletions(mockDb);

      expect(result.needingManualReview).toBe(2);
      expect(result.stuckCount).toBe(0);
    });

    it('should handle exceptions gracefully', async () => {
      vi.mocked(getDeletionsNeedingManualReview).mockRejectedValue(new Error('Database connection failed'));

      const mockDb = createMockDb();

      await expect(processStuckDeletions(mockDb)).rejects.toThrow('Database connection failed');
    });
  });

  describe('getRecoveryStatus', () => {
    it('should return comprehensive status counts', async () => {
      const mockDb = {
        query: vi.fn()
          .mockResolvedValueOnce({ rows: [{ count: '5' }] }) // pending
          .mockResolvedValueOnce({ rows: [{ count: '3' }] }) // stuck
          .mockResolvedValueOnce({ rows: [{ count: '1' }] }) // needing review
          .mockResolvedValueOnce({ rows: [
            { deletion_stripe_completed: true, count: '2' },
            { deletion_stripe_completed: false, count: '3' },
          ]}) // by stripe status
          .mockResolvedValueOnce({ rows: [
            { deletion_attempt_count: 1, count: '3' },
            { deletion_attempt_count: 2, count: '2' },
          ]}), // by attempt count
      };

      const result = await getRecoveryStatus(mockDb as MockDbQuery);

      expect(result.pendingDeletions).toBe(5);
      expect(result.stuckDeletions).toBe(3);
      expect(result.needingManualReview).toBe(1);
      expect(result.byStripeStatus.stripeCompleted).toBe(2);
      expect(result.byStripeStatus.stripePending).toBe(3);
      expect(result.byAttemptCount[1]).toBe(3);
      expect(result.byAttemptCount[2]).toBe(2);
    });
  });

  describe('forceRetryDeletion', () => {
    it('should return blocked if user not found', async () => {
      const mockDb = {
        query: vi.fn().mockResolvedValue({ rows: [] }),
      };

      const result = await forceRetryDeletion(mockDb as MockDbQuery, 'nonexistent', 'admin-1');

      expect(result.status).toBe('blocked');
      expect(result.message).toContain('not found');
    });

    it('should return blocked if user not in pending_deletion', async () => {
      const mockDb = {
        query: vi.fn().mockResolvedValue({
          rows: [{
            id: 'user-1',
            account_status: 'active',
            graceful_exit_id: null,
          }],
        }),
      };

      const result = await forceRetryDeletion(mockDb as MockDbQuery, 'user-1', 'admin-1');

      expect(result.status).toBe('blocked');
      expect(result.message).toContain('not in pending_deletion');
    });

    it('should retry deletion for valid pending user', async () => {
      const pendingUser = {
        id: 'user-pending',
        email: null,
        first_name: null,
        last_name: null,
        account_status: 'pending_deletion',
        graceful_exit_id: 'GracefulExit-12345678',
        stripe_customer_id: null,
        email_hash: 'hash123',
        deletion_initiated_at: new Date(),
        deletion_stripe_completed: true,
        deletion_attempt_count: 1,
        deletion_last_error: 'Previous error',
      };

      const mockDb = {
        query: vi.fn().mockResolvedValue({ rows: [pendingUser] }),
      };

      vi.mocked(resumeDeletion).mockResolvedValue({
        status: 'deleted',
        gracefulExitId: 'GracefulExit-12345678',
      });

      const result = await forceRetryDeletion(mockDb as MockDbQuery, 'user-pending', 'admin-1');

      expect(result.status).toBe('deleted');
      expect(resumeDeletion).toHaveBeenCalledWith(
        mockDb,
        expect.objectContaining({ id: 'user-pending' }),
        expect.objectContaining({
          requestedBy: 'admin',
          adminId: 'admin-1',
          reason: 'Admin-triggered retry',
        })
      );

      // Should have created audit log
      expect(mockDb.query).toHaveBeenCalledWith(
        expect.stringContaining('admin_audit_log'),
        expect.arrayContaining(['admin-1', 'user-pending'])
      );
    });
  });

  describe('RECOVERY_CONFIG', () => {
    it('should have sensible default values', () => {
      expect(RECOVERY_CONFIG.stuckThresholdMinutes).toBe(5);
      expect(RECOVERY_CONFIG.expressLaneThresholdMinutes).toBe(1);
      expect(RECOVERY_CONFIG.maxAttempts).toBe(3);
      expect(RECOVERY_CONFIG.batchSize).toBe(50);
    });
  });
});

// =============================================================================
// TEST HELPERS
// =============================================================================

interface MockDbQuery {
  query: ReturnType<typeof vi.fn>;
}

interface StuckUser {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  accountStatus: string;
  gracefulExitId: string;
  stripeCustomerId: string | null;
  emailHash: string;
  deletionInitiatedAt: Date;
  deletionStripeCompleted: boolean;
  deletionAttemptCount: number;
  deletionLastError: string | null;
}

function createMockDb(): MockDbQuery {
  return {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  };
}

function createStuckUser(id: string, overrides: Partial<StuckUser> = {}): StuckUser {
  return {
    id,
    email: null,
    firstName: null,
    lastName: null,
    accountStatus: 'pending_deletion',
    gracefulExitId: `GracefulExit-${id.padStart(8, '0')}`,
    stripeCustomerId: null,
    emailHash: `hash-${id}`,
    deletionInitiatedAt: new Date(Date.now() - 10 * 60 * 1000), // 10 minutes ago
    deletionStripeCompleted: true,
    deletionAttemptCount: 1,
    deletionLastError: null,
    ...overrides,
  };
}
