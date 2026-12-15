# Postmark Webhook Authentication - Deploy Checklist

## Pre-deployment

### 1. Generate Credentials

**IMPORTANT:** Run these commands in Git Bash (not PowerShell). Alternatively, use a password manager to generate alphanumeric credentials (24+ characters).

**NEVER paste credentials into chat, docs, or commits.**

```bash
# Generate username (8+ characters)
openssl rand -base64 12 | tr -dc 'a-zA-Z0-9' | head -c 12

# Generate password (24+ characters)
openssl rand -base64 32 | tr -dc 'a-zA-Z0-9' | head -c 24
```

**Save these credentials securely** - you will need them for steps 2 and 4.

### 2. Set Environment Variables on Host

Add to your production environment (DigitalOcean App Platform, etc.):

```
POSTMARK_WEBHOOK_USERNAME=<generated_username>
POSTMARK_WEBHOOK_PASSWORD=<generated_password>
```

**DigitalOcean App Platform:** Mark both variables as "Encrypted" in the App Settings.

### 3. Deploy the Code

Deploy the branch/release containing the Postmark webhook authentication changes.

**Verify deployment:**
- Check application logs for: `[Postmark Auth] Webhook authentication configured successfully.`
- If you see `[Postmark Auth] CRITICAL: POSTMARK_WEBHOOK_USERNAME and/or POSTMARK_WEBHOOK_PASSWORD not configured`, the env vars are missing or empty.

### 4. Update Postmark Webhook URLs (DO THIS IMMEDIATELY)

**IMPORTANT:** Postmark webhooks are configured per message stream. Update the webhook URL for EVERY stream that points at this endpoint.

1. Log in to [Postmark](https://account.postmarkapp.com)
2. Go to your server
3. For EACH message stream (Transactional, Broadcast, etc.):
   a. Click on the stream
   b. Click "Webhooks" in the left sidebar
   c. Edit the existing webhook (or create new)
   d. Update the URL to include credentials:
      ```
      https://<USERNAME>:<PASSWORD>@api.audacious.money/webhooks/postmark
      ```
      Replace `<USERNAME>` and `<PASSWORD>` with your generated credentials.
   e. Click "Save"

**Timing note:** Complete this step immediately after deploy. While you are updating URLs, webhooks from the old URL (without credentials) will return 401 Unauthorized.

### 5. Check for Failed Webhooks During Transition

1. In Postmark, go to each message stream webhook activity
2. Look for 401 errors that occurred between deploy and URL update
3. For any failed webhooks, use Postmark "Resend" feature to retry them

### 6. Test the Webhook

1. In Postmark webhook settings, click "Send test"
2. Select any event type (e.g., "Delivery")
3. Click "Send test webhook"

**Expected result:**
- Postmark should show "200 OK" response
- Check your application logs for: `[Postmark Webhook] Received Delivery event for <message-id>`

### 7. Verify in Postmark Activity

1. Go to Postmark webhook activity page
2. Confirm recent test webhook shows successful delivery (200)
3. If you see errors:
   - **401 Unauthorized:** Credentials in URL do not match env vars
   - **503 Service Unavailable:** Env vars not set or empty on server (fail-closed)

## Rollback

If issues arise after deployment:

1. **First, verify credentials match:** Check that the username/password in the Postmark webhook URL exactly match the env vars on the server. This is the most common cause of 401 errors.

2. **Last resort - redeploy previous release:** If you cannot resolve the credential mismatch, redeploy the previous release (without webhook authentication). **Note:** This reopens the unauthenticated endpoint vulnerability until a fixed release is deployed.

**NEVER set env vars to empty strings to "disable" authentication.** Empty/whitespace-only env vars are treated as missing, and the endpoint returns 503 (not 200).

## Rotating Credentials

To rotate webhook credentials (recommended periodically or after suspected compromise):

1. Generate new credentials (see Step 1)
2. Update the env vars on the server with new credentials
3. Wait for the new deployment to roll out
4. Verify logs show: `[Postmark Auth] Webhook authentication configured successfully.`
5. Update the webhook URL in Postmark with new credentials (all message streams)
6. Test with Postmark "Send test" feature
7. Invalidate/revoke old credentials in your password manager

## Security Notes

- Credentials are compared using timing-safe comparison (prevents timing attacks)
- Authorization header is NEVER logged
- Empty or whitespace-only env vars are treated as missing (fail-closed)
- If env vars are missing, ALL requests are rejected with 503
- Use HTTPS only - Basic Auth credentials are base64 encoded, not encrypted

## Future Enhancements (Optional)

- IP allowlisting for Postmark webhook IPs (see POSTMARK_SETUP.md)
- Dedicated webhook monitoring/alerting
