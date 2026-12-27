/**
 * Chart of Accounts Wizard Service
 *
 * Service layer for the COA wizard, integrating with the accounts store
 * and handling batch account creation from templates.
 *
 * Per ACCT-001 and D1: Educational wizard with plain English support
 */

import { batchCreateAccounts } from '../store/accounts'
import { getTemplateById } from '../data/industryTemplates'
import type { CoaWizardData, AccountCustomization, TemplateAccount } from '../types/wizard.types'
import { AccountType } from '../types'
import type { Account as DBAccount } from '../types/database.types'
import type { EncryptionContext } from '../store/receipts'
import { logger } from '../utils/logger'

export interface CreateAccountsFromWizardResult {
  success: boolean
  accountsCreated: number
  errors?: string[]
  createdAccounts?: DBAccount[]
}

/**
 * Create accounts from wizard data
 *
 * Takes the completed wizard data and creates all selected accounts
 * in the chart of accounts.
 */
export async function createAccountsFromWizard(
  companyId: string,
  wizardData: CoaWizardData,
  context?: EncryptionContext
): Promise<CreateAccountsFromWizardResult> {
  try {
    // Get the selected template
    const template = getTemplateById(wizardData.selectedTemplateId || '')

    if (!template) {
      return {
        success: false,
        accountsCreated: 0,
        errors: ['Template not found'],
      }
    }

    // Determine which accounts to create
    const accountsToCreate: Array<Omit<DBAccount, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance' | 'version_vector'>> = []

    // Create accounts from template
    for (const templateAccount of template.accounts) {
      // Check if this account has customizations
      const customization = wizardData.customizations.find(
        c => c.templateAccountName === templateAccount.name
      )

      // Skip if explicitly excluded
      if (customization && !customization.isIncluded) {
        continue
      }

      // Use customized values if available, otherwise use template defaults
      const accountName = customization?.name || templateAccount.name
      const accountNum = customization?.accountNumber || templateAccount.accountNumber
      const description = customization?.description || templateAccount.description

      accountsToCreate.push({
        company_id: companyId,
        name: accountName,
        account_number: accountNum || null,
        type: templateAccount.type,
        description: description || null,
        active: true,
        parent_id: null,
      })
    }

    // Add custom accounts created by user
    for (const customAccount of wizardData.customAccounts) {
      accountsToCreate.push({
        company_id: companyId,
        name: customAccount.name,
        account_number: customAccount.accountNumber || null,
        type: customAccount.type,
        description: customAccount.description || null,
        active: true,
        parent_id: null,
      })
    }

    // Batch create all accounts
    logger.info('Creating accounts from wizard', {
      companyId,
      templateId: template.id,
      accountCount: accountsToCreate.length,
    })

    const batchResult = await batchCreateAccounts(companyId, accountsToCreate, context)

    // Check results
    if (batchResult.failed.length > 0) {
      logger.warn('Some accounts failed to create', {
        failedCount: batchResult.failed.length,
        errors: batchResult.failed.map(f => f.error.message),
      })
    }

    return {
      success: batchResult.successful.length > 0,
      accountsCreated: batchResult.successful.length,
      errors: batchResult.failed.length > 0 ? batchResult.failed.map(f => f.error.message) : undefined,
      createdAccounts: batchResult.successful,
    }
  } catch (error) {
    logger.error('Failed to create accounts from wizard', { error })
    return {
      success: false,
      accountsCreated: 0,
      errors: [error instanceof Error ? error.message : 'Unknown error'],
    }
  }
}

/**
 * Initialize customizations from template
 *
 * Creates default customization entries for all template accounts,
 * making it easy for users to modify them.
 */
export function initializeCustomizationsFromTemplate(
  templateId: string
): AccountCustomization[] {
  const template = getTemplateById(templateId)

  if (!template) {
    return []
  }

  return template.accounts.map((account: TemplateAccount) => ({
    templateAccountName: account.name,
    name: account.name,
    accountNumber: account.accountNumber,
    description: account.description,
    isIncluded: account.isDefault, // Default accounts are included by default
  }))
}

/**
 * Get account count by type from wizard data
 *
 * Helpful for showing summary statistics in the review step
 */
export function getAccountCountsByType(
  wizardData: CoaWizardData
): Record<AccountType, number> {
  const template = getTemplateById(wizardData.selectedTemplateId || '')

  const counts: Record<AccountType, number> = {
    [AccountType.ASSET]: 0,
    [AccountType.LIABILITY]: 0,
    [AccountType.EQUITY]: 0,
    [AccountType.INCOME]: 0,
    [AccountType.EXPENSE]: 0,
    [AccountType.COGS]: 0,
    [AccountType.OTHER_INCOME]: 0,
    [AccountType.OTHER_EXPENSE]: 0,
  }

  if (!template) {
    return counts
  }

  // Count template accounts
  for (const account of template.accounts) {
    const customization = wizardData.customizations.find(
      c => c.templateAccountName === account.name
    )

    // Only count if included (or no customization exists)
    if (!customization || customization.isIncluded) {
      counts[account.type]++
    }
  }

  // Count custom accounts
  for (const account of wizardData.customAccounts) {
    counts[account.type]++
  }

  return counts
}

/**
 * Validate wizard data before creation
 *
 * Ensures all required fields are present and valid
 */
export function validateWizardData(
  wizardData: CoaWizardData
): { valid: boolean; errors: string[] } {
  const errors: string[] = []

  // Must have a template selected
  if (!wizardData.selectedTemplateId) {
    errors.push('No template selected')
  }

  // Validate template exists
  const template = getTemplateById(wizardData.selectedTemplateId || '')
  if (!template) {
    errors.push('Invalid template ID')
  }

  // Check that at least some accounts will be created
  const accountCounts = getAccountCountsByType(wizardData)
  const totalAccounts = Object.values(accountCounts).reduce((sum, count) => sum + count, 0)

  if (totalAccounts === 0) {
    errors.push('Must include at least one account')
  }

  // Validate custom accounts
  for (const customAccount of wizardData.customAccounts) {
    if (!customAccount.name || customAccount.name.trim().length === 0) {
      errors.push('Custom account missing name')
    }
    if (!customAccount.type) {
      errors.push('Custom account missing type')
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  }
}

/**
 * Get plain English summary of what will be created
 *
 * Used in the review step to show user-friendly descriptions
 */
export function getWizardSummary(wizardData: CoaWizardData): {
  templateName: string
  totalAccounts: number
  breakdown: Array<{ type: string; count: number; description: string }>
} {
  const template = getTemplateById(wizardData.selectedTemplateId || '')
  const counts = getAccountCountsByType(wizardData)

  const typeDescriptions: Record<AccountType, string> = {
    [AccountType.ASSET]: 'Things your business owns',
    [AccountType.LIABILITY]: 'Money your business owes',
    [AccountType.EQUITY]: "Your ownership stake",
    [AccountType.INCOME]: 'Money coming in',
    [AccountType.EXPENSE]: 'Operating costs',
    [AccountType.COGS]: 'Direct costs of sales',
    [AccountType.OTHER_INCOME]: 'Non-operating income',
    [AccountType.OTHER_EXPENSE]: 'Non-operating expenses',
  }

  const breakdown = Object.entries(counts)
    .filter(([_, count]) => count > 0)
    .map(([type, count]) => ({
      type,
      count,
      description: typeDescriptions[type as AccountType],
    }))

  return {
    templateName: template?.friendlyName || 'Unknown Template',
    totalAccounts: Object.values(counts).reduce((sum, count) => sum + count, 0),
    breakdown,
  }
}
