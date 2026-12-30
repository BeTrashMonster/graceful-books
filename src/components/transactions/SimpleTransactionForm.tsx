/**
 * Simple Transaction Form
 *
 * Beginner-friendly transaction entry that hides double-entry accounting complexity.
 * Compact layout with fields side-by-side for efficient data entry.
 */

import { useState, useMemo, useEffect, useCallback } from 'react'
import type { JournalEntry, Account } from '../../types'
import { AccountType, TransactionStatus } from '../../types'
import { Input } from '../forms/Input'
import { Select } from '../forms/Select'
import { createNewLineItem } from '../../hooks/useTransactions'
import { toCents, fromCents } from '../../utils/money'
import styles from './SimpleTransactionForm.module.css'

export interface SimpleTransactionFormProps {
  transaction: JournalEntry
  accounts: Account[]
  onChange: (transaction: JournalEntry) => void
  onSave: (transaction: JournalEntry) => void
  onCancel: () => void
  isLoading?: boolean
  error?: string
  /** Pre-select a transaction type when opening the form */
  defaultTransactionType?: TransactionType
}

type TransactionType = 'spent' | 'received' | 'transfer' | 'paid-credit' | ''

export function SimpleTransactionForm({
  transaction,
  accounts,
  onChange,
  onSave,
  onCancel,
  isLoading = false,
  error,
  defaultTransactionType = '',
}: SimpleTransactionFormProps) {
  const [transactionType, setTransactionType] = useState<TransactionType>(defaultTransactionType)
  const [amount, setAmount] = useState<string>('')
  const [fromAccount, setFromAccount] = useState<string>('')
  const [toAccount, setToAccount] = useState<string>('')
  const [category, setCategory] = useState<string>('')
  const [description, setDescription] = useState<string>(transaction.memo || '')
  const [date, setDate] = useState<string>(
    transaction.date.toISOString().split('T')[0] || ''
  )

  // Track if we've initialized from an existing transaction
  const [isInitialized, setIsInitialized] = useState(false)

  // Initialize form from existing transaction (for edit mode)
  useEffect(() => {
    // Only initialize once and only if transaction has lines (meaning it's an edit)
    if (isInitialized || !transaction.lines || transaction.lines.length === 0) return
    if (!accounts.length) return // Wait for accounts to load

    // Build account lookup
    const accountMap = new Map(accounts.map(a => [a.id, a]))

    // Determine transaction type and extract values from lines
    const expenseTypes = ['expense', 'cost-of-goods-sold', 'other-expense']
    const incomeTypes = ['income', 'other-income']
    const assetTypes = ['asset']
    const liabilityTypes = ['liability']

    let foundFromAccount = ''
    let foundToAccount = ''
    let foundCategory = ''
    let foundAmount = 0

    transaction.lines.forEach(line => {
      const account = accountMap.get(line.accountId)
      if (!account) return

      const lineAmount = line.debit || line.credit || 0

      // For "spent" type: debit expense, credit asset
      // For "received" type: debit asset, credit income
      // For "transfer" type: debit to-account, credit from-account
      // For "paid-credit" type: debit liability, credit asset

      if (expenseTypes.includes(account.type)) {
        foundCategory = line.accountId
        foundAmount = lineAmount
      } else if (incomeTypes.includes(account.type)) {
        foundCategory = line.accountId
        foundAmount = lineAmount
      } else if (assetTypes.includes(account.type)) {
        if (line.debit > 0) {
          foundToAccount = line.accountId // Money coming in
        } else if (line.credit > 0) {
          foundFromAccount = line.accountId // Money going out
        }
        if (!foundAmount) foundAmount = lineAmount
      } else if (liabilityTypes.includes(account.type)) {
        if (line.debit > 0) {
          // Paying down a liability
          foundToAccount = line.accountId
        }
        if (!foundAmount) foundAmount = lineAmount
      }
    })

    // Set form fields
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Initialization: setting amount from existing transaction
    if (foundAmount > 0) setAmount(fromCents(foundAmount).toFixed(2))
    if (foundFromAccount) setFromAccount(foundFromAccount)
    if (foundToAccount) setToAccount(foundToAccount)
    if (foundCategory) setCategory(foundCategory)
    if (transaction.memo) setDescription(transaction.memo)

    setIsInitialized(true)
  }, [transaction, accounts, isInitialized])

  // Build set of parent account IDs (accounts that have children can't be posted to)
  const parentAccountIds = useMemo(
    () =>
      new Set(
        accounts
          .filter((acc) => acc.parent_id)
          .map((acc) => acc.parent_id)
      ),
    [accounts]
  )

  // Helper to check if account is selectable (not a parent)
  const isSelectable = useCallback(
    (acc: Account) => !parentAccountIds.has(acc.id),
    [parentAccountIds]
  )

  // Categorize accounts for easier selection (excluding parent accounts)
  const bankAccounts = useMemo(
    () =>
      accounts.filter(
        (acc) =>
          isSelectable(acc) &&
          acc.type === AccountType.ASSET &&
          (acc.name.toLowerCase().includes('checking') ||
            acc.name.toLowerCase().includes('savings') ||
            acc.name.toLowerCase().includes('cash'))
      ),
    [accounts, isSelectable]
  )

  const expenseAccounts = useMemo(
    () =>
      accounts.filter(
        (acc) =>
          isSelectable(acc) &&
          (acc.type === AccountType.EXPENSE ||
            acc.type === AccountType.COGS ||
            acc.type === AccountType.OTHER_EXPENSE)
      ),
    [accounts, isSelectable]
  )

  const incomeAccounts = useMemo(
    () =>
      accounts.filter(
        (acc) =>
          isSelectable(acc) &&
          (acc.type === AccountType.INCOME || acc.type === AccountType.OTHER_INCOME)
      ),
    [accounts, isSelectable]
  )

  const creditCardAccounts = useMemo(
    () =>
      accounts.filter(
        (acc) =>
          isSelectable(acc) &&
          acc.type === AccountType.LIABILITY &&
          acc.name.toLowerCase().includes('credit')
      ),
    [accounts, isSelectable]
  )

  const handleTransactionTypeChange = (
    e: React.ChangeEvent<HTMLSelectElement>
  ) => {
    const type = e.target.value as TransactionType
    setTransactionType(type)
    // Reset dependent fields
    setFromAccount('')
    setToAccount('')
    setCategory('')
  }

  const handleSave = () => {
    // Convert simple form data into double-entry journal entry
    const amountNum = parseFloat(amount) || 0
    if (amountNum === 0) return

    // Convert dollars to cents for storage
    const amountCents = toCents(amountNum)

    const lines = []

    switch (transactionType) {
      case 'spent':
        // Spent money: DR Expense, CR Bank Account
        if (!category || !fromAccount) return
        lines.push({
          ...createNewLineItem(),
          accountId: category, // Expense account (debit)
          debit: amountCents,
          credit: 0,
          memo: description,
        })
        lines.push({
          ...createNewLineItem(),
          accountId: fromAccount, // Bank account (credit)
          debit: 0,
          credit: amountCents,
          memo: description,
        })
        break

      case 'received':
        // Received money: DR Bank Account, CR Income
        if (!category || !toAccount) return
        lines.push({
          ...createNewLineItem(),
          accountId: toAccount, // Bank account (debit)
          debit: amountCents,
          credit: 0,
          memo: description,
        })
        lines.push({
          ...createNewLineItem(),
          accountId: category, // Income account (credit)
          debit: 0,
          credit: amountCents,
          memo: description,
        })
        break

      case 'transfer':
        // Transfer: DR To Account, CR From Account
        if (!fromAccount || !toAccount) return
        lines.push({
          ...createNewLineItem(),
          accountId: toAccount, // To account (debit)
          debit: amountCents,
          credit: 0,
          memo: description,
        })
        lines.push({
          ...createNewLineItem(),
          accountId: fromAccount, // From account (credit)
          debit: 0,
          credit: amountCents,
          memo: description,
        })
        break

      case 'paid-credit':
        // Paid credit card: DR Credit Card (liability), CR Bank Account
        if (!category || !fromAccount) return
        lines.push({
          ...createNewLineItem(),
          accountId: category, // Credit card account (debit - reduces liability)
          debit: amountCents,
          credit: 0,
          memo: description,
        })
        lines.push({
          ...createNewLineItem(),
          accountId: fromAccount, // Bank account (credit)
          debit: 0,
          credit: amountCents,
          memo: description,
        })
        break

      default:
        return
    }

    // Parse date correctly to avoid timezone issues
    const dateParts = date.split('-').map(Number)
    const year = dateParts[0] ?? 0
    const month = dateParts[1] ?? 1
    const day = dateParts[2] ?? 1
    const parsedDate = new Date(year, month - 1, day, 12, 0, 0) // noon local time

    // Build the transaction with the generated lines - set status to 'posted' so it appears in registers
    const updatedTransaction: JournalEntry = {
      ...transaction,
      status: TransactionStatus.POSTED,
      date: parsedDate,
      memo: description,
      lines,
    }

    onChange(updatedTransaction)
    // Pass transaction directly to avoid race condition with React state
    onSave(updatedTransaction)
  }

  const canSave = transactionType && amount && parseFloat(amount) > 0

  // Determine which fields to show based on transaction type
  const showTypeSelector = !defaultTransactionType

  return (
    <div className={styles.simpleForm}>
      {/* Error Message */}
      {error && (
        <div className={styles.error}>
          <strong className={styles.errorTitle}>Please fix the following:</strong>
          <ul className={styles.errorList}>
            {error.split(', ').map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Transaction Type (only if not pre-selected) */}
      {showTypeSelector && (
        <div className={styles.fieldGrid} style={{ marginBottom: '1rem' }}>
          <div className={styles.field}>
            <label htmlFor="type" className={styles.label}>
              Transaction Type
            </label>
            <Select
              id="type"
              value={transactionType}
              onChange={handleTransactionTypeChange}
              disabled={isLoading}
              options={[
                { value: '', label: 'Choose one...' },
                { value: 'spent', label: 'I spent money' },
                { value: 'received', label: 'I received money' },
                { value: 'transfer', label: 'Transfer between accounts' },
                { value: 'paid-credit', label: 'Credit card payment' },
              ]}
            />
          </div>
        </div>
      )}

      {/* Spent Money Fields */}
      {transactionType === 'spent' && (
        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label htmlFor="date" className={styles.label}>
              Date
            </label>
            <Input
              id="date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              disabled={isLoading}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="amount" className={styles.label}>
              Amount
            </label>
            <div className={styles.amountInput}>
              <span className={styles.currencySymbol}>$</span>
              <Input
                id="amount"
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                disabled={isLoading}
              />
            </div>
          </div>

          <div className={styles.field}>
            <label htmlFor="from-account" className={styles.label}>
              Paid From
            </label>
            <Select
              id="from-account"
              value={fromAccount}
              onChange={(e) => setFromAccount(e.target.value)}
              disabled={isLoading}
              options={[
                { value: '', label: 'Select account...' },
                ...bankAccounts.map((acc) => ({
                  value: acc.id,
                  label: `${acc.account_number ? acc.account_number + ' - ' : ''}${acc.name}`,
                })),
              ]}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="category" className={styles.label}>
              Category
            </label>
            <Select
              id="category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              disabled={isLoading}
              options={[
                { value: '', label: 'Select category...' },
                ...expenseAccounts.map((acc) => ({
                  value: acc.id,
                  label: `${acc.account_number ? acc.account_number + ' - ' : ''}${acc.name}`,
                })),
              ]}
            />
          </div>

          <div className={`${styles.field} ${styles.fieldFullWidth}`}>
            <label htmlFor="description" className={styles.label}>
              Description (optional)
            </label>
            <Input
              id="description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What was this for?"
              disabled={isLoading}
            />
          </div>
        </div>
      )}

      {/* Received Money Fields */}
      {transactionType === 'received' && (
        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label htmlFor="date" className={styles.label}>
              Date
            </label>
            <Input
              id="date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              disabled={isLoading}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="amount" className={styles.label}>
              Amount
            </label>
            <div className={styles.amountInput}>
              <span className={styles.currencySymbol}>$</span>
              <Input
                id="amount"
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                disabled={isLoading}
              />
            </div>
          </div>

          <div className={styles.field}>
            <label htmlFor="to-account" className={styles.label}>
              Deposited To
            </label>
            <Select
              id="to-account"
              value={toAccount}
              onChange={(e) => setToAccount(e.target.value)}
              disabled={isLoading}
              options={[
                { value: '', label: 'Select account...' },
                ...bankAccounts.map((acc) => ({
                  value: acc.id,
                  label: `${acc.account_number ? acc.account_number + ' - ' : ''}${acc.name}`,
                })),
              ]}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="category" className={styles.label}>
              Income Source
            </label>
            <Select
              id="category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              disabled={isLoading}
              options={[
                { value: '', label: 'Select source...' },
                ...incomeAccounts.map((acc) => ({
                  value: acc.id,
                  label: `${acc.account_number ? acc.account_number + ' - ' : ''}${acc.name}`,
                })),
              ]}
            />
          </div>

          <div className={`${styles.field} ${styles.fieldFullWidth}`}>
            <label htmlFor="description" className={styles.label}>
              Description (optional)
            </label>
            <Input
              id="description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What was this for?"
              disabled={isLoading}
            />
          </div>
        </div>
      )}

      {/* Transfer Fields */}
      {transactionType === 'transfer' && (
        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label htmlFor="date" className={styles.label}>
              Date
            </label>
            <Input
              id="date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              disabled={isLoading}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="amount" className={styles.label}>
              Amount
            </label>
            <div className={styles.amountInput}>
              <span className={styles.currencySymbol}>$</span>
              <Input
                id="amount"
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                disabled={isLoading}
              />
            </div>
          </div>

          <div className={styles.field}>
            <label htmlFor="from-account" className={styles.label}>
              From Account
            </label>
            <Select
              id="from-account"
              value={fromAccount}
              onChange={(e) => setFromAccount(e.target.value)}
              disabled={isLoading}
              options={[
                { value: '', label: 'Select account...' },
                ...bankAccounts.map((acc) => ({
                  value: acc.id,
                  label: `${acc.account_number ? acc.account_number + ' - ' : ''}${acc.name}`,
                })),
              ]}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="to-account" className={styles.label}>
              To Account
            </label>
            <Select
              id="to-account"
              value={toAccount}
              onChange={(e) => setToAccount(e.target.value)}
              disabled={isLoading}
              options={[
                { value: '', label: 'Select account...' },
                ...bankAccounts
                  .filter((acc) => acc.id !== fromAccount)
                  .map((acc) => ({
                    value: acc.id,
                    label: `${acc.account_number ? acc.account_number + ' - ' : ''}${acc.name}`,
                  })),
              ]}
            />
          </div>

          <div className={`${styles.field} ${styles.fieldFullWidth}`}>
            <label htmlFor="description" className={styles.label}>
              Description (optional)
            </label>
            <Input
              id="description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What was this for?"
              disabled={isLoading}
            />
          </div>
        </div>
      )}

      {/* Pay Credit Card Fields */}
      {transactionType === 'paid-credit' && (
        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label htmlFor="date" className={styles.label}>
              Date
            </label>
            <Input
              id="date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              disabled={isLoading}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="amount" className={styles.label}>
              Payment Amount
            </label>
            <div className={styles.amountInput}>
              <span className={styles.currencySymbol}>$</span>
              <Input
                id="amount"
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                disabled={isLoading}
              />
            </div>
          </div>

          <div className={styles.field}>
            <label htmlFor="from-account" className={styles.label}>
              Paid From
            </label>
            <Select
              id="from-account"
              value={fromAccount}
              onChange={(e) => setFromAccount(e.target.value)}
              disabled={isLoading}
              options={[
                { value: '', label: 'Select account...' },
                ...bankAccounts.map((acc) => ({
                  value: acc.id,
                  label: `${acc.account_number ? acc.account_number + ' - ' : ''}${acc.name}`,
                })),
              ]}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="category" className={styles.label}>
              Credit Card
            </label>
            <Select
              id="category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              disabled={isLoading}
              options={[
                { value: '', label: 'Select card...' },
                ...creditCardAccounts.map((acc) => ({
                  value: acc.id,
                  label: `${acc.account_number ? acc.account_number + ' - ' : ''}${acc.name}`,
                })),
              ]}
            />
          </div>

          <div className={`${styles.field} ${styles.fieldFullWidth}`}>
            <label htmlFor="description" className={styles.label}>
              Description (optional)
            </label>
            <Input
              id="description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Payment reference or notes"
              disabled={isLoading}
            />
          </div>
        </div>
      )}

      {/* Actions */}
      <div className={styles.actions}>
        <button
          type="button"
          onClick={onCancel}
          disabled={isLoading}
          className={styles.cancelButton}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={!canSave || isLoading}
          className={styles.saveButton}
        >
          {isLoading ? 'Saving...' : 'Save'}
        </button>
      </div>
    </div>
  )
}
