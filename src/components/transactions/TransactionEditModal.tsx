/**
 * TransactionEditModal Component
 *
 * Global modal for editing transactions using the same user-friendly forms
 * as transaction creation. Supports all transaction types.
 */

import { type FC, useState, useEffect, useCallback } from 'react'
import { Modal } from '../modals/Modal'
import { ExpenseForm } from './ExpenseForm'
import { SimpleTransactionForm } from './SimpleTransactionForm'
import { useTransactionEdit, getFormTypeForTransaction } from '../../contexts/TransactionEditContext'
import { useTransactions } from '../../hooks/useTransactions'
import { useAccounts } from '../../hooks/useAccounts'
import { useFloatingCards } from '../../contexts/FloatingCardsContext'
import type { JournalEntry } from '../../types'
import { TransactionType } from '../../types'

// SimpleTransactionForm uses a different type system
type SimpleFormType = 'spent' | 'received' | 'transfer' | 'paid-credit' | ''

// ExpenseForm uses these type identifiers for internal state
type ExpenseFormType = 'expense' | 'check' | 'bill'

/**
 * Map JournalEntry transaction type to ExpenseForm's internal type
 */
function mapToExpenseFormType(transactionType?: TransactionType): ExpenseFormType {
  switch (transactionType) {
    case TransactionType.CHECK:
      return 'check'
    case TransactionType.BILL:
      return 'bill'
    case TransactionType.EXPENSE:
    default:
      return 'expense'
  }
}

/**
 * Map JournalEntry transaction type to SimpleTransactionForm type
 */
function mapToSimpleFormType(transactionType?: TransactionType): SimpleFormType {
  switch (transactionType) {
    case TransactionType.INCOME:
    case TransactionType.DEPOSIT:
    case TransactionType.INVOICE:
    case TransactionType.INVOICE_PAYMENT:
      return 'received'
    case TransactionType.TRANSFER:
      return 'transfer'
    case TransactionType.CREDIT_CARD_PAYMENT:
    case TransactionType.LIABILITY_PAYMENT:
      return 'paid-credit'
    case TransactionType.EXPENSE:
    case TransactionType.CHECK:
    case TransactionType.BILL:
    case TransactionType.BILL_PAYMENT:
    default:
      return 'spent'
  }
}

/**
 * Get modal title based on transaction type
 */
function getModalTitle(transactionType?: TransactionType): string {
  switch (transactionType) {
    case TransactionType.EXPENSE:
      return 'Edit Expense'
    case TransactionType.CHECK:
      return 'Edit Check'
    case TransactionType.BILL:
      return 'Edit Bill'
    case TransactionType.BILL_PAYMENT:
      return 'Edit Bill Payment'
    case TransactionType.INCOME:
      return 'Edit Income'
    case TransactionType.DEPOSIT:
      return 'Edit Deposit'
    case TransactionType.INVOICE:
      return 'Edit Invoice'
    case TransactionType.INVOICE_PAYMENT:
      return 'Edit Invoice Payment'
    case TransactionType.TRANSFER:
      return 'Edit Transfer'
    case TransactionType.CREDIT_CARD_PAYMENT:
      return 'Edit Credit Card Payment'
    case TransactionType.LIABILITY_PAYMENT:
      return 'Edit Liability Payment'
    default:
      return 'Edit Transaction'
  }
}

/**
 * Get header gradient based on transaction type
 */
function getHeaderGradient(transactionType?: TransactionType): string {
  switch (transactionType) {
    case TransactionType.EXPENSE:
    case TransactionType.CHECK:
    case TransactionType.BILL:
    case TransactionType.BILL_PAYMENT:
      return 'linear-gradient(135deg, #7c2d12 0%, #9a3412 100%)' // Rust
    case TransactionType.INCOME:
    case TransactionType.DEPOSIT:
    case TransactionType.INVOICE:
    case TransactionType.INVOICE_PAYMENT:
      return 'linear-gradient(135deg, #1a4731 0%, #276749 100%)' // Forest Green
    case TransactionType.TRANSFER:
      return 'linear-gradient(135deg, #1e3a5f 0%, #2c5282 100%)' // Royal Blue
    case TransactionType.CREDIT_CARD_PAYMENT:
    case TransactionType.LIABILITY_PAYMENT:
      return 'linear-gradient(135deg, #4b006e 0%, #6b21a8 100%)' // Royal Purple
    default:
      return 'linear-gradient(135deg, #374151 0%, #1f2937 100%)' // Slate
  }
}

export const TransactionEditModal: FC = () => {
  const {
    editingTransaction,
    editingCompanyId,
    isEditOpen,
    closeEdit,
    onSaveCallback,
  } = useTransactionEdit()

  const { closeCard } = useFloatingCards()
  const { updateExistingTransaction, isLoading, error, clearError } = useTransactions()
  const { accounts, isLoading: accountsLoading } = useAccounts({
    company_id: editingCompanyId || '',
    active: true,
  })

  // Local state for the transaction being edited
  const [localTransaction, setLocalTransaction] = useState<JournalEntry | null>(null)

  // Sync local state when editing transaction changes
  useEffect(() => {
    if (editingTransaction) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Sync pattern: keeping local state in sync with context
      setLocalTransaction(editingTransaction)
    }
  }, [editingTransaction])

  const handleChange = useCallback((transaction: JournalEntry) => {
    setLocalTransaction(transaction)
  }, [])

  const handleSave = useCallback(async (transactionToSave?: JournalEntry) => {
    const txn = transactionToSave || localTransaction
    if (!txn || !editingCompanyId) return

    const result = await updateExistingTransaction(txn.id, txn, editingCompanyId)
    if (result) {
      // Close the floating card if it was open
      closeCard(txn.id)

      // Call the save callback to refresh data
      onSaveCallback?.()

      // Close the edit modal
      closeEdit()
    }
  }, [localTransaction, editingCompanyId, updateExistingTransaction, closeCard, onSaveCallback, closeEdit])

  const handleCancel = useCallback(() => {
    clearError()
    closeEdit()
  }, [clearError, closeEdit])

  if (!isEditOpen || !editingTransaction || !localTransaction || !editingCompanyId) {
    return null
  }

  const formType = getFormTypeForTransaction(editingTransaction)
  const title = getModalTitle(editingTransaction.transactionType)
  const gradient = getHeaderGradient(editingTransaction.transactionType)

  return (
    <Modal
      isOpen={isEditOpen}
      onClose={handleCancel}
      title={title}
      size="lg"
      closeOnBackdropClick={false}
      headerStyle={{
        background: gradient,
        color: 'white',
      }}
    >
      {formType === 'expense' ? (
        <ExpenseForm
          transaction={localTransaction}
          accounts={accounts}
          companyId={editingCompanyId}
          onChange={handleChange}
          onSave={handleSave}
          onCancel={handleCancel}
          isLoading={isLoading || accountsLoading}
          error={error || undefined}
          defaultExpenseType={mapToExpenseFormType(editingTransaction.transactionType)}
        />
      ) : (
        <SimpleTransactionForm
          transaction={localTransaction}
          accounts={accounts}
          onChange={handleChange}
          onSave={handleSave}
          onCancel={handleCancel}
          isLoading={isLoading || accountsLoading}
          error={error || undefined}
          defaultTransactionType={mapToSimpleFormType(editingTransaction.transactionType)}
        />
      )}
    </Modal>
  )
}
