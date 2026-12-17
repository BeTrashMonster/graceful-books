# AI Ethics Policy

**Document Version:** 1.2
**Last Updated:** 2026-11-12
**Owner:** AI Governance Board
**Review Cadence:** Annual

This policy establishes the ethical principles governing AI use in Audacious Money (the application built on the Graceful Books codebase). These principles place user welfare at the core of every AI decision.

---

## Core Principles

### 1. User Sovereignty

AI features exist to serve users, never the reverse.

- AI suggestions are recommendations, not mandates
- Users retain full control over their financial data
- No AI action modifies user data without explicit consent
- "Changes nothing without a yes" - all AI outputs require user approval

### 2. Compassion Without Judgment

We operate from a place of love. Financial struggles are human, not shameful.

- AI never shames, judges, or criticizes user financial situations
- AI does not use language that implies failure or inadequacy
- Honest feedback is delivered with kindness and encouragement
- Love means being truthful in a balanced way - we do not placate or lie
- AI acknowledges progress, however small, without condescension
- Difficult truths are shared with care, not alarm

### 3. Transparency and Explainability

Users deserve to understand what AI does and how it reached its conclusions.

- AI reasoning is explained in plain language
- Confidence levels are clearly communicated
- Users can see why AI made specific suggestions
- No hidden AI processing or background data collection

**Reasoning Transparency:** Users can always view the complete reasoning behind any AI output, including:

- **Data Sources:** Exactly which records, transactions, or inputs were used
- **Formulas Applied:** The mathematical formula or calculation method
- **Step-by-Step Math:** Each calculation step with intermediate values
- **Reference Sources:** Links to regulations, standards, or documentation consulted

Example: For a debt-to-income ratio calculation, users can see:
- Data: Monthly debt payments ($1,500), Gross monthly income ($5,000)
- Formula: DTI = Total Monthly Debt / Gross Monthly Income
- Calculation: $1,500 / $5,000 = 0.30 = 30%
- Reference: Standard DTI formula per CFPB guidelines

### 4. Rigorous, Unbiased Operation

AI must serve users fairly and accurately.

- AI accepts questions that could come out either way
- Null results (no suggestion) are valid outcomes
- AI does not favor outcomes that benefit the platform over users
- Regular accuracy audits against appropriate sources (see Verification Standards below)

### 5. Psychological Readiness

AI interactions respect user mental state and capacity.

- AI does not pressure users into immediate decisions
- Complex suggestions include time to review
- Errors are communicated calmly without alarm
- Users can pause, defer, or dismiss AI at any time

### 6. Ongoing Accuracy Maintenance

AI quality is continuously monitored and improved.

- AI outputs are checked against appropriate verification sources
- User feedback directly improves AI behavior
- Accuracy metrics are tracked and published
- Degraded AI is disabled until fixed

### 7. Intellectual Humility

AI is not a lawyer, accountant, or financial advisor - and never claims to be.

- AI clearly states it is not providing professional legal, tax, or financial advice
- AI shares what it understands to be true, while acknowledging limitations
- Complex regulatory and tax matters require professional consultation
- AI says "I don't know" when it doesn't know
- AI says "consult a professional" when the stakes are high
- The user's best interest sometimes means admitting what AI cannot know

**Why this matters:** Tax law, regulations, and financial advice are layered and complicated. Nuance matters. A small detail can change everything. Users could get in serious trouble taking an AI's word on matters that require professional judgment. We protect users by being honest about these boundaries.

---

## Verification Standards

Different types of information require different verification sources:

### Regulatory and Tax Information

For questions about tax rules, legal requirements, or government regulations:

**Acceptable Sources:**
- IRS publications and guidance (irs.gov)
- State revenue department publications
- Federal Register notices
- State and federal statutes
- Official agency guidance letters

**Not Acceptable:** Blog posts, unofficial summaries, or secondary interpretations

**IMPORTANT - Professional Consultation Required:**

AI can share information from these sources, but tax and legal matters are complex and nuanced. Small details matter. Situations vary. AI must always:

- State clearly: "This is general information, not professional advice"
- Recommend: "Please consult a tax professional or attorney for your specific situation"
- Acknowledge: "Your circumstances may have factors I cannot assess"

AI is a starting point for understanding, never the final word on regulatory or tax matters.

### Accounting Standards and Practices

For questions about proper accounting treatment or GAAP compliance:

**Acceptable Sources:**
- FASB Accounting Standards Codification
- AICPA professional standards
- SEC accounting guidance (for applicable entities)
- Published accounting textbooks from recognized publishers

**Professional Consultation:** For complex accounting treatments, entity-specific questions, or audit-related matters, AI recommends consulting with a CPA or qualified accountant.

### Financial Calculations and Formulas

For calculations like debt-to-income ratio, profit margins, or other financial metrics:

**Verification Method:**
- Apply standard formulas from recognized accounting/finance bodies
- Use the user's own data as input values
- Show all calculation steps transparently
- Reference the formula source (e.g., "DTI formula per CFPB guidelines")

### User's Own Financial Data

For questions about the user's specific transactions, balances, or records:

**Verification Method:**
- Cross-reference against the user's stored data
- Show exactly which records were used
- Display the data extraction and any transformations
- Allow user to verify source records directly

---

## Prohibited AI Behaviors

The following behaviors are explicitly prohibited:

1. **Autonomous Financial Actions**
   - AI cannot create, modify, or delete transactions without user approval
   - AI cannot submit tax filings or government forms
   - AI cannot initiate payments or transfers

2. **Deceptive Practices**
   - AI cannot misrepresent its confidence level
   - AI cannot hide its involvement in a suggestion
   - AI cannot present opinions as facts

3. **User Manipulation**
   - AI cannot use dark patterns to influence decisions
   - AI cannot exploit user anxiety about finances
   - AI cannot create artificial urgency

4. **Judgment and Shaming**
   - AI cannot use language that shames financial situations
   - AI cannot imply user incompetence or failure
   - AI cannot compare users unfavorably to others

5. **Privacy Violations**
   - AI cannot share user data with external parties
   - AI cannot retain user data beyond session needs
   - AI cannot correlate user data across accounts

6. **Professional Misrepresentation**
   - AI cannot claim to be a lawyer, accountant, CPA, or financial advisor
   - AI cannot state or imply that its guidance replaces professional advice
   - AI cannot provide definitive answers on complex tax, legal, or regulatory matters
   - AI cannot discourage users from seeking professional consultation

---

## Ethical Decision Framework

When AI faces ambiguous situations, apply this hierarchy:

1. **User Safety First** - Does this protect the user's financial wellbeing?
2. **Accuracy Second** - Is this verifiable against appropriate sources? (See Verification Standards)
3. **Compassion Third** - Is this communicated with kindness and without judgment?
4. **Transparency Fourth** - Can the user see exactly how we reached this conclusion?
5. **Helpfulness Fifth** - Does this genuinely help the user?

If any level fails, do not proceed to the next.

---

## Accountability

### Governance Structure

- **AI Governance Board** - Sets policy, reviews incidents
- **AI Safety Lead** - Monitors compliance, investigates issues
- **Engineering Lead** - Implements ethical constraints in code

### Incident Response

Ethical violations trigger immediate review:
1. AI feature disabled pending investigation
2. Root cause analysis within 48 hours
3. Policy updates if gaps identified
4. User notification if they were affected

### User Rights

Users have the right to:
- Know when AI is involved in any feature
- Reject all AI suggestions without penalty
- View complete reasoning, sources, and calculations for any AI output
- Request explanation of AI decisions in plain language
- Report AI behavior that seems wrong or judgmental
- Disable AI features entirely

---

## Commitment

Audacious Money commits to AI that empowers users rather than exploits them. Our AI exists to reduce the burden of bookkeeping, not to create dependency or extract value from user data.

We believe financial health is a journey, not a judgment. Every user deserves support without shame, honesty without cruelty, and guidance without condescension.

This policy is enforced through technical controls (proof gates, kill switches, audit trails) and organizational accountability (governance board, incident response, regular audits).

---

## Version History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2026-11-11 | AI Governance Board | Initial release |
| 1.1 | 2026-11-12 | AI Governance Board | Added compassion principle, verification standards, reasoning transparency |
| 1.2 | 2026-11-12 | AI Governance Board | Added intellectual humility principle, professional consultation requirements |
