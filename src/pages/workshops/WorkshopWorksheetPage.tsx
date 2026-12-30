import { useNavigate } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { getMyWorkshopEnrollment, completeWorksheet, logWorksheetError, type WorkshopEnrollment } from '../../services/workshops.api';
import { ComprehensiveWorksheet, type ImportResultCallback, type WorksheetData } from '../../components/onboarding/ComprehensiveWorksheet';
import { importWorksheetData, type ImportResult } from '../../services/cpg/worksheetImporter.service';
import { ImportWarningsModal } from '../../components/cpg/modals/ImportWarningsModal';
import { LoadingOverlay } from '../../components/feedback/Loading';
import { useAuth } from '../../contexts/AuthContext';
import { getDeviceId } from '../../utils/device';
import styles from './WorkshopWorksheetPage.module.css';
import signupStyles from '../auth/Signup.module.css';

// Local interface for diagnostics - compatible with WorksheetData
interface DiagnosticCategory { name?: string }
interface DiagnosticProduct { name?: string; msrp?: string; categoryId?: string }
interface DiagnosticRecipe { name?: string; recipeItems?: unknown[] }
interface DiagnosticInvoice { vendorName?: string; date?: string; items?: unknown[] }
interface DiagnosticWorksheetData {
  categories?: DiagnosticCategory[];
  finished_products?: DiagnosticProduct[];
  recipes?: DiagnosticRecipe[];
  invoices?: DiagnosticInvoice[];
}

// Compute detailed diagnostics for worksheet data to help debug failures
// Uses type assertion since WorksheetData is structurally compatible
function getPayloadDiagnostics(worksheetData: DiagnosticWorksheetData | WorksheetData) {
  // Extract arrays with diagnostic types for property access
  // The diagnostic types allow optional properties for safe access
  const categories: DiagnosticCategory[] = (worksheetData.categories || []).map(c => ({ name: 'name' in c ? c.name : undefined }));
  const products: DiagnosticProduct[] = (worksheetData.finished_products || []).map(p => ({
    name: 'name' in p ? p.name : undefined,
    msrp: 'msrp' in p ? p.msrp : undefined,
    categoryId: undefined // Not in WorksheetFinishedProduct
  }));
  const recipes: DiagnosticRecipe[] = (worksheetData.recipes || []).map(r => ({
    name: undefined, // Not in WorksheetRecipe
    recipeItems: 'items' in r ? r.items : undefined
  }));
  const invoices: DiagnosticInvoice[] = (worksheetData.invoices || []).map(i => ({
    vendorName: 'vendor_name' in i ? i.vendor_name : undefined,
    date: 'invoice_date' in i ? i.invoice_date : undefined,
    items: 'items' in i ? i.items : undefined
  }));

  return {
    categoriesCount: categories.length,
    productsCount: products.length,
    recipesCount: recipes.length,
    invoicesCount: invoices.length,
    // Blank required field counts for products
    productsWithBlankName: products.filter((p) => !p.name || p.name.trim() === '').length,
    productsWithBlankMsrp: products.filter((p) => !p.msrp || p.msrp.trim() === '').length,
    productsWithBlankCategory: products.filter((p) => !p.categoryId).length,
    // Blank required field counts for recipes
    recipesWithBlankName: recipes.filter((r) => !r.name || r.name.trim() === '').length,
    recipesWithNoItems: recipes.filter((r) => !r.recipeItems || r.recipeItems.length === 0).length,
    // Blank required field counts for categories
    categoriesWithBlankName: categories.filter((c) => !c.name || c.name.trim() === '').length,
    // Blank required field counts for invoices
    invoicesWithBlankVendor: invoices.filter((i) => !i.vendorName || i.vendorName.trim() === '').length,
    invoicesWithBlankDate: invoices.filter((i) => !i.date).length,
    invoicesWithNoItems: invoices.filter((i) => !i.items || i.items.length === 0).length,
  };
}

// Log import errors to server for diagnostics (non-blocking)
function logImportError(data: {
  enrollmentId?: string;
  errors?: string[];
  exception?: { name?: string; message?: string; stack?: string };
  payloadShape: ReturnType<typeof getPayloadDiagnostics>;
}) {
  // Fire and forget - don't block the UI
  logWorksheetError(data).catch((err) => {
    console.error('[Worksheet] Failed to log error to server:', err);
  });
}

export default function WorkshopWorksheetPage() {
  console.log('[Worksheet] Component mounted');
  const navigate = useNavigate();
  const { companyId: authCompanyId } = useAuth();
  const [enrollment, setEnrollment] = useState<WorkshopEnrollment | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showWarningsModal, setShowWarningsModal] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const loadEnrollment = async () => {
    console.log('[Worksheet] Loading enrollment...');
    setIsLoading(true);
    setError(null);
    try {
      const enrollmentData = await getMyWorkshopEnrollment();
      console.log('[Worksheet] Enrollment data received:', enrollmentData);

      if (!enrollmentData) {
        console.log('[Worksheet] No enrollment found');
        setError('No workshop enrollment found. Please sign up for a workshop first.');
        setIsLoading(false);
        return;
      }

      console.log('[Worksheet] Setting enrollment state');
      setEnrollment(enrollmentData);
      console.log('[Worksheet] Enrollment loaded successfully');
    } catch (err: unknown) {
      console.error('[Worksheet] Error loading enrollment:', err);
      const typedError = err as Error & { code?: string; status?: number };
      console.error('[Worksheet] Error details:', {
        message: typedError?.message,
        code: typedError?.code,
        status: typedError?.status
      });
      const errorMessage = err instanceof Error ? err.message : 'Failed to load workshop enrollment';
      setError(errorMessage);
    } finally {
      setIsLoading(false);
    }
  };

  // Load enrollment on mount
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Data fetching pattern: loading enrollment on mount
    loadEnrollment();
  }, []);

  const handleWorksheetComplete = async (worksheetData: WorksheetData): Promise<ImportResultCallback> => {
    console.log('[Worksheet] handleWorksheetComplete called');
    console.log('[Worksheet] Auth companyId:', authCompanyId);
    console.log('[Worksheet] Worksheet data received:', worksheetData);

    // Try to get company ID from auth hook, or fall back to session storage
    let companyId = authCompanyId;

    if (!companyId) {
      console.log('[Worksheet] No companyId from auth hook, checking sessionStorage...');
      const sessionData = sessionStorage.getItem('graceful_books_session');
      if (sessionData) {
        const session = JSON.parse(sessionData);
        companyId = session?.userId;
        console.log('[Worksheet] Found userId in sessionStorage:', companyId);
      }
    }

    if (!companyId) {
      console.error('[Worksheet] No company_id found anywhere');
      setError('User session not found. Please refresh the page and try again.');
      return { success: false, errors: ['User session not found. Please refresh the page and try again.'] };
    }

    console.log('[Worksheet] Using company_id:', companyId);

    setIsSubmitting(true);
    setError(null);

    try {
      const deviceId = getDeviceId();
      console.log('[Worksheet] Device ID:', deviceId);

      // Import worksheet data into database
      console.log('[Worksheet] Calling importWorksheetData...');
      const result = await importWorksheetData(
        worksheetData,
        companyId,
        deviceId
      );

      console.log('[Worksheet] Import result:', result);

      if (!result.success) {
        console.error('[Worksheet] Import failed:', result.errors);
        // Log to server for diagnostics (Tier 1c)
        logImportError({
          enrollmentId: enrollment?.id,
          errors: result.errors,
          payloadShape: getPayloadDiagnostics(worksheetData),
        });
        setError(`Failed to import data: ${result.errors.join(', ')}`);
        return { success: false, errors: result.errors };
      }

      // Store import results so they can be shown on the countdown page
      sessionStorage.setItem('worksheet_import_results', JSON.stringify({
        counts: result.counts,
        skipped: result.skipped,
        warnings: result.warnings,
        importedAt: new Date().toISOString(),
        companyId: companyId,
      }));
      console.log('[Worksheet] Stored import results in sessionStorage');

      // Mark worksheet as completed in workshop enrollment (non-blocking)
      // If this fails, we still proceed - the import was successful
      console.log('[Worksheet] Marking worksheet as completed...');
      try {
        await Promise.race([
          completeWorksheet(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Timeout')), 10000)
          )
        ]);
        console.log('[Worksheet] Worksheet marked as completed');
      } catch (apiError: unknown) {
        // Log but don't block - the import succeeded, that's what matters
        console.warn('[Worksheet] Failed to mark worksheet complete (non-blocking):', apiError);
        const typedApiError = apiError as Error;
        // Log to server for diagnostics (Tier 1c)
        logImportError({
          enrollmentId: enrollment?.id,
          exception: {
            name: typedApiError?.name || 'completeWorksheet API error',
            message: typedApiError?.message || 'Unknown error',
            stack: typedApiError?.stack?.substring(0, 500),
          },
          payloadShape: getPayloadDiagnostics(worksheetData as DiagnosticWorksheetData),
        });
      }

      // Check if there are warnings to show
      if (result.warnings && result.warnings.length > 0) {
        console.log('[Worksheet] Import has warnings, showing modal:', result.warnings);
        setImportResult(result);
        setShowWarningsModal(true);
        // Don't navigate yet - let user review warnings first
        return { success: true, warnings: result.warnings };
      }

      // No warnings - navigate directly to countdown page
      console.log('[Worksheet] Navigating to countdown page');
      navigate('/workshops/countdown');
      return { success: true };
    } catch (error: unknown) {
      console.error('[Worksheet] Exception in handleWorksheetComplete:', error);
      const typedError = error as Error;
      // Log to server for diagnostics (Tier 1c)
      logImportError({
        enrollmentId: enrollment?.id,
        exception: {
          name: typedError?.name,
          message: typedError?.message,
          stack: typedError?.stack?.substring(0, 500), // Truncate stack
        },
        payloadShape: getPayloadDiagnostics(worksheetData as DiagnosticWorksheetData),
      });
      const errorMessage = error instanceof Error ? error.message : 'Failed to save worksheet data';
      setError(errorMessage);
      return { success: false, errors: [errorMessage] };
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSkipWorksheet = async () => {
    console.log('[Worksheet] User skipped worksheet');
    // For workshop flow, we don't allow skipping - they must complete the worksheet
    // But we can handle this gracefully by just logging
    navigate('/workshops/countdown');
  };

  const handleWarningsModalContinue = () => {
    console.log('[Worksheet] User acknowledged warnings, navigating to countdown page');
    setShowWarningsModal(false);
    navigate('/workshops/countdown');
  };

  const handleWarningsModalClose = () => {
    // User wants to review - close modal but stay on page
    // They can see their data was imported and decide what to do
    console.log('[Worksheet] User wants to review warnings');
    setShowWarningsModal(false);
    // Show a helpful message
    setError('Your data has been imported. Some items need attention - you can fix them in the software after the workshop.');
  };

  console.log('[Worksheet] Render - isLoading:', isLoading, 'error:', error, 'enrollment:', enrollment);

  if (isLoading) {
    console.log('[Worksheet] Rendering loading overlay');
    return <LoadingOverlay message="Loading worksheet..." />;
  }

  if (error && !enrollment) {
    console.log('[Worksheet] Rendering error state');
    return (
      <div className={signupStyles.container}>
        <div className={signupStyles.card}>
          <div className={styles.errorHeader}>
            <h1 className={styles.errorTitle}>Worksheet Not Available</h1>
            <p className={styles.errorMessage}>{error}</p>
          </div>
        </div>
      </div>
    );
  }

  console.log('[Worksheet] Rendering ComprehensiveWorksheet');
  return (
    <div className={signupStyles.container}>
      {isSubmitting && <LoadingOverlay message="Saving your worksheet..." />}
      <div className={signupStyles.wideCard}>
        {error && <div className={styles.error}>{error}</div>}
        <ComprehensiveWorksheet
          onComplete={handleWorksheetComplete}
          onSkip={handleSkipWorksheet}
        />
      </div>

      {/* Warnings Modal - shown when import succeeds but has warnings */}
      {importResult && (
        <ImportWarningsModal
          isOpen={showWarningsModal}
          onClose={handleWarningsModalClose}
          onContinue={handleWarningsModalContinue}
          warnings={importResult.warnings}
          counts={importResult.counts}
          skipped={importResult.skipped}
        />
      )}
    </div>
  );
}
