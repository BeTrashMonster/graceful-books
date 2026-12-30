/**
 * CustomerForm Component
 *
 * Form for creating and editing customers.
 * Handles validation, contact information, and accessibility.
 *
 * Features:
 * - Create new customer or edit existing
 * - Email and phone validation
 * - Real-time validation feedback
 * - WCAG 2.1 AA accessible
 *
 * Per ACCT-002: Customer Management
 */

import { type FC, type FormEvent, useState, useEffect, useCallback } from 'react'
import { Button } from '../core/Button'
import { Input } from '../forms/Input'
import { Checkbox } from '../forms/Checkbox'
import { ParentAccountSelector } from '../contacts/ParentAccountSelector'
import { HierarchyValidator } from '../../validators/hierarchyValidator'
import { db } from '../../db/database'
import type { Contact } from '../../types'
import styles from './CustomerForm.module.css'

export interface CustomerFormProps {
  /**
   * Customer to edit (undefined for create mode)
   */
  customer?: Contact

  /**
   * Called when form is submitted with valid data
   */
  onSubmit: (data: CustomerFormData) => void | Promise<void>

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
}

/**
 * Form data shape
 */
/**
 * Address structure used in the form UI
 */
export interface FormAddress {
  line1: string
  line2?: string
  city: string
  state: string
  postalCode: string
  country: string
}

export interface CustomerFormData {
  name: string
  email?: string
  phone?: string
  address?: FormAddress
  notes?: string
  isActive: boolean
  // G3: Hierarchical Contacts fields
  parentId?: string | null
  accountType?: 'standalone' | 'parent' | 'child'
  hierarchyLevel?: number
}

/**
 * Validation errors
 */
interface ValidationErrors {
  name?: string
  email?: string
  phone?: string
  address?: {
    line1?: string
    city?: string
    state?: string
    postalCode?: string
    country?: string
  }
}

/**
 * Parse a string address into FormAddress structure
 * Returns undefined if the address string is empty or null
 */
function parseAddressString(address: string | null): FormAddress | undefined {
  if (!address) return undefined
  // Simple parsing - in a real app, you'd want more sophisticated parsing
  // For now, treat the entire string as line1
  return {
    line1: address,
    line2: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'US',
  }
}

/**
 * Convert FormAddress to a single string for database storage
 */
// eslint-disable-next-line react-refresh/only-export-components
export function serializeAddress(address: FormAddress | undefined): string | null {
  if (!address) return null
  const parts = [
    address.line1,
    address.line2,
    address.city && address.state ? `${address.city}, ${address.state}` : (address.city || address.state || ''),
    address.postalCode,
    address.country,
  ].filter(Boolean)
  return parts.join(', ') || null
}

/**
 * Validate email format
 */
function isValidEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  return emailRegex.test(email)
}

/**
 * Validate phone format (basic validation)
 */
function isValidPhone(phone: string): boolean {
  // Remove all non-digit characters
  const digitsOnly = phone.replace(/\D/g, '')
  // Check if it has at least 10 digits (flexible for international)
  return digitsOnly.length >= 10
}

/**
 * Validate form data
 */
function validateForm(data: CustomerFormData): ValidationErrors {
  const errors: ValidationErrors = {}

  if (!data.name.trim()) {
    errors.name = "We'll need a name for this customer"
  }

  if (data.email && !isValidEmail(data.email)) {
    errors.email = "That email doesn't look quite right. It should be something like name@example.com"
  }

  if (data.phone && !isValidPhone(data.phone)) {
    errors.phone = 'Please enter a valid phone number with at least 10 digits'
  }

  // Validate address if any field is filled
  if (data.address) {
    const hasAnyAddressField = data.address.line1 || data.address.city || data.address.state || data.address.postalCode || data.address.country

    if (hasAnyAddressField) {
      errors.address = {}

      if (!data.address.line1?.trim()) {
        errors.address.line1 = 'Street address is required'
      }
      if (!data.address.city?.trim()) {
        errors.address.city = 'City is required'
      }
      if (!data.address.state?.trim()) {
        errors.address.state = 'State is required'
      }
      if (!data.address.postalCode?.trim()) {
        errors.address.postalCode = 'Postal code is required'
      }
      if (!data.address.country?.trim()) {
        errors.address.country = 'Country is required'
      }

      // If no actual errors, delete the address errors object
      if (Object.keys(errors.address).length === 0) {
        delete errors.address
      }
    }
  }

  return errors
}

/**
 * CustomerForm Component
 *
 * @example
 * ```tsx
 * <CustomerForm
 *   companyId="company-123"
 *   onSubmit={handleSubmit}
 *   onCancel={handleCancel}
 * />
 *
 * // Edit mode
 * <CustomerForm
 *   customer={existingCustomer}
 *   companyId="company-123"
 *   onSubmit={handleUpdate}
 *   onCancel={handleCancel}
 * />
 * ```
 */
export const CustomerForm: FC<CustomerFormProps> = ({
  customer,
  onSubmit,
  onCancel,
  companyId,
  isSubmitting = false,
}) => {
  const isEditMode = !!customer

  // Form state
  const [formData, setFormData] = useState<CustomerFormData>({
    name: customer?.name || '',
    email: customer?.email || '',
    phone: customer?.phone || '',
    address: parseAddressString(customer?.address ?? null),
    notes: customer?.notes || '',
    isActive: customer?.active ?? true,
    // G3: Hierarchical Contacts fields - maintain backwards compatibility
    parentId: customer?.parent_id || null,
    accountType: customer?.account_type || 'standalone',
    hierarchyLevel: customer?.hierarchy_level || 0,
  })

  const [errors, setErrors] = useState<ValidationErrors>({})
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [showAddress, setShowAddress] = useState(!!customer?.address)
  // G3: Track total contacts for progressive disclosure
  const [totalContacts, setTotalContacts] = useState(0)

  // G3: Load total contacts count for progressive disclosure
  useEffect(() => {
    async function loadContactCount() {
      try {
        const count = await db.contacts
          .where('company_id')
          .equals(companyId)
          .filter((contact) => contact.active && contact.deleted_at === null)
          .count()
        setTotalContacts(count)
      } catch (error) {
        console.error('Failed to load contact count:', error)
        setTotalContacts(0)
      }
    }
    loadContactCount()
  }, [companyId])

  // Update form data
  const updateField = useCallback((field: keyof CustomerFormData, value: CustomerFormData[keyof CustomerFormData]) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
    setTouched((prev) => new Set(prev).add(field))
  }, [])

  // G3: Handle parent account selection
  const handleParentChange = useCallback(
    async (parentId: string | null) => {
      if (!parentId) {
        // No parent selected - set as standalone
        setFormData((prev) => ({
          ...prev,
          parentId: null,
          accountType: 'standalone',
          hierarchyLevel: 0,
        }))
      } else {
        // Fetch parent to calculate hierarchy level
        try {
          const parent = await db.contacts.get(parentId)
          if (parent) {
            setFormData((prev) => ({
              ...prev,
              parentId,
              accountType: 'child',
              hierarchyLevel: (parent.hierarchy_level || 0) + 1,
            }))
          }
        } catch (error) {
          console.error('Failed to fetch parent contact:', error)
        }
      }
      setTouched((prev) => new Set(prev).add('parentId'))
    },
    []
  )

  const updateAddressField = useCallback((field: string, value: string) => {
    setFormData((prev) => ({
      ...prev,
      address: {
        line1: '',
        line2: '',
        city: '',
        state: '',
        postalCode: '',
        country: 'US',
        ...prev.address,
        [field]: value,
      },
    }))
    setTouched((prev) => new Set(prev).add(`address.${field}`))
  }, [])

  // Validate on field changes
  useEffect(() => {
    if (touched.size > 0) {
      const validationErrors = validateForm(formData)
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Validation pattern: updating errors based on form data changes
      setErrors(validationErrors)
    }
  }, [formData, touched])

  // Handle form submission
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()

    // Mark all fields as touched
    const allFields = new Set([
      'name',
      'email',
      'phone',
      'notes',
      'isActive',
    ])
    if (showAddress) {
      allFields.add('address.line1')
      allFields.add('address.city')
      allFields.add('address.state')
      allFields.add('address.postalCode')
      allFields.add('address.country')
    }
    setTouched(allFields)

    // Validate
    const validationErrors = validateForm(formData)
    setErrors(validationErrors)

    if (Object.keys(validationErrors).length > 0) {
      return
    }

    // G3: Validate parent assignment if parent is selected
    if (formData.parentId && customer?.id) {
      const hierarchyValidation = await HierarchyValidator.validateParentAssignment(
        customer.id,
        formData.parentId
      )
      if (!hierarchyValidation.valid) {
        setErrors({ ...validationErrors, name: hierarchyValidation.error })
        return
      }
    }

    // Submit (remove address if not shown, maintain hierarchy fields)
    const submitData = {
      ...formData,
      address: showAddress ? formData.address : undefined,
    }
    await onSubmit(submitData)
  }

  return (
    <form className={styles.customerForm} onSubmit={handleSubmit} noValidate>
      <div className={styles.formBody}>
        <Input
          label="Customer Name"
          value={formData.name}
          onChange={(e) => updateField('name', e.target.value)}
          error={touched.has('name') ? errors.name : undefined}
          required
          fullWidth
          placeholder="e.g., Acme Corporation"
          disabled={isSubmitting}
        />

        <Input
          label="Email Address"
          type="email"
          value={formData.email}
          onChange={(e) => updateField('email', e.target.value)}
          error={touched.has('email') ? errors.email : undefined}
          fullWidth
          placeholder="customer@example.com"
          disabled={isSubmitting}
        />

        <Input
          label="Phone Number"
          type="tel"
          value={formData.phone}
          onChange={(e) => updateField('phone', e.target.value)}
          error={touched.has('phone') ? errors.phone : undefined}
          fullWidth
          placeholder="(555) 123-4567"
          disabled={isSubmitting}
        />

        <div className={styles.addressSection}>
          <Checkbox
            label="Add mailing address"
            checked={showAddress}
            onChange={(e) => setShowAddress(e.target.checked)}
            disabled={isSubmitting}
          />

          {showAddress && (
            <div className={styles.addressFields}>
              <Input
                label="Street Address"
                value={formData.address?.line1}
                onChange={(e) => updateAddressField('line1', e.target.value)}
                error={touched.has('address.line1') ? errors.address?.line1 : undefined}
                fullWidth
                placeholder="123 Main Street"
                disabled={isSubmitting}
              />

              <Input
                label="Address Line 2"
                value={formData.address?.line2}
                onChange={(e) => updateAddressField('line2', e.target.value)}
                fullWidth
                placeholder="Suite 100"
                disabled={isSubmitting}
              />

              <div className={styles.addressRow}>
                <Input
                  label="City"
                  value={formData.address?.city}
                  onChange={(e) => updateAddressField('city', e.target.value)}
                  error={touched.has('address.city') ? errors.address?.city : undefined}
                  fullWidth
                  placeholder="New York"
                  disabled={isSubmitting}
                />

                <Input
                  label="State"
                  value={formData.address?.state}
                  onChange={(e) => updateAddressField('state', e.target.value)}
                  error={touched.has('address.state') ? errors.address?.state : undefined}
                  fullWidth
                  placeholder="NY"
                  disabled={isSubmitting}
                />
              </div>

              <div className={styles.addressRow}>
                <Input
                  label="Postal Code"
                  value={formData.address?.postalCode}
                  onChange={(e) => updateAddressField('postalCode', e.target.value)}
                  error={touched.has('address.postalCode') ? errors.address?.postalCode : undefined}
                  fullWidth
                  placeholder="10001"
                  disabled={isSubmitting}
                />

                <Input
                  label="Country"
                  value={formData.address?.country}
                  onChange={(e) => updateAddressField('country', e.target.value)}
                  error={touched.has('address.country') ? errors.address?.country : undefined}
                  fullWidth
                  placeholder="US"
                  disabled={isSubmitting}
                />
              </div>
            </div>
          )}
        </div>

        <Input
          label="Notes"
          value={formData.notes}
          onChange={(e) => updateField('notes', e.target.value)}
          fullWidth
          placeholder="Any special information about this customer"
          disabled={isSubmitting}
        />

        {/* G3: Parent Account Selector - Progressive Disclosure (only show if user has > 5 contacts) */}
        {totalContacts > 5 && (
          <ParentAccountSelector
            value={formData.parentId || null}
            onChange={handleParentChange}
            currentContactId={customer?.id || ''}
            companyId={companyId}
            disabled={isSubmitting}
            defaultExpanded={!!formData.parentId}
          />
        )}

      </div>

      <div className={styles.formFooter}>
        {isEditMode && (
          <Button
            type="button"
            variant={formData.isActive ? 'danger' : 'primary'}
            onClick={async () => {
              // Toggle status and immediately save
              const updatedData = {
                ...formData,
                isActive: !formData.isActive,
                address: showAddress ? formData.address : undefined,
              }
              await onSubmit(updatedData)
            }}
            loading={isSubmitting}
            disabled={isSubmitting}
            className={styles.statusButton}
          >
            {formData.isActive ? 'Inactivate' : 'Activate'}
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
            {isEditMode ? 'Save Changes' : 'Add Customer'}
          </Button>
        </div>
      </div>
    </form>
  )
}
