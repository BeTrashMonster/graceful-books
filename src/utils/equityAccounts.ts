/**
 * Equity Account Generation Utilities
 *
 * Generates appropriate equity accounts based on entity type.
 * Ensures GAAP compliance and proper tax reporting structure.
 *
 * IMPORTANT: C-Corp and S-Corp use ONLY Retained Earnings.
 * Common Stock is NOT supported - this software targets small businesses
 * that would not have issued stock.
 */

import { AccountType } from '../types'
import type { EntityType, Owner, Account } from '../types'

/**
 * Generate equity accounts based on entity type and ownership structure
 *
 * @param entityType - Legal structure of the business
 * @param owners - List of owners/members/partners with ownership percentages
 * @param companyId - Company identifier
 * @returns Array of equity account templates ready for creation
 */
export function generateEquityAccounts(
  entityType: EntityType,
  owners: Owner[],
  companyId: string
): Omit<Account, 'id' | 'balance' | 'created_at' | 'updated_at' | 'deleted_at' | 'version_vector' | 'parent_id'>[] {
  const accounts: Omit<Account, 'id' | 'balance' | 'created_at' | 'updated_at' | 'deleted_at' | 'version_vector' | 'parent_id'>[] = []
  let accountNumber = 3000

  switch (entityType) {
    case 'sole-proprietorship':
      // Sole proprietorship uses Owner's Capital and Owner's Draw
      accounts.push({
        company_id: companyId,
        name: "Owner's Capital",
        account_number: String(accountNumber),
        type: AccountType.EQUITY,
        description: 'Capital invested by the owner',
        active: true,
      })
      accountNumber += 100

      accounts.push({
        company_id: companyId,
        name: "Owner's Draw",
        account_number: String(accountNumber),
        type: AccountType.EQUITY,
        description: 'Money withdrawn by owner for personal use',
        active: true,
      })
      accountNumber += 100

      // Flex Account for personal/business fund mixing
      // Use owner name if available, otherwise generic
      if (owners.length > 0 && owners[0]) {
        accounts.push({
          company_id: companyId,
          name: `${owners[0].name} - Flex Account (${owners[0].ownershipPercentage}%)`,
          account_number: String(accountNumber),
          type: AccountType.EQUITY,
          subType: 'flex-account',
          description: `Tracks when ${owners[0].name} uses personal funds for business or business funds for personal use`,
          active: true,
        })
      } else {
        accounts.push({
          company_id: companyId,
          name: "Owner's Flex Account",
          account_number: String(accountNumber),
          type: AccountType.EQUITY,
          subType: 'flex-account',
          description: 'Tracks when personal funds are used for business or business funds for personal use',
          active: true,
        })
      }
      accountNumber += 100
      break

    case 'single-member-llc':
      // Single-member LLC uses Member's Capital and Member's Draw
      accounts.push({
        company_id: companyId,
        name: "Member's Capital",
        account_number: String(accountNumber),
        type: AccountType.EQUITY,
        description: 'Capital invested by the member',
        active: true,
      })
      accountNumber += 100

      accounts.push({
        company_id: companyId,
        name: "Member's Draw",
        account_number: String(accountNumber),
        type: AccountType.EQUITY,
        description: 'Money withdrawn by member for personal use',
        active: true,
      })
      accountNumber += 100

      // Flex Account for personal/business fund mixing
      // Use owner name if available, otherwise generic
      if (owners.length > 0 && owners[0]) {
        accounts.push({
          company_id: companyId,
          name: `${owners[0].name} - Flex Account (${owners[0].ownershipPercentage}%)`,
          account_number: String(accountNumber),
          type: AccountType.EQUITY,
          subType: 'flex-account',
          description: `Tracks when ${owners[0].name} uses personal funds for business or business funds for personal use`,
          active: true,
        })
      } else {
        accounts.push({
          company_id: companyId,
          name: "Member's Flex Account",
          account_number: String(accountNumber),
          type: AccountType.EQUITY,
          subType: 'flex-account',
          description: 'Tracks when personal funds are used for business or business funds for personal use',
          active: true,
        })
      }
      accountNumber += 100
      break

    case 'multi-member-llc':
    case 'partnership': {
      // Multi-member LLC and Partnership use individual capital accounts for each member/partner
      const capitalLabel = entityType === 'multi-member-llc' ? 'Member' : 'Partner'

      owners.forEach((owner, _index) => {
        accounts.push({
          company_id: companyId,
          name: `${owner.name} - ${capitalLabel} Capital (${owner.ownershipPercentage}%)`,
          account_number: String(accountNumber),
          type: AccountType.EQUITY,
          description: `${capitalLabel} capital account for ${owner.name} (${owner.ownershipPercentage}% ownership)`,
          active: true,
        })
        accountNumber += 10 // Use increments of 10 to allow for future additions
      })

      // Add distributions account
      accountNumber = 3100
      owners.forEach((owner, _index) => {
        accounts.push({
          company_id: companyId,
          name: `${owner.name} - ${capitalLabel} Distributions (${owner.ownershipPercentage}%)`,
          account_number: String(accountNumber),
          type: AccountType.EQUITY,
          description: `Distributions to ${owner.name}`,
          active: true,
        })
        accountNumber += 10
      })

      // Add Flex Accounts for each owner
      accountNumber = 3200
      owners.forEach((owner, _index) => {
        accounts.push({
          company_id: companyId,
          name: `${owner.name} - Flex Account (${owner.ownershipPercentage}%)`,
          account_number: String(accountNumber),
          type: AccountType.EQUITY,
          subType: 'flex-account',
          description: `Tracks when ${owner.name} uses personal funds for business or business funds for personal use`,
          active: true,
        })
        accountNumber += 10
      })
      break
    }

    case 'c-corp':
    case 's-corp':
      // C-Corp and S-Corp use ONLY Retained Earnings
      // NO Common Stock - this software targets small businesses without stock issuance
      accounts.push({
        company_id: companyId,
        name: 'Retained Earnings',
        account_number: '3900',
        type: AccountType.EQUITY,
        description: 'Accumulated earnings retained in the corporation',
        active: true,
      })
      break
  }

  // All entity types get Retained Earnings (unless already added for corps)
  if (entityType !== 'c-corp' && entityType !== 's-corp') {
    accounts.push({
      company_id: companyId,
      name: 'Retained Earnings',
      account_number: '3900',
      type: AccountType.EQUITY,
      description: 'Accumulated profits retained in the business',
      active: true,
    })
  }

  return accounts
}

/**
 * Get equity account labels for display based on entity type
 */
export function getEquityAccountLabels(entityType: EntityType): {
  capitalLabel: string
  distributionLabel: string
  hasIndividualAccounts: boolean
} {
  switch (entityType) {
    case 'sole-proprietorship':
      return {
        capitalLabel: "Owner's Capital",
        distributionLabel: "Owner's Draw",
        hasIndividualAccounts: false,
      }

    case 'single-member-llc':
      return {
        capitalLabel: "Member's Capital",
        distributionLabel: "Member's Draw",
        hasIndividualAccounts: false,
      }

    case 'multi-member-llc':
      return {
        capitalLabel: "Member Capital",
        distributionLabel: "Member Distributions",
        hasIndividualAccounts: true,
      }

    case 'partnership':
      return {
        capitalLabel: "Partner Capital",
        distributionLabel: "Partner Distributions",
        hasIndividualAccounts: true,
      }

    case 'c-corp':
    case 's-corp':
      return {
        capitalLabel: "Retained Earnings",
        distributionLabel: "Dividends/Distributions",
        hasIndividualAccounts: false,
      }
  }
}

/**
 * Validate ownership percentages sum to 100%
 */
export function validateOwnership(owners: Owner[]): { valid: boolean; error?: string } {
  if (owners.length === 0) {
    return { valid: false, error: 'At least one owner is required' }
  }

  const totalPercentage = owners.reduce((sum, owner) => sum + owner.ownershipPercentage, 0)

  if (Math.abs(totalPercentage - 100) > 0.01) {
    return {
      valid: false,
      error: `Ownership percentages must sum to 100% (currently ${totalPercentage.toFixed(2)}%)`
    }
  }

  return { valid: true }
}

/**
 * Split an opening balance amount across owners based on ownership percentage
 */
export function splitOpeningBalance(
  totalAmount: number,
  owners: Owner[]
): Map<string, number> {
  const splits = new Map<string, number>()

  owners.forEach(owner => {
    const ownerAmount = Math.round(totalAmount * (owner.ownershipPercentage / 100))
    splits.set(owner.id, ownerAmount)
  })

  return splits
}
