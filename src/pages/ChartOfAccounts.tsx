/**
 * Chart of Accounts Page
 *
 * Main page for viewing and managing the chart of accounts.
 * Provides full CRUD operations with modal-based forms.
 *
 * Features:
 * - View all accounts (list/tree)
 * - Create new accounts
 * - Edit existing accounts
 * - Delete accounts (with confirmation)
 * - Search and filter
 * - WCAG 2.1 AA accessible
 */

import { type FC, useState, useEffect } from 'react'
import { useAccounts } from '../hooks/useAccounts'
import { useAuth } from '../contexts/AuthContext'
import { AccountList } from '../components/accounts/AccountList'
import { AccountForm, type AccountFormData } from '../components/accounts/AccountForm'
import { ChartOfAccountsWizard } from '../components/wizards'
import { Modal } from '../components/modals/Modal'
import { Button } from '../components/core/Button'
import type { Account as LegacyAccount } from '../types'
import type { Account } from '../types/database.types'
import { AccountType as DbAccountType } from '../types/database.types'
import { loadWizardProgress } from '../utils/wizardState'

/**
 * Map AccountFormData to Account format for database operations
 */
function mapFormToAccount(
  data: AccountFormData,
  companyId: string
): Omit<Account, 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'balance'> {
  // Map form type string to database enum
  const typeMap: Record<string, DbAccountType> = {
    'asset': DbAccountType.ASSET,
    'liability': DbAccountType.LIABILITY,
    'equity': DbAccountType.EQUITY,
    'income': DbAccountType.INCOME,
    'expense': DbAccountType.EXPENSE,
    'cost-of-goods-sold': DbAccountType.COGS,
    'other-income': DbAccountType.OTHER_INCOME,
    'other-expense': DbAccountType.OTHER_EXPENSE,
  }

  return {
    company_id: companyId,
    name: data.name,
    account_number: data.accountNumber || null,
    type: typeMap[data.type] ?? DbAccountType.ASSET,
    subType: data.subType || null,
    parent_id: data.parentAccountId || null,
    description: data.description || null,
    active: data.isActive,
    version_vector: {},
  }
}

/**
 * Map AccountFormData to partial Account for update operations
 */
function mapFormToAccountUpdate(
  data: AccountFormData
): Partial<Omit<Account, 'id' | 'company_id' | 'created_at'>> {
  // Map form type string to database enum
  const typeMap: Record<string, DbAccountType> = {
    'asset': DbAccountType.ASSET,
    'liability': DbAccountType.LIABILITY,
    'equity': DbAccountType.EQUITY,
    'income': DbAccountType.INCOME,
    'expense': DbAccountType.EXPENSE,
    'cost-of-goods-sold': DbAccountType.COGS,
    'other-income': DbAccountType.OTHER_INCOME,
    'other-expense': DbAccountType.OTHER_EXPENSE,
  }

  return {
    name: data.name,
    account_number: data.accountNumber || null,
    type: typeMap[data.type] ?? DbAccountType.ASSET,
    subType: data.subType || null,
    parent_id: data.parentAccountId || null,
    description: data.description || null,
    active: data.isActive,
  }
}

export interface ChartOfAccountsProps {
  /**
   * Current company ID
   */
  companyId: string
}

type ModalState =
  | { type: 'closed' }
  | { type: 'create' }
  | { type: 'edit'; account: Account }
  | { type: 'delete'; account: Account }
  | { type: 'wizard' }

/**
 * Chart of Accounts Page
 */
export const ChartOfAccounts: FC<ChartOfAccountsProps> = ({ companyId: propsCompanyId }) => {
  const { companyId: authCompanyId } = useAuth()

  // Use auth context companyId if available, otherwise fall back to props
  const companyId = authCompanyId || propsCompanyId

  const {
    accounts,
    isLoading,
    create,
    update,
    remove,
    buildTree,
  } = useAccounts({ company_id: companyId, active: undefined, includeDeleted: false })

  const [modalState, setModalState] = useState<ModalState>({ type: 'closed' })
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [hasSavedWizardProgress, setHasSavedWizardProgress] = useState(false)

  const treeNodes = buildTree(accounts)
  const hasAccounts = accounts.length > 0

  // Get top-level accounts for parent selection (typed as Account from database.types.ts)
  const parentAccounts = accounts.filter((acc) => !acc.parent_id && acc.active)

  // Check for saved wizard progress
  useEffect(() => {
    const saved = loadWizardProgress('coa-setup', companyId)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Data initialization: load persisted wizard progress on mount
    setHasSavedWizardProgress(!!saved && !saved.isComplete)
  }, [companyId])

  const handleCreate = () => {
    setModalState({ type: 'create' })
  }

  const handleEdit = (account: Account) => {
    setModalState({ type: 'edit', account })
  }

  const handleDelete = (account: Account) => {
    setModalState({ type: 'delete', account })
  }

  const handleCloseModal = () => {
    setModalState({ type: 'closed' })
    setIsSubmitting(false)
  }

  const handleFormSubmit = async (data: AccountFormData) => {
    setIsSubmitting(true)

    try {
      if (modalState.type === 'create') {
        const accountData = mapFormToAccount(data, companyId)
        const result = await create(accountData)

        if (result.success) {
          handleCloseModal()
        } else {
          alert(`Error creating account: ${result.error!.message}`)
        }
      } else if (modalState.type === 'edit') {
        const updateData = mapFormToAccountUpdate(data)
        const result = await update(modalState.account.id, updateData)

        if (result.success) {
          handleCloseModal()
        } else {
          alert(`Error updating account: ${result.error!.message}`)
        }
      }
    } catch (error) {
      console.error('Error submitting form:', error)
      alert('An unexpected error occurred')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (modalState.type !== 'delete') return

    setIsSubmitting(true)

    try {
      const result = await remove(modalState.account.id)

      if (result.success) {
        handleCloseModal()
      } else {
        alert(`Error deleting account: ${result.error!.message}`)
      }
    } catch (error) {
      console.error('Error deleting account:', error)
      alert('An unexpected error occurred')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleStartWizard = () => {
    setModalState({ type: 'wizard' })
  }

  const handleWizardComplete = (_createdAccounts: Account[]) => {
    handleCloseModal()
    // Accounts will automatically appear via the useAccounts hook
  }

  return (
    <div style={{ padding: '2rem' }}>
      <header style={{ marginBottom: '2rem' }}>
        <h1>Chart of Accounts</h1>
        <p style={{ color: '#6b7280' }}>
          Manage your Chart of Accounts – the blocks on which your books are built
        </p>
      </header>

      {!hasAccounts && !isLoading ? (
        <div style={{
          textAlign: 'center',
          padding: '4rem 2rem',
          backgroundColor: '#f9fafb',
          borderRadius: '12px',
          border: '2px dashed #d1d5db'
        }}>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 600, color: '#1f2937', marginBottom: '1rem' }}>
            Let's set up your chart of accounts
          </h2>
          <p style={{ fontSize: '1.125rem', color: '#6b7280', marginBottom: '2rem', maxWidth: '600px', margin: '0 auto 2rem' }}>
            We'll guide you through creating the accounts you need to track your business finances.
          </p>
          <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
            <Button variant="primary" size="lg" onClick={handleStartWizard}>
              {hasSavedWizardProgress ? 'Continue guided setup' : 'Start guided setup'}
            </Button>
            <Button variant="outline" size="lg" onClick={handleCreate}>
              Create manually
            </Button>
          </div>
        </div>
      ) : (
        <AccountList
          accounts={accounts as unknown as LegacyAccount[]}
          treeNodes={treeNodes}
          onEdit={handleEdit as unknown as (account: LegacyAccount) => void}
          onDelete={handleDelete as unknown as (account: LegacyAccount) => void}
          onCreate={handleCreate}
          isLoading={isLoading}
        />
      )}

      {/* Create/Edit Modal */}
      {(modalState.type === 'create' || modalState.type === 'edit') && (
        <Modal
          isOpen
          onClose={handleCloseModal}
          title={modalState.type === 'create' ? 'Create Account' : 'Edit Account'}
          closeOnBackdropClick={false}
          headerStyle={{
            background: 'linear-gradient(135deg, #4b006e 0%, #6b21a8 100%)',
            color: 'white',
          }}
        >
          <AccountForm
            account={modalState.type === 'edit' ? modalState.account as unknown as LegacyAccount : undefined}
            companyId={companyId}
            parentAccounts={parentAccounts as unknown as LegacyAccount[]}
            onSubmit={handleFormSubmit}
            onCancel={handleCloseModal}
            isSubmitting={isSubmitting}
          />
        </Modal>
      )}

      {/* Delete Confirmation Modal */}
      {modalState.type === 'delete' && (
        <Modal
          isOpen
          onClose={handleCloseModal}
          title="Delete Account"
        >
          <div style={{ padding: '1rem' }}>
            <p>
              Are you sure you want to delete <strong>{modalState.account.name}</strong>?
            </p>
            <p style={{ color: '#6b7280', fontSize: '0.875rem' }}>
              This action cannot be undone. The account will be permanently removed.
            </p>
            <div style={{ display: 'flex', gap: '1rem', marginTop: '1.5rem' }}>
              <Button
                variant="outline"
                onClick={handleCloseModal}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={handleConfirmDelete}
                loading={isSubmitting}
                disabled={isSubmitting}
              >
                Delete Account
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Chart of Accounts Wizard */}
      {modalState.type === 'wizard' && (
        <ChartOfAccountsWizard
          companyId={companyId}
          onComplete={handleWizardComplete}
          onCancel={handleCloseModal}
          isModal={true}
        />
      )}
    </div>
  )
}

/**
 * Default wrapper with demo companyId
 * TODO: Get companyId from auth context
 */
const ChartOfAccountsWithDefaults: FC = () => {
  return <ChartOfAccounts companyId="demo-company" />
}

export default ChartOfAccountsWithDefaults
