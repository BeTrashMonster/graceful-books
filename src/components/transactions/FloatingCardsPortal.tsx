/**
 * FloatingCardsPortal Component
 *
 * Renders all open floating transaction cards at the app level.
 * This allows cards to persist across page navigation.
 * Edit uses the global TransactionEditModal via context.
 */

import { type FC, useCallback, useEffect, useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useFloatingCards } from '../../contexts/FloatingCardsContext'
import { useTransactionEdit } from '../../contexts/TransactionEditContext'
import { TransactionFloatingCard } from './TransactionFloatingCard'
import { BillPaidForm } from './BillPaidForm'
import { Modal } from '../modals/Modal'
import { Button } from '../core/Button'
import { useTransactions } from '../../hooks/useTransactions'
import { useAccounts } from '../../hooks/useAccounts'
import { useVendors } from '../../hooks/useVendors'
import { useCustomers } from '../../hooks/useCustomers'
import { useAuth } from '../../contexts/AuthContext'
import type { JournalEntry, Account as LegacyAccount } from '../../types'
import type { Account } from '../../types/database.types'
import { AccountType, TransactionType, TransactionStatus } from '../../types/database.types'

/**
 * Balance sheet account types for reconciliation warnings
 */
const BALANCE_SHEET_TYPES: Account['type'][] = [AccountType.ASSET, AccountType.LIABILITY, AccountType.EQUITY]

/**
 * Individual card wrapper that handles its own data loading and state
 */
interface CardWrapperProps {
  transactionId: string
  companyId: string
  runningBalance?: number
  cardIndex: number
  onClose: () => void
  onTransactionChanged: () => void
}

const CardWrapper: FC<CardWrapperProps> = ({
  transactionId,
  companyId,
  runningBalance,
  cardIndex,
  onClose,
  onTransactionChanged,
}) => {
  const [isLoading, setIsLoading] = useState(true)
  const [_error, setError] = useState<string | null>(null) // Error state for actions
  const [actionInProgress, setActionInProgress] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showVoidConfirm, setShowVoidConfirm] = useState(false)
  const [showPayBillModal, setShowPayBillModal] = useState(false)

  const navigate = useNavigate()
  const { userIdentifier } = useAuth()
  const activeUserId = userIdentifier || 'demo-user'
  const { openEdit, setOnSaveCallback } = useTransactionEdit()
  const { isStarred, toggleStar, openCard, subscribeToChanges } = useFloatingCards()

  // Star state for this transaction
  const transactionIsStarred = isStarred(transactionId)
  const handleToggleStar = useCallback(() => {
    toggleStar(transactionId)
  }, [toggleStar, transactionId])

  const {
    currentTransaction,
    transactions,
    loadTransaction,
    loadTransactions,
    createNewTransaction,
    voidTransaction,
    removeTransaction,
    error: hookError,
  } = useTransactions()

  const { accounts } = useAccounts({ company_id: companyId })
  const { vendors } = useVendors({ company_id: companyId })
  const { customers } = useCustomers({ company_id: companyId })

  // Load all transactions for calculating paid amounts
  useEffect(() => {
    loadTransactions({ companyId })
  }, [companyId, loadTransactions])

  // Subscribe to changes from other cards - reload transactions when any change happens
  useEffect(() => {
    const unsubscribe = subscribeToChanges(() => {
      // Reload all transactions to get updated paid amounts and linked info
      loadTransactions({ companyId })
    })
    return unsubscribe
  }, [subscribeToChanges, loadTransactions, companyId])

  // Calculate how much has been paid for this bill (if it's a bill)
  const paidAmount = useMemo(() => {
    if (!currentTransaction || currentTransaction.transactionType !== TransactionType.BILL) return 0

    const billPayments = transactions.filter(
      (txn) => txn.transactionType === TransactionType.BILL_PAYMENT && txn.status === TransactionStatus.POSTED
    )

    let paid = 0
    billPayments.forEach((payment) => {
      const linkedIds: string[] = []
      if (payment.linkedTransactionId) linkedIds.push(payment.linkedTransactionId)
      if (payment.linkedTransactionIds) linkedIds.push(...payment.linkedTransactionIds)
      if (payment.linkedBillIds) linkedIds.push(...payment.linkedBillIds)

      if (linkedIds.includes(transactionId)) {
        // For single-bill payments, use the full amount
        if (linkedIds.length === 1) {
          paid += payment.lines.reduce((sum, l) => sum + (l.debit || 0), 0)
        } else {
          // For multi-bill payments, distribute proportionally
          paid += payment.lines.reduce((sum, l) => sum + (l.debit || 0), 0) / linkedIds.length
        }
      }
    })

    return paid
  }, [currentTransaction, transactions, transactionId])

  // Get list of payments made against this bill (for bill transactions)
  const billPayments = useMemo(() => {
    if (!currentTransaction || currentTransaction.transactionType !== TransactionType.BILL) return undefined

    const paymentsForBill = transactions.filter((txn) => {
      if (txn.transactionType !== TransactionType.BILL_PAYMENT) return false
      if (txn.status === TransactionStatus.VOID) return false

      const linkedIds: string[] = []
      if (txn.linkedTransactionId) linkedIds.push(txn.linkedTransactionId)
      if (txn.linkedTransactionIds) linkedIds.push(...txn.linkedTransactionIds)
      if (txn.linkedBillIds) linkedIds.push(...txn.linkedBillIds)

      return linkedIds.includes(transactionId)
    })

    if (paymentsForBill.length === 0) return undefined

    return paymentsForBill.map((payment) => ({
      id: payment.id,
      amount: payment.lines.reduce((sum, l) => sum + (l.debit || 0), 0),
      date: payment.date instanceof Date ? payment.date : new Date(payment.date),
      reference: payment.reference,
    }))
  }, [currentTransaction, transactions, transactionId])

  // Get linked bill info for bill-payments (including partial payment info)
  const linkedBillInfo = useMemo(() => {
    if (!currentTransaction || currentTransaction.transactionType !== TransactionType.BILL_PAYMENT) return undefined

    const linkedId = currentTransaction.linkedTransactionId
    if (!linkedId) return undefined

    const linkedBill = transactions.find((txn) => txn.id === linkedId)
    if (!linkedBill) return undefined

    const billVendorName = linkedBill.vendorId
      ? vendors.find((v) => v.id === linkedBill.vendorId)?.name
      : undefined

    // Calculate bill amount
    const billAmount = linkedBill.lines.reduce((sum, l) => sum + (l.debit || 0), 0)

    // Find all payments for this bill
    const allPaymentsForBill = transactions.filter((txn) => {
      if (txn.transactionType !== TransactionType.BILL_PAYMENT) return false
      if (txn.status === TransactionStatus.VOID) return false
      const paymentLinkedIds: string[] = []
      if (txn.linkedTransactionId) paymentLinkedIds.push(txn.linkedTransactionId)
      if (txn.linkedTransactionIds) paymentLinkedIds.push(...txn.linkedTransactionIds)
      if (txn.linkedBillIds) paymentLinkedIds.push(...txn.linkedBillIds)
      return paymentLinkedIds.includes(linkedId)
    })

    // Calculate total paid
    let totalPaid = 0
    allPaymentsForBill.forEach((payment) => {
      const linkedIds: string[] = []
      if (payment.linkedTransactionId) linkedIds.push(payment.linkedTransactionId)
      if (payment.linkedTransactionIds) linkedIds.push(...payment.linkedTransactionIds)
      if (payment.linkedBillIds) linkedIds.push(...payment.linkedBillIds)

      const paymentAmount = payment.lines.reduce((sum, l) => sum + (l.debit || 0), 0)
      // If payment is for multiple bills, divide proportionally (simplified)
      if (linkedIds.length === 1) {
        totalPaid += paymentAmount
      } else {
        totalPaid += paymentAmount / linkedIds.length
      }
    })

    const remainingDue = Math.max(0, billAmount - totalPaid)

    // Get other payments (excluding current payment)
    const otherPayments = allPaymentsForBill
      .filter((p) => p.id !== currentTransaction.id)
      .map((p) => ({
        id: p.id,
        amount: p.lines.reduce((sum, l) => sum + (l.debit || 0), 0),
        date: p.date instanceof Date ? p.date : new Date(p.date),
      }))

    return {
      id: linkedId,
      reference: linkedBill.reference,
      vendorName: billVendorName,
      date: linkedBill.date ? new Date(linkedBill.date) : undefined,
      billAmount,
      totalPaid,
      remainingDue,
      otherPayments: otherPayments.length > 0 ? otherPayments : undefined,
    }
  }, [currentTransaction, transactions, vendors])

  // Load transaction on mount
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Data fetching pattern: loading transaction on mount
    setIsLoading(true)
    setError(null)
    loadTransaction(transactionId, companyId)
      .then(() => setIsLoading(false))
      .catch((err) => {
        setError(err.message || 'Failed to load transaction')
        setIsLoading(false)
      })
  }, [transactionId, companyId, loadTransaction])

  // Get vendor/customer names
  const vendorName = currentTransaction?.vendorId
    ? vendors.find(v => v.id === currentTransaction.vendorId)?.name
    : undefined

  const customerName = currentTransaction?.customerId
    ? customers.find(c => c.id === currentTransaction.customerId)?.name
    : undefined

  // Check if has reconciled balance sheet lines
  const hasReconciledBalanceSheetLines = currentTransaction?.status === TransactionStatus.RECONCILED
    && currentTransaction.lines.some(line => {
      if (!line.isLocked) return false
      const account = accounts.find(a => a.id === line.accountId)
      return account && BALANCE_SHEET_TYPES.includes(account.type)
    })

  // Handle Edit - open the global edit modal
  const handleEdit = useCallback(() => {
    if (!currentTransaction) return
    // Set up callback to refresh data after save
    setOnSaveCallback(onTransactionChanged)
    // Open the edit modal with the transaction
    openEdit(currentTransaction, companyId)
  }, [currentTransaction, companyId, openEdit, setOnSaveCallback, onTransactionChanged])

  const handleVoid = useCallback(() => setShowVoidConfirm(true), [])

  const confirmVoid = useCallback(async () => {
    if (!currentTransaction) return
    setShowVoidConfirm(false)
    setActionInProgress(true)
    try {
      const success = await voidTransaction(currentTransaction.id, companyId)
      if (success) {
        onTransactionChanged()
        onClose()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to void transaction')
    } finally {
      setActionInProgress(false)
    }
  }, [currentTransaction, companyId, voidTransaction, onTransactionChanged, onClose])

  const handleDelete = useCallback(() => setShowDeleteConfirm(true), [])

  // Handle Pay Bill - open the bill payment modal
  const handlePayBill = useCallback(() => {
    setShowPayBillModal(true)
  }, [])

  // Handle opening a linked transaction
  const handleOpenLinkedTransaction = useCallback((linkedTransactionId: string) => {
    openCard({ transactionId: linkedTransactionId, companyId })
  }, [openCard, companyId])

  // Handle navigating to vendor profile
  const handleNavigateToVendor = useCallback((vendorId: string) => {
    navigate(`/vendors?vendorId=${vendorId}`)
  }, [navigate])

  // Handle saving bill payments
  const handleSaveBillPayments = useCallback(async (paymentTransactions: JournalEntry[]) => {
    setActionInProgress(true)
    try {
      for (const transaction of paymentTransactions) {
        await createNewTransaction(transaction)
      }
      setShowPayBillModal(false)
      onTransactionChanged()
      // Reload to update paid status
      await loadTransactions({ companyId })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save payment')
    } finally {
      setActionInProgress(false)
    }
  }, [createNewTransaction, onTransactionChanged, loadTransactions, companyId])

  const confirmDelete = useCallback(async () => {
    if (!currentTransaction) return
    setShowDeleteConfirm(false)
    setActionInProgress(true)
    try {
      const success = await removeTransaction(currentTransaction.id, companyId)
      if (success) {
        onTransactionChanged()
        onClose()
      } else {
        setError(hookError || 'Failed to delete transaction')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete transaction')
    } finally {
      setActionInProgress(false)
    }
  }, [currentTransaction, companyId, removeTransaction, onTransactionChanged, onClose, hookError])

  return (
    <>
      <TransactionFloatingCard
        isOpen={!isLoading}
        onClose={onClose}
        transaction={currentTransaction}
        accounts={accounts as unknown as LegacyAccount[]}
        vendorName={vendorName}
        customerName={customerName}
        runningBalance={runningBalance}
        paidAmount={paidAmount}
        billPayments={billPayments}
        linkedBillInfo={linkedBillInfo}
        onEdit={handleEdit}
        onVoid={handleVoid}
        onDelete={handleDelete}
        onPayBill={handlePayBill}
        onOpenLinkedTransaction={handleOpenLinkedTransaction}
        onNavigateToVendor={handleNavigateToVendor}
        actionsDisabled={actionInProgress}
        cardIndex={cardIndex}
        isStarred={transactionIsStarred}
        onToggleStar={handleToggleStar}
      />

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        title="Delete Transaction"
        size="sm"
        headerStyle={{
          background: 'linear-gradient(135deg, #742a2a 0%, #9b2c2c 100%)',
          color: 'white',
        }}
        footer={
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
            <Button variant="outline" onClick={() => setShowDeleteConfirm(false)} disabled={actionInProgress}>
              Cancel
            </Button>
            <Button variant="danger" onClick={confirmDelete} disabled={actionInProgress}>
              {actionInProgress ? 'Deleting...' : 'Delete'}
            </Button>
          </div>
        }
      >
        <div style={{ padding: '0.5rem 0' }}>
          {hasReconciledBalanceSheetLines ? (
            <>
              <p style={{ marginBottom: '1rem', fontWeight: 500 }}>
                This transaction contains reconciled accounts.
              </p>
              <p style={{ color: '#6b7280' }}>
                Deleting it will affect your reconciliation records.
              </p>
            </>
          ) : (
            <p>Are you sure? This action cannot be undone.</p>
          )}
        </div>
      </Modal>

      {/* Void Confirmation Modal */}
      <Modal
        isOpen={showVoidConfirm}
        onClose={() => setShowVoidConfirm(false)}
        title="Void Transaction"
        size="sm"
        headerStyle={{
          background: 'linear-gradient(135deg, #92400e 0%, #b45309 100%)',
          color: 'white',
        }}
        footer={
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
            <Button variant="outline" onClick={() => setShowVoidConfirm(false)} disabled={actionInProgress}>
              Cancel
            </Button>
            <Button variant="gold" onClick={confirmVoid} disabled={actionInProgress}>
              {actionInProgress ? 'Voiding...' : 'Void'}
            </Button>
          </div>
        }
      >
        <div style={{ padding: '0.5rem 0' }}>
          <p>This will create a reversing entry and cannot be undone.</p>
        </div>
      </Modal>

      {/* Pay Bill Modal */}
      <Modal
        isOpen={showPayBillModal}
        onClose={() => setShowPayBillModal(false)}
        title="Pay Bill"
        size="xl"
        closeOnBackdropClick={false}
        headerStyle={{
          background: 'linear-gradient(135deg, #1a4731 0%, #276749 100%)',
          color: 'white',
        }}
      >
        <BillPaidForm
          transactions={transactions}
          accounts={accounts as unknown as LegacyAccount[]}
          vendors={vendors}
          companyId={companyId}
          userId={activeUserId}
          onSave={handleSaveBillPayments}
          onCancel={() => setShowPayBillModal(false)}
          isLoading={actionInProgress}
        />
      </Modal>
    </>
  )
}

/**
 * Portal component that renders all open floating cards
 */
export const FloatingCardsPortal: FC = () => {
  const { openCards, closeCard, getCardIndex, notifyTransactionChanged } = useFloatingCards()

  const handleTransactionChanged = useCallback((transactionId: string) => {
    notifyTransactionChanged(transactionId)
  }, [notifyTransactionChanged])

  // Convert map to array for rendering
  const cardsArray = Array.from(openCards.entries())

  if (cardsArray.length === 0) return null

  return (
    <>
      {cardsArray.map(([transactionId, card]) => (
        <CardWrapper
          key={transactionId}
          transactionId={transactionId}
          companyId={card.companyId}
          runningBalance={card.runningBalance}
          cardIndex={getCardIndex(transactionId)}
          onClose={() => closeCard(transactionId)}
          onTransactionChanged={() => handleTransactionChanged(transactionId)}
        />
      ))}
    </>
  )
}
