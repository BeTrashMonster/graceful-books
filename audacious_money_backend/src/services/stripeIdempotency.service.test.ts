/**
 * Stripe Webhook Idempotency Tests
 *
 * Tests:
 * - Duplicate delivery skipped
 * - Concurrent duplicate processed once
 * - Failure then retry succeeds
 * - Stuck 'processing' is retryable
 * - Cleanup deletes only processed rows older than 30 days
 */

import { describe, expect, test, beforeEach, vi } from 'vitest';
import {
  claimEvent,
  markProcessed,
  markFailed,
  cleanupProcessedEvents,
} from './stripeIdempotency.service.js';

/**
 * Mock database pool interface for testing
 */
interface MockDatabasePool {
  query: ReturnType<typeof vi.fn>;
}

// Mock database pool
const mockQuery = vi.fn();
const mockDb: MockDatabasePool = { query: mockQuery };

describe('Stripe Webhook Idempotency', () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  describe('claimEvent', () => {
    test('should claim new event successfully', async () => {
      // INSERT succeeds (new event)
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'processing', attempt_count: 1 }],
      });

      const result = await claimEvent(mockDb, 'evt_new123', 'checkout.session.completed');

      expect(result.claimed).toBe(true);
      expect(result.shouldProcess).toBe(true);
      expect(result.status).toBe('processing');
      expect(result.attemptCount).toBe(1);
    });

    test('should skip already processed event (duplicate delivery)', async () => {
      // INSERT returns nothing (conflict)
      mockQuery.mockResolvedValueOnce({ rows: [] });
      // SELECT returns processed
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'processed', attempt_count: 1, updated_at: new Date() }],
      });

      const result = await claimEvent(mockDb, 'evt_processed123', 'checkout.session.completed');

      expect(result.claimed).toBe(false);
      expect(result.shouldProcess).toBe(false);
      expect(result.status).toBe('processed');
      expect(result.reason).toContain('already processed');
    });

    test('should retry failed event with attempt_count < 5', async () => {
      // INSERT returns nothing (conflict)
      mockQuery.mockResolvedValueOnce({ rows: [] });
      // SELECT returns failed with attempt_count 2
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'failed', attempt_count: 2, updated_at: new Date() }],
      });
      // UPDATE to reclaim
      mockQuery.mockResolvedValueOnce({
        rows: [{ attempt_count: 3 }],
      });

      const result = await claimEvent(mockDb, 'evt_failed123', 'checkout.session.completed');

      expect(result.claimed).toBe(true);
      expect(result.shouldProcess).toBe(true);
      expect(result.attemptCount).toBe(3);
      expect(result.reason).toContain('Retry attempt');
    });

    test('should not retry failed event with attempt_count >= 5', async () => {
      // INSERT returns nothing (conflict)
      mockQuery.mockResolvedValueOnce({ rows: [] });
      // SELECT returns failed with attempt_count 5
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'failed', attempt_count: 5, updated_at: new Date() }],
      });

      const result = await claimEvent(mockDb, 'evt_maxfailed123', 'checkout.session.completed');

      expect(result.claimed).toBe(false);
      expect(result.shouldProcess).toBe(false);
      expect(result.reason).toContain('max attempts reached');
    });

    test('should reclaim stuck processing event older than 5 minutes', async () => {
      const stuckTime = new Date(Date.now() - 6 * 60 * 1000); // 6 minutes ago

      // INSERT returns nothing (conflict)
      mockQuery.mockResolvedValueOnce({ rows: [] });
      // SELECT returns processing but stuck
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'processing', attempt_count: 1, updated_at: stuckTime }],
      });
      // UPDATE to reclaim stuck
      mockQuery.mockResolvedValueOnce({
        rows: [{ attempt_count: 2 }],
      });

      const result = await claimEvent(mockDb, 'evt_stuck123', 'checkout.session.completed');

      expect(result.claimed).toBe(true);
      expect(result.shouldProcess).toBe(true);
      expect(result.reason).toContain('Reclaimed stuck event');
    });

    test('should not process event currently being processed (< 5 minutes)', async () => {
      const recentTime = new Date(Date.now() - 2 * 60 * 1000); // 2 minutes ago

      // INSERT returns nothing (conflict)
      mockQuery.mockResolvedValueOnce({ rows: [] });
      // SELECT returns processing, recent
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'processing', attempt_count: 1, updated_at: recentTime }],
      });

      const result = await claimEvent(mockDb, 'evt_inprogress123', 'checkout.session.completed');

      expect(result.claimed).toBe(false);
      expect(result.shouldProcess).toBe(false);
      expect(result.reason).toContain('being processed by another instance');
    });
  });

  describe('markProcessed', () => {
    test('should update status to processed', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await markProcessed(mockDb, 'evt_123');

      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining("status = 'processed'"),
        ['evt_123']
      );
    });
  });

  describe('markFailed', () => {
    test('should update status to failed with error message', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await markFailed(mockDb, 'evt_123', 'Database connection failed');

      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining("status = 'failed'"),
        ['evt_123', 'Database connection failed']
      );
    });

    test('should truncate long error messages to 1000 chars', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });

      const longError = 'x'.repeat(2000);
      await markFailed(mockDb, 'evt_123', longError);

      const callArgs = mockQuery.mock.calls[0];
      expect(callArgs[1][1]).toHaveLength(1000);
    });
  });

  describe('cleanupProcessedEvents', () => {
    test('should delete only processed events older than 30 days', async () => {
      mockQuery.mockResolvedValueOnce({ rowCount: 42 });

      const deleted = await cleanupProcessedEvents(mockDb);

      expect(deleted).toBe(42);
      const query = mockQuery.mock.calls[0][0];
      expect(query).toContain("status = 'processed'");
      expect(query).toContain('30 days');
    });

    test('should not delete failed events (query only targets processed)', async () => {
      mockQuery.mockResolvedValueOnce({ rowCount: 0 });

      await cleanupProcessedEvents(mockDb);

      const query = mockQuery.mock.calls[0][0];
      // The WHERE clause only matches 'processed', so failed are never touched
      expect(query).toContain("status = 'processed'");
      expect(query).not.toContain("status = 'failed'");
    });
  });

  describe('concurrent duplicate handling', () => {
    test('INSERT ... ON CONFLICT ensures only one instance claims the event', async () => {
      // This test verifies the SQL pattern used
      // The INSERT with ON CONFLICT DO NOTHING is atomic

      // First call wins
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'processing', attempt_count: 1 }],
      });

      const result1 = await claimEvent(mockDb, 'evt_concurrent', 'test');
      expect(result1.claimed).toBe(true);

      // Reset mock for second call
      mockQuery.mockReset();

      // Second concurrent call loses (insert returns nothing)
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'processing', attempt_count: 1, updated_at: new Date() }],
      });

      const result2 = await claimEvent(mockDb, 'evt_concurrent', 'test');
      expect(result2.claimed).toBe(false);
      expect(result2.shouldProcess).toBe(false);
    });
  });

  describe('failure then retry succeeds', () => {
    test('failed event can be retried and succeed', async () => {
      // First attempt fails
      mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT conflict
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'failed', attempt_count: 1, updated_at: new Date() }],
      });
      mockQuery.mockResolvedValueOnce({
        rows: [{ attempt_count: 2 }],
      });

      const retryResult = await claimEvent(mockDb, 'evt_retry', 'test');
      expect(retryResult.claimed).toBe(true);
      expect(retryResult.shouldProcess).toBe(true);
      expect(retryResult.attemptCount).toBe(2);

      // Now mark it processed
      mockQuery.mockReset();
      mockQuery.mockResolvedValueOnce({ rows: [] });
      await markProcessed(mockDb, 'evt_retry');

      // Future attempts should skip
      mockQuery.mockReset();
      mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT conflict
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: 'processed', attempt_count: 2, updated_at: new Date() }],
      });

      const finalResult = await claimEvent(mockDb, 'evt_retry', 'test');
      expect(finalResult.claimed).toBe(false);
      expect(finalResult.shouldProcess).toBe(false);
      expect(finalResult.status).toBe('processed');
    });
  });
});
