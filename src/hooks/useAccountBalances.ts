/**
 * useAccountBalances Hook
 *
 * Calculates account balances for a given date range.
 * Uses the same calculation logic as P&L and Balance Sheet reports.
 */

import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import Decimal from 'decimal.js'
import { db } from '../store/database'
import { useAuth } from '../contexts/AuthContext'
import type { Account, Transaction } from '../types/database.types'
import { TransactionStatus, AccountType } from '../types/database.types'
import type { DateRange } from '../utils/dateRanges'

/**
 * Check if account is the Retained Earnings account
 * Retained Earnings is auto-generated with name "Retained Earnings" and account number "3900"
 */
function isRetainedEarningsAccount(account: Account): boolean {
  return (
    account.type === AccountType.EQUITY &&
    (account.name === 'Retained Earnings' || account.account_number === '3900')
  )
}

/**
 * Hook to calculate account balances for a date range
 */
export function useAccountBalances(
  accounts: Account[],
  dateRange: DateRange,
  overrideCompanyId?: string
): Map<string, number> {
  const { companyId: authCompanyId } = useAuth()

  // Use override companyId if provided, otherwise fall back to auth context
  const companyId = overrideCompanyId || authCompanyId

  // Get ALL posted/reconciled transactions for the company
  const transactions = useLiveQuery(
    async () => {
      if (!companyId) {
        return []
      }

      const txns = await db.transactions
        .where('company_id')
        .equals(companyId)
        .toArray()

      // Filter to posted/reconciled and not deleted
      return txns.filter((txn: Transaction) =>
        !txn.deleted_at &&
        (txn.status === TransactionStatus.POSTED || txn.status === TransactionStatus.RECONCILED)
      )
    },
    [companyId],
    []
  )

  // Calculate balances
  const balances = useMemo(() => {
    const balanceMap = new Map<string, number>()

    // First, calculate Retained Earnings if that account exists
    // Retained Earnings = Cumulative Net Income from inception through end date
    // Net Income = Total Revenue - Total Expenses
    const retainedEarningsAccount = accounts.find(isRetainedEarningsAccount)
    let retainedEarningsBalance = new Decimal(0)

    if (retainedEarningsAccount && transactions && transactions.length > 0) {
      // Calculate cumulative net income from ALL transactions up to end date
      const endTime = dateRange.endDate.getTime()

      for (const transaction of transactions) {
        // transaction_date is a Unix timestamp in milliseconds
        const txnTime = transaction.transaction_date || transaction.date || 0

        // Include all transactions from beginning of time up to end date
        if (txnTime <= endTime) {
          // Opening Balance transactions are stored in cents, others in dollars
          const isOpeningBalance = transaction.reference === 'OPENING'
          const divisor = isOpeningBalance ? 100 : 1

          const lines = transaction.lines || []
          for (const line of lines) {
            // Find the account for this line
            const lineAccount = accounts.find(a => a.id === line.account_id)
            if (!lineAccount) continue

            const debit = new Decimal(line.debit || 0).dividedBy(divisor)
            const credit = new Decimal(line.credit || 0).dividedBy(divisor)

            // Revenue increases Retained Earnings (credits are positive for income)
            if (lineAccount.type === AccountType.INCOME || lineAccount.type === AccountType.OTHER_INCOME) {
              retainedEarningsBalance = retainedEarningsBalance.plus(credit).minus(debit)
            }
            // Expenses decrease Retained Earnings (debits are positive for expenses)
            else if (
              lineAccount.type === AccountType.EXPENSE ||
              lineAccount.type === AccountType.COGS ||
              lineAccount.type === AccountType.OTHER_EXPENSE
            ) {
              retainedEarningsBalance = retainedEarningsBalance.minus(debit).plus(credit)
            }
          }
        }
      }
    }

    accounts.forEach((account) => {
      if (isRetainedEarningsAccount(account)) {
        // Retained Earnings: Use the calculated cumulative net income
        balanceMap.set(account.id, retainedEarningsBalance.toNumber())
      } else {
        // Calculate balance from transactions for ALL accounts
        let balance = new Decimal(0)

        if (transactions && transactions.length > 0) {
          for (const transaction of transactions) {
            // transaction_date is a Unix timestamp in milliseconds
            const txnTime = transaction.transaction_date || transaction.date || 0

            // Check if transaction is within the date range
            const startTime = dateRange.startDate.getTime()
            const endTime = dateRange.endDate.getTime()

            if (txnTime >= startTime && txnTime <= endTime) {
              // Opening Balance transactions are stored in cents, others in dollars
              const isOpeningBalance = transaction.reference === 'OPENING'
              const divisor = isOpeningBalance ? 100 : 1

              const lines = transaction.lines || []
              for (const line of lines) {
                if (line.account_id === account.id) {
                  const debit = new Decimal(line.debit || 0).dividedBy(divisor)
                  const credit = new Decimal(line.credit || 0).dividedBy(divisor)

                  // Assets and Expenses: debits increase, credits decrease
                  // Liabilities, Equity, and Income: credits increase, debits decrease
                  if (
                    account.type === AccountType.ASSET ||
                    account.type === AccountType.EXPENSE ||
                    account.type === AccountType.COGS ||
                    account.type === AccountType.OTHER_EXPENSE
                  ) {
                    balance = balance.plus(debit).minus(credit)
                  } else {
                    // liability, equity, income, other-income
                    balance = balance.plus(credit).minus(debit)
                  }
                }
              }
            }
          }
        }

        balanceMap.set(account.id, balance.toNumber())
      }
    })

    return balanceMap
  }, [accounts, transactions, dateRange.startDate, dateRange.endDate])

  return balances
}
