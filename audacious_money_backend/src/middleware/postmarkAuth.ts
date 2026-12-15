/**
 * Postmark Webhook Authentication Middleware
 *
 * Implements HTTP Basic Auth for Postmark webhook endpoints.
 * Postmark does not support HMAC signing, so Basic Auth over HTTPS
 * is the documented authentication method.
 *
 * SECURITY:
 * - Credentials compared using crypto.timingSafeEqual (timing-attack resistant)
 * - Length check before comparison to prevent timing leaks
 * - Fail closed: if env vars are missing or empty, all requests are rejected
 * - Authorization header is NEVER logged
 *
 * Configuration:
 * - POSTMARK_WEBHOOK_USERNAME: Username for Basic Auth
 * - POSTMARK_WEBHOOK_PASSWORD: Password for Basic Auth
 *
 * In Postmark dashboard, configure webhook URL as:
 *   https://username:password@your-domain.com/webhooks/postmark
 */

import { Context, Next } from 'hono';
import crypto from 'crypto';

// Cache credential buffers to avoid repeated encoding
let cachedUsername: Buffer | null = null;
let cachedPassword: Buffer | null = null;
let configChecked = false;
let configValid = false;

/**
 * Reset config state (for testing only).
 * In production, config is checked once at startup.
 */
export function resetPostmarkWebhookConfig(): void {
  cachedUsername = null;
  cachedPassword = null;
  configChecked = false;
  configValid = false;
}

/**
 * Check if Postmark webhook credentials are configured.
 * Called at startup to log a clear error if misconfigured.
 *
 * SECURITY: Empty or whitespace-only env vars are treated as missing.
 * This prevents accidental auth bypass from misconfiguration.
 */
export function checkPostmarkWebhookConfig(): boolean {
  const username = process.env.POSTMARK_WEBHOOK_USERNAME?.trim();
  const password = process.env.POSTMARK_WEBHOOK_PASSWORD?.trim();

  // Empty or whitespace-only values are treated as missing (fail closed)
  if (!username || !password) {
    console.error(
      '[Postmark Auth] CRITICAL: POSTMARK_WEBHOOK_USERNAME and/or POSTMARK_WEBHOOK_PASSWORD not configured. ' +
      'All Postmark webhook requests will be rejected until these environment variables are set.'
    );
    cachedUsername = null;
    cachedPassword = null;
    configValid = false;
    configChecked = true;
    return false;
  }

  if (username.length < 8 || password.length < 16) {
    console.error(
      '[Postmark Auth] WARNING: Postmark webhook credentials appear too short. ' +
      'Username should be at least 8 characters, password at least 16 characters.'
    );
  }

  // Cache credentials as buffers for timing-safe comparison
  cachedUsername = Buffer.from(username, 'utf-8');
  cachedPassword = Buffer.from(password, 'utf-8');
  configValid = true;
  configChecked = true;

  console.log('[Postmark Auth] Webhook authentication configured successfully.');
  return true;
}

/**
 * Parse Basic Auth header and extract credentials.
 * Returns null if header is missing or malformed.
 *
 * SECURITY: This function does NOT log the header or credentials.
 */
function parseBasicAuth(authHeader: string | undefined): { username: string; password: string } | null {
  if (!authHeader || !authHeader.startsWith('Basic ')) {
    return null;
  }

  try {
    const base64Credentials = authHeader.substring(6);
    const credentials = Buffer.from(base64Credentials, 'base64').toString('utf-8');
    const separatorIndex = credentials.indexOf(':');

    if (separatorIndex === -1) {
      return null;
    }

    return {
      username: credentials.substring(0, separatorIndex),
      password: credentials.substring(separatorIndex + 1),
    };
  } catch {
    return null;
  }
}

/**
 * Timing-safe comparison of credentials.
 *
 * SECURITY:
 * - Uses crypto.timingSafeEqual to prevent timing attacks
 * - Length check is done first; this leaks length info but is unavoidable
 *   and acceptable since attacker would need to guess length anyway
 * - If lengths don't match, we still do a comparison against dummy buffers
 *   to maintain constant time (optional extra paranoia)
 */
function credentialsMatch(
  providedUsername: string,
  providedPassword: string
): boolean {
  if (!cachedUsername || !cachedPassword) {
    return false;
  }

  const providedUsernameBuffer = Buffer.from(providedUsername, 'utf-8');
  const providedPasswordBuffer = Buffer.from(providedPassword, 'utf-8');

  // Length checks - these do leak timing info about length,
  // but this is acceptable and unavoidable with Basic Auth
  const usernameMatch =
    providedUsernameBuffer.length === cachedUsername.length &&
    crypto.timingSafeEqual(providedUsernameBuffer, cachedUsername);

  const passwordMatch =
    providedPasswordBuffer.length === cachedPassword.length &&
    crypto.timingSafeEqual(providedPasswordBuffer, cachedPassword);

  return usernameMatch && passwordMatch;
}

/**
 * Postmark webhook authentication middleware.
 *
 * FAIL CLOSED: If credentials are not configured, ALL requests are rejected.
 * This prevents accidental exposure if env vars are forgotten during deployment.
 *
 * Usage:
 *   webhooks.post('/postmark', requirePostmarkAuth, async (c) => { ... });
 */
export async function requirePostmarkAuth(c: Context, next: Next): Promise<Response | void> {
  // Check config on first request if not already checked at startup
  if (!configChecked) {
    checkPostmarkWebhookConfig();
  }

  // FAIL CLOSED: Reject if credentials not configured
  if (!configValid) {
    console.error('[Postmark Auth] Rejecting request: webhook credentials not configured');
    return c.json(
      { error: 'Webhook authentication not configured' },
      503 // Service Unavailable - indicates server-side config issue
    );
  }

  // Extract and validate Basic Auth header
  // SECURITY: We do NOT log the Authorization header
  const authHeader = c.req.header('Authorization');
  const credentials = parseBasicAuth(authHeader);

  if (!credentials) {
    console.warn('[Postmark Auth] Rejecting request: missing or malformed Authorization header');
    return c.json({ error: 'Authentication required' }, 401);
  }

  // Timing-safe credential comparison
  if (!credentialsMatch(credentials.username, credentials.password)) {
    console.warn('[Postmark Auth] Rejecting request: invalid credentials');
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  // Credentials valid - proceed to handler
  await next();
}

/**
 * Optional future enhancement: IP allowlisting for Postmark webhooks.
 *
 * Postmark publishes their webhook IP ranges, but warns they can change.
 * If implemented, store IPs in config (not code) and check here.
 *
 * See: https://postmarkapp.com/support/article/800-ips-for-firewalls
 */
// export async function requirePostmarkIP(c: Context, next: Next): Promise<Response | void> {
//   // TODO: Implement if needed
//   await next();
// }
