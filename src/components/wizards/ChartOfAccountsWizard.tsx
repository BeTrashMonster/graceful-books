/**
 * Chart of Accounts Setup Wizard
 *
 * Guided step-by-step wizard for setting up chart of accounts.
 * Features:
 * - Industry template selection
 * - Account customization
 * - Plain English explanations
 * - Progress tracking and resume capability
 * - Accessible keyboard navigation
 * - Steadiness communication style (patient, step-by-step, supportive)
 */

import { type FC, useState, useEffect, useCallback } from 'react'
import { Button } from '../core/Button'
import { Modal } from '../modals/Modal'
import type { WizardState, CoaWizardData, AccountCustomization, TemplateAccount } from '../../types/wizard.types'
import type { Account as DbAccount } from '../../types/database.types'
import { AccountType } from '../../types/database.types'
import {
  initializeWizardState,
  restoreWizardState,
  navigateToNextStep,
  navigateToPreviousStep,
  updateWizardData,
  saveWizardProgress,
  loadWizardProgress,
  clearWizardProgress,
  calculateWizardProgress,
} from '../../utils/wizardState'
import { INDUSTRY_TEMPLATES, getTemplateById } from '../../data/industryTemplates'
import { batchCreateAccounts, updateAccount } from '../../store/accounts'
import { createTransaction } from '../../store/transactions'
import { getEntityConfig } from '../../data/demoEntityConfig'
import { generateOpeningBalanceJournalEntries, parseDollarsToCents, type OpeningBalanceItem } from '../../utils/openingBalances'
import { generateEquityAccounts } from '../../utils/equityAccounts'
import { useAuth } from '../../contexts/AuthContext'
import { WelcomeStep } from './steps/WelcomeStep'
import { TemplateSelectionStep } from './steps/TemplateSelectionStep'
import { AccountCustomizationStep } from './steps/AccountCustomizationStep'
import { ReviewStep } from './steps/ReviewStep'
import { CompletionStep } from './steps/CompletionStep'
import styles from './ChartOfAccountsWizard.module.css'

/**
 * Extract typed CoaWizardData from generic wizard state data
 * Provides defaults for required fields to ensure type safety
 */
function getCoaWizardData(data: Record<string, unknown>): CoaWizardData {
  return {
    selectedTemplateId: typeof data.selectedTemplateId === 'string' ? data.selectedTemplateId : undefined,
    customizations: Array.isArray(data.customizations) ? data.customizations : [],
    customAccounts: Array.isArray(data.customAccounts) ? data.customAccounts : [],
    customizationFormData: data.customizationFormData && typeof data.customizationFormData === 'object'
      ? data.customizationFormData as CoaWizardData['customizationFormData']
      : undefined,
    openingBalances: Array.isArray(data.openingBalances) ? data.openingBalances : undefined,
  }
}

export interface ChartOfAccountsWizardProps {
  /**
   * Company ID for the wizard
   */
  companyId: string

  /**
   * Called when wizard is completed
   */
  onComplete: (accounts: DbAccount[]) => void

  /**
   * Called when wizard is cancelled
   */
  onCancel: () => void

  /**
   * Whether wizard is shown in a modal
   */
  isModal?: boolean
}

const WIZARD_ID = 'coa-setup'

const WIZARD_STEPS = [
  {
    id: 'welcome',
    title: 'Welcome',
    description: '',
  },
  {
    id: 'template',
    title: 'Choose Template',
    description: '',
  },
  {
    id: 'customize',
    title: 'Customize',
    description: '',
  },
  {
    id: 'review',
    title: 'Review',
    description: 'Look over everything before we create your accounts',
  },
  {
    id: 'complete',
    title: 'All Set!',
    description: 'Your Chart of Accounts is ready',
  },
]

/**
 * Chart of Accounts Setup Wizard Component
 */
export const ChartOfAccountsWizard: FC<ChartOfAccountsWizardProps> = ({
  companyId: propsCompanyId,
  onComplete,
  onCancel,
  isModal = false,
}) => {
  const { companyId: authCompanyId } = useAuth()

  // SECURITY: Use companyId from auth context (with props as fallback for compatibility)
  const companyId = authCompanyId || propsCompanyId

  const [wizardState, setWizardState] = useState<WizardState>(() => {
    // Try to load saved progress
    const saved = loadWizardProgress(WIZARD_ID, companyId)
    if (saved && !saved.isComplete) {
      // Restore from saved progress
      return restoreWizardState(WIZARD_ID, WIZARD_STEPS, saved)
    }
    return initializeWizardState(WIZARD_ID, WIZARD_STEPS)
  })

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [createdAccounts, setCreatedAccounts] = useState<DbAccount[]>([])

  const currentStepIndex = wizardState.steps.findIndex(
    (s) => s.id === wizardState.currentStepId
  )
  const currentStep = wizardState.steps[currentStepIndex]!
  const progressPercent = calculateWizardProgress(wizardState.steps)

  // Save progress whenever state changes
  useEffect(() => {
    const progress = {
      wizardId: WIZARD_ID,
      companyId,
      currentStep: wizardState.currentStepId,
      data: wizardState.data,
      isComplete: !!wizardState.completedAt,
      lastUpdated: wizardState.lastModifiedAt,
      createdAt: wizardState.startedAt,
    }
    saveWizardProgress(progress)
  }, [wizardState, companyId])

  // Scroll to top when step changes
  useEffect(() => {
    // Scroll window (for non-modal usage)
    window.scrollTo({ top: 0, behavior: 'smooth' })

    // Also scroll modal body if in modal
    const modalBody = document.querySelector('[class*="modalBody"]')
    if (modalBody) {
      modalBody.scrollTop = 0
    }
  }, [wizardState.currentStepId])

  const handleNext = useCallback(() => {
    setWizardState((prev) => navigateToNextStep(prev))
  }, [])

  const handleBack = useCallback(() => {
    setWizardState((prev) => navigateToPreviousStep(prev))
  }, [])

  const handleUpdateData = useCallback((updates: Partial<CoaWizardData>) => {
    setWizardState((prev) => updateWizardData(prev, updates))
  }, [])

  const handleTemplateSelect = useCallback((templateId: string) => {
    const template = getTemplateById(templateId)
    if (!template) return

    // Initialize customizations with default accounts
    // EXCLUDE equity accounts - they'll be auto-generated based on entity type
    const customizations: AccountCustomization[] = template.accounts
      .filter((account: TemplateAccount) => account.type !== AccountType.EQUITY)
      .map((account: TemplateAccount) => ({
        templateAccountName: account.name,
        name: account.name,
        accountNumber: account.accountNumber,
        description: account.description,
        isIncluded: account.isDefault,
      }))

    handleUpdateData({
      selectedTemplateId: templateId,
      customizations,
      customAccounts: [],
    })
    handleNext()
  }, [handleUpdateData, handleNext])

  const handleCustomizationsUpdate = useCallback((customizations: AccountCustomization[], formData?: Record<string, unknown>) => {
    console.log('=== handleCustomizationsUpdate CALLED ===')
    console.log('Customizations count:', customizations.length)
    console.log('Form data received:', formData)
    console.log('Has equipment items:', formData?.equipmentItems)
    console.log('Has loans:', formData?.loans)

    handleUpdateData({
      customizations,
      // Cast formData to expected type - actual data matches the shape from AccountCustomizationStep
      customizationFormData: formData as CoaWizardData['customizationFormData']
    })

    console.log('After update, wizard state data:', wizardState.data)
  }, [handleUpdateData, wizardState.data])

  const handleCreateAccounts = useCallback(async () => {
    setIsSubmitting(true)

    try {
      const data = getCoaWizardData(wizardState.data)

      console.log('=== WIZARD handleCreateAccounts CALLED ===')
      console.log('Wizard data:', data)
      console.log('Has customizationFormData:', !!data.customizationFormData)
      if (data.customizationFormData) {
        console.log('Form data keys:', Object.keys(data.customizationFormData))
        console.log('Equipment items:', data.customizationFormData.equipmentItems)
        console.log('Loans:', data.customizationFormData.loans)
      }

      const template = data.selectedTemplateId ? getTemplateById(data.selectedTemplateId) : null

      if (!template) {
        throw new Error('No template selected')
      }

      // Build accounts to create from customizations
      // Using DbAccount type (snake_case) as that's what batchCreateAccounts expects
      type AccountInput = Omit<DbAccount, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance' | 'version_vector'>
      const accountsToCreate: AccountInput[] = []

      // Add customized template accounts
      data.customizations
        .filter((c) => c.isIncluded)
        .forEach((customization) => {
          // Use type directly from customization if available, otherwise look up from template
          let type = customization.type
          let templateDescription = ''

          if (!type) {
            const templateAccount = template.accounts.find(
              (a: TemplateAccount) => a.name === customization.templateAccountName
            )
            if (!templateAccount) return
            type = templateAccount.type
            templateDescription = templateAccount.description
          } else {
            // If we have a type, still try to get the description from template
            const templateAccount = template.accounts.find(
              (a: TemplateAccount) => a.name === customization.templateAccountName
            )
            templateDescription = templateAccount?.description || ''
          }

          accountsToCreate.push({
            company_id: companyId,
            name: customization.name,
            account_number: customization.accountNumber || null,
            type: type,
            description: customization.description || templateDescription || null,
            active: true,
            parent_id: null,
          })
        })

      // Add custom accounts
      if (data.customAccounts) {
        data.customAccounts.forEach((account) => {
          accountsToCreate.push({
            company_id: companyId,
            name: account.name,
            account_number: account.accountNumber || null,
            type: account.type,
            description: account.description || null,
            active: true,
            parent_id: null,
          })
        })
      }

      // Generate and add equity accounts based on entity type
      // These are returned in camelCase format, so we need to map to snake_case
      const entityConfig = getEntityConfig(companyId)
      const equityAccountsCamelCase = generateEquityAccounts(
        entityConfig.entityType,
        entityConfig.owners,
        companyId
      )
      // Map camelCase equity accounts to snake_case format
      equityAccountsCamelCase.forEach((acc) => {
        accountsToCreate.push({
          company_id: acc.company_id,
          name: acc.name,
          account_number: acc.account_number || null,
          type: acc.type,
          subType: acc.subType || null,
          description: acc.description || null,
          active: acc.active,
          parent_id: null,
        })
      })

      // Add "Ask Future Me" expense account - used as offset for opening balances
      // This account starts with "A" so it appears first in P&L, making it easy to find
      accountsToCreate.push({
        company_id: companyId,
        name: 'Ask Future Me',
        account_number: '6000',
        type: AccountType.EXPENSE,
        description: 'Temporary holding account for transactions that need to be categorized. Review and move these to the correct accounts.',
        active: true,
        parent_id: null,
      })

      // Sort accounts alphabetically within each type for clean organization
      // Order by: type, then name (using enum values)
      const typeOrder = [AccountType.ASSET, AccountType.LIABILITY, AccountType.EQUITY, AccountType.INCOME, AccountType.EXPENSE, AccountType.COGS, AccountType.OTHER_INCOME, AccountType.OTHER_EXPENSE]
      accountsToCreate.sort((a, b) => {
        const typeIndexA = typeOrder.indexOf(a.type)
        const typeIndexB = typeOrder.indexOf(b.type)

        if (typeIndexA !== typeIndexB) {
          return typeIndexA - typeIndexB
        }

        // Within same type, sort alphabetically by name
        return a.name.localeCompare(b.name)
      })

      // SECURITY: Pass companyId for authorization check
      // Create accounts in batch
      const result = await batchCreateAccounts(companyId, accountsToCreate)

      if (result.failed.length > 0) {
        console.error('Some accounts failed to create:', result.failed)
        // Still proceed if at least some succeeded
      }

      setCreatedAccounts(result.successful)

      // Create opening balance journal entries if we have form data with balances
      console.log('=== OPENING BALANCE CHECK ===')
      console.log('data.customizationFormData exists:', !!data.customizationFormData)
      console.log('data.customizationFormData:', data.customizationFormData)

      if (data.customizationFormData) {
        const formData = data.customizationFormData
        const openingBalances: OpeningBalanceItem[] = []
        const createdAccountsMap = new Map(result.successful.map(acc => [acc.name, acc]))

        console.log('Created accounts map:', Array.from(createdAccountsMap.keys()))
        console.log('formData.includeEquipment:', formData.includeEquipment)
        console.log('formData.equipmentItems:', formData.equipmentItems)
        console.log('formData.loans:', formData.loans)

        // Extract equipment opening balances
        if (formData.includeEquipment && formData.equipmentItems) {
          console.log('Processing equipment items:', formData.equipmentItems)
          formData.equipmentItems.forEach((item) => {
            console.log('Equipment item:', item, 'has name:', !!item.name.trim(), 'has value:', !!item.value, 'has date:', !!item.date)
            if (item.name.trim() && item.value && item.date) {
              const account = createdAccountsMap.get(item.name.trim())
              console.log('Found account for equipment:', account)
              if (account) {
                const openingBalance = {
                  accountId: account.id,
                  accountName: account.name,
                  amount: parseDollarsToCents(item.value),
                  date: new Date(item.date),
                  type: 'equipment' as const,
                }
                console.log('Adding equipment opening balance:', openingBalance)
                openingBalances.push(openingBalance)
              }
            }
          })
        }

        // Credit cards no longer have opening balances - handled in reconciliation

        // Extract loan opening balances
        if (formData.loans) {
          formData.loans.forEach((loan) => {
            if (loan.name.trim() && loan.balance && loan.date) {
              const account = createdAccountsMap.get(loan.name.trim())
              if (account) {
                openingBalances.push({
                  accountId: account.id,
                  accountName: account.name,
                  amount: parseDollarsToCents(loan.balance),
                  date: new Date(loan.date),
                  type: 'loan',
                })
              }
            }
          })
        }

        // Create journal entries if we have opening balances
        console.log('=== OPENING BALANCES COLLECTED ===')
        console.log('Opening balances count:', openingBalances.length)
        console.log('Opening balances:', openingBalances)

        if (openingBalances.length > 0) {
          // Find the "Ask Future Me" account to use as offset
          const askFutureMeAccount = result.successful.find(
            (acc) => acc.name === 'Ask Future Me'
          )

          if (!askFutureMeAccount) {
            console.error('Ask Future Me account not found - cannot create opening balance entries')
          } else {
            console.log('[ChartOfAccountsWizard] === CREATING TRANSACTIONS ===')
            console.log('[ChartOfAccountsWizard] Using companyId:', companyId)
            console.log('Creating opening balance journal entries:', {
              companyId,
              openingBalancesCount: openingBalances.length,
              openingBalances,
              askFutureMeAccount: { id: askFutureMeAccount.id, name: askFutureMeAccount.name },
            })

            // askFutureMeAccount is already in the correct snake_case format
            // Just use it directly for journal entry generation
            const journalEntries = generateOpeningBalanceJournalEntries(
              openingBalances,
              askFutureMeAccount,
              companyId
            )

            console.log('Generated journal entries:', journalEntries)

            // Create each journal entry
            for (const entry of journalEntries) {
              console.log('Creating journal entry:', entry)
              const entryResult = await createTransaction(entry)
              if (!entryResult.success) {
                console.error('Failed to create opening balance entry:', entryResult.error)
              } else {
                console.log('Successfully created journal entry:', entryResult.data)
              }
            }

            // Update account balances to reflect opening balances
            // This ensures the account.balance field matches the journal entries
            for (const item of openingBalances) {
              // Convert cents to dollars for the balance field (stored as string)
              const balanceInDollars = (item.amount / 100).toString()
              console.log(`Updating account ${item.accountName} balance to ${balanceInDollars}`)
              const updateResult = await updateAccount(item.accountId, companyId, {
                balance: balanceInDollars,
              })
              if (!updateResult.success) {
                console.error(`Failed to update account balance for ${item.accountName}:`, updateResult.error)
              }
            }
          }
        }
      }

      handleNext()
    } catch (error) {
      console.error('Failed to create accounts:', error)
      alert('Something went wrong while creating your accounts. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }, [wizardState.data, companyId, handleNext])

  const handleComplete = useCallback(() => {
    // Clear saved progress
    clearWizardProgress(WIZARD_ID, companyId)
    onComplete(createdAccounts)
  }, [companyId, createdAccounts, onComplete])

  const handleCancel = useCallback(() => {
    // Optionally save progress on cancel (already saved via useEffect)
    onCancel()
  }, [onCancel])

  const renderStep = () => {
    const data = getCoaWizardData(wizardState.data)

    switch (currentStep.id) {
      case 'welcome':
        return <WelcomeStep onNext={handleNext} />

      case 'template':
        return (
          <TemplateSelectionStep
            templates={INDUSTRY_TEMPLATES}
            selectedTemplateId={data.selectedTemplateId}
            onSelect={handleTemplateSelect}
            onBack={handleBack}
          />
        )

      case 'customize':
        return (
          <AccountCustomizationStep
            template={data.selectedTemplateId ? getTemplateById(data.selectedTemplateId) : undefined}
            customizations={data.customizations || []}
            savedFormData={data.customizationFormData}
            onUpdate={handleCustomizationsUpdate}
            onNext={handleNext}
            onBack={handleBack}
          />
        )

      case 'review':
        return (
          <ReviewStep
            template={data.selectedTemplateId ? getTemplateById(data.selectedTemplateId) : undefined}
            customizations={data.customizations || []}
            customAccounts={data.customAccounts || []}
            onConfirm={handleCreateAccounts}
            onBack={handleBack}
            isSubmitting={isSubmitting}
          />
        )

      case 'complete':
        return (
          <CompletionStep
            accountCount={createdAccounts.length}
            onComplete={handleComplete}
          />
        )

      default:
        return null
    }
  }

  const content = (
    <div className={styles.wizard} role="dialog" aria-labelledby="wizard-title">
      {/* Progress Indicator */}
      <div className={styles.progressBar} role="progressbar" aria-valuenow={progressPercent} aria-valuemin={0} aria-valuemax={100}>
        <div className={styles.progressFill} style={{ width: `${progressPercent}%` }} />
      </div>

      {/* Step Indicators */}
      <div className={styles.stepIndicators} role="tablist">
        {wizardState.steps.map((step, index) => (
          <div
            key={step.id}
            className={`${styles.stepIndicator} ${
              step.status === 'completed' ? styles.completed :
              step.status === 'active' ? styles.active :
              styles.pending
            }`}
            role="tab"
            aria-selected={step.status === 'active'}
            aria-label={`Step ${index + 1}: ${step.title}`}
          >
            <div className={styles.stepNumber}>
              {step.status === 'completed' ? '✓' : index + 1}
            </div>
            <div className={styles.stepLabel}>{step.title}</div>
          </div>
        ))}
      </div>

      {/* Step Content */}
      <div className={styles.stepContent} role="tabpanel">
        {currentStep.description && (
          <>
            <h2 id="wizard-title" className={styles.stepTitle}>
              {currentStep.title}
            </h2>
            <p className={styles.stepDescription}>{currentStep.description}</p>
          </>
        )}

        <div className={styles.stepBody}>
          {renderStep()}
        </div>
      </div>

      {/* Cancel Button (always available) */}
      {currentStep.id !== 'complete' && (
        <div className={styles.cancelSection}>
          <Button variant="ghost" onClick={handleCancel} size="sm">
            Save and finish later
          </Button>
        </div>
      )}
    </div>
  )

  if (isModal) {
    return (
      <Modal
        isOpen
        onClose={handleCancel}
        title="Chart of Accounts"
        size="lg"
        closeOnBackdropClick={false}
        headerStyle={{ backgroundColor: '#4b006e', color: 'white' }}
      >
        {content}
      </Modal>
    )
  }

  return content
}
