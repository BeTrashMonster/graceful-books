import { useNavigate } from 'react-router-dom';
import { ComprehensiveWorksheet, type WorksheetData, type ImportResultCallback } from '../components/onboarding/ComprehensiveWorksheet';
import styles from './auth/Signup.module.css';

/**
 * Test page for product setup worksheet - accessible at /product-setup-test
 * Matches the exact layout from CheckoutSuccess for local development
 */
export default function ProductSetupTest() {
  const navigate = useNavigate();

  const handleComplete = async (data: WorksheetData): Promise<ImportResultCallback> => {
    console.log('Worksheet submitted:', data);
    // TODO: Save data to database here
    // Redirect to CPG dashboard
    navigate('/cpg');
    return { success: true };
  };

  const handleSkip = () => {
    console.log('User skipped product setup');
    navigate('/cpg');
  };

  return (
    <div className={styles.container}>
      <div className={styles.wideCard}>
        <ComprehensiveWorksheet
          onComplete={handleComplete}
          onSkip={handleSkip}
        />
      </div>
    </div>
  );
}
