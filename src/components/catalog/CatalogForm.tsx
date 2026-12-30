/**
 * CatalogForm Component
 *
 * Form for creating and editing products and services.
 * Handles validation, pricing, and account associations.
 *
 * Features:
 * - Create/edit products or services
 * - Type toggle (Product vs Service)
 * - Price and cost with margin preview (products only)
 * - Income account selection with hierarchy
 * - COGS account for products only
 * - Tax status
 * - WCAG 2.1 AA accessible
 */

import { type FC, type FormEvent, useState, useEffect, useCallback, useMemo } from 'react'
import { Button } from '../core/Button'
import { Input } from '../forms/Input'
import { Select, type SelectOption } from '../forms/Select'
import { Checkbox } from '../forms/Checkbox'
import { useAccounts } from '../../hooks/useAccounts'
import type { Product } from '../../types/database.types'
import { AccountType } from '../../types/database.types'
import type { Account } from '../../types/database.types'
import styles from './CatalogForm.module.css'

export interface CatalogFormProps {
  /**
   * Product/service to edit (undefined for create mode)
   */
  item?: Product

  /**
   * Called when form is submitted with valid data
   */
  onSubmit: (data: CatalogFormData) => void | Promise<void>

  /**
   * Called when form is cancelled
   */
  onCancel: () => void

  /**
   * Current company ID
   */
  companyId: string

  /**
   * Whether the form is currently submitting
   */
  isSubmitting?: boolean

  /**
   * Pre-select type when creating new
   */
  defaultType?: 'product' | 'service'
}

/**
 * Form data shape
 */
export interface CatalogFormData {
  name: string
  type: 'product' | 'service'
  sku?: string
  description?: string
  price: number
  cost?: number
  incomeAccountId: string
  expenseAccountId?: string
  taxable: boolean
  isActive: boolean
}

/**
 * Validation errors
 */
interface ValidationErrors {
  name?: string
  price?: string
  cost?: string
  incomeAccountId?: string
  sku?: string
}

/**
 * Validate form data
 */
function validateForm(data: CatalogFormData): ValidationErrors {
  const errors: ValidationErrors = {}

  if (!data.name.trim()) {
    errors.name = "We'll need a name for this item"
  }

  if (data.price < 0) {
    errors.price = 'Price cannot be negative'
  }

  // Only validate cost for products
  if (data.type === 'product' && data.cost !== undefined && data.cost < 0) {
    errors.cost = 'Cost cannot be negative'
  }

  if (!data.incomeAccountId) {
    errors.incomeAccountId = 'Please select an income account'
  }

  return errors
}

/**
 * Format currency for display
 */
function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amount)
}

/**
 * Calculate gross margin percentage
 */
function calculateMargin(price: number, cost: number | undefined): number | null {
  if (!cost || cost === 0 || price === 0) return null
  return ((price - cost) / price) * 100
}

/**
 * Build hierarchical account options with indentation
 */
function buildHierarchicalOptions(
  accounts: Account[],
  typeFilter: (acc: Account) => boolean
): SelectOption[] {
  const filtered = accounts.filter(typeFilter)

  // Create a map of parent to children
  // Use 'ROOT' as key for top-level accounts (parent_id is null or undefined)
  const childrenMap = new Map<string, Account[]>()
  childrenMap.set('ROOT', [])

  filtered.forEach((acc) => {
    const parentId = acc.parent_id || 'ROOT'
    if (!childrenMap.has(parentId)) {
      childrenMap.set(parentId, [])
    }
    childrenMap.get(parentId)!.push(acc)
  })

  // Build options recursively with indentation
  const options: SelectOption[] = []

  function addAccountsAtLevel(parentId: string, level: number) {
    const children = childrenMap.get(parentId) || []
    // Sort by account number, then name
    children.sort((a, b) => {
      if (a.account_number && b.account_number) {
        return a.account_number.localeCompare(b.account_number)
      }
      return a.name.localeCompare(b.name)
    })

    children.forEach((acc) => {
      const indent = '\u00A0\u00A0\u00A0\u00A0'.repeat(level) // Non-breaking spaces for indent
      const prefix = level > 0 ? '└ ' : ''
      const label = acc.account_number
        ? `${indent}${prefix}${acc.account_number} - ${acc.name}`
        : `${indent}${prefix}${acc.name}`

      options.push({ value: acc.id, label })
      // Recurse to find children of this account
      addAccountsAtLevel(acc.id, level + 1)
    })
  }

  addAccountsAtLevel('ROOT', 0)
  return options
}

/**
 * CatalogForm Component
 */
export const CatalogForm: FC<CatalogFormProps> = ({
  item,
  onSubmit,
  onCancel,
  companyId,
  isSubmitting = false,
  defaultType = 'product',
}) => {
  const isEditMode = !!item
  const { accounts, isLoading: accountsLoading } = useAccounts({ company_id: companyId, active: true })

  // Form state
  const [formData, setFormData] = useState<CatalogFormData>({
    name: item?.name || '',
    type: item?.type === 'PRODUCT' ? 'product' : item?.type === 'SERVICE' ? 'service' : defaultType,
    sku: item?.sku || '',
    description: item?.description || '',
    price: item?.unit_price ? parseFloat(item.unit_price) : 0,
    cost: (item?.type === 'PRODUCT' && item?.cost) ? parseFloat(item.cost) : undefined,
    incomeAccountId: item?.income_account_id || '',
    expenseAccountId: (item?.type === 'PRODUCT') ? (item?.expense_account_id || '') : '',
    taxable: item?.taxable ?? true,
    isActive: item?.active ?? true,
  })

  const [errors, setErrors] = useState<ValidationErrors>({})
  const [touched, setTouched] = useState<Set<string>>(new Set())

  // Build account options with hierarchy
  const incomeAccountOptions: SelectOption[] = useMemo(() => {
    return buildHierarchicalOptions(
      accounts,
      (acc) => acc.type === AccountType.INCOME || acc.type === AccountType.OTHER_INCOME
    )
  }, [accounts])

  // Cost Allocation accounts - full COA ordered by relevance
  // Order: COGS, Expenses, Assets, Liabilities, Equities, Income
  const costAllocationOptions: SelectOption[] = useMemo(() => {
    const typeGroups: AccountType[][] = [
      [AccountType.COGS],
      [AccountType.EXPENSE, AccountType.OTHER_EXPENSE],
      [AccountType.ASSET],
      [AccountType.LIABILITY],
      [AccountType.EQUITY],
      [AccountType.INCOME, AccountType.OTHER_INCOME],
    ]

    const options: SelectOption[] = []

    // Build hierarchy for each type group in order
    typeGroups.forEach((types) => {
      const groupOptions = buildHierarchicalOptions(
        accounts,
        (acc) => types.includes(acc.type)
      )
      options.push(...groupOptions)
    })

    return options
  }, [accounts])

  // Auto-select first income account if none selected and accounts loaded
  useEffect(() => {
    if (!formData.incomeAccountId && incomeAccountOptions.length > 0 && !isEditMode) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Data initialization: set default income account when accounts load
      setFormData((prev) => ({
        ...prev,
        incomeAccountId: incomeAccountOptions[0]!.value,
      }))
    }
  }, [incomeAccountOptions, formData.incomeAccountId, isEditMode])

  // Clear cost and expense account when switching to service
  useEffect(() => {
    if (formData.type === 'service') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Intentional sync: reset cost fields when type changes to service
      setFormData((prev) => ({
        ...prev,
        cost: undefined,
        expenseAccountId: undefined,
      }))
    }
  }, [formData.type])

  // Calculate margin preview (only for products with cost)
  const margin = useMemo(
    () => formData.type === 'product' ? calculateMargin(formData.price, formData.cost) : null,
    [formData.type, formData.price, formData.cost]
  )

  // Update form data
  const updateField = useCallback((field: keyof CatalogFormData, value: CatalogFormData[keyof CatalogFormData]) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
    setTouched((prev) => new Set(prev).add(field))
  }, [])

  // Validate on field changes
  useEffect(() => {
    if (touched.size > 0) {
      const validationErrors = validateForm(formData)
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Derived state: compute validation errors from form data
      setErrors(validationErrors)
    }
  }, [formData, touched])

  // Handle form submission
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()

    // Mark all fields as touched
    setTouched(new Set(['name', 'price', 'cost', 'incomeAccountId', 'sku']))

    // Validate
    const validationErrors = validateForm(formData)
    setErrors(validationErrors)

    if (Object.keys(validationErrors).length > 0) {
      return
    }

    await onSubmit(formData)
  }

  return (
    <form className={styles.catalogForm} onSubmit={handleSubmit} noValidate>
      <div className={styles.formBody}>
        {/* Type Toggle */}
        <div className={styles.typeToggle}>
          <button
            type="button"
            className={`${styles.typeButton} ${formData.type === 'product' ? styles.typeButtonActive : ''}`}
            onClick={() => updateField('type', 'product')}
            disabled={isSubmitting || isEditMode}
          >
            Product
          </button>
          <button
            type="button"
            className={`${styles.typeButton} ${formData.type === 'service' ? styles.typeButtonActive : ''}`}
            onClick={() => updateField('type', 'service')}
            disabled={isSubmitting || isEditMode}
          >
            Service
          </button>
        </div>

        {/* Two-column layout for name and SKU */}
        <div className={styles.row}>
          <Input
            label={formData.type === 'product' ? 'Product Name' : 'Service Name'}
            value={formData.name}
            onChange={(e) => updateField('name', e.target.value)}
            error={touched.has('name') ? errors.name : undefined}
            required
            fullWidth
            placeholder={formData.type === 'product' ? 'e.g., Widget Pro' : 'e.g., Consulting Hour'}
            disabled={isSubmitting}
          />

          <Input
            label="SKU / Item Code"
            value={formData.sku}
            onChange={(e) => updateField('sku', e.target.value)}
            error={touched.has('sku') ? errors.sku : undefined}
            fullWidth
            placeholder={formData.type === 'product' ? 'e.g., WGT-001' : 'e.g., SVC-CONSULT'}
            disabled={isSubmitting}
          />
        </div>

        {/* Description - full width */}
        <Input
          label="Description"
          value={formData.description}
          onChange={(e) => updateField('description', e.target.value)}
          fullWidth
          placeholder="What is this item?"
          disabled={isSubmitting}
        />

        {/* Price row - different for products vs services */}
        <div className={styles.row}>
          <Input
            label="Price"
            type="number"
            value={formData.price}
            onChange={(e) => updateField('price', parseFloat(e.target.value) || 0)}
            error={touched.has('price') ? errors.price : undefined}
            required
            fullWidth
            placeholder="0.00"
            disabled={isSubmitting}
            min={0}
            step={0.01}
          />

          {/* Cost field - ONLY for products */}
          {formData.type === 'product' && (
            <Input
              label="Cost"
              type="number"
              value={formData.cost ?? ''}
              onChange={(e) => {
                const val = e.target.value
                updateField('cost', val === '' ? undefined : parseFloat(val) || 0)
              }}
              error={touched.has('cost') ? errors.cost : undefined}
              fullWidth
              placeholder="0.00"
              disabled={isSubmitting}
              min={0}
              step={0.01}
            />
          )}

          {/* For services, just show price (full width handled by CSS) */}
        </div>

        {/* Margin Preview - only for products with cost */}
        {margin !== null && (
          <div className={styles.marginPreview}>
            <span className={styles.marginLabel}>Margin:</span>
            <span className={`${styles.marginValue} ${margin < 0 ? styles.marginNegative : ''}`}>
              {margin.toFixed(0)}%
            </span>
            <span className={styles.marginProfit}>
              ({formatCurrency(formData.price - (formData.cost || 0))} profit)
            </span>
          </div>
        )}

        {/* Accounts Row */}
        <div className={formData.type === 'product' ? styles.row : undefined}>
          <Select
            label="Income Account"
            value={formData.incomeAccountId}
            onChange={(e) => updateField('incomeAccountId', e.target.value)}
            options={incomeAccountOptions}
            error={touched.has('incomeAccountId') ? errors.incomeAccountId : undefined}
            required
            fullWidth
            disabled={isSubmitting || accountsLoading}
            placeholder={accountsLoading ? 'Loading...' : 'Select account'}
          />

          {/* Cost Allocation Account - ONLY for products */}
          {formData.type === 'product' && (
            <Select
              label="Cost Allocation Account"
              value={formData.expenseAccountId || ''}
              onChange={(e) => updateField('expenseAccountId', e.target.value || undefined)}
              options={[{ value: '', label: 'None' }, ...costAllocationOptions]}
              fullWidth
              disabled={isSubmitting || accountsLoading}
            />
          )}
        </div>

        {/* Tax Status */}
        <Checkbox
          label="This item is taxable"
          checked={formData.taxable}
          onChange={(e) => updateField('taxable', e.target.checked)}
          disabled={isSubmitting}
        />
      </div>

      <div className={styles.formFooter}>
        {isEditMode && (
          <Button
            type="button"
            variant={formData.isActive ? 'danger' : 'primary'}
            onClick={async () => {
              const updatedData = {
                ...formData,
                isActive: !formData.isActive,
              }
              await onSubmit(updatedData)
            }}
            loading={isSubmitting}
            disabled={isSubmitting}
            className={styles.statusButton}
          >
            {formData.isActive ? 'Deactivate' : 'Activate'}
          </Button>
        )}
        <div className={styles.footerActions}>
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={isSubmitting}
            disabled={isSubmitting}
          >
            {isEditMode ? 'Save Changes' : `Add ${formData.type === 'product' ? 'Product' : 'Service'}`}
          </Button>
        </div>
      </div>
    </form>
  )
}
