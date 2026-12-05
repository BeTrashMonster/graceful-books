/**
 * BillsExportModal Component
 *
 * Modal for exporting bills and bill payments with options for:
 * - What to export (bills, payments, or both)
 * - Detail level (summary or detail with line items)
 * - Format (PDF or CSV)
 */

import { type FC, useState, useCallback } from 'react'
import { Modal } from '../modals/Modal'
import { Button } from '../core/Button'
import { useTimezone } from '../../hooks/useTimezone'
import { billsExportService, type BillExportFilters, type BillExportOptions } from '../../services/export/billsExport.service'
import type { JournalEntry } from '../../types'
import styles from './BillsExportModal.module.css'

export interface BillsExportModalProps {
  isOpen: boolean
  onClose: () => void
  bills: JournalEntry[]
  payments: JournalEntry[]
  vendorMap: Map<string, string>
  paidAmountsMap: Map<string, number>
  accountMap: Map<string, string>
  filters: BillExportFilters
}

export const BillsExportModal: FC<BillsExportModalProps> = ({
  isOpen,
  onClose,
  bills,
  payments,
  vendorMap,
  paidAmountsMap,
  accountMap,
  filters,
}) => {
  const timezone = useTimezone()

  // Export options state
  const [includeBills, setIncludeBills] = useState(true)
  const [includePayments, setIncludePayments] = useState(false)
  const [detailLevel, setDetailLevel] = useState<'summary' | 'detail'>('summary')
  const [format, setFormat] = useState<'pdf' | 'csv'>('pdf')
  const [isExporting, setIsExporting] = useState(false)

  // Handle export
  const handleExport = useCallback(() => {
    if (!includeBills && !includePayments) return

    setIsExporting(true)

    try {
      const options: BillExportOptions = {
        includeBills,
        includePayments,
        detailLevel,
        format,
        filters,
        vendorMap,
        paidAmountsMap,
        accountMap,
        timezone,
      }

      billsExportService.export(bills, payments, options)
      onClose()
    } catch (error) {
      console.error('Export failed:', error)
    } finally {
      setIsExporting(false)
    }
  }, [includeBills, includePayments, detailLevel, format, filters, vendorMap, paidAmountsMap, accountMap, timezone, bills, payments, onClose])

  // Calculate counts
  const billCount = bills.length
  const paymentCount = payments.length
  const totalItems = (includeBills ? billCount : 0) + (includePayments ? paymentCount : 0)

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
                checked={includeBills}
                onChange={(e) => setIncludeBills(e.target.checked)}
                className={styles.checkbox}
              />
              <span>Bills ({billCount} displayed)</span>
            </label>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={includePayments}
                onChange={(e) => setIncludePayments(e.target.checked)}
                className={styles.checkbox}
              />
              <span>Bill Payments ({paymentCount} displayed)</span>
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
