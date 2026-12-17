# AI Security Policy

**Document Version:** 1.1
**Last Updated:** 2026-11-12
**Owner:** Security Team
**Review Cadence:** Quarterly

This policy establishes mandatory security requirements for all AI features in Audacious Money (the application built on the Graceful Books codebase). User protection is the primary objective - AI must be constrained to prevent harm.

---

## Foundational Security Principle

**AI is untrusted by default.**

All AI outputs pass through security controls before reaching users or affecting data. AI cannot bypass these controls under any circumstances.

---

## Mandatory Security Controls

### 1. Proof Gate Validation

Every AI suggestion must pass the Proof Gate before user review.

**Requirements:**
- All accounting invariants verified (debits = credits)
- No future-dated transactions
- Amounts within reasonable bounds
- Categories from approved list only
- Refunds do not exceed originals

**Enforcement:**
- Proof Gate failures block AI output completely
- Failed suggestions logged but never shown to users
- No bypass mechanism exists in production

### 2. Staging Area Isolation

AI suggestions exist in isolation until user approval.

**Requirements:**
- AI suggestions stored separately from live data
- No automatic application of AI outputs
- Users explicitly approve, modify, or reject each suggestion
- Batch approvals require sampling review

**Enforcement:**
- Database schema enforces staging separation
- No code path from AI to live data without user action
- Audit trail records all staging transitions

### 3. Human-in-the-Loop

No AI action modifies user data autonomously.

**Requirements:**
- Every AI write operation requires user confirmation
- Users can reject any suggestion without consequence
- AI cannot retry rejected suggestions automatically
- Clear "AI suggested this" labeling on all outputs

**Enforcement:**
- UI requires explicit user action for approval
- API rejects AI writes without approval token
- Audit trail includes approval source

### 4. Kill Switch

AI can be disabled instantly when needed.

**Requirements:**
- Single action disables all AI features
- Kill switch accessible to any engineer
- Disabled state persists until explicit re-enable
- Re-enable requires AI Safety Lead approval

**Enforcement:**
- Feature flag controls AI at application entry point
- Kill switch state stored in persistent configuration
- Kill switch activation logged with reason and operator

### 5. Authority Attenuation

AI has minimal permissions, never more.

**Requirements:**
- AI can read transaction data
- AI can suggest changes (not apply them)
- AI cannot delete anything
- AI cannot access settings or admin functions
- AI cannot initiate external communications

**Enforcement:**
- Permission system enforces at service layer
- AI operations scoped to read + suggest only
- Privilege escalation attempts logged and blocked

---

## Input Security

### Sanitization Requirements

All data processed by AI must be sanitized first.

**Patterns Blocked:**
- Prompt injection attempts
- System prompt overrides
- Role-playing instructions
- Encoded payloads
- Delimiter attacks

**Enforcement:**
- Sanitization service runs before AI processing
- Detected attacks logged with full payload
- Suspicious inputs quarantined for review

### Data Minimization

AI receives only necessary information.

**Allowed:**
- Transaction descriptions and amounts
- Account names and types
- Historical patterns (aggregated)

**Blocked:**
- User credentials
- API keys
- Full customer records
- Bank account numbers
- Personally identifiable information

---

## Output Security

### Validation Requirements

AI outputs are validated before display.

**Checks:**
- Output matches expected schema
- No executable content
- No external URLs
- Confidence within valid range
- Explanation present and reasonable

### Confidence Thresholds

Low-confidence outputs receive additional scrutiny.

| Confidence | Treatment |
|------------|-----------|
| >90% | Show suggestion normally |
| 70-90% | Show with "Lower confidence" warning |
| <70% | Require detailed explanation or suppress |

---

## Monitoring & Detection

### Real-Time Monitoring

Security Dashboard tracks AI health continuously.

**Metrics Monitored:**
- Proof Gate failure rate
- User rejection rate
- Confidence score trends
- Input sanitization blocks
- Kill switch status

**Alerting Thresholds:**

| Metric | Warning | Critical |
|--------|---------|----------|
| Proof Gate failures | >5% | >10% |
| User rejections | >30% | >50% |
| Sanitization blocks | >1/hour | >10/hour |

### Audit Requirements

All AI operations are logged.

**Logged Events:**
- Every AI suggestion generated
- Every Proof Gate validation
- Every user approval/rejection
- Every sanitization block
- Every kill switch action

**Retention:** 7 years (accounting standard)

---

## Incident Classification

### Severity Levels

| Level | Description | Response Time |
|-------|-------------|---------------|
| SEV1 | AI took unauthorized action | 15 minutes |
| SEV2 | AI produced dangerous output | 1 hour |
| SEV3 | AI accuracy degradation | 4 hours |
| SEV4 | AI performance issues | 24 hours |

### Response Protocol

1. **SEV1/SEV2:** Activate kill switch immediately
2. **All levels:** Preserve logs and state
3. **All levels:** Notify AI Safety Lead
4. **All levels:** Document timeline

---

## Architecture Requirements

### CaMeL Separation

When AI features are implemented, dual-LLM architecture is required.

**Planner (Trusted):**
- Has tool access
- Never sees raw user data
- Generates extraction instructions

**Quarantine (Untrusted):**
- No tool access
- Processes user data
- Returns structured output only

### Local Processing

AI features operate on local data only.

- No user data sent to external AI services
- AI models run client-side when possible
- Any server-side AI uses ephemeral sessions

---

## Compliance Mapping

| Requirement | NIST AI RMF | OWASP Top 10 | Implementation |
|-------------|-------------|--------------|----------------|
| Proof Gate | MANAGE 1.1 | LLM02 | proofGate.ts |
| Sanitization | MANAGE 2.1 | LLM01 | sanitization.ts |
| Kill Switch | MANAGE 4.1 | - | killSwitch.ts |
| Audit Trail | GOVERN 1.1 | - | AuditChainService.ts |
| Attenuation | MANAGE 2.3 | LLM08 | attenuation.ts |

---

## Policy Violations

Violations of this policy are treated as security incidents.

**Engineering violations:**
- Code review rejection
- Mandatory retraining
- Escalation to Security Lead

**Operational violations:**
- Immediate investigation
- Incident report required
- Policy review triggered

---

## Version History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2026-11-11 | Security Team | Initial release |
| 1.1 | 2026-11-12 | Security Team | Updated application name to Audacious Money |
