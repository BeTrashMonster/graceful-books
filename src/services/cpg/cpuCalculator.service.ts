/**
 * CPU Calculator Service
 *
 * Implements Group B1: CPU Calculator Service for CPG Module
 *
 * Features:
 * - Create/update/delete CPG invoices with flexible cost attribution
 * - Calculate CPU (Cost Per Unit) with support for any number of user-defined variants
 * - Handle reconciliation (units purchased vs. units received)
 * - Allocate additional costs (shipping, printing, embossing, foil) per user instructions
 * - Track historical CPU changes over time
 * - Use Decimal.js for all financial calculations (prevent rounding errors)
 *
 * Formula:
 * True Unit Cost = (Cost for Category + User-Allocated Additional Costs) / Units Received
 *
 * Requirements:
 * - CPG_MODULE_ROADMAP.md Group B1
 * - AGENT_REVIEW_PROD_CHECKLIST.md
 * - Flexible variants (not hardcoded Small/Large)
 * - Line-by-line invoice entry with cost attribution
 * - User-controlled cost allocation during entry
 */

import Decimal from 'decimal.js';
import { nanoid } from 'nanoid';
import Database from '../../db/database';
import type {
  CPGInvoice,
} from '../../db/schema/cpg.schema';
import { ShippingDistributionService } from './shippingDistribution.service';
import {
  validateCPGInvoice,
  normalizeVariant,
} from '../../db/schema/cpg.schema';
import { logger } from '../../utils/logger';
import {
  validateCPGInvoiceInput,
  detectSuspiciousCalculation,
  formatValidationError,
} from '../../utils/validation';
import { LaborRoleService } from './laborRole.service';
import {
  convertPricePerUnit,
  convertUnit,
  areUnitsCompatible,
  isValidUnit,
  getUnitType,
  type Unit,
} from '../../utils/unitConversion';

// Configure Decimal.js for currency precision (2 decimal places for currency)
Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

const serviceLogger = logger.child('CPUCalculatorService');

// ============================================================================
// Types and Interfaces
// ============================================================================

/**
 * Parameters for creating a new CPG invoice
 */
export interface CreateInvoiceParams {
  company_id: string;
  invoice_number?: string;
  invoice_date: number;
  vendor_name?: string;
  payment_method?: string;
  notes?: string;
  cost_attribution: Record<
    string,
    {
      category_id: string;
      variant: string | null;
      description?: string;
      units_purchased: string;
      unit_of_measurement?: string; // Unit (oz, lb, ml, each, etc.)
      unit_price: string;
      units_received: string | null; // Can be null, defaults to units_purchased in calculation
      manual_line_total?: string; // Optional override for rounding issues
      distribution_method?: 'equal' | 'weighted';
      is_personal?: boolean; // True if personal item (not business expense)
    }
  >;
  additional_costs?: Record<string, string>; // e.g., { "Shipping": "50.00", "Screen Printing": "75.00" }
  device_id: string;
}

/**
 * Parameters for updating an existing CPG invoice
 */
export interface UpdateInvoiceParams {
  invoice_id: string;
  company_id: string;
  invoice_number?: string;
  invoice_date?: number;
  vendor_name?: string;
  notes?: string;
  cost_attribution?: Record<
    string,
    {
      category_id: string;
      variant: string | null;
      description?: string;
      units_purchased: string;
      unit_of_measurement?: string; // Unit (oz, lb, ml, each, etc.)
      unit_price: string;
      units_received?: string;
      manual_line_total?: string; // Optional override for rounding issues
      distribution_method?: 'equal' | 'weighted';
      is_personal?: boolean; // True if personal item (not business expense)
    }
  >;
  additional_costs?: Record<string, string>;
  device_id: string;
}

/**
 * Result of CPU calculation for a single invoice
 */
export interface CPUCalculationResult {
  invoice_id: string;
  invoice_date: number;
  vendor_name: string | null;
  categories: {
    category_id: string;
    category_name: string;
    variant: string | null;
    units_purchased: string;
    units_received: string;
    unit_price: string;
    direct_cost: string; // units_purchased × unit_price
    allocated_additional_costs: string; // Share of additional costs
    total_cost: string; // direct_cost + allocated_additional_costs
    cpu: string; // total_cost / units_received
  }[];
  total_paid: string;
  additional_costs: Record<string, string> | null;
  calculated_cpus: Record<string, string>; // variant → CPU
}

/**
 * Historical CPU data point
 */
export interface CPUHistoryEntry {
  invoice_id: string;
  invoice_date: number;
  invoice_number: string | null;
  vendor_name: string | null;
  variant: string | null;
  cpu: string;
  units_received: string;
  is_archived?: boolean;
}

/**
 * CPU trend over time for a specific variant
 */
export interface CPUTrend {
  variant: string | null;
  category_id?: string;
  start_date: number;
  end_date: number;
  data_points: {
    date: number;
    cpu: string;
    invoice_id: string;
  }[];
  average_cpu: string;
  min_cpu: string;
  max_cpu: string;
  trend_direction: 'increasing' | 'decreasing' | 'stable';
}

/**
 * Finished product CPU calculation result
 */
export interface FinishedProductCPUResult {
  cpu: string | null; // Total CPU (materials + labor)
  materialCPU: string | null; // CPU from materials only
  laborCost: string | null; // Labor cost per unit
  breakdown: Array<{
    categoryName: string;
    categoryId: string;
    variant: string | null;
    quantity: string;
    unitOfMeasure: string;
    unitCost: string | null;
    subtotal: string | null;
    hasCostData: boolean;
  }>;
  laborBreakdown?: Array<{
    roleId: string;
    roleName: string;
    hoursPerUnit: string;
    hourlyRate: string;
    costPerUnit: string;
  }>;
  isComplete: boolean;
  unitMismatchWarnings?: string[]; // User-friendly warnings about incompatible units
  bundleStructure?: {
    products: Array<{
      productId: string;
      productName: string;
      productSku: string | null;
      quantity: number;
      breakdown: Array<{
        categoryName: string;
        categoryId: string;
        variant: string | null;
        quantity: string;
        unitOfMeasure: string;
        unitCost: string | null;
        subtotal: string | null;
        hasCostData: boolean;
      }>;
    }>;
  };
}

/**
 * Finished product CPU breakdown with product metadata
 */
export interface FinishedProductCPUBreakdown {
  productId: string;
  productName: string;
  sku: string | null;
  msrp: string | null;
  cpu: string | null;
  materialCPU: string | null;
  laborCost: string | null;
  breakdown: Array<{
    categoryName: string;
    categoryId: string;
    variant: string | null;
    quantity: string;
    unitOfMeasure: string;
    unitCost: string | null;
    subtotal: string | null;
    hasCostData: boolean;
  }>;
  laborBreakdown?: Array<{
    roleId: string;
    roleName: string;
    hoursPerUnit: string;
    hourlyRate: string;
    costPerUnit: string;
  }>;
  isComplete: boolean;
  missingComponents: string[];
  unitMismatchWarnings?: string[]; // User-friendly warnings about incompatible units
  bundleStructure?: {
    products: Array<{
      productId: string;
      productName: string;
      productSku: string | null;
      quantity: number;
      breakdown: Array<{
        categoryName: string;
        categoryId: string;
        variant: string | null;
        quantity: string;
        unitOfMeasure: string;
        unitCost: string | null;
        subtotal: string | null;
        hasCostData: boolean;
      }>;
    }>;
  };
}

/**
 * Snapshot of all CPUs at a point in time
 */
export interface CPUHistorySnapshot {
  company_id: string;
  snapshot_date: number;
  cpus_by_variant: Record<string, string>; // variant → CPU
  total_invoices_processed: number;
}

// ============================================================================
// CPU Calculator Service
// ============================================================================

export class CPUCalculatorService {
  private db: typeof Database;

  constructor(database?: typeof Database) {
    this.db = database || Database;
  }

  /**
   * Create a new CPG invoice with cost attribution and calculate CPU
   *
   * Formula: CPU = (Direct Cost + Allocated Additional Costs) / Units Received
   *
   * @param params Invoice creation parameters
   * @returns Created invoice with calculated CPUs
   * @example
   * const invoice = await service.createInvoice({
   *   company_id: 'comp-123',
   *   invoice_date: Date.now(),
   *   vendor_name: 'Olive Oil Supplier',
   *   cost_attribution: {
   *     'Oil_8oz': {
   *       category_id: 'cat-oil',
   *       variant: '8oz',
   *       units_purchased: '100',
   *       unit_price: '2.50',
   *       units_received: '98' // 2 units damaged
   *     }
   *   },
   *   additional_costs: { 'Shipping': '50.00' },
   *   device_id: 'device-1'
   * });
   */
  async createInvoice(params: CreateInvoiceParams): Promise<CPGInvoice> {
    try {
      serviceLogger.info('Creating CPG invoice', { company_id: params.company_id });

      // S6-4: Validate parameters with Zod schema
      const validation = validateCPGInvoiceInput(params);
      if (!validation.success) {
        const errorMessage = formatValidationError(validation.error);
        serviceLogger.error('CPG invoice validation failed', {
          errors: errorMessage,
          params,
        });
        throw new Error(`Validation failed: ${errorMessage}`);
      }

      // Legacy validation for backwards compatibility
      if (!params.company_id) {
        throw new Error('company_id is required');
      }
      if (!params.invoice_date) {
        throw new Error('invoice_date is required');
      }
      if (!params.device_id) {
        throw new Error('device_id is required');
      }
      if (!params.cost_attribution || Object.keys(params.cost_attribution).length === 0) {
        throw new Error('cost_attribution is required and must have at least one entry');
      }

      // Normalize cost attribution (set units_received = units_purchased if not provided)
      const normalizedAttribution: CPGInvoice['cost_attribution'] = {};
      for (const [key, attr] of Object.entries(params.cost_attribution)) {
        normalizedAttribution[key] = {
          category_id: attr.category_id,
          variant: attr.variant,
          description: attr.description,
          units_purchased: attr.units_purchased,
          unit_of_measurement: attr.unit_of_measurement,
          unit_price: attr.unit_price,
          units_received: attr.units_received || attr.units_purchased,
          manual_line_total: attr.manual_line_total,
          distribution_method: attr.distribution_method,
          is_personal: attr.is_personal,
        };
      }

      // Calculate total paid and CPUs
      const { totalPaid, calculatedCPUs } = this.calculateInvoiceCPUs(
        normalizedAttribution,
        params.additional_costs || null
      );

      // S6-4: Check for suspicious calculation patterns
      for (const [key, attr] of Object.entries(normalizedAttribution)) {
        const unitPrice = parseFloat(attr.unit_price);
        const quantity = parseFloat(attr.units_purchased);
        const suspicious = detectSuspiciousCalculation({
          type: 'invoice',
          values: {
            totalPaid: parseFloat(totalPaid),
            unitPrice,
            quantity,
          },
        });

        if (suspicious.suspicious) {
          serviceLogger.warn('Suspicious invoice calculation detected', {
            company_id: params.company_id,
            invoice_number: params.invoice_number,
            lineItem: key,
            reasons: suspicious.reasons,
            params: {
              unitPrice: attr.unit_price,
              quantity: attr.units_purchased,
              totalPaid,
            },
          });
        }
      }

      // Create invoice entity
      const invoiceId = nanoid();
      const now = Date.now();

      const invoice: CPGInvoice = {
        id: invoiceId,
        company_id: params.company_id,
        invoice_number: params.invoice_number || null,
        invoice_date: params.invoice_date,
        vendor_name: params.vendor_name || null,
        payment_method: params.payment_method || null,
        notes: params.notes || null,
        cost_attribution: normalizedAttribution,
        additional_costs: params.additional_costs || null,
        total_paid: totalPaid,
        calculated_cpus: calculatedCPUs,
        active: true,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        version_vector: { [params.device_id]: 1 },
      };

      // Validate invoice
      const validationErrors = validateCPGInvoice(invoice);
      if (validationErrors.length > 0) {
        throw new Error(`Invoice validation failed: ${validationErrors.join(', ')}`);
      }

      // Save to database
      await this.db.cpgInvoices.add(invoice);

      serviceLogger.info('CPG invoice created successfully', {
        invoice_id: invoiceId,
        total_paid: totalPaid,
        variants: Object.keys(calculatedCPUs),
      });

      return invoice;
    } catch (error) {
      serviceLogger.error('Failed to create CPG invoice', { error });
      throw error;
    }
  }

  /**
   * Update an existing CPG invoice and recalculate CPUs
   *
   * @param params Update parameters
   * @returns Updated invoice with recalculated CPUs
   */
  async updateInvoice(params: UpdateInvoiceParams): Promise<CPGInvoice> {
    try {
      serviceLogger.info('Updating CPG invoice', { invoice_id: params.invoice_id });

      // Fetch existing invoice
      const existing = await this.db.cpgInvoices.get(params.invoice_id);
      if (!existing) {
        throw new Error(`Invoice not found: ${params.invoice_id}`);
      }

      // Verify company ownership
      if (existing.company_id !== params.company_id) {
        throw new Error('Invoice does not belong to this company');
      }

      // Check if deleted
      if (existing.deleted_at !== null) {
        throw new Error('Cannot update deleted invoice');
      }

      // Build updated invoice
      const costAttribution = params.cost_attribution
        ? this.normalizeCostAttribution(params.cost_attribution)
        : existing.cost_attribution;

      const additionalCosts = params.additional_costs !== undefined
        ? params.additional_costs
        : existing.additional_costs;

      // Recalculate totals
      const { totalPaid, calculatedCPUs } = this.calculateInvoiceCPUs(
        costAttribution,
        additionalCosts
      );

      // Update version vector
      const newVersionVector = { ...existing.version_vector };
      newVersionVector[params.device_id] = (newVersionVector[params.device_id] || 0) + 1;

      // Apply updates
      const updates: Partial<CPGInvoice> = {
        invoice_number: params.invoice_number !== undefined
          ? params.invoice_number
          : existing.invoice_number,
        invoice_date: params.invoice_date || existing.invoice_date,
        vendor_name: params.vendor_name !== undefined
          ? params.vendor_name
          : existing.vendor_name,
        notes: params.notes !== undefined ? params.notes : existing.notes,
        cost_attribution: costAttribution,
        additional_costs: additionalCosts,
        total_paid: totalPaid,
        calculated_cpus: calculatedCPUs,
        updated_at: Date.now(),
        version_vector: newVersionVector,
      };

      await this.db.cpgInvoices.update(params.invoice_id, updates);

      const updatedInvoice = await this.db.cpgInvoices.get(params.invoice_id);
      if (!updatedInvoice) {
        throw new Error('Failed to retrieve updated invoice');
      }

      serviceLogger.info('CPG invoice updated successfully', {
        invoice_id: params.invoice_id,
        total_paid: totalPaid,
      });

      return updatedInvoice;
    } catch (error) {
      serviceLogger.error('Failed to update CPG invoice', { error });
      throw error;
    }
  }

  /**
   * Delete (soft delete) a CPG invoice
   *
   * @param invoice_id Invoice ID to delete
   * @param company_id Company ID for ownership verification
   * @param device_id Device ID for version tracking
   */
  async deleteInvoice(
    invoice_id: string,
    company_id: string,
    device_id: string
  ): Promise<void> {
    try {
      serviceLogger.info('Deleting CPG invoice', { invoice_id });

      const invoice = await this.db.cpgInvoices.get(invoice_id);
      if (!invoice) {
        throw new Error(`Invoice not found: ${invoice_id}`);
      }

      if (invoice.company_id !== company_id) {
        throw new Error('Invoice does not belong to this company');
      }

      if (invoice.deleted_at !== null) {
        throw new Error('Invoice already deleted');
      }

      // Update version vector
      const newVersionVector = { ...invoice.version_vector };
      newVersionVector[device_id] = (newVersionVector[device_id] || 0) + 1;

      // Soft delete
      await this.db.cpgInvoices.update(invoice_id, {
        deleted_at: Date.now(),
        active: false,
        updated_at: Date.now(),
        version_vector: newVersionVector,
      });

      serviceLogger.info('CPG invoice deleted successfully', { invoice_id });
    } catch (error) {
      serviceLogger.error('Failed to delete CPG invoice', { error });
      throw error;
    }
  }

  /**
   * Calculate CPU for a specific invoice
   *
   * @param invoice_id Invoice ID
   * @returns CPU calculation result with breakdown
   */
  async calculateCPU(invoice_id: string): Promise<CPUCalculationResult> {
    try {
      const invoice = await this.db.cpgInvoices.get(invoice_id);
      if (!invoice) {
        throw new Error(`Invoice not found: ${invoice_id}`);
      }

      if (invoice.deleted_at !== null) {
        throw new Error('Cannot calculate CPU for deleted invoice');
      }

      // Fetch category names
      const categoryIds = new Set(
        Object.values(invoice.cost_attribution).map((attr) => attr.category_id)
      );
      const categoryIdsArray = Array.from(categoryIds);
      const categories = await this.db.cpgCategories
        .where('id')
        .anyOf(categoryIdsArray)
        .toArray();

      const categoryMap = new Map(categories.map((cat) => [cat.id, cat.name]));

      // Build detailed result
      const categoryBreakdown = await this.buildCategoryBreakdown(
        invoice.cost_attribution,
        invoice.additional_costs,
        categoryMap
      );

      const result: CPUCalculationResult = {
        invoice_id: invoice.id,
        invoice_date: invoice.invoice_date,
        vendor_name: invoice.vendor_name,
        categories: categoryBreakdown,
        total_paid: invoice.total_paid,
        additional_costs: invoice.additional_costs,
        calculated_cpus: invoice.calculated_cpus || {},
      };

      return result;
    } catch (error) {
      serviceLogger.error('Failed to calculate CPU', { error });
      throw error;
    }
  }

  /**
   * Recalculate all CPUs for a company (useful after data migration or corrections)
   *
   * @param company_id Company ID
   * @returns Snapshot of all current CPUs
   */
  async recalculateAllCPUs(company_id: string): Promise<CPUHistorySnapshot> {
    try {
      serviceLogger.info('Recalculating all CPUs', { company_id });

      const invoices = await this.db.cpgInvoices
        .where('company_id')
        .equals(company_id)
        .and((inv) => inv.active && inv.deleted_at === null)
        .toArray();

      let totalInvoices = 0;
      const latestCPUs: Record<string, string> = {};

      // Sort by date (oldest first so we can process chronologically)
      invoices.sort((a, b) => a.invoice_date - b.invoice_date);

      // Process each invoice and actually CALCULATE CPUs
      for (const invoice of invoices) {
        // Calculate CPUs for this invoice
        const { totalPaid, calculatedCPUs } = this.calculateInvoiceCPUs(
          invoice.cost_attribution,
          invoice.additional_costs || null
        );

        // Update the invoice with calculated CPUs
        await this.db.cpgInvoices.update(invoice.id, {
          calculated_cpus: calculatedCPUs,
          total_paid: totalPaid,
          updated_at: Date.now(),
        });

        // Track latest CPU for each variant
        for (const [variant, cpu] of Object.entries(calculatedCPUs)) {
          latestCPUs[variant] = cpu; // Latest will overwrite earlier
        }

        totalInvoices++;
      }

      const snapshot: CPUHistorySnapshot = {
        company_id,
        snapshot_date: Date.now(),
        cpus_by_variant: latestCPUs,
        total_invoices_processed: totalInvoices,
      };

      serviceLogger.info('All CPUs recalculated', {
        company_id,
        total_invoices: totalInvoices,
        variants: Object.keys(latestCPUs).length,
      });

      return snapshot;
    } catch (error) {
      serviceLogger.error('Failed to recalculate all CPUs', { error });
      throw error;
    }
  }

  /**
   * Get CPU history for a company (optionally filtered by category)
   *
   * @param company_id Company ID
   * @param category_id Optional category ID to filter
   * @returns Array of historical CPU entries
   */
  async getCPUHistory(
    company_id: string,
    category_id?: string,
    includeArchived?: boolean
  ): Promise<CPUHistoryEntry[]> {
    try {
      let invoices = await this.db.cpgInvoices
        .where('company_id')
        .equals(company_id)
        .filter((inv) => includeArchived || (inv.deleted_at === null && inv.active))
        .toArray();

      console.log(`📊 getCPUHistory: Found ${invoices.length} invoices for company ${company_id}`);
      console.log(`📊 Invoices with calculated_cpus: ${invoices.filter(inv => inv.calculated_cpus).length}`);
      console.log(`📊 Sample invoice:`, invoices[0]);

      // Sort by invoice_date descending (most recent first)
      invoices = invoices.sort((a, b) => b.invoice_date - a.invoice_date);

      // Filter by category if specified
      if (category_id) {
        invoices = invoices.filter((inv) =>
          Object.values(inv.cost_attribution).some((attr) => attr.category_id === category_id)
        );
      }

      const history: CPUHistoryEntry[] = [];

      for (const invoice of invoices) {
        console.log(`📊 Processing invoice ${invoice.id}:`, {
          has_calculated_cpus: !!invoice.calculated_cpus,
          calculated_cpus: invoice.calculated_cpus,
          cost_attribution: invoice.cost_attribution
        });
        if (!invoice.calculated_cpus) continue;

        for (const [variant, cpu] of Object.entries(invoice.calculated_cpus)) {
          // Find units received for this variant
          const attribution = Object.values(invoice.cost_attribution).find(
            (attr) => (attr.variant || 'none') === (variant || 'none')
          );

          history.push({
            invoice_id: invoice.id,
            invoice_date: invoice.invoice_date,
            invoice_number: invoice.invoice_number,
            vendor_name: invoice.vendor_name,
            variant: variant === 'none' ? null : variant,
            cpu,
            units_received: attribution?.units_received || '0',
            is_archived: invoice.deleted_at !== null,
          });
        }
      }

      return history;
    } catch (error) {
      serviceLogger.error('Failed to get CPU history', { error });
      throw error;
    }
  }

  /**
   * Calculate CPU for a raw material based on invoice history
   * Uses weighted average across all invoices, with unit conversion support
   *
   * @param categoryId Raw material category ID
   * @param variant Raw material variant (e.g., "1oz", "5oz")
   * @param companyId Company ID
   * @param dateRange Optional date range to filter invoices
   * @param targetUnit Optional target unit for conversion (e.g., if recipe needs "oz" but invoice is in "lb")
   * @param warnings Optional array to collect unit mismatch warnings
   * @returns CPU as string or null if no invoices found or units incompatible
   *
   * @example
   * const warnings: string[] = [];
   * const cpu = await service.calculateRawMaterialCPU('cat-oil', '1oz', 'comp-123', null, 'oz', warnings);
   * // Returns "0.42" if invoice exists, null if no invoice found or incompatible units
   * // warnings array will contain any unit mismatch messages
   */
  async calculateRawMaterialCPU(
    categoryId: string,
    variant: string | null,
    companyId: string,
    dateRange?: { start: number; end: number } | null,
    targetUnit?: Unit | string | null,
    warnings?: string[]
  ): Promise<string | null> {
    try {
      serviceLogger.info('Calculating raw material CPU', {
        categoryId,
        variant,
        companyId,
        dateRange
      });

      // Get all active invoices for this company
      let invoices = await this.db.cpgInvoices
        .where('company_id')
        .equals(companyId)
        .filter(inv => inv.active && inv.deleted_at === null)
        .toArray();

      // Apply date range filter if provided
      if (dateRange) {
        invoices = invoices.filter(inv =>
          inv.invoice_date >= dateRange.start && inv.invoice_date <= dateRange.end
        );
      }

      if (invoices.length === 0) {
        serviceLogger.debug('No invoices found for company', { companyId });
        return null;
      }

      // Normalize the variant we're looking for
      const normalizedTargetVariant = normalizeVariant(variant);

      // Filter to invoices that contain this category/variant
      const relevantInvoices = invoices.filter(inv => {
        const costAttribution = inv.cost_attribution;

        // Check if this invoice has the category/variant we need
        return Object.values(costAttribution).some(attr => {
          const matchesCategory = attr.category_id === categoryId;
          const normalizedAttrVariant = normalizeVariant(attr.variant);
          const matchesVariant = normalizedAttrVariant === normalizedTargetVariant;

          return matchesCategory && matchesVariant;
        });
      });

      if (relevantInvoices.length === 0) {
        serviceLogger.debug('No invoices found for category/variant', {
          categoryId,
          variant
        });
        return null;
      }

      // Calculate weighted average CPU across ALL relevant invoices
      // This matches the calculation in CPUBreakdownModal
      let totalCost = new Decimal(0);
      let totalUnitsReceived = new Decimal(0);
      let hasUnitConversionWarning = false;

      for (const invoice of relevantInvoices) {
        const costAttribution = invoice.cost_attribution;

        // Check if this invoice has any S+H distribution lines
        const hasShippingDistribution = Object.values(costAttribution).some(
          attr => attr.distribution_method !== undefined
        );

        // Find line items for this category/variant
        for (const [lineKey, attr] of Object.entries(costAttribution)) {
          // Skip personal items - they're not business expenses
          if (attr.is_personal || attr.category_id === 'personal') {
            continue;
          }

          // Skip S+H distribution lines - they're not raw materials themselves
          if (attr.distribution_method) {
            continue;
          }

          const matchesCategory = attr.category_id === categoryId;
          const normalizedAttrVariant = normalizeVariant(attr.variant);
          const matchesVariant = normalizedAttrVariant === normalizedTargetVariant;

          if (matchesCategory && matchesVariant) {
            // Get invoice unit (default to 'each' for backward compatibility)
            const invoiceUnit = (attr.unit_of_measurement || 'each') as Unit;

            // Calculate cost for this line item
            // If the invoice has S+H distribution, use landed cost (material + distributed S+H)
            // Otherwise, use the raw material cost
            let lineCost: Decimal;

            if (hasShippingDistribution) {
              // Use landed cost which includes distributed S+H
              const landedCostData = ShippingDistributionService.calculateLandedCost(
                invoice,
                lineKey
              );
              lineCost = new Decimal(landedCostData.landedCost);
            } else {
              // No S+H distribution - use raw material cost
              lineCost = attr.manual_line_total
                ? new Decimal(attr.manual_line_total)
                : new Decimal(attr.units_purchased).times(new Decimal(attr.unit_price));
            }

            let lineUnits = new Decimal(attr.units_received || attr.units_purchased);

            // Apply unit conversion if targetUnit is specified
            if (targetUnit && isValidUnit(targetUnit as string)) {
              const target = targetUnit as Unit;

              // Get category for product name
              const category = await this.db.cpgCategories.get(categoryId);
              const productName = variant
                ? `${category?.name || 'Unknown'} (${variant})`
                : (category?.name || 'Unknown');

              // Check if units are compatible (same type)
              const sameTypeCompatible = areUnitsCompatible(invoiceUnit, target);

              // Check for a saved conversion if not same type
              // We look for ANY weight↔volume conversion and derive the specific one needed
              let derivedConversionFactor: number | null = null;
              if (!sameTypeCompatible) {
                const invoiceUnitType = getUnitType(invoiceUnit);
                const targetUnitType = getUnitType(target);

                // Only try to derive if this is a weight↔volume mismatch
                if ((invoiceUnitType === 'weight' && targetUnitType === 'volume') ||
                    (invoiceUnitType === 'volume' && targetUnitType === 'weight')) {

                  // Look for any saved conversion for this category+variant
                  // Support multiple conversions with different effective_from dates
                  // Find the BEST conversion for this invoice date (most recent that applies)

                  // Helper function to filter conversions applicable to this invoice date
                  const filterApplicable = (conversions: typeof allConversions) =>
                    conversions.filter(c =>
                      c.effective_from === null ||
                      c.effective_from === undefined ||
                      invoice.invoice_date >= c.effective_from
                    );

                  // First try exact variant match
                  const allConversions = await this.db.cpgUnitConversions
                    .where('company_id')
                    .equals(invoice.company_id)
                    .filter(c =>
                      c.category_id === categoryId &&
                      c.variant === variant &&
                      !c.deleted_at
                    )
                    .toArray();

                  // Filter to applicable by date
                  let applicableConversions = filterApplicable(allConversions);

                  // If no applicable conversions for this variant and variant is not null,
                  // fall back to default (null variant) conversion
                  if (applicableConversions.length === 0 && variant !== null) {
                    const defaultConversions = await this.db.cpgUnitConversions
                      .where('company_id')
                      .equals(invoice.company_id)
                      .filter(c =>
                        c.category_id === categoryId &&
                        c.variant === null &&
                        !c.deleted_at
                      )
                      .toArray();

                    const applicableDefaults = filterApplicable(defaultConversions);

                    if (applicableDefaults.length > 0) {
                      serviceLogger.debug('Using default (null variant) conversion as fallback', {
                        categoryId,
                        requestedVariant: variant
                      });
                      applicableConversions = applicableDefaults;
                    }
                  }

                  // Sort by effective_from descending (most recent first, nulls last as fallback)
                  // This ensures we use the most recent applicable conversion
                  const savedConversions = applicableConversions.sort((a, b) => {
                    if (a.effective_from === null || a.effective_from === undefined) return 1;
                    if (b.effective_from === null || b.effective_from === undefined) return -1;
                    return b.effective_from - a.effective_from; // Descending (most recent first)
                  });

                  // Find a conversion we can derive from
                  for (const conv of savedConversions) {
                    const fromType = getUnitType(conv.from_unit as Unit);
                    const toType = getUnitType(conv.to_unit as Unit);

                    // Check if this conversion bridges weight↔volume
                    if ((fromType === 'weight' && toType === 'volume') ||
                        (fromType === 'volume' && toType === 'weight')) {

                      // Derive the needed conversion
                      // Example: saved is lb→cup (2.08), need oz→cup
                      // Step 1: Convert invoiceUnit to saved.from_unit (oz→lb = 0.0625)
                      // Step 2: Apply saved conversion (0.0625 × 2.08 = 0.13)

                      if (invoiceUnitType === fromType && targetUnitType === toType) {
                        // Same direction as saved conversion
                        // Convert invoiceUnit → saved.from_unit, then apply saved factor, then saved.to_unit → target
                        const step1 = convertUnit(1, invoiceUnit, conv.from_unit as Unit);
                        const step3 = convertUnit(1, conv.to_unit as Unit, target);

                        if (step1 !== null && step3 !== null) {
                          derivedConversionFactor = step1 * conv.conversion_factor * step3;
                          serviceLogger.debug('Derived conversion (same direction)', {
                            invoiceUnit,
                            target,
                            savedFrom: conv.from_unit,
                            savedTo: conv.to_unit,
                            savedFactor: conv.conversion_factor,
                            step1,
                            step3,
                            derivedFactor: derivedConversionFactor
                          });
                          break;
                        }
                      } else if (invoiceUnitType === toType && targetUnitType === fromType) {
                        // Opposite direction - need to invert
                        // Example: saved is lb→cup (2.08), need cup→oz
                        // Inverted: cup→lb = 1/2.08, then lb→oz
                        const invertedFactor = 1 / conv.conversion_factor;
                        const step1 = convertUnit(1, invoiceUnit, conv.to_unit as Unit);
                        const step3 = convertUnit(1, conv.from_unit as Unit, target);

                        if (step1 !== null && step3 !== null) {
                          derivedConversionFactor = step1 * invertedFactor * step3;
                          serviceLogger.debug('Derived conversion (inverted)', {
                            invoiceUnit,
                            target,
                            savedFrom: conv.from_unit,
                            savedTo: conv.to_unit,
                            savedFactor: conv.conversion_factor,
                            invertedFactor,
                            step1,
                            step3,
                            derivedFactor: derivedConversionFactor
                          });
                          break;
                        }
                      }
                    }
                  }
                }
              }

              if (!sameTypeCompatible && derivedConversionFactor === null) {
                // Units cannot be converted - no saved conversion exists
                const warningMessage = `Unit mismatch for ${productName}: Invoice uses ${invoiceUnit}, recipe uses ${target}. Add a conversion in the recipe builder.`;

                if (warningMessage && warnings) {
                  warnings.push(warningMessage);
                }

                serviceLogger.warn('Incompatible units detected', {
                  categoryId,
                  variant,
                  invoiceUnit,
                  targetUnit: target,
                  invoiceId: invoice.id,
                  warningMessage
                });
                hasUnitConversionWarning = true;
                // Skip this line item - can't convert incompatible units
                continue;
              }

              // Convert units: if invoice is in "lb" and target is "oz", convert lineUnits from lb to oz
              // Example: 5 lb @ $80 total = $16/lb
              //          Convert: 5 lb = 80 oz, so $80 / 80 oz = $1/oz
              if (derivedConversionFactor !== null) {
                // Use derived conversion factor (from any saved weight↔volume conversion)
                // This allows one conversion (e.g., lb→cup) to work for all weight↔volume pairs
                const conversionFactor = new Decimal(derivedConversionFactor);
                lineUnits = lineUnits.times(conversionFactor);

                serviceLogger.debug('Unit conversion applied (derived)', {
                  categoryId,
                  variant,
                  fromUnit: invoiceUnit,
                  toUnit: target,
                  originalUnits: attr.units_received || attr.units_purchased,
                  convertedUnits: lineUnits.toFixed(4),
                  derivedConversionFactor,
                  invoiceId: invoice.id
                });
              } else if (sameTypeCompatible) {
                // Same type conversion (oz↔lb, cup↔tbsp, etc.)
                const convertedUnits = convertPricePerUnit(1, invoiceUnit, target);

                if (convertedUnits !== null) {
                  // convertPricePerUnit gives us the conversion factor for prices
                  // But we need to convert quantities, which is the inverse
                  const quantityConversionFactor = new Decimal(1).dividedBy(convertedUnits);
                  lineUnits = lineUnits.times(quantityConversionFactor);

                  serviceLogger.debug('Unit conversion applied (same-type)', {
                    categoryId,
                    variant,
                    fromUnit: invoiceUnit,
                    toUnit: target,
                    originalUnits: attr.units_received || attr.units_purchased,
                    convertedUnits: lineUnits.toFixed(4),
                    invoiceId: invoice.id
                  });
                }
              }
            }

            totalCost = totalCost.plus(lineCost);
            totalUnitsReceived = totalUnitsReceived.plus(lineUnits);
          }
        }
      }

      if (totalUnitsReceived.equals(0)) {
        serviceLogger.warn('No units received for category/variant', {
          categoryId,
          variant,
          hasUnitConversionWarning
        });
        return null;
      }

      // Weighted average CPU = total cost / total units received
      // If unit conversion was applied, this CPU is in the target unit
      const cpu = totalCost.dividedBy(totalUnitsReceived);

      serviceLogger.info('Raw material CPU calculated (weighted average)', {
        categoryId,
        variant,
        targetUnit: targetUnit || 'none',
        cpu: cpu.toFixed(6),
        totalCost: totalCost.toFixed(6),
        totalUnitsReceived: totalUnitsReceived.toFixed(4),
        invoiceCount: relevantInvoices.length,
        hasUnitConversionWarning
      });

      return cpu.toFixed(6);
    } catch (error) {
      serviceLogger.error('Failed to calculate raw material CPU', {
        error,
        categoryId,
        variant
      });
      // Return null on error (graceful degradation)
      return null;
    }
  }

  /**
   * Calculate CPU for a finished product based on its recipe
   * Sums the cost of all raw material components
   *
   * @param productId Finished product ID
   * @param companyId Company ID
   * @returns CPU calculation result with breakdown
   *
   * @example
   * const result = await service.calculateFinishedProductCPU('prod-123', 'comp-456');
   * if (result.isComplete) {
   *   console.log(`Total CPU: ${result.cpu}`);
   * } else {
   *   console.log('Missing cost data for some components');
   * }
   */
  async calculateFinishedProductCPU(
    productId: string,
    companyId: string,
    dateRange?: { start: number; end: number } | null
  ): Promise<FinishedProductCPUResult> {
    try {
      serviceLogger.info('Calculating finished product CPU', {
        productId,
        companyId
      });

      // Get product info to check if it's a bundle
      const product = await this.db.cpgFinishedProducts.get(productId);

      if (!product || product.deleted_at !== null) {
        throw new Error(`Product not found: ${productId}`);
      }

      // Handle bundles differently - aggregate component product CPUs
      if (product.is_bundle && product.bundle_items && product.bundle_items.length > 0) {
        serviceLogger.info('Calculating bundle CPU', { productId, bundleItems: product.bundle_items });

        const breakdown: FinishedProductCPUResult['breakdown'] = [];
        const bundleProducts: NonNullable<FinishedProductCPUResult['bundleStructure']>['products'] = [];
        let totalCPU = new Decimal(0);
        let isComplete = true;

        for (const bundleItem of product.bundle_items) {
          // Get component product info
          const componentProduct = await this.db.cpgFinishedProducts.get(bundleItem.product_id);

          // Recursively calculate CPU for component product
          const componentCPU = await this.calculateFinishedProductCPU(
            bundleItem.product_id,
            companyId,
            dateRange
          );

          // Store product structure for hierarchical display
          if (componentProduct) {
            bundleProducts.push({
              productId: bundleItem.product_id,
              productName: componentProduct.name,
              productSku: componentProduct.sku,
              quantity: bundleItem.quantity,
              breakdown: componentCPU.breakdown,
            });
          }

          // Add component breakdown items (multiplied by quantity)
          for (const component of componentCPU.breakdown) {
            const quantity = new Decimal(component.quantity).times(bundleItem.quantity);

            let subtotal: string | null = null;
            if (component.hasCostData && component.unitCost) {
              subtotal = quantity.times(component.unitCost).toFixed(6);
              totalCPU = totalCPU.plus(subtotal);
            } else {
              isComplete = false;
            }

            breakdown.push({
              ...component,
              quantity: quantity.toFixed(4),
              subtotal,
            });
          }

          if (!componentCPU.isComplete) {
            isComplete = false;
          }
        }

        // Aggregate breakdown items by categoryId + variant
        const aggregatedMap = new Map<string, FinishedProductCPUResult['breakdown'][0]>();

        for (const item of breakdown) {
          const key = `${item.categoryId}_${item.variant || 'null'}`;

          if (!aggregatedMap.has(key)) {
            // First occurrence - add as-is
            aggregatedMap.set(key, { ...item });
          } else {
            // Duplicate found - aggregate quantities and subtotals
            const existing = aggregatedMap.get(key)!;

            // Sum quantities
            const existingQty = new Decimal(existing.quantity);
            const newQty = new Decimal(item.quantity);
            existing.quantity = existingQty.plus(newQty).toFixed(4);

            // Sum subtotals (if both have cost data)
            if (existing.subtotal && item.subtotal) {
              const existingSubtotal = new Decimal(existing.subtotal);
              const newSubtotal = new Decimal(item.subtotal);
              existing.subtotal = existingSubtotal.plus(newSubtotal).toFixed(6);
            }
          }
        }

        const aggregatedBreakdown = Array.from(aggregatedMap.values());

        // Bundles don't have direct labor assignments (labor comes from components)
        // So we just return material CPU as total CPU for bundles
        return {
          cpu: isComplete ? totalCPU.toFixed(6) : null,
          materialCPU: isComplete ? totalCPU.toFixed(6) : null,
          laborCost: null, // Bundles get labor from component products
          breakdown: aggregatedBreakdown,
          laborBreakdown: undefined,
          isComplete,
          unitMismatchWarnings: undefined, // Bundles inherit warnings from component products
          bundleStructure: {
            products: bundleProducts,
          },
        };
      }

      // Regular product - get recipe lines
      const recipeLines = await this.db.cpgRecipes
        .where('finished_product_id')
        .equals(productId)
        .filter(recipe => recipe.active && recipe.deleted_at === null)
        .toArray();

      // Calculate labor costs for this product (do this regardless of recipe)
      const laborService = new LaborRoleService(this.db);
      const laborResult = await laborService.calculateProductLaborCost(productId);
      const laborCost = new Decimal(laborResult.totalLaborCostPerUnit);
      const hasLaborCost = laborCost.greaterThan(0);

      // If no recipe AND no labor, return empty result
      if (recipeLines.length === 0 && !hasLaborCost) {
        serviceLogger.debug('No recipe or labor found for product', { productId });
        return {
          cpu: null,
          materialCPU: null,
          laborCost: null,
          breakdown: [],
          laborBreakdown: undefined,
          isComplete: false,
          unitMismatchWarnings: undefined,
        };
      }

      const breakdown: FinishedProductCPUResult['breakdown'] = [];
      let totalCPU = new Decimal(0);
      let isComplete = true;
      const unitMismatchWarnings: string[] = [];

      // Process each component in the recipe (if we have any)
      for (const recipeLine of recipeLines) {
        // Get category info
        const category = await this.db.cpgCategories.get(recipeLine.category_id);

        if (!category || category.deleted_at !== null) {
          serviceLogger.warn('Category not found or deleted', {
            categoryId: recipeLine.category_id
          });

          breakdown.push({
            categoryName: 'Unknown Category',
            categoryId: recipeLine.category_id,
            variant: recipeLine.variant,
            quantity: recipeLine.quantity,
            unitOfMeasure: 'unknown',
            unitCost: null,
            subtotal: null,
            hasCostData: false,
          });

          isComplete = false;
          continue;
        }

        // Get unit from recipe (default to 'each' for backward compatibility)
        const recipeUnit = (recipeLine.unit_of_measurement || 'each') as Unit;

        // Calculate CPU for this raw material with unit conversion
        const unitCost = await this.calculateRawMaterialCPU(
          recipeLine.category_id,
          recipeLine.variant,
          companyId,
          dateRange,
          recipeUnit, // Pass recipe unit for automatic conversion
          unitMismatchWarnings // Collect warnings
        );

        const hasCostData = unitCost !== null;

        // Calculate subtotal
        let subtotal: string | null = null;
        if (hasCostData) {
          const quantity = new Decimal(recipeLine.quantity);
          const cost = new Decimal(unitCost!);
          const subtotalDecimal = quantity.times(cost);
          subtotal = subtotalDecimal.toFixed(6);
          totalCPU = totalCPU.plus(subtotalDecimal);
        } else {
          isComplete = false;
        }

        breakdown.push({
          categoryName: category.name,
          categoryId: recipeLine.category_id,
          variant: recipeLine.variant,
          quantity: recipeLine.quantity,
          unitOfMeasure: recipeUnit, // Use recipe unit instead of category unit
          unitCost: unitCost,
          subtotal: subtotal,
          hasCostData: hasCostData,
        });

        serviceLogger.debug('Recipe component processed', {
          categoryName: category.name,
          variant: recipeLine.variant,
          quantity: recipeLine.quantity,
          recipeUnit,
          unitCost,
          subtotal,
          hasCostData,
        });
      }

      // Calculate total CPU (materials + labor)
      const materialCPU = isComplete && recipeLines.length > 0 ? totalCPU : null;
      let finalCPU: string | null = null;
      let finalIsComplete = isComplete;

      // If we have either materials or labor, calculate total CPU
      if (materialCPU !== null || hasLaborCost) {
        const material = materialCPU !== null ? totalCPU : new Decimal(0);
        finalCPU = material.plus(laborCost).toFixed(6);
      }

      // For labor-only products, mark as complete if we have labor data
      if (recipeLines.length === 0 && hasLaborCost) {
        finalIsComplete = true;
      }

      const result: FinishedProductCPUResult = {
        cpu: finalCPU,
        materialCPU: materialCPU ? totalCPU.toFixed(6) : null,
        laborCost: hasLaborCost ? laborCost.toFixed(6) : null,
        breakdown,
        laborBreakdown: hasLaborCost ? laborResult.breakdown : undefined,
        isComplete: finalIsComplete,
        unitMismatchWarnings: unitMismatchWarnings.length > 0 ? unitMismatchWarnings : undefined,
      };

      serviceLogger.info('Finished product CPU calculated', {
        productId,
        materialCPU: result.materialCPU,
        laborCost: result.laborCost,
        totalCPU: result.cpu,
        isComplete: result.isComplete,
        componentCount: breakdown.length,
      });

      return result;
    } catch (error) {
      serviceLogger.error('Failed to calculate finished product CPU', {
        error,
        productId
      });

      // Return empty result on error (graceful degradation)
      return {
        cpu: null,
        materialCPU: null,
        laborCost: null,
        breakdown: [],
        laborBreakdown: undefined,
        isComplete: false,
        unitMismatchWarnings: undefined,
      };
    }
  }

  /**
   * Get finished product CPU breakdown with product metadata
   * Includes product name, SKU, MSRP, and list of missing components
   *
   * @param productId Finished product ID
   * @param companyId Company ID
   * @returns CPU breakdown with product details
   *
   * @example
   * const breakdown = await service.getFinishedProductCPUBreakdown('prod-123', 'comp-456');
   * console.log(`${breakdown.productName} (${breakdown.sku})`);
   * console.log(`CPU: ${breakdown.cpu || 'Incomplete'}`);
   * if (!breakdown.isComplete) {
   *   console.log(`Missing: ${breakdown.missingComponents.join(', ')}`);
   * }
   */
  async getFinishedProductCPUBreakdown(
    productId: string,
    companyId: string,
    dateRange?: { start: number; end: number } | null
  ): Promise<FinishedProductCPUBreakdown> {
    try {
      serviceLogger.info('Getting finished product CPU breakdown', {
        productId,
        companyId
      });

      // Get product info
      const product = await this.db.cpgFinishedProducts.get(productId);

      if (!product || product.deleted_at !== null) {
        serviceLogger.error('Product not found or deleted', { productId });
        throw new Error(`Product not found: ${productId}`);
      }

      // Calculate CPU
      const cpuResult = await this.calculateFinishedProductCPU(
        productId,
        companyId,
        dateRange
      );

      // Build list of missing components
      const missingComponents: string[] = [];
      for (const component of cpuResult.breakdown) {
        if (!component.hasCostData) {
          const componentName = component.variant
            ? `${component.categoryName} (${component.variant})`
            : component.categoryName;
          missingComponents.push(componentName);
        }
      }

      const result: FinishedProductCPUBreakdown = {
        productId: productId,
        productName: product.name,
        sku: product.sku,
        msrp: product.msrp,
        cpu: cpuResult.cpu,
        materialCPU: cpuResult.materialCPU,
        laborCost: cpuResult.laborCost,
        breakdown: cpuResult.breakdown,
        laborBreakdown: cpuResult.laborBreakdown,
        isComplete: cpuResult.isComplete,
        missingComponents,
        unitMismatchWarnings: cpuResult.unitMismatchWarnings,
        bundleStructure: cpuResult.bundleStructure,
      };

      serviceLogger.info('Finished product CPU breakdown retrieved', {
        productId,
        productName: product.name,
        isComplete: result.isComplete,
        missingCount: missingComponents.length,
      });

      return result;
    } catch (error) {
      serviceLogger.error('Failed to get finished product CPU breakdown', {
        error,
        productId
      });
      throw error;
    }
  }

  /**
   * Get CPU trend over a date range
   *
   * @param company_id Company ID
   * @param start_date Start date (timestamp)
   * @param end_date End date (timestamp)
   * @param variant Optional variant to filter (null for no variant)
   * @returns CPU trend analysis
   */
  async getCPUTrend(
    company_id: string,
    start_date: number,
    end_date: number,
    variant?: string | null
  ): Promise<CPUTrend> {
    try {
      const invoices = await this.db.cpgInvoices
        .where('company_id')
        .equals(company_id)
        .filter((inv) =>
          inv.deleted_at === null &&
          inv.active &&
          inv.invoice_date >= start_date &&
          inv.invoice_date <= end_date
        )
        .sortBy('invoice_date');

      const dataPoints: { date: number; cpu: string; invoice_id: string }[] = [];

      for (const invoice of invoices) {
        if (!invoice.calculated_cpus) continue;

        const variantKey = variant || 'none';
        const cpu = invoice.calculated_cpus[variantKey];

        if (cpu) {
          dataPoints.push({
            date: invoice.invoice_date,
            cpu,
            invoice_id: invoice.id,
          });
        }
      }

      // Calculate statistics
      const cpuValues = dataPoints.map((dp) => new Decimal(dp.cpu));
      const avgCPU = cpuValues.length > 0
        ? cpuValues.reduce((sum, val) => sum.plus(val), new Decimal(0))
            .dividedBy(cpuValues.length)
            .toFixed(6)
        : '0.000000';

      const minCPU = cpuValues.length > 0
        ? Decimal.min(...cpuValues).toFixed(6)
        : '0.000000';

      const maxCPU = cpuValues.length > 0
        ? Decimal.max(...cpuValues).toFixed(6)
        : '0.000000';

      // Determine trend direction (compare first half to second half)
      let trendDirection: 'increasing' | 'decreasing' | 'stable' = 'stable';
      if (dataPoints.length >= 2) {
        const midPoint = Math.floor(dataPoints.length / 2);
        const firstHalf = dataPoints.slice(0, midPoint);
        const secondHalf = dataPoints.slice(midPoint);

        const firstAvg = firstHalf
          .reduce((sum, dp) => sum.plus(new Decimal(dp.cpu)), new Decimal(0))
          .dividedBy(firstHalf.length);

        const secondAvg = secondHalf
          .reduce((sum, dp) => sum.plus(new Decimal(dp.cpu)), new Decimal(0))
          .dividedBy(secondHalf.length);

        const change = secondAvg.minus(firstAvg);
        // Use smaller threshold for trend detection (0.01 instead of 0.05)
        if (change.greaterThan(0.01)) {
          trendDirection = 'increasing';
        } else if (change.lessThan(-0.01)) {
          trendDirection = 'decreasing';
        }
      }

      return {
        variant: variant === undefined || variant === 'none' ? null : variant,
        start_date,
        end_date,
        data_points: dataPoints,
        average_cpu: avgCPU,
        min_cpu: minCPU,
        max_cpu: maxCPU,
        trend_direction: trendDirection,
      };
    } catch (error) {
      serviceLogger.error('Failed to get CPU trend', { error });
      throw error;
    }
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  /**
   * Normalize cost attribution to ensure units_received is always set
   */
  private normalizeCostAttribution(
    attribution: Record<
      string,
      {
        category_id: string;
        variant: string | null;
        description?: string;
        units_purchased: string;
        unit_of_measurement?: string;
        unit_price: string;
        units_received?: string;
        manual_line_total?: string;
        distribution_method?: 'equal' | 'weighted';
        is_personal?: boolean;
      }
    >
  ): CPGInvoice['cost_attribution'] {
    const normalized: CPGInvoice['cost_attribution'] = {};
    for (const [key, attr] of Object.entries(attribution)) {
      normalized[key] = {
        category_id: attr.category_id,
        variant: attr.variant,
        description: attr.description,
        units_purchased: attr.units_purchased,
        unit_of_measurement: attr.unit_of_measurement,
        unit_price: attr.unit_price,
        units_received: attr.units_received || attr.units_purchased,
        manual_line_total: attr.manual_line_total,
        distribution_method: attr.distribution_method,
        is_personal: attr.is_personal,
      };
    }
    return normalized;
  }

  /**
   * Calculate total paid and CPUs for an invoice
   *
   * Formula: CPU = (Direct Cost + Allocated Additional Costs) / Units Received
   *
   * Additional costs are allocated proportionally based on direct costs
   */
  public calculateInvoiceCPUs(
    costAttribution: CPGInvoice['cost_attribution'],
    additionalCosts: Record<string, string> | null
  ): { totalPaid: string; calculatedCPUs: Record<string, string> } {
    // Calculate direct costs per category+variant (not just variant!)
    const categoryVariantCosts = new Map<string, Decimal>();
    const categoryVariantUnitsReceived = new Map<string, Decimal>();
    let personalItemsCost = new Decimal(0); // Track personal items separately

    for (const [_key, attr] of Object.entries(costAttribution)) {
      // Use manual line total if provided, otherwise calculate from units × price
      const directCost = attr.manual_line_total
        ? new Decimal(attr.manual_line_total)
        : new Decimal(attr.units_purchased).times(new Decimal(attr.unit_price));

      // If personal item, add to personal total but skip CPU calculations
      if (attr.is_personal || attr.category_id === 'personal') {
        personalItemsCost = personalItemsCost.plus(directCost);
        continue;
      }

      // Key by category_id + variant (not just variant!)
      // This ensures Bottle 1oz and Lid 1oz are tracked separately
      const categoryVariantKey = attr.variant
        ? `${attr.category_id}_${attr.variant}`
        : attr.category_id;

      categoryVariantCosts.set(
        categoryVariantKey,
        (categoryVariantCosts.get(categoryVariantKey) || new Decimal(0)).plus(directCost)
      );
      categoryVariantUnitsReceived.set(
        categoryVariantKey,
        (categoryVariantUnitsReceived.get(categoryVariantKey) || new Decimal(0)).plus(
          new Decimal(attr.units_received || attr.units_purchased)
        )
      );
    }

    // Calculate total direct costs (business items only, for CPU allocation)
    let totalDirectCosts = new Decimal(0);
    const categoryVariantCostsValuesArray = Array.from(categoryVariantCosts.values());
    for (const cost of categoryVariantCostsValuesArray) {
      totalDirectCosts = totalDirectCosts.plus(cost);
    }

    // Calculate total additional costs
    let totalAdditionalCosts = new Decimal(0);
    if (additionalCosts) {
      for (const cost of Object.values(additionalCosts)) {
        totalAdditionalCosts = totalAdditionalCosts.plus(new Decimal(cost));
      }
    }

    // Total paid = business costs + personal costs + additional costs
    const totalPaid = totalDirectCosts.plus(personalItemsCost).plus(totalAdditionalCosts).toFixed(6);

    // Allocate additional costs proportionally to each category+variant
    const calculatedCPUs: Record<string, string> = {};

    const categoryVariantCostsEntriesArray = Array.from(categoryVariantCosts.entries());
    for (const [categoryVariantKey, directCost] of categoryVariantCostsEntriesArray) {
      const unitsReceived = categoryVariantUnitsReceived.get(categoryVariantKey) || new Decimal(1);

      // Proportional share of additional costs
      let allocatedAdditionalCost = new Decimal(0);
      if (totalDirectCosts.greaterThan(0)) {
        allocatedAdditionalCost = totalAdditionalCosts
          .times(directCost)
          .dividedBy(totalDirectCosts);
      }

      // Total cost for this category+variant
      const totalCost = directCost.plus(allocatedAdditionalCost);

      // CPU = total cost / units received
      const cpu = totalCost.dividedBy(unitsReceived);

      calculatedCPUs[categoryVariantKey] = cpu.toFixed(6);
    }

    return { totalPaid, calculatedCPUs };
  }

  /**
   * Build detailed category breakdown for CPU calculation result
   */
  private async buildCategoryBreakdown(
    costAttribution: CPGInvoice['cost_attribution'],
    additionalCosts: Record<string, string> | null,
    categoryMap: Map<string, string>
  ): Promise<CPUCalculationResult['categories']> {
    const breakdown: CPUCalculationResult['categories'] = [];

    // Calculate total direct costs for proportional allocation
    let totalDirectCosts = new Decimal(0);
    for (const attr of Object.values(costAttribution)) {
      // Skip personal items - they don't affect CPU calculations
      if (attr.is_personal || attr.category_id === 'personal') {
        continue;
      }

      // Use manual line total if provided, otherwise calculate from units × price
      const directCost = attr.manual_line_total
        ? new Decimal(attr.manual_line_total)
        : new Decimal(attr.units_purchased).times(new Decimal(attr.unit_price));
      totalDirectCosts = totalDirectCosts.plus(directCost);
    }

    // Calculate total additional costs
    let totalAdditionalCosts = new Decimal(0);
    if (additionalCosts) {
      for (const cost of Object.values(additionalCosts)) {
        totalAdditionalCosts = totalAdditionalCosts.plus(new Decimal(cost));
      }
    }

    // Build breakdown for each attribution
    for (const [_key, attr] of Object.entries(costAttribution)) {
      // Skip personal items - they don't affect CPU calculations
      if (attr.is_personal || attr.category_id === 'personal') {
        continue;
      }

      // Use manual line total if provided, otherwise calculate from units × price
      const directCost = attr.manual_line_total
        ? new Decimal(attr.manual_line_total)
        : new Decimal(attr.units_purchased).times(new Decimal(attr.unit_price));

      // Proportional share of additional costs
      let allocatedAdditionalCost = new Decimal(0);
      if (totalDirectCosts.greaterThan(0)) {
        allocatedAdditionalCost = totalAdditionalCosts.times(directCost).dividedBy(totalDirectCosts);
      }

      const totalCost = directCost.plus(allocatedAdditionalCost);
      const unitsReceived = new Decimal(attr.units_received || attr.units_purchased);
      const cpu = totalCost.dividedBy(unitsReceived);

      breakdown.push({
        category_id: attr.category_id,
        category_name: categoryMap.get(attr.category_id) || 'Unknown',
        variant: attr.variant,
        units_purchased: attr.units_purchased,
        units_received: attr.units_received || attr.units_purchased,
        unit_price: attr.unit_price,
        direct_cost: directCost.toFixed(6),
        allocated_additional_costs: allocatedAdditionalCost.toFixed(6),
        total_cost: totalCost.toFixed(6),
        cpu: cpu.toFixed(6),
      });
    }

    return breakdown;
  }
}

// Export singleton instance
export const cpuCalculatorService = new CPUCalculatorService();
