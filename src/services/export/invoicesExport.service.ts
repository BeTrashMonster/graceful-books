/**
 * Invoices Export Service
 *
 * Handles exporting invoices and invoice payments in CSV and PDF formats.
 * Supports both summary (table view) and detail (with line items) exports.
 */

import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { JournalEntry } from '../../types'
import { TransactionStatus } from '../../types'

export interface InvoiceExportFilters {
  viewMode: 'outstanding' | 'all'
  activeCardFilter: 'overdue' | 'dueThisWeek' | 'dueIn30Days' | 'outstanding' | 'customDate' | null
  customDueDate: string
  statusFilter: string
  searchTerm: string
  customerName?: string
}

export interface InvoiceExportOptions {
  includeInvoices: boolean
  includePayments: boolean
  detailLevel: 'summary' | 'detail'
  format: 'pdf' | 'csv'
  filters: InvoiceExportFilters
  customerMap: Map<string, string>
  paidAmountsMap: Map<string, number>
  accountMap: Map<string, string>
  timezone: string
}

class InvoicesExportService {
  /**
   * Format date for display
   */
  private formatDate(date: Date | string | number): string {
    const d = date instanceof Date ? date : new Date(date)
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  }

  /**
   * Format currency for display (converts from cents to dollars)
   */
  private formatCurrency(cents: number): string {
    const dollars = cents / 100
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(dollars)
  }

  /**
   * Format timestamp with timezone for footer
   */
  private formatTimestamp(timezone: string): string {
    const now = new Date()
    return new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone,
      timeZoneName: 'short',
    }).format(now)
  }

  /**
   * Format date for filename (no spaces)
   */
  private formatDateForFilename(date: Date): string {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).replace(/,?\s+/g, '')
  }

  /**
   * Get invoice status
   */
  private getInvoiceStatus(invoice: JournalEntry, paidAmount: number): string {
    if (invoice.status === TransactionStatus.VOID) return 'Voided'
    if (invoice.status === TransactionStatus.RECONCILED) return 'Paid'

    // Invoices use credit lines for the income amount
    const invoiceAmount = invoice.lines.reduce((sum, l) => sum + (l.credit || 0), 0)
    if (paidAmount >= invoiceAmount - 0.01) return 'Paid'
    if (paidAmount > 0) return 'Partial'

    // Check if overdue
    if (invoice.dueDate) {
      const dueDate = invoice.dueDate instanceof Date ? invoice.dueDate : new Date(invoice.dueDate)
      const today = new Date()
      today.setHours(0, 0, 0, 0)
      dueDate.setHours(0, 0, 0, 0)
      if (dueDate < today) return 'Overdue'
    }

    return 'Unpaid'
  }

  /**
   * Build filter description for subtitle
   */
  private buildFilterDescription(filters: InvoiceExportFilters, timezone: string): string {
    const parts: string[] = []

    if (filters.viewMode === 'outstanding') parts.push('Outstanding')
    else parts.push('All')

    if (filters.activeCardFilter === 'overdue') parts.push('Overdue')
    else if (filters.activeCardFilter === 'dueThisWeek') parts.push('Due This Week')
    else if (filters.activeCardFilter === 'dueIn30Days') parts.push('Due in 30 Days')
    else if (filters.activeCardFilter === 'customDate' && filters.customDueDate) {
      const date = new Date(filters.customDueDate + 'T12:00:00')
      parts.push(`Due by ${this.formatDate(date)}`)
    }

    if (filters.customerName) parts.push(filters.customerName)
    if (filters.statusFilter && filters.statusFilter !== 'all') {
      parts.push(filters.statusFilter.charAt(0).toUpperCase() + filters.statusFilter.slice(1))
    }
    if (filters.searchTerm) parts.push(`"${filters.searchTerm}"`)

    // Add current date
    const now = new Date()
    const dateStr = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: timezone,
    }).format(now)
    parts.push(`As of ${dateStr}`)

    return parts.join(' • ')
  }

  /**
   * Build filename based on filters
   */
  private buildFilename(
    type: 'invoices' | 'payments' | 'both',
    filters: InvoiceExportFilters,
    format: 'pdf' | 'csv'
  ): string {
    const parts: string[] = ['Invoices']

    if (type === 'payments') parts[0] = 'InvoicePayments'
    else if (type === 'both') parts[0] = 'Invoices_and_Payments'

    // Add filter info
    if (filters.activeCardFilter === 'overdue') parts.push('Overdue')
    else if (filters.activeCardFilter === 'dueThisWeek') parts.push('DueThisWeek')
    else if (filters.activeCardFilter === 'dueIn30Days') parts.push('Due30Days')
    else if (filters.viewMode === 'outstanding') parts.push('Outstanding')
    else parts.push('All')

    if (filters.customerName) {
      // Sanitize customer name for filename
      const sanitized = filters.customerName.replace(/[^a-zA-Z0-9]/g, '')
      if (sanitized.length > 0) parts.push(sanitized.substring(0, 20))
    }

    // Add date
    parts.push(this.formatDateForFilename(new Date()))

    return `${parts.join('_')}.${format}`
  }

  /**
   * Export invoices/payments summary as CSV
   */
  exportSummaryCSV(
    invoices: JournalEntry[],
    payments: JournalEntry[],
    options: InvoiceExportOptions
  ): void {
    const rows: string[][] = []
    const { customerMap, paidAmountsMap, filters, timezone, includeInvoices, includePayments } = options

    // Invoices section
    if (includeInvoices && invoices.length > 0) {
      rows.push(['INVOICES'])
      rows.push(['Date', 'Due Date', 'Customer', 'Ref', 'Memo', 'Amount', 'Paid', 'Balance Due', 'Status'])

      let totalAmount = 0
      let totalPaid = 0
      let totalDue = 0

      invoices.forEach(invoice => {
        // Invoices use credit lines for the income amount
        const amount = invoice.lines.reduce((sum, l) => sum + (l.credit || 0), 0)
        const paid = paidAmountsMap.get(invoice.id) || 0
        const due = Math.max(0, amount - paid)
        const status = this.getInvoiceStatus(invoice, paid)

        totalAmount += amount
        totalPaid += paid
        totalDue += due

        rows.push([
          this.formatDate(invoice.date),
          invoice.dueDate ? this.formatDate(invoice.dueDate) : '-',
          customerMap.get(invoice.customerId || '') || 'Unknown',
          invoice.reference || '',
          invoice.memo || '',
          this.formatCurrency(amount),
          paid > 0 ? this.formatCurrency(paid) : '',
          due > 0 ? this.formatCurrency(due) : '',
          status,
        ])
      })

      // Totals row
      rows.push(['', '', '', '', 'TOTALS', this.formatCurrency(totalAmount), this.formatCurrency(totalPaid), this.formatCurrency(totalDue), ''])
      rows.push([]) // Empty row separator
    }

    // Payments section
    if (includePayments && payments.length > 0) {
      rows.push(['PAYMENTS RECEIVED'])
      rows.push(['Date', 'Customer', 'Ref', 'Memo', 'Amount', 'Linked Invoices'])

      let totalPayments = 0

      payments.forEach(payment => {
        // Invoice payments use credit lines for the amount received
        const amount = payment.lines.reduce((sum, l) => sum + (l.credit || 0), 0)
        totalPayments += amount

        // Get linked invoice references
        const linkedIds: string[] = []
        if (payment.linkedTransactionId) linkedIds.push(payment.linkedTransactionId)
        if (payment.linkedTransactionIds) linkedIds.push(...payment.linkedTransactionIds)

        const linkedInvoiceRefs = linkedIds
          .map(id => invoices.find(inv => inv.id === id)?.reference)
          .filter(Boolean)
          .join(', ')

        rows.push([
          this.formatDate(payment.date),
          customerMap.get(payment.customerId || '') || 'Unknown',
          payment.reference || '',
          payment.memo || '',
          this.formatCurrency(amount),
          linkedInvoiceRefs || '',
        ])
      })

      rows.push(['', '', '', 'TOTAL', this.formatCurrency(totalPayments), ''])
    }

    // Add timestamp footer
    rows.push([])
    rows.push([this.formatTimestamp(timezone)])

    // Build CSV content
    const csvContent = '\uFEFF' + rows.map(row =>
      row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')
    ).join('\n')

    // Download
    const type = includeInvoices && includePayments ? 'both' : (includeInvoices ? 'invoices' : 'payments')
    this.downloadFile(
      csvContent,
      this.buildFilename(type, filters, 'csv'),
      'text/csv;charset=utf-8'
    )
  }

  /**
   * Export invoices/payments detail as CSV (includes line items)
   */
  exportDetailCSV(
    invoices: JournalEntry[],
    payments: JournalEntry[],
    options: InvoiceExportOptions
  ): void {
    const rows: string[][] = []
    const { customerMap, paidAmountsMap, accountMap, filters, timezone, includeInvoices, includePayments } = options

    // Invoices section with line items (income lines only - AR is obvious)
    if (includeInvoices && invoices.length > 0) {
      rows.push(['INVOICES (DETAIL)'])
      rows.push(['Date', 'Due Date', 'Customer', 'Ref', 'Memo', 'Amount', 'Paid', 'Balance Due', 'Status', 'Income Account', 'Description', 'Amount'])

      invoices.forEach(invoice => {
        const amount = invoice.lines.reduce((sum, l) => sum + (l.credit || 0), 0)
        const paid = paidAmountsMap.get(invoice.id) || 0
        const due = Math.max(0, amount - paid)
        const status = this.getInvoiceStatus(invoice, paid)

        // Filter to only income lines (credit lines) - skip the AR debit line
        const incomeLines = invoice.lines.filter(l => l.credit && l.credit > 0)

        // First row with invoice header info
        const firstLine = incomeLines[0]
        rows.push([
          this.formatDate(invoice.date),
          invoice.dueDate ? this.formatDate(invoice.dueDate) : '-',
          customerMap.get(invoice.customerId || '') || 'Unknown',
          invoice.reference || '',
          invoice.memo || '',
          this.formatCurrency(amount),
          paid > 0 ? this.formatCurrency(paid) : '',
          due > 0 ? this.formatCurrency(due) : '',
          status,
          firstLine ? (accountMap.get(firstLine.accountId) || firstLine.accountId) : '',
          firstLine?.description || '',
          firstLine?.credit ? this.formatCurrency(firstLine.credit) : '',
        ])

        // Additional income line items
        incomeLines.slice(1).forEach(line => {
          rows.push([
            '', '', '', '', '', '', '', '', '',
            accountMap.get(line.accountId) || line.accountId,
            line.description || '',
            line.credit ? this.formatCurrency(line.credit) : '',
          ])
        })
      })

      rows.push([]) // Empty row separator
    }

    // Payments section with line items (deposit account only - AR is obvious)
    if (includePayments && payments.length > 0) {
      rows.push(['PAYMENTS RECEIVED (DETAIL)'])
      rows.push(['Date', 'Customer', 'Ref', 'Memo', 'Amount', 'For Invoices', 'Deposited To Account'])

      payments.forEach(payment => {
        const amount = payment.lines.reduce((sum, l) => sum + (l.credit || 0), 0)

        // Get linked invoice references
        const linkedIds: string[] = []
        if (payment.linkedTransactionId) linkedIds.push(payment.linkedTransactionId)
        if (payment.linkedTransactionIds) linkedIds.push(...payment.linkedTransactionIds)

        const linkedInvoiceRefs = linkedIds
          .map(id => invoices.find(inv => inv.id === id)?.reference)
          .filter(Boolean)
          .join(', ')

        // Find the deposit account (debit side - typically checking/bank account)
        const depositLine = payment.lines.find(l => l.debit && l.debit > 0)
        const depositAccount = depositLine ? (accountMap.get(depositLine.accountId) || depositLine.accountId) : ''

        rows.push([
          this.formatDate(payment.date),
          customerMap.get(payment.customerId || '') || 'Unknown',
          payment.reference || '',
          payment.memo || '',
          this.formatCurrency(amount),
          linkedInvoiceRefs || '',
          depositAccount,
        ])
      })
    }

    // Add timestamp footer
    rows.push([])
    rows.push([this.formatTimestamp(timezone)])

    // Build CSV content
    const csvContent = '\uFEFF' + rows.map(row =>
      row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')
    ).join('\n')

    // Download
    const type = includeInvoices && includePayments ? 'both' : (includeInvoices ? 'invoices' : 'payments')
    this.downloadFile(
      csvContent,
      this.buildFilename(type, filters, 'csv'),
      'text/csv;charset=utf-8'
    )
  }

  /**
   * Export invoices/payments summary as PDF
   */
  exportSummaryPDF(
    invoices: JournalEntry[],
    payments: JournalEntry[],
    options: InvoiceExportOptions
  ): void {
    const { customerMap, paidAmountsMap, filters, timezone, includeInvoices, includePayments } = options

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    })

    let currentY = 15

    // Title
    doc.setFontSize(18)
    doc.setTextColor(75, 0, 110) // Purple brand color
    const title = includeInvoices && includePayments
      ? 'Invoices & Payments'
      : (includeInvoices ? 'Invoices' : 'Payments Received')
    doc.text(title, 14, currentY)
    currentY += 7

    // Subtitle with filters
    doc.setFontSize(10)
    doc.setTextColor(107, 114, 128) // Gray
    doc.text(this.buildFilterDescription(filters, timezone), 14, currentY)
    currentY += 8

    // Invoices table
    if (includeInvoices && invoices.length > 0) {

      let totalAmount = 0
      let totalPaid = 0
      let totalDue = 0

      const invoiceRows = invoices.map(invoice => {
        const amount = invoice.lines.reduce((sum, l) => sum + (l.credit || 0), 0)
        const paid = paidAmountsMap.get(invoice.id) || 0
        const due = Math.max(0, amount - paid)
        const status = this.getInvoiceStatus(invoice, paid)

        totalAmount += amount
        totalPaid += paid
        totalDue += due

        return [
          this.formatDate(invoice.date),
          invoice.dueDate ? this.formatDate(invoice.dueDate) : '-',
          customerMap.get(invoice.customerId || '') || 'Unknown',
          invoice.reference || '-',
          (invoice.memo || '').substring(0, 40) + ((invoice.memo || '').length > 40 ? '...' : ''),
          this.formatCurrency(amount),
          paid > 0 ? this.formatCurrency(paid) : '-',
          due > 0 ? this.formatCurrency(due) : '-',
          status,
        ]
      })

      // Add totals row
      invoiceRows.push([
        '', '', '', '', 'TOTALS',
        this.formatCurrency(totalAmount),
        this.formatCurrency(totalPaid),
        this.formatCurrency(totalDue),
        '',
      ])

      autoTable(doc, {
        startY: currentY,
        head: [['Date', 'Due', 'Customer', 'Ref', 'Amount', 'Paid', 'Balance', 'Status']],
        body: invoiceRows.map(row => [row[0] ?? '', row[1] ?? '', row[2] ?? '', row[3] ?? '', row[5] ?? '', row[6] ?? '', row[7] ?? '', row[8] ?? '']), // Skip memo for portrait
        styles: {
          fontSize: 7,
          cellPadding: 1.5,
        },
        headStyles: {
          fillColor: [75, 0, 110],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
        },
        alternateRowStyles: {
          fillColor: [249, 250, 251],
        },
        columnStyles: {
          0: { cellWidth: 18 },  // Date
          1: { cellWidth: 18 },  // Due
          2: { cellWidth: 'auto' }, // Customer
          3: { cellWidth: 16 },  // Ref
          4: { cellWidth: 20, halign: 'right' },  // Amount
          5: { cellWidth: 18, halign: 'right' },  // Paid
          6: { cellWidth: 18, halign: 'right' },  // Balance
          7: { cellWidth: 16 },  // Status
        },
        // Style the totals row
        didParseCell: (data) => {
          if (data.row.index === invoiceRows.length - 1) {
            data.cell.styles.fontStyle = 'bold'
            data.cell.styles.fillColor = [243, 244, 246]
          }
        },
        margin: { left: 14, right: 14 },
      })

      // Get the final Y position after the table
      currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10
    }

    // Payments table
    if (includePayments && payments.length > 0) {
      // Check if we need a new page
      if (currentY > 240) {
        doc.addPage()
        currentY = 15
      }

      // Only show section header if we also have invoices
      if (includeInvoices && invoices.length > 0) {
        doc.setFontSize(12)
        doc.setTextColor(75, 0, 110)
        doc.text('Payments', 14, currentY)
        currentY += 2
      }

      let totalPayments = 0

      const paymentRows = payments.map(payment => {
        const amount = payment.lines.reduce((sum, l) => sum + (l.credit || 0), 0)
        totalPayments += amount

        // Get linked invoice references
        const linkedIds: string[] = []
        if (payment.linkedTransactionId) linkedIds.push(payment.linkedTransactionId)
        if (payment.linkedTransactionIds) linkedIds.push(...payment.linkedTransactionIds)

        const linkedInvoiceRefs = linkedIds
          .map(id => invoices.find(inv => inv.id === id)?.reference)
          .filter(Boolean)
          .join(', ')

        return [
          this.formatDate(payment.date),
          customerMap.get(payment.customerId || '') || 'Unknown',
          payment.reference || '-',
          (payment.memo || '').substring(0, 30) + ((payment.memo || '').length > 30 ? '...' : ''),
          this.formatCurrency(amount),
          linkedInvoiceRefs || '-',
        ]
      })

      // Add totals row
      paymentRows.push([
        '', '', '', 'TOTAL',
        this.formatCurrency(totalPayments),
        '',
      ])

      autoTable(doc, {
        startY: currentY,
        head: [['Date', 'Customer', 'Ref', 'Memo', 'Amount', 'Linked Invoices']],
        body: paymentRows,
        styles: {
          fontSize: 8,
          cellPadding: 2,
        },
        headStyles: {
          fillColor: [75, 0, 110],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
        },
        alternateRowStyles: {
          fillColor: [249, 250, 251],
        },
        didParseCell: (data) => {
          if (data.row.index === paymentRows.length - 1) {
            data.cell.styles.fontStyle = 'bold'
            data.cell.styles.fillColor = [243, 244, 246]
          }
        },
        margin: { left: 14, right: 14 },
      })

      currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10
    }

    // Footer with timestamp
    const pageCount = doc.getNumberOfPages()
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i)
      doc.setFontSize(8)
      doc.setTextColor(107, 114, 128)
      doc.text(
        this.formatTimestamp(timezone),
        14,
        doc.internal.pageSize.height - 10
      )
    }

    // Save
    const type = includeInvoices && includePayments ? 'both' : (includeInvoices ? 'invoices' : 'payments')
    doc.save(this.buildFilename(type, filters, 'pdf'))
  }

  /**
   * Export invoices/payments detail as PDF (includes line items)
   */
  exportDetailPDF(
    invoices: JournalEntry[],
    payments: JournalEntry[],
    options: InvoiceExportOptions
  ): void {
    const { customerMap, paidAmountsMap, accountMap, filters, timezone, includeInvoices, includePayments } = options

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    })

    let currentY = 15

    // Title
    doc.setFontSize(18)
    doc.setTextColor(75, 0, 110)
    const title = includeInvoices && includePayments
      ? 'Invoices & Payments (Detail)'
      : (includeInvoices ? 'Invoices (Detail)' : 'Payments Received (Detail)')
    doc.text(title, 14, currentY)
    currentY += 7

    // Subtitle with filters
    doc.setFontSize(10)
    doc.setTextColor(107, 114, 128)
    doc.text(this.buildFilterDescription(filters, timezone), 14, currentY)
    currentY += 8

    // Calculate grand totals upfront
    let grandTotalAmount = 0
    let grandTotalPaid = 0
    let grandTotalDue = 0

    if (includeInvoices) {
      invoices.forEach(invoice => {
        const amount = invoice.lines.reduce((sum, l) => sum + (l.credit || 0), 0)
        const paid = paidAmountsMap.get(invoice.id) || 0
        const due = Math.max(0, amount - paid)
        grandTotalAmount += amount
        grandTotalPaid += paid
        grandTotalDue += due
      })
    }

    // Grand Total Summary Box - at the top after subtitle
    if (includeInvoices && invoices.length > 0) {
      // Light purple background with purple border
      doc.setFillColor(250, 245, 255)
      doc.setDrawColor(75, 0, 110)
      doc.setLineWidth(0.5)
      doc.roundedRect(14, currentY, 182, 12, 2, 2, 'FD')

      doc.setFontSize(10)
      doc.setTextColor(75, 0, 110)
      doc.setFont('helvetica', 'bold')
      doc.text('TOTAL', 20, currentY + 7.5)
      doc.text(`Amount: ${this.formatCurrency(grandTotalAmount)}`, 70, currentY + 7.5)
      doc.text(`Paid: ${this.formatCurrency(grandTotalPaid)}`, 120, currentY + 7.5)
      doc.text(`Balance: ${this.formatCurrency(grandTotalDue)}`, 162, currentY + 7.5)
      doc.setFont('helvetica', 'normal')
      currentY += 18
    }

    // Invoices with line items (income lines only - AR is obvious)
    if (includeInvoices && invoices.length > 0) {
      invoices.forEach((invoice, _index) => {
        // Check if we need a new page
        if (currentY > 240) {
          doc.addPage()
          currentY = 15
        }

        const amount = invoice.lines.reduce((sum, l) => sum + (l.credit || 0), 0)
        const paid = paidAmountsMap.get(invoice.id) || 0
        const due = Math.max(0, amount - paid)
        const status = this.getInvoiceStatus(invoice, paid)

        // Row 1: Reference/Customer
        doc.setFontSize(10)
        doc.setTextColor(75, 0, 110)
        doc.setFont('helvetica', 'bold')
        doc.text(`${invoice.reference || 'No Ref'} - ${customerMap.get(invoice.customerId || '') || 'Unknown'}`, 14, currentY)
        currentY += 4

        // Row 2: Date/Due - save this Y position for table start
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(8)
        doc.setTextColor(107, 114, 128)
        const dueStr = invoice.dueDate ? ` | Due: ${this.formatDate(invoice.dueDate)}` : ''
        doc.text(`Date: ${this.formatDate(invoice.date)}${dueStr}${invoice.memo ? ` | ${invoice.memo}` : ''}`, 14, currentY)
        const tableStartY = currentY - 2 // Table header starts on same line as date
        currentY += 4

        // Accounting-style amounts stacked vertically on left
        doc.setFontSize(8)
        doc.setTextColor(75, 0, 110)
        doc.setFont('helvetica', 'bold')
        doc.text(`Amount: ${this.formatCurrency(amount)}`, 14, currentY)
        currentY += 3.5
        doc.text(`Paid: ${this.formatCurrency(paid)}`, 14, currentY)
        currentY += 3.5
        doc.setTextColor(status === 'Overdue' ? 220 : 75, status === 'Overdue' ? 38 : 0, status === 'Overdue' ? 38 : 110)
        doc.text(`Balance: ${this.formatCurrency(due)}${status === 'Overdue' ? '  OVERDUE' : ''}`, 14, currentY)
        doc.setFont('helvetica', 'normal')

        // Filter to only income lines (credit lines) - skip the AR debit line
        const incomeLines = invoice.lines.filter(l => l.credit && l.credit > 0)

        // Line items table (income accounts only)
        const lineRows = incomeLines.map(line => [
          accountMap.get(line.accountId) || line.accountId,
          line.description || '',
          this.formatCurrency(line.credit || 0),
        ])

        autoTable(doc, {
          startY: tableStartY,
          head: [['Income Account', 'Description', 'Amount']],
          body: lineRows,
          styles: {
            fontSize: 7,
            cellPadding: 1.5,
          },
          headStyles: {
            fillColor: [75, 0, 110],
            textColor: [255, 255, 255],
            fontStyle: 'bold',
          },
          columnStyles: {
            0: { halign: 'left', cellWidth: 45 },      // Income Account - left aligned
            1: { halign: 'center', cellWidth: 55 },    // Description - centered, shifted left
            2: { halign: 'right', cellWidth: 25 },     // Amount - right aligned
          },
          alternateRowStyles: {
            fillColor: [249, 250, 251],
          },
          margin: { left: 71, right: 14 },
        })

        currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10
      })
    }

    // Payments with simplified info (deposit account only - AR is obvious)
    if (includePayments && payments.length > 0) {
      if (includeInvoices && invoices.length > 0) {
        // Add separator
        if (currentY > 240) {
          doc.addPage()
          currentY = 15
        }
        doc.setFontSize(11)
        doc.setTextColor(75, 0, 110)
        doc.setFont('helvetica', 'bold')
        doc.text('Payments', 14, currentY)
        doc.setFont('helvetica', 'normal')
        currentY += 5
      }

      // Build payment rows for a single table
      const paymentRows = payments.map(payment => {
        const amount = payment.lines.reduce((sum, l) => sum + (l.credit || 0), 0)

        // Get linked invoice references
        const linkedIds: string[] = []
        if (payment.linkedTransactionId) linkedIds.push(payment.linkedTransactionId)
        if (payment.linkedTransactionIds) linkedIds.push(...payment.linkedTransactionIds)

        const linkedInvoiceRefs = linkedIds
          .map(id => invoices.find(inv => inv.id === id)?.reference)
          .filter(Boolean)
          .join(', ')

        // Find the deposit account (debit side - typically checking/bank account)
        const depositLine = payment.lines.find(l => l.debit && l.debit > 0)
        const depositAccount = depositLine ? (accountMap.get(depositLine.accountId) || depositLine.accountId) : ''

        return [
          this.formatDate(payment.date),
          customerMap.get(payment.customerId || '') || 'Unknown',
          payment.reference || '-',
          this.formatCurrency(amount),
          linkedInvoiceRefs || '-',
          depositAccount,
        ]
      })

      autoTable(doc, {
        startY: currentY,
        head: [['Date', 'Customer', 'Ref', 'Amount', 'For Invoices', 'Deposited To']],
        body: paymentRows,
        styles: {
          fontSize: 7,
          cellPadding: 1.5,
        },
        headStyles: {
          fillColor: [75, 0, 110],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
        },
        alternateRowStyles: {
          fillColor: [249, 250, 251],
        },
        margin: { left: 14, right: 14 },
      })

      currentY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8
    }

    // Footer with timestamp
    const pageCount = doc.getNumberOfPages()
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i)
      doc.setFontSize(8)
      doc.setTextColor(107, 114, 128)
      doc.text(
        this.formatTimestamp(timezone),
        14,
        doc.internal.pageSize.height - 10
      )
    }

    // Save
    const type = includeInvoices && includePayments ? 'both' : (includeInvoices ? 'invoices' : 'payments')
    doc.save(this.buildFilename(type, filters, 'pdf'))
  }

  /**
   * Main export method - dispatches to appropriate handler
   */
  export(
    invoices: JournalEntry[],
    payments: JournalEntry[],
    options: InvoiceExportOptions
  ): void {
    const { detailLevel, format } = options

    if (format === 'csv') {
      if (detailLevel === 'detail') {
        this.exportDetailCSV(invoices, payments, options)
      } else {
        this.exportSummaryCSV(invoices, payments, options)
      }
    } else {
      if (detailLevel === 'detail') {
        this.exportDetailPDF(invoices, payments, options)
      } else {
        this.exportSummaryPDF(invoices, payments, options)
      }
    }
  }

  /**
   * Helper to download file
   */
  private downloadFile(content: string, filename: string, mimeType: string): void {
    const blob = new Blob([content], { type: mimeType })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }
}

export const invoicesExportService = new InvoicesExportService()
