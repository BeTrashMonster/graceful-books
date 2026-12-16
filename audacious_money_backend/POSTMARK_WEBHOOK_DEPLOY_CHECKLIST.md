# Postmark Webhook Authentication - Deploy Checklist

## Zero-Gap Rollout

This checklist ensures webhook authentication is enabled with no failed requests. Current production code ignores the auth env vars, so we configure Postmark FIRST, then deploy the new code.

**Webhook URL:** `https://<USERNAME>:<PASSWORD>@api.audacious.money/webhooks/postmark`

---

### Step 1: Generate Credentials

**IMPORTANT:** Run these commands in Git Bash (not PowerShell). Alternatively, use a password manager to generate alphanumeric credentials (24+ characters).

**NEVER paste credentials into chat, docs, or commits.**

```bash
# Generate username (8+ characters)
openssl rand -base64 12 | tr -dc 'a-zA-Z0-9' | head -c 12

# Generate password (24+ characters)
openssl rand -base64 32 | tr -dc 'a-zA-Z0-9' | head -c 24
```

**Save these credentials securely** - you will need them for steps 2 and 3.

---

### Step 2: Set Environment Variables on DigitalOcean

Add to your DigitalOcean App Platform environment:

```
POSTMARK_WEBHOOK_USERNAME=<generated_username>
POSTMARK_WEBHOOK_PASSWORD=<generated_password>
```

**Mark both variables as "Encrypted"** in App Settings.

This triggers a redeploy of the current code, which ignores these env vars - harmless.

---

### Step 3: Add Credentials to Postmark Webhook URLs

**IMPORTANT:** Postmark webhooks are configured per message stream. Update the webhook URL for EVERY stream.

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

---

### Step 4: Test Webhook (Pre-Deploy)

1. In Postmark webhook settings, click "Send test"
2. Select "Delivery" event type
3. Click "Send test webhook"

**Expected result:** 200 OK

- **404:** Wrong URL path - verify the URL ends with `/webhooks/postmark`
- **200:** Current code accepts the request (credentials ignored until new code deploys)

---

### Step 5: Merge and Push to Main

Merge the branch containing the Postmark webhook authentication changes to `main`.

DigitalOcean auto-deploys on push to main.

**Wait for deployment to complete** (check DigitalOcean dashboard).

---

### Step 6: Test Webhook (Post-Deploy)

1. In Postmark webhook settings, click "Send test"
2. Select "Delivery" event type
3. Click "Send test webhook"

**Expected result:** 200 OK

- **200 OK:** Authentication working correctly
- **401 Unauthorized:** Credentials in Postmark URL do not match env vars on server
- **503 Service Unavailable:** Env vars not loaded or empty (fail-closed)

**Verify in application logs:**
- Success: `[Postmark Auth] Webhook authentication configured successfully.`
- Success: `[Postmark Webhook] Received Delivery event for <message-id>`

---

## Troubleshooting

### 401 Unauthorized
Credentials in Postmark URL do not match env vars on server.
1. Double-check the username/password in Postmark webhook URL
2. Verify env vars in DigitalOcean App Settings (check for extra spaces, quotes)
3. Redeploy to ensure env vars are loaded

### 503 Service Unavailable
Env vars are missing or empty (fail-closed behavior).
1. Check that POSTMARK_WEBHOOK_USERNAME and POSTMARK_WEBHOOK_PASSWORD are set
2. Verify they are not empty strings or whitespace-only
3. Redeploy after fixing

### 404 Not Found
Wrong URL path.
- Correct path: `https://api.audacious.money/webhooks/postmark`
- NOT: `/webhook/postmark`, `/postmark`, etc.

---

## Rollback

If issues arise after deployment:

1. **First, verify credentials match:** Check that the username/password in the Postmark webhook URL exactly match the env vars on the server.

2. **Last resort - redeploy previous release:** If you cannot resolve the credential mismatch, redeploy the previous release (without webhook authentication). **Note:** This reopens the unauthenticated endpoint vulnerability until a fixed release is deployed.

**NEVER set env vars to empty strings to "disable" authentication.** Empty/whitespace-only env vars are treated as missing, and the endpoint returns 503 (not 200).

---

## Rotating Credentials

To rotate webhook credentials (recommended periodically or after suspected compromise):

1. Generate new credentials (see Step 1)
2. Update the env vars on DigitalOcean with new credentials
3. Wait for the redeploy to complete
4. Verify logs show: `[Postmark Auth] Webhook authentication configured successfully.`
5. Update the webhook URL in Postmark with new credentials (all message streams)
6. Test with Postmark "Send test" feature
7. Invalidate/revoke old credentials in your password manager

---

## Security Notes

- Credentials are compared using timing-safe comparison (prevents timing attacks)
- Authorization header is NEVER logged
- Empty or whitespace-only env vars are treated as missing (fail-closed)
- If env vars are missing, ALL requests are rejected with 503
- Use HTTPS only - Basic Auth credentials are base64 encoded, not encrypted

---

## Future Enhancements (Optional)

- IP allowlisting for Postmark webhook IPs (see POSTMARK_SETUP.md)
- Dedicated webhook monitoring/alerting
