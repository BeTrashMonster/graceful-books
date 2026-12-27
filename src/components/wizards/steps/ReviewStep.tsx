/**
 * Review Step Component
 *
 * Fourth step where users review their selections before creation.
 * Shows a summary of all accounts to be created.
 */

import { type FC, useMemo } from 'react'
import { Button } from '../../core/Button'
import type { IndustryTemplate, AccountCustomization } from '../../../types/wizard.types'
import { AccountType } from '../../../types'
import styles from './ReviewStep.module.css'

export interface ReviewStepProps {
  template?: IndustryTemplate
  customizations: AccountCustomization[]
  customAccounts: Array<{
    name: string
    accountNumber?: string
    type: AccountType
    description?: string
  }>
  onConfirm: () => void
  onBack: () => void
  isSubmitting: boolean
}

/**
 * Review Step Component
 */
export const ReviewStep: FC<ReviewStepProps> = ({
  template,
  customizations,
  customAccounts: _customAccounts,
  onConfirm,
  onBack,
  isSubmitting,
}) => {
  const accountsByType = useMemo(() => {
    const grouped: Record<string, AccountCustomization[]> = {}

    customizations
      .filter((c) => c.isIncluded)
      .forEach((customization) => {
        // Use type directly from customization if available, otherwise look up from template
        let type = customization.type

        if (!type) {
          const templateAccount = template?.accounts.find(
            (a) => a.name === customization.templateAccountName
          )
          if (!templateAccount) return
          type = templateAccount.type
        }

        if (!grouped[type]) {
          grouped[type] = []
        }
        grouped[type]!.push(customization)
      })

    return grouped
  }, [customizations, template])

  const typeOrder: AccountType[] = [
    AccountType.ASSET,
    AccountType.LIABILITY,
    AccountType.EQUITY,
    AccountType.INCOME,
    AccountType.COGS,
    AccountType.EXPENSE,
    AccountType.OTHER_INCOME,
    AccountType.OTHER_EXPENSE,
  ]

  const getTypeLabel = (type: string): string => {
    const labels: Record<string, string> = {
      'asset': 'Assets',
      'liability': 'Liabilities',
      'equity': 'Equity',
      'income': 'Income',
      'expense': 'Expenses',
      'cost-of-goods-sold': 'Cost of Goods Sold',
      'other-income': 'Other Income',
      'other-expense': 'Other Expenses',
    }
    return labels[type] || type
  }

  const getTypeDescription = (type: string): string => {
    const descriptions: Record<string, string> = {
      'asset': 'Things your business owns',
      'liability': 'Money you owe',
      'equity': 'Your ownership stake',
      'income': 'Money coming in',
      'expense': 'Money going out',
      'cost-of-goods-sold': 'Direct costs of products sold',
      'other-income': 'Income from non-primary sources',
      'other-expense': 'Non-operating expenses',
    }
    return descriptions[type] || ''
  }

  return (
    <div className={styles.reviewStep}>
      <div className={styles.summary}>
        {typeOrder.map((type) => {
          const accounts = accountsByType[type]
          if (!accounts || accounts.length === 0) return null

          return (
            <div key={type} className={styles.typeSection}>
              <div className={styles.typeHeader}>
                <h4 className={styles.typeName}>{getTypeLabel(type)}</h4>
                <p className={styles.typeDescription}>{getTypeDescription(type)}</p>
              </div>

              <ul className={styles.accountList}>
                {accounts.map((account, index) => (
                  <li key={index} className={styles.accountItem}>
                    <span className={styles.accountName}>
                      {account.accountNumber && (
                        <span className={styles.accountNumber}>
                          {account.accountNumber}
                        </span>
                      )}
                      {account.name}
                    </span>
                    {account.description && (
                      <span className={styles.accountDescription}>
                        {account.description}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>

      <div className={styles.reassurance}>
        <p>
          <strong>Remember:</strong> You can add, edit, or remove accounts anytime after setup.
          Nothing here is permanent - we can always adjust things as your business grows.
        </p>
      </div>

      <div className={styles.warning}>
        <p>
          <strong>Note:</strong> If you need to make changes, it's easier to create your accounts now and edit them afterwards from your Chart of Accounts page, rather than going back through the wizard.
        </p>
      </div>

      <div className={styles.actions}>
        <Button
          variant="outline"
          onClick={() => {
            if (window.confirm('Going back will clear your entries. Are you sure? (It\'s easier to create the accounts and edit them afterwards.)')) {
              onBack()
            }
          }}
          disabled={isSubmitting}
        >
          Start over
        </Button>
        <Button
          variant="primary"
          onClick={onConfirm}
          loading={isSubmitting}
          disabled={isSubmitting}
        >
          {isSubmitting ? 'Creating accounts...' : 'Create my accounts'}
        </Button>
      </div>
    </div>
  )
}
