/**
 * TransactionTypeBadge Component
 *
 * Displays the transaction type in plain English.
 */

import { type FC } from 'react'
import clsx from 'clsx'
import { TransactionType } from '../../types'
import styles from './TransactionTypeBadge.module.css'

export interface TransactionTypeBadgeProps {
  /**
   * Transaction type to display
   */
  type: TransactionType
  /**
   * Size variant
   */
  size?: 'sm' | 'md'
  /**
   * Additional class name
   */
  className?: string
}

/**
 * Maps transaction type to plain English labels
 */
const TYPE_LABELS: Record<TransactionType, string> = {
  [TransactionType.EXPENSE]: 'Expense',
  [TransactionType.CHECK]: 'Check',
  [TransactionType.BILL]: 'Bill',
  [TransactionType.PAYMENT]: 'Payment',
  [TransactionType.DEPOSIT]: 'Deposit',
  [TransactionType.INVOICE]: 'Invoice',
  [TransactionType.TRANSFER]: 'Transfer',
  [TransactionType.CREDIT_CARD_PAYMENT]: 'Credit Card Payment',
  [TransactionType.LIABILITY_PAYMENT]: 'Liability Payment',
  [TransactionType.JOURNAL_ENTRY]: 'Journal Entry',
  [TransactionType.CREDIT_NOTE]: 'Credit Note',
  [TransactionType.ADJUSTMENT]: 'Adjustment',
  [TransactionType.BARTER]: 'Barter/Trade',
  [TransactionType.INCOME]: 'Income',
  [TransactionType.INVOICE_PAYMENT]: 'Invoice Payment',
  [TransactionType.BILL_PAYMENT]: 'Bill Payment',
}

/**
 * Maps transaction type to color category for styling
 * Payment types use outlined variants (white background, colored border)
 */
type ColorCategory = 'rust' | 'green' | 'blue' | 'purple' | 'neutral' | 'rustOutlined' | 'greenOutlined' | 'purpleOutlined'

const TYPE_COLORS: Record<TransactionType, ColorCategory> = {
  [TransactionType.EXPENSE]: 'rust',
  [TransactionType.CHECK]: 'rust',
  [TransactionType.BILL]: 'rust',
  [TransactionType.PAYMENT]: 'rustOutlined',  // Outlined payment style
  [TransactionType.DEPOSIT]: 'green',
  [TransactionType.INVOICE]: 'green',
  [TransactionType.TRANSFER]: 'blue',
  [TransactionType.CREDIT_CARD_PAYMENT]: 'purpleOutlined',  // Outlined payment style
  [TransactionType.LIABILITY_PAYMENT]: 'purpleOutlined',  // Outlined payment style
  [TransactionType.JOURNAL_ENTRY]: 'neutral',
  [TransactionType.CREDIT_NOTE]: 'greenOutlined',  // Credit note is like income
  [TransactionType.ADJUSTMENT]: 'neutral',
  [TransactionType.BARTER]: 'blue',  // Barter is exchange
  [TransactionType.INCOME]: 'green',  // Income is green like deposit
  [TransactionType.INVOICE_PAYMENT]: 'greenOutlined',  // Payment received
  [TransactionType.BILL_PAYMENT]: 'rustOutlined',  // Payment made
}

/**
 * TransactionTypeBadge displays the type of transaction in plain English
 */
export const TransactionTypeBadge: FC<TransactionTypeBadgeProps> = ({
  type,
  size = 'md',
  className,
}) => {
  const colorCategory = TYPE_COLORS[type] || 'neutral'

  return (
    <span
      className={clsx(
        styles.badge,
        styles[size],
        styles[colorCategory],
        className
      )}
      aria-label={`Transaction type: ${TYPE_LABELS[type]}`}
    >
      {TYPE_LABELS[type]}
    </span>
  )
}
