/**
 * Account Register Page
 *
 * Page wrapper for the AccountRegister component.
 * Loads the account data and passes it to the register view.
 * For parent accounts, shows a roll-up of all child account transactions.
 */

import { type FC, useEffect, useState, useMemo } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useAccounts } from '../hooks/useAccounts'
import { useAuth } from '../contexts/AuthContext'
import { AccountRegister } from '../components/accounts/AccountRegister'
import { PageLoader } from '../components/loading/PageLoader'
import type { Account } from '../types'

export const AccountRegisterPage: FC = () => {
  const { accountId } = useParams<{ accountId: string }>()
  const navigate = useNavigate()
  const { companyId: authCompanyId } = useAuth()

  // Use auth companyId with fallback to 'demo-company' for compatibility
  // TODO: Remove fallback once proper auth is implemented
  const companyId = authCompanyId || 'demo-company'

  const { accounts, isLoading } = useAccounts({
    company_id: companyId,
    active: undefined,
    includeDeleted: false,
  })

  const [account, setAccount] = useState<Account | null>(null)
  const [notFound, setNotFound] = useState(false)

  // Find child accounts for parent accounts (roll-up view)
  const childAccounts = useMemo(() => {
    if (!accountId || accounts.length === 0) return []
    return accounts.filter(acc => acc.parent_id === accountId)
  }, [accounts, accountId])

  useEffect(() => {
    // Reset states when starting fresh
    if (isLoading || accounts.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Sync pattern: resetting state when accounts change
      setAccount(null)
      setNotFound(false)
      return
    }

    // Only search when we have accounts loaded
    if (accountId && accounts.length > 0) {
      const found = accounts.find(acc => acc.id === accountId)

      if (found) {
        setAccount(found)
        setNotFound(false)
      } else {
        // Account not found after accounts loaded
        setNotFound(true)
        const timer = setTimeout(() => navigate('/chart-of-accounts'), 2000)
        return () => clearTimeout(timer)
      }
    }
  }, [accounts, accountId, isLoading, navigate])

  if (isLoading) {
    return <PageLoader />
  }

  if (notFound) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center' }}>
        <p>Account not found. Redirecting to Chart of Accounts...</p>
      </div>
    )
  }

  if (!account) {
    return <PageLoader />
  }

  return (
    <AccountRegister
      account={account}
      companyId={companyId || ''}
      childAccounts={childAccounts}
    />
  )
}

export default AccountRegisterPage
