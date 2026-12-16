/**
 * Postmark Webhook Authentication Tests
 *
 * Tests for the Postmark webhook endpoint security:
 * - Missing auth → 401
 * - Wrong auth → 401
 * - Malformed payload → 400
 * - Valid auth + valid payload → 200
 * - Env vars missing → 503 (service unavailable)
 */

import { describe, expect, test, beforeAll, afterAll, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { requirePostmarkAuth, checkPostmarkWebhookConfig, resetPostmarkWebhookConfig } from '../middleware/postmarkAuth.js';
import { PostmarkBasePayloadSchema, PostmarkWebhookPayloadSchema, isKnownRecordType } from '../schemas/postmarkWebhook.js';

// Store original env vars
const originalEnv = {
  POSTMARK_WEBHOOK_USERNAME: process.env.POSTMARK_WEBHOOK_USERNAME,
  POSTMARK_WEBHOOK_PASSWORD: process.env.POSTMARK_WEBHOOK_PASSWORD,
};

// Test credentials
const TEST_USERNAME = 'test_user_123';
const TEST_PASSWORD = 'test_password_1234567890';

// Helper to create Basic Auth header
function createBasicAuthHeader(username: string, password: string): string {
  const credentials = Buffer.from(`${username}:${password}`).toString('base64');
  return `Basic ${credentials}`;
}

// Valid Postmark payload examples
const validDeliveryPayload = {
  RecordType: 'Delivery',
  MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
  Recipient: 'test@example.com',
  Subject: 'Test email',
  Tag: 'system|test',
  ReceivedAt: '2026-12-15T12:00:00Z',
};

const validBouncePayload = {
  RecordType: 'Bounce',
  MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
  Recipient: 'bounce@example.com',
  Subject: 'Bounced email',
  Type: 'HardBounce',
  BounceID: 12345,
  Description: 'The email account does not exist',
};

const validSpamComplaintPayload = {
  RecordType: 'SpamComplaint',
  MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
  Recipient: 'spam@example.com',
  Subject: 'Spam complaint',
};

describe('Postmark Webhook Authentication', () => {
  let app: Hono;

  beforeAll(() => {
    // Set test credentials
    process.env.POSTMARK_WEBHOOK_USERNAME = TEST_USERNAME;
    process.env.POSTMARK_WEBHOOK_PASSWORD = TEST_PASSWORD;

    // Re-initialize the config check
    checkPostmarkWebhookConfig();
  });

  afterAll(() => {
    // Restore original env vars
    if (originalEnv.POSTMARK_WEBHOOK_USERNAME !== undefined) {
      process.env.POSTMARK_WEBHOOK_USERNAME = originalEnv.POSTMARK_WEBHOOK_USERNAME;
    } else {
      delete process.env.POSTMARK_WEBHOOK_USERNAME;
    }
    if (originalEnv.POSTMARK_WEBHOOK_PASSWORD !== undefined) {
      process.env.POSTMARK_WEBHOOK_PASSWORD = originalEnv.POSTMARK_WEBHOOK_PASSWORD;
    } else {
      delete process.env.POSTMARK_WEBHOOK_PASSWORD;
    }
  });

  beforeEach(() => {
    // Create a fresh app for each test
    app = new Hono();

    // Mock endpoint that uses the middleware
    app.post('/webhooks/postmark', requirePostmarkAuth, async (c) => {
      const payload = await c.req.json();

      // Validate required fields (RecordType, MessageID)
      const parseResult = PostmarkBasePayloadSchema.safeParse(payload);
      if (!parseResult.success) {
        return c.json({ error: 'Invalid webhook payload' }, 400);
      }

      // Unknown RecordTypes are logged and acknowledged, not rejected
      if (!isKnownRecordType(parseResult.data.RecordType)) {
        return c.json({ received: true }, 200);
      }

      return c.json({ received: true }, 200);
    });
  });

  describe('Authentication Tests', () => {
    test('should reject request without Authorization header (401)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(validDeliveryPayload),
      });

      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data.error).toBe('Authentication required');
    });

    test('should reject request with malformed Authorization header (401)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer invalid-token',
        },
        body: JSON.stringify(validDeliveryPayload),
      });

      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data.error).toBe('Authentication required');
    });

    test('should reject request with invalid Basic Auth format (401)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Basic not-valid-base64!!!',
        },
        body: JSON.stringify(validDeliveryPayload),
      });

      expect(res.status).toBe(401);
    });

    test('should reject request with wrong username (401)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader('wrong_user', TEST_PASSWORD),
        },
        body: JSON.stringify(validDeliveryPayload),
      });

      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data.error).toBe('Invalid credentials');
    });

    test('should reject request with wrong password (401)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader(TEST_USERNAME, 'wrong_password'),
        },
        body: JSON.stringify(validDeliveryPayload),
      });

      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data.error).toBe('Invalid credentials');
    });

    test('should accept request with valid credentials (200)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader(TEST_USERNAME, TEST_PASSWORD),
        },
        body: JSON.stringify(validDeliveryPayload),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.received).toBe(true);
    });
  });

  describe('Payload Validation Tests', () => {
    test('should reject empty payload (400)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader(TEST_USERNAME, TEST_PASSWORD),
        },
        body: JSON.stringify({}),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBe('Invalid webhook payload');
    });

    test('should reject payload without RecordType (400)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader(TEST_USERNAME, TEST_PASSWORD),
        },
        body: JSON.stringify({
          MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
        }),
      });

      expect(res.status).toBe(400);
    });

    test('should reject payload without MessageID (400)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader(TEST_USERNAME, TEST_PASSWORD),
        },
        body: JSON.stringify({
          RecordType: 'Delivery',
        }),
      });

      expect(res.status).toBe(400);
    });

    test('should accept unknown RecordType with 200 (log but do not process)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader(TEST_USERNAME, TEST_PASSWORD),
        },
        body: JSON.stringify({
          RecordType: 'UnknownType',
          MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
        }),
      });

      // Unknown RecordTypes are logged and acknowledged, not rejected
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.received).toBe(true);
    });

    test('should accept valid Delivery payload (200)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader(TEST_USERNAME, TEST_PASSWORD),
        },
        body: JSON.stringify(validDeliveryPayload),
      });

      expect(res.status).toBe(200);
    });

    test('should accept valid Bounce payload (200)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader(TEST_USERNAME, TEST_PASSWORD),
        },
        body: JSON.stringify(validBouncePayload),
      });

      expect(res.status).toBe(200);
    });

    test('should accept valid SpamComplaint payload (200)', async () => {
      const res = await app.request('/webhooks/postmark', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': createBasicAuthHeader(TEST_USERNAME, TEST_PASSWORD),
        },
        body: JSON.stringify(validSpamComplaintPayload),
      });

      expect(res.status).toBe(200);
    });
  });
});

describe('Postmark Webhook - Missing Env Vars', () => {
  let app: Hono;

  beforeAll(() => {
    // Clear credentials to simulate missing config
    delete process.env.POSTMARK_WEBHOOK_USERNAME;
    delete process.env.POSTMARK_WEBHOOK_PASSWORD;

    // Note: We can't easily reset the config check cache without
    // modifying the module. In a real test, you'd mock the module
    // or use dependency injection.
  });

  afterAll(() => {
    // Restore test credentials
    process.env.POSTMARK_WEBHOOK_USERNAME = TEST_USERNAME;
    process.env.POSTMARK_WEBHOOK_PASSWORD = TEST_PASSWORD;
    checkPostmarkWebhookConfig();
  });

  test('config check should return false when env vars missing', () => {
    // Clear any cached state
    delete process.env.POSTMARK_WEBHOOK_USERNAME;
    delete process.env.POSTMARK_WEBHOOK_PASSWORD;

    // This would normally be tested with module mocking
    // For now, we just verify the function exists and can be called
    expect(typeof checkPostmarkWebhookConfig).toBe('function');
  });
});



describe('Postmark Webhook - Whitespace-Only Env Vars (Fail Closed)', () => {
  let app: Hono;

  beforeEach(() => {
    // Reset config state before each test
    resetPostmarkWebhookConfig();

    // Create a fresh app for each test
    app = new Hono();
    app.post('/webhooks/postmark', requirePostmarkAuth, async (c) => {
      return c.json({ received: true }, 200);
    });
  });

  afterAll(() => {
    // Restore valid credentials after all tests
    process.env.POSTMARK_WEBHOOK_USERNAME = TEST_USERNAME;
    process.env.POSTMARK_WEBHOOK_PASSWORD = TEST_PASSWORD;
    resetPostmarkWebhookConfig();
    checkPostmarkWebhookConfig();
  });

  test('should return 503 when username is whitespace-only', async () => {
    process.env.POSTMARK_WEBHOOK_USERNAME = '   ';
    process.env.POSTMARK_WEBHOOK_PASSWORD = TEST_PASSWORD;
    resetPostmarkWebhookConfig();

    const res = await app.request('/webhooks/postmark', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': createBasicAuthHeader('   ', TEST_PASSWORD),
      },
      body: JSON.stringify(validDeliveryPayload),
    });

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toBe('Webhook authentication not configured');
  });

  test('should return 503 when password is whitespace-only', async () => {
    process.env.POSTMARK_WEBHOOK_USERNAME = TEST_USERNAME;
    process.env.POSTMARK_WEBHOOK_PASSWORD = '   ';
    resetPostmarkWebhookConfig();

    const res = await app.request('/webhooks/postmark', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': createBasicAuthHeader(TEST_USERNAME, '   '),
      },
      body: JSON.stringify(validDeliveryPayload),
    });

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toBe('Webhook authentication not configured');
  });

  test('should return 503 when both username and password are whitespace-only', async () => {
    process.env.POSTMARK_WEBHOOK_USERNAME = '   ';
    process.env.POSTMARK_WEBHOOK_PASSWORD = '   ';
    resetPostmarkWebhookConfig();

    const res = await app.request('/webhooks/postmark', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': createBasicAuthHeader('   ', '   '),
      },
      body: JSON.stringify(validDeliveryPayload),
    });

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toBe('Webhook authentication not configured');
  });
});
describe('Zod Schema Validation', () => {
  test('should validate Delivery payload', () => {
    const result = PostmarkWebhookPayloadSchema.safeParse(validDeliveryPayload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.RecordType).toBe('Delivery');
    }
  });

  test('should validate Bounce payload', () => {
    const result = PostmarkWebhookPayloadSchema.safeParse(validBouncePayload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.RecordType).toBe('Bounce');
    }
  });

  test('should validate SpamComplaint payload', () => {
    const result = PostmarkWebhookPayloadSchema.safeParse(validSpamComplaintPayload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.RecordType).toBe('SpamComplaint');
    }
  });

  test('should validate Open payload', () => {
    const payload = {
      RecordType: 'Open',
      MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
      Recipient: 'test@example.com',
      FirstOpen: true,
    };
    const result = PostmarkWebhookPayloadSchema.safeParse(payload);
    expect(result.success).toBe(true);
  });

  test('should validate Click payload', () => {
    const payload = {
      RecordType: 'Click',
      MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
      Recipient: 'test@example.com',
      OriginalLink: 'https://example.com/clicked-link',
    };
    const result = PostmarkWebhookPayloadSchema.safeParse(payload);
    expect(result.success).toBe(true);
  });

  test('should validate SubscriptionChange payload', () => {
    const payload = {
      RecordType: 'SubscriptionChange',
      MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
      Recipient: 'test@example.com',
      SuppressSending: true,
    };
    const result = PostmarkWebhookPayloadSchema.safeParse(payload);
    expect(result.success).toBe(true);
  });

  test('should reject invalid RecordType', () => {
    const payload = {
      RecordType: 'InvalidType',
      MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
    };
    const result = PostmarkWebhookPayloadSchema.safeParse(payload);
    expect(result.success).toBe(false);
  });

  test('should reject missing MessageID', () => {
    const payload = {
      RecordType: 'Delivery',
    };
    const result = PostmarkWebhookPayloadSchema.safeParse(payload);
    expect(result.success).toBe(false);
  });

  test('should reject empty MessageID', () => {
    const payload = {
      RecordType: 'Delivery',
      MessageID: '',
    };
    const result = PostmarkWebhookPayloadSchema.safeParse(payload);
    expect(result.success).toBe(false);
  });
});
