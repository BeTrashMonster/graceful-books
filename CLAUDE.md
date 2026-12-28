# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Summary

Audacious Money is a local-first accounting platform targeting entrepreneurs who find traditional accounting software intimidating. The project prioritizes:

1. **User data sovereignty** - Data stored locally on user's device, never sent to our servers
2. **Progressive empowerment** through phase-based feature disclosure
3. **Judgment-free education** with patient, supportive communication
4. **GAAP compliance** beneath an accessible interface
5. **Social impact** through built-in charitable giving ($5/month to user-selected charity)

## Project Status

**Current Phase:** Pre-implementation / Planning
- No source code exists yet
- Complete specifications in `SPEC.md`
- Detailed implementation roadmap in `ROADMAP.md`
- Business overview in `README.md`

## Key Technical Concepts

### Data Architecture
- **Local storage:** All financial data stored locally on user's device (IndexedDB)
- **Server data:** Our servers hold only account info (email, company name, support key, product tier) and billing
- **Backup encryption:** Backup files are encrypted with a user passphrase using Argon2id key derivation
- **Backup passphrase:** We never receive or store the backup passphrase

### Local-First Data Architecture
- Primary data store is client-side (IndexedDB/SQLite)
- Full functionality works offline
- Sync queue for changes made while offline
- CRDTs (Conflict-free Replicated Data Types) for automatic conflict resolution
- Supports both hosted relay and self-hosted relay options

### Progressive Feature Disclosure
- All features technically available from day one
- UI shows only features relevant to user's current phase (Stabilize/Organize/Build/Grow)
- Hidden features accessible through intentional exploration
- Phase determined by onboarding assessment
- Users can access any feature with "early access" confirmation

### Communication Style
- **Steadiness (S) approach throughout:** Patient, step-by-step, supportive
- Clear expectations and timelines provided
- Reassuring tone that emphasizes stability
- "Take your time with this. Here's exactly what happens next..."
- No assessment needed - consistent experience for all users
- Focus on building confidence through clear guidance

## Architecture Principles

### Security
- Local-first: financial data stays on user's device
- TLS 1.3+ for all server communication
- Backup files encrypted with AES-256-GCM, key derived via Argon2id
- Audit trail for all financial changes (immutable, 7-year retention)

### User Experience
- **Delight over duty:** Make bookkeeping feel satisfying, not punishing
- **Plain English:** "Money customers owe you" not "Accounts Receivable"
- **Micro-celebrations:** Confetti for milestones, satisfying animations for completions
- **Never blame users:** Errors are "Oops! Something unexpected happened" not "Invalid input"
- **WCAG 2.1 AA compliance** minimum for all UI

### Performance Targets
- Page load: <2 seconds
- Transaction save: <500ms
- Report generation: <5 seconds (standard), <30 seconds (complex)
- Backup creation: <30 seconds (including encryption)

## Development Phases

The `ROADMAP.md` uses a group-based structure optimized for parallel development:

### Phase 1: The Foundation (Groups A-C)
- Database schema, local-first data store
- Authentication, UI component library, application shell
- Chart of accounts, basic transactions, dashboard
- Business phase assessment and checklist generation
- User preferences and settings storage

### Phase 2: First Steps (Groups D-E)
- Guided onboarding experiences
- Bank reconciliation
- Basic reporting (P&L, Balance Sheet)
- Invoicing and client management
- Vendor management

### Phase 3: Finding Your Rhythm (Groups F-G)
- Full-featured dashboard
- Classes, categories, tags
- Cash flow reporting, A/R aging, A/P aging
- Journal entries, cash vs. accrual toggle
- Product/service catalog, inventory tracking
- Sales tax management, OCR processing

### Phase 4: Spreading Your Wings (Groups H-I)
- Multi-user support with role-based access
- Key rotation and access revocation
- Client portal, multi-currency
- CRDT conflict resolution
- Activity feeds, comments on transactions

### Phase 5: Reaching for the Stars (Group J)
- 3D financial visualization
- AI-powered insights and forecasting
- Scenario planning
- Financial health score
- Goal tracking, tax prep mode
- Integration hub, mobile app, public API

## Business Phases (User Journey)

Users progress through phases based on assessment:

1. **Stabilize:** Separate accounts, catch up on records (basic features)
2. **Organize:** Consistent processes, proper categorization (core features)
3. **Build:** Advanced features, reporting, forecasting (power features)
4. **Grow:** Multi-entity, analytics, team collaboration (full suite)

## Critical Requirements

### Accounting Compliance
- Full double-entry accounting (complexity hidden from beginners)
- Support both cash and accrual methods
- GAAP-compliant chart of accounts and reporting
- Audit trail for all financial transactions
- Cannot allow unbalanced entries

### Data Integrity
- Journal entries must balance before saving
- Reconciliation must account for all discrepancies
- Deleted records preserved in audit log
- Multi-user conflicts resolved without data loss

### Educational Approach
- Every accounting term has plain English explanation
- "Why do I need this?" tooltips throughout
- Guided walkthroughs for first-time tasks
- Video tutorials embedded contextually
- No judgment for lack of financial literacy

## Delight Opportunities (Joy Engineering)

The roadmap includes "Joy Opportunities" throughout. When implementing features:

- **Celebrate milestones:** First transaction, first invoice, reconciliation streaks
- **Satisfying interactions:** Checkbox bounce, progress bar animations, subtle confetti
- **Encouraging messaging:** "You're building real momentum" not "Task completed"
- **Personality touches:** Database internally called "TreasureChest"
- **Smart defaults:** Pre-fill what you can infer, never make users feel stupid

## Future Integrations

Architecture should support (but not block on):

- Payment processors (Stripe, Square, PayPal)
- E-commerce platforms (Shopify, WooCommerce)
- Direct bank feeds (Plaid or similar)
- Product Costing Tool (separate product, shared auth)
- Open API for third-party integrations

## References

- **Full specification:** See `SPEC.md` (42KB, comprehensive requirements)
- **Implementation roadmap:** See `ROADMAP.md` (45KB, group-based development plan)
- **Business overview:** See `README.md` (pricing, phases, license)

## Technology Stack

- **Frontend:** React 18+ with TypeScript
- **Build Tool:** Vite
- **UI Components:** Custom component library (built from scratch)
- **Local Database:** Dexie.js (IndexedDB wrapper)
- **Encryption:** Web Crypto API with crypto-js for legacy support
- **State Management:** React Context + hooks (expand to Zustand if needed)
- **Styling:** CSS Modules with CSS custom properties
- **Testing:** Vitest + React Testing Library
- **E2E Testing:** Playwright

## Brand & Visual Design

### Color Palette (Autumn/Professional)
The brand uses sophisticated, muted autumn colors - NOT bright spring colors. All UI should feel upscale and professional.

**Primary Brand Colors:**
- **Royal Blue:** #1e3a5f to #2c5282
- **Burgundy:** #742a2a to #9b2c2c
- **Royal Purple:** #4b006e to #6b21a8
- **Forest Green:** #1a4731 to #276749
- **Rust:** #7c2d12 to #9a3412
- **Amber:** #92400e to #b45309
- **Teal:** #134e4a to #0f766e
- **Slate:** #334155 to #475569
- **Gold:** #92400e to #d4af37
- **Navy:** #1e1b4b to #312e81

### Design Guidelines
- **No emojis** - Professional, upscale experience
- **No bright/spring colors** - Avoid bright red (#dc2626), bright green (#16a34a), bright blue (#2563eb), etc.
- **Sophisticated gradients** - Use the brand colors in subtle gradients
- **Professional typography** - Clean, readable, confident
- **Empowering tone** - Users should feel excited and capable, not childish
- **Subtle animations** - Smooth, professional transitions (not bouncy or playful)

## Important Notes for Agents

1. **Tech stack chosen** - React + TypeScript + Vite with custom components
2. **Follow the roadmap groups** - Group A items can be done in parallel, Group B requires Group A, etc.
3. **Local-first architecture** - Financial data stays on user's device, never sent to our servers
4. **Delight is a feature** - User experience joy is as important as functionality
5. **Steadiness communication only** - Patient, supportive, step-by-step tone throughout
6. **Plain English** - Avoid accounting jargon without explanation
7. **GAAP compliance** - Beneath the friendly UI, accounting must be professional-grade
8. **Accessibility first** - WCAG 2.1 AA compliance is not optional
9. **SECURITY: Before running `npm install`, ALWAYS run `npm audit` first** - See `NPM_INSTALL_CHECKLIST.md` for detailed security protocol.
10. **Brand colors only** - Use the autumn/professional color palette. No bright spring colors or emojis.

## TypeScript Conventions

### Truthy vs Existence Checks

When checking array elements or optional values, understand the difference:

| Check | Skips | Use when |
|-------|-------|----------|
| `if (value)` | `undefined`, `null`, `""`, `0`, `false` | Empty string/zero are invalid in this context |
| `if (value !== undefined)` | Only `undefined` | Empty string/zero are valid values |
| `value ?? fallback` | Only `undefined`/`null` | Need nullish coalescing |
| `value \|\| fallback` | All falsy values | Intentionally replacing falsy with default |

**Domain-specific conventions in this codebase:**

- **Variant/category names:** Truthy checks (`if (variant)`) are intentional. Empty strings are not valid identifiers for product variants, categories, or account names. These are user-entered business identifiers where "" is meaningless.
- **Form validation:** Empty strings after `.trim()` are invalid input, so truthy checks are correct.
- **Numeric calculations:** `|| 0` patterns are intentional for converting `undefined`/`NaN` to zero.
- **Display strings:** `|| ''` patterns are intentional for showing empty string instead of "undefined".

**Do NOT "fix" these patterns** unless you have confirmed the domain allows falsy values as valid data.

## Database Types: Single Source of Truth

### Canonical Type File

**`src/types/database.types.ts`** is the SINGLE SOURCE OF TRUTH for all database entity types.

**CRITICAL:** All code that interacts with database entities MUST import types from this file. Do NOT create duplicate type definitions elsewhere.

```typescript
// CORRECT - Import from the canonical source
import { Account, Transaction, Contact, AccountType, TransactionStatus } from '../types/database.types';

// WRONG - Do NOT create local type definitions
interface Account { ... } // NEVER do this
type Transaction = { ... } // NEVER do this
```

### Field Naming Convention: snake_case

All database fields use **snake_case** (not camelCase):

| Correct (snake_case) | Wrong (camelCase) |
|---------------------|-------------------|
| `company_id` | `companyId` |
| `created_at` | `createdAt` |
| `updated_at` | `updatedAt` |
| `deleted_at` | `deletedAt` |
| `parent_id` | `parentId` |
| `account_id` | `accountId` |
| `transaction_id` | `transactionId` |
| `account_number` | `accountNumber` |
| `version_vector` | `versionVector` |

### Enum Value Convention: UPPERCASE

All enum values use **UPPERCASE** strings:

```typescript
// CORRECT - Use enum references
account.type === AccountType.ASSET
transaction.status === TransactionStatus.POSTED
contact.type === ContactType.CUSTOMER

// WRONG - Do NOT use lowercase strings or 'as any' casts
account.type === 'asset'           // WRONG
account.type === ('ASSET' as any)  // WRONG - bypasses type safety
```

**Standard Enums:**
- `AccountType`: `ASSET`, `LIABILITY`, `EQUITY`, `INCOME`, `EXPENSE`, `COGS`, `OTHER_INCOME`, `OTHER_EXPENSE`
- `TransactionStatus`: `DRAFT`, `PENDING`, `POSTED`, `VOID`, `RECONCILED`
- `ContactType`: `CUSTOMER`, `VENDOR`, `EMPLOYEE`, `OTHER`
- `ReconciliationStatus`: `IN_PROGRESS`, `COMPLETED`, `CANCELLED`

### Timestamp Convention: Unix Milliseconds (number)

All timestamps are stored as **Unix milliseconds (number)**, NOT Date objects:

```typescript
// CORRECT
created_at: number;    // Unix timestamp in milliseconds
updated_at: number;    // Unix timestamp in milliseconds
deleted_at: number | null;  // null if not deleted

// WRONG
createdAt: Date;       // Wrong field name AND wrong type
created_at: Date;      // Wrong type - should be number
```

**Converting timestamps:**
```typescript
// To store: Date → number
const timestamp = Date.now();  // or: new Date().getTime()

// To display: number → Date
const date = new Date(entity.created_at);
```

### Balance Convention: string (for decimal precision)

Account balances are stored as **strings** to preserve decimal precision:

```typescript
// CORRECT
balance: string;  // "1234.56" - preserves precision

// WRONG
balance: number;  // 1234.56 - may lose precision
```

Use `Decimal.js` for calculations, convert to string for storage.

### Boolean Fields: Use `active` (not `isActive`)

```typescript
// CORRECT
active: boolean;

// WRONG
isActive: boolean;
```

### Nullable Fields: Use `| null` (not `?` for database fields)

For database fields that can be null:

```typescript
// CORRECT - explicit null
description: string | null;
parent_id: string | null;

// OK for optional fields not stored in DB
subType?: string;  // Optional, may be undefined
```

### CRDT Support: version_vector

Mutable entities include a `version_vector` for conflict resolution:

```typescript
interface Account {
  // ... other fields
  version_vector: VersionVector;  // { [device_id: string]: number }
}
```

### Two Databases

The application has two Dexie databases:

1. **TreasureChest** (`src/store/database.ts`) - Main bookkeeping application
2. **GracefulBooksDB** (`src/db/database.ts`) - CPU (Product Costing) tool

Both databases use types from `src/types/database.types.ts`.

### API vs Database Types

**Database types** (snake_case) are for IndexedDB storage.
**API types** (camelCase) are for external API responses.

When data flows from API to database, transform at the boundary:

```typescript
// API response (camelCase)
const apiCharity = await fetchCharity();  // { shortDescription: "..." }

// Transform for database storage (snake_case)
const dbCharity: Charity = {
  ...apiCharity,
  short_description: apiCharity.shortDescription,
  // ... other transformations
};
```

### Type Guards

Runtime validation is available via `src/types/typeGuards.ts`:

```typescript
import { isAccount, isTransaction, validateAccount } from '../types/typeGuards';

// Type guard usage
if (isAccount(data)) {
  // data is now typed as Account
}

// Validation with detailed errors
const result = validateAccount(data);
if (!result.valid) {
  console.error(result.errors);
}
```

### Quick Reference

| Aspect | Convention |
|--------|------------|
| Field names | `snake_case` |
| Enum values | `UPPERCASE` |
| Timestamps | `number` (Unix ms) |
| Balances | `string` (decimal precision) |
| Booleans | `active` not `isActive` |
| Nullables | `type \| null` |
| Import from | `src/types/database.types.ts` |
| Do NOT use | `as any` casts for enums |
