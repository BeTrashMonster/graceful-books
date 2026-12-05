/**
 * InvoicesExportModal Component
 *
 * Modal for exporting invoices and invoice payments with options for:
 * - What to export (invoices, payments, or both)
 * - Detail level (summary or detail with line items)
 * - Format (PDF or CSV)
 */

import { type FC, useState, useCallback } from 'react'
import { Modal } from '../modals/Modal'
import { Button } from '../core/Button'
import { useTimezone } from '../../hooks/useTimezone'
import { invoicesExportService, type InvoiceExportFilters, type InvoiceExportOptions } from '../../services/export/invoicesExport.service'
import type { JournalEntry } from '../../types'
import styles from '../vendors/BillsExportModal.module.css'

export interface InvoicesExportModalProps {
  isOpen: boolean
  onClose: () => void
  invoices: JournalEntry[]
  payments: JournalEntry[]
  customerMap: Map<string, string>
  paidAmountsMap: Map<string, number>
  accountMap: Map<string, string>
  filters: InvoiceExportFilters
}

export const InvoicesExportModal: FC<InvoicesExportModalProps> = ({
  isOpen,
  onClose,
  invoices,
  payments,
  customerMap,
  paidAmountsMap,
  accountMap,
  filters,
}) => {
  const timezone = useTimezone()

  // Export options state
  const [includeInvoices, setIncludeInvoices] = useState(true)
  const [includePayments, setIncludePayments] = useState(false)
  const [detailLevel, setDetailLevel] = useState<'summary' | 'detail'>('summary')
  const [format, setFormat] = useState<'pdf' | 'csv'>('pdf')
  const [isExporting, setIsExporting] = useState(false)

  // Handle export
  const handleExport = useCallback(() => {
    if (!includeInvoices && !includePayments) return

    setIsExporting(true)

    try {
      const options: InvoiceExportOptions = {
        includeInvoices,
        includePayments,
        detailLevel,
        format,
        filters,
        customerMap,
        paidAmountsMap,
        accountMap,
        timezone,
      }

      invoicesExportService.export(invoices, payments, options)
      onClose()
    } catch (error) {
      console.error('Export failed:', error)
    } finally {
      setIsExporting(false)
    }
  }, [includeInvoices, includePayments, detailLevel, format, filters, customerMap, paidAmountsMap, accountMap, timezone, invoices, payments, onClose])

  // Calculate counts
  const invoiceCount = invoices.length
  const paymentCount = payments.length
  const totalItems = (includeInvoices ? invoiceCount : 0) + (includePayments ? paymentCount : 0)

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Export"
      size="sm"
    >
      <div className={styles.container}>
        {/* What to export */}
        <div className={styles.section}>
          <label className={styles.sectionLabel}>What to export:</label>
          <div className={styles.checkboxGroup}>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={includeInvoices}
                onChange={(e) => setIncludeInvoices(e.target.checked)}
                className={styles.checkbox}
              />
              <span>Invoices ({invoiceCount} displayed)</span>
            </label>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={includePayments}
                onChange={(e) => setIncludePayments(e.target.checked)}
                className={styles.checkbox}
              />
              <span>Payments Received ({paymentCount} displayed)</span>
            </label>
          </div>
        </div>

        {/* Detail level */}
        <div className={styles.section}>
          <label className={styles.sectionLabel}>Detail level:</label>
          <div className={styles.radioGroup}>
            <label className={styles.radioLabel}>
              <input
                type="radio"
                name="detailLevel"
                value="summary"
                checked={detailLevel === 'summary'}
                onChange={() => setDetailLevel('summary')}
                className={styles.radio}
              />
              <div className={styles.radioContent}>
                <span className={styles.radioTitle}>Summary</span>
                <span className={styles.radioDescription}>One row per transaction</span>
              </div>
            </label>
            <label className={styles.radioLabel}>
              <input
                type="radio"
                name="detailLevel"
                value="detail"
                checked={detailLevel === 'detail'}
                onChange={() => setDetailLevel('detail')}
                className={styles.radio}
              />
              <div className={styles.radioContent}>
                <span className={styles.radioTitle}>Detail</span>
                <span className={styles.radioDescription}>Includes line items</span>
              </div>
            </label>
          </div>
        </div>

        {/* Format */}
        <div className={styles.section}>
          <label className={styles.sectionLabel}>Format:</label>
          <div className={styles.radioGroup}>
            <label className={styles.radioLabel}>
              <input
                type="radio"
                name="format"
                value="pdf"
                checked={format === 'pdf'}
                onChange={() => setFormat('pdf')}
                className={styles.radio}
              />
              <div className={styles.radioContent}>
                <span className={styles.radioTitle}>PDF</span>
                <span className={styles.radioDescription}>Formatted for printing</span>
              </div>
            </label>
            <label className={styles.radioLabel}>
              <input
                type="radio"
                name="format"
                value="csv"
                checked={format === 'csv'}
                onChange={() => setFormat('csv')}
                className={styles.radio}
              />
              <div className={styles.radioContent}>
                <span className={styles.radioTitle}>CSV</span>
                <span className={styles.radioDescription}>For spreadsheets</span>
              </div>
            </label>
          </div>
        </div>

        {/* Actions */}
        <div className={styles.actions}>
          <Button variant="outline" onClick={onClose} disabled={isExporting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={handleExport}
            disabled={totalItems === 0 || isExporting}
            loading={isExporting}
          >
            {isExporting ? 'Exporting...' : `Export ${totalItems} ${totalItems === 1 ? 'item' : 'items'}`}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
