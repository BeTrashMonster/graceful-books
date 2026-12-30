/**
 * Invoices Page
 *
 * Main page for managing invoices with create, view, edit, send, and pay functionality
 */

import { useState, useEffect, useCallback } from 'react';
import { Button } from '../components/core/Button';
import { Input } from '../components/forms/Input';
import { Select } from '../components/forms/Select';
import { InvoiceList } from '../components/invoices/InvoiceList';
import { InvoiceLineItems } from '../components/invoices/InvoiceLineItems';
import { InvoicePreview } from '../components/invoices/InvoicePreview';
import { InvoiceTemplates } from '../components/invoices/InvoiceTemplates';
import { Modal } from '../components/modals/Modal';
import {
  createInvoice,
  getInvoices,
  deleteInvoice,
} from '../store/invoices';
import { getCustomers } from '../store/contacts';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../db/database';
import type { Invoice, InvoiceLineItem } from '../db/schema/invoices.schema';
import type { Contact } from '../types';
import type { CPGInvoice } from '../db/schema/cpg.schema';
import { generateInvoiceNumber, calculateInvoiceTotals } from '../db/schema/invoices.schema';
import { nanoid } from 'nanoid';

export default function Invoices() {
  const { companyId: authCompanyId } = useAuth();

  // SECURITY: Use companyId from auth context (with fallback for development)
  const companyId = authCompanyId || 'demo-company';

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [cpgInvoices, setCpgInvoices] = useState<CPGInvoice[]>([]);
  const [customers, setCustomers] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Form state
  const [customerId, setCustomerId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [dueDate, setDueDate] = useState('');
  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>(() => [
    {
      id: nanoid(),
      description: '',
      quantity: 1,
      unitPrice: '0.00',
      accountId: '',
      total: '0.00',
    },
  ]);
  const [notes, setNotes] = useState('');
  const [templateId, setTemplateId] = useState('classic');
  const [taxRate, setTaxRate] = useState(0);
  const [currentStep, setCurrentStep] = useState<'details' | 'items' | 'template' | 'preview'>('details');

  // Capture stable timestamp for preview rendering to avoid Date.now() during render
  const [previewTimestamp] = useState(() => Date.now());

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      // SECURITY: Pass companyId for authorization
      const [invoicesResult, customersResult] = await Promise.all([
        getInvoices(companyId),
        getCustomers(companyId),
      ]);

      if (invoicesResult.success && invoicesResult.data) {
        setInvoices(invoicesResult.data);
      }

      if (customersResult.success && customersResult.data) {
        setCustomers(customersResult.data);
      }

      // Also load CPG invoices (from CPU Tracker)
      const cpgInvoicesList = await db.cpgInvoices
        .where('company_id')
        .equals(companyId)
        .and(invoice => !invoice.deleted_at) // Exclude soft-deleted
        .toArray();

      setCpgInvoices(cpgInvoicesList);

      console.log('📊 Loaded invoices:', {
        regularInvoices: invoicesResult.success && invoicesResult.data ? invoicesResult.data.length : 0,
        cpgInvoices: cpgInvoicesList.length,
        total: (invoicesResult.success && invoicesResult.data ? invoicesResult.data.length : 0) + cpgInvoicesList.length
      });
    } catch (error) {
      console.error('Failed to load data:', error);
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Data fetching pattern: loadData is async and sets state
    loadData();

    // Listen for CPG invoice updates from CPU Tracker
    const handleCPGUpdate = (event: Event) => {
      const customEvent = event as CustomEvent<{ type: string }>;
      if (customEvent.detail.type === 'invoice') {
        console.log('🔄 CPG invoice updated, reloading...');
        loadData();
      }
    };

    window.addEventListener('cpg-data-updated', handleCPGUpdate);

    return () => {
      window.removeEventListener('cpg-data-updated', handleCPGUpdate);
    };
  }, [loadData]);

  const handleCreateInvoice = async () => {
    // Capture current time once at the start of the handler for consistent fallback dates
    // eslint-disable-next-line react-hooks/purity -- Event handler: Date.now() is intentional for timestamp generation
    const now = Date.now();

    if (!customerId) {
      alert('Please select a customer');
      return;
    }

    if (lineItems.length === 0) {
      alert('Please add at least one line item');
      return;
    }

    const year = new Date().getFullYear();
    const sequence = invoices.length + 1;
    const invoiceNumber = generateInvoiceNumber(year, sequence);

    const result = await createInvoice({
      companyId,
      customerId,
      invoiceNumber,
      invoiceDate: new Date(invoiceDate || now).getTime(),
      dueDate: new Date(dueDate || now).getTime(),
      lineItems,
      notes: notes || undefined,
      templateId,
      taxRate,
    });

    if (result.success && result.data) {
      setInvoices([...invoices, result.data]);
      setShowCreateModal(false);
      resetForm();
      alert('Your first invoice is on its way! (How professional of you.)');
    } else {
      alert(`Failed to create invoice: ${result.error?.message ?? 'Unknown error'}`);
    }
  };

  const handleDeleteInvoice = async (id: string) => {
    if (!confirm('Are you sure you want to delete this invoice?')) {
      return;
    }

    // SECURITY: Pass companyId for authorization
    const result = await deleteInvoice(id, companyId);

    if (result.success) {
      setInvoices(invoices.filter((inv) => inv.id !== id));
    } else {
      alert(`Failed to delete invoice: ${result.error?.message ?? 'Unknown error'}`);
    }
  };

  const resetForm = () => {
    setCustomerId('');
    setInvoiceDate(new Date().toISOString().split('T')[0]);
    setDueDate('');
    setLineItems([
      {
        id: nanoid(),
        description: '',
        quantity: 1,
        unitPrice: '0.00',
        accountId: '',
        total: '0.00',
      },
    ]);
    setNotes('');
    setTemplateId('classic');
    setTaxRate(0);
    setCurrentStep('details');
  };

  const { subtotal, tax, total } = calculateInvoiceTotals(lineItems, taxRate);

  const customerOptions = customers.map((c) => ({
    value: c.id,
    label: c.name,
  }));

  // Merge regular invoices and CPG invoices for display
  // Convert CPG invoices to Invoice format for display
  const allInvoices: Invoice[] = [
    ...invoices,
    ...cpgInvoices.map((cpgInv): Invoice => ({
      id: cpgInv.id,
      company_id: cpgInv.company_id,
      customer_id: cpgInv.vendor_name || 'Unknown Vendor', // CPG invoices use vendor_name instead of customer_id
      invoice_number: cpgInv.invoice_number || '',
      invoice_date: cpgInv.invoice_date,
      due_date: cpgInv.invoice_date + (30 * 24 * 60 * 60 * 1000), // Default to 30 days for CPG invoices
      line_items: '[]', // CPG invoices use cost_attribution instead of line items
      subtotal: cpgInv.total_paid.toString(),
      tax: '0.00',
      total: cpgInv.total_paid.toString(),
      status: 'PAID', // CPG invoices are always paid
      notes: cpgInv.notes,
      internal_memo: null,
      template_id: 'classic',
      sent_at: cpgInv.invoice_date, // CPG invoices don't have sent_at, use invoice_date
      paid_at: cpgInv.invoice_date, // Mark as paid on invoice date
      transaction_id: null,
      created_at: cpgInv.created_at,
      updated_at: cpgInv.updated_at,
      version_vector: cpgInv.version_vector,
      deleted_at: cpgInv.deleted_at,
    }))
  ].sort((a, b) => b.invoice_date - a.invoice_date); // Sort by invoice date descending

  return (
    <div className="p-6">
        <div className="flex justify-between items-center mb-6">
          <div>
            <h1 className="text-3xl font-bold">Invoices</h1>
            <p className="text-gray-600">Create and send professional invoices</p>
          </div>
          <Button onClick={() => setShowCreateModal(true)}>
            + Create Invoice
          </Button>
        </div>

        {loading ? (
          <div>Loading invoices...</div>
        ) : (
          <>
            {allInvoices.length === 0 ? (
              <div className="text-center py-12 bg-gray-50 rounded-lg">
                <p className="text-gray-500">No invoices yet. Create your first invoice to get started!</p>
              </div>
            ) : (
              <InvoiceList
                invoices={allInvoices}
                onSelect={() => {}}
                onDelete={handleDeleteInvoice}
              />
            )}
          </>
        )}

        <Modal
          isOpen={showCreateModal}
          onClose={() => {
            setShowCreateModal(false);
            resetForm();
          }}
          title="Create New Invoice"
          size="lg"
        >
          <div className="space-y-6">
            {currentStep === 'details' && (
              <>
                <Select
                  label="Customer"
                  options={customerOptions}
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  placeholder="Select a customer"
                  required
                  fullWidth
                />

                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label="Invoice Date"
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    required
                    fullWidth
                  />

                  <Input
                    label="Due Date"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    required
                    fullWidth
                  />
                </div>

                <div className="flex justify-end">
                  <Button onClick={() => setCurrentStep('items')}>
                    Next: Line Items
                  </Button>
                </div>
              </>
            )}

            {currentStep === 'items' && (
              <>
                <InvoiceLineItems
                  lineItems={lineItems}
                  onChange={setLineItems}
                />

                <Input
                  label="Tax Rate (%)"
                  type="number"
                  value={taxRate * 100}
                  onChange={(e) => setTaxRate(parseFloat(e.target.value) / 100 || 0)}
                  min="0"
                  step="0.1"
                  fullWidth
                />

                <div className="bg-gray-50 p-4 rounded">
                  <div className="flex justify-between mb-2">
                    <span>Subtotal:</span>
                    <span className="font-semibold">${subtotal}</span>
                  </div>
                  <div className="flex justify-between mb-2">
                    <span>Tax:</span>
                    <span className="font-semibold">${tax}</span>
                  </div>
                  <div className="flex justify-between text-lg font-bold">
                    <span>Total:</span>
                    <span>${total}</span>
                  </div>
                </div>

                <div className="flex justify-between">
                  <Button
                    variant="secondary"
                    onClick={() => setCurrentStep('details')}
                  >
                    Back
                  </Button>
                  <Button onClick={() => setCurrentStep('template')}>
                    Next: Choose Template
                  </Button>
                </div>
              </>
            )}

            {currentStep === 'template' && (
              <>
                <InvoiceTemplates
                  selectedTemplateId={templateId}
                  onSelect={setTemplateId}
                />

                <Input
                  label="Notes (optional)"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Thank you for your business!"
                  fullWidth
                />

                <div className="flex justify-between">
                  <Button
                    variant="secondary"
                    onClick={() => setCurrentStep('items')}
                  >
                    Back
                  </Button>
                  <Button onClick={() => setCurrentStep('preview')}>
                    Preview Invoice
                  </Button>
                </div>
              </>
            )}

            {currentStep === 'preview' && (
              <>
                <InvoicePreview
                  invoice={{
                    id: '',
                    company_id: companyId,
                    customer_id: customerId,
                    invoice_number: 'PREVIEW',
                    invoice_date: new Date(invoiceDate || previewTimestamp).getTime(),
                    due_date: new Date(dueDate || previewTimestamp).getTime(),
                    status: 'DRAFT',
                    subtotal,
                    tax,
                    total,
                    notes,
                    internal_memo: null,
                    template_id: templateId,
                    line_items: JSON.stringify(lineItems),
                    transaction_id: null,
                    sent_at: null,
                    paid_at: null,
                    created_at: previewTimestamp,
                    updated_at: previewTimestamp,
                    deleted_at: null,
                    version_vector: {},
                  }}
                  lineItems={lineItems}
                  customerName={
                    customers.find((c) => c.id === customerId)?.name || 'Customer'
                  }
                />

                <div className="flex justify-between mt-6">
                  <Button
                    variant="secondary"
                    onClick={() => setCurrentStep('template')}
                  >
                    Back
                  </Button>
                  <Button onClick={handleCreateInvoice}>
                    Create Invoice
                  </Button>
                </div>
              </>
            )}
          </div>
        </Modal>
    </div>
  );
}
