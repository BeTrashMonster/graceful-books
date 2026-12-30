/**
 * Admin Workshops Page
 *
 * Lists all educational workshop cohorts with analytics and management.
 *
 * Features:
 * - View all workshops in table/card format
 * - Filter by status
 * - Sort by date or conversion rate
 * - Create new workshops
 * - Edit existing workshops
 * - View enrollment stats and conversion rates
 *
 * Requirements:
 * - C1: Admin Workshop List Page
 * - WCAG 2.1 AA compliant
 */

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { toZonedTime } from 'date-fns-tz';
import styles from './WorkshopsPage.module.css';

const API_URL = 'https://api.audacious.money';

// Workshop analytics type (will be imported from API service when backend is integrated)
interface WorkshopAnalytics {
  id: string;
  cohortName: string;
  slug: string;
  workshopType: 'in_person' | 'online';
  status: 'draft' | 'open_registration' | 'registration_closed' | 'in_progress' | 'completed' | 'archived';
  workshopStartDatetime: Date;
  workshopEndDatetime: Date;
  registrationDeadline?: Date | string;
  primaryTimezone?: string;
  maxEnrollment?: number;
  enrollmentCount: number;
  totalEnrolled?: number;
  activeCount?: number;
  convertedCount?: number;
  withdrawnCount?: number;
  trialExpiredCount?: number;
  worksheetCompletedCount?: number;
  firstLoginCount?: number;
  spotsRemaining?: number;
  isFull: boolean;
  currentPhase: 'before_access' | 'access_granted' | 'in_progress' | 'completed';
  createdAt: Date;
  updatedAt: Date;
}

type WorkshopStatus = 'all' | 'draft' | 'open_registration' | 'registration_closed' | 'in_progress' | 'completed' | 'archived';

export default function WorkshopsPage() {
  const navigate = useNavigate();
  const [workshops, setWorkshops] = useState<WorkshopAnalytics[]>([]);
  const [statusFilter, setStatusFilter] = useState<WorkshopStatus>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadWorkshops = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      // Get admin token from sessionStorage
      const sessionData = sessionStorage.getItem('graceful_books_admin_session');
      const token = sessionData ? JSON.parse(sessionData).token : null;

      if (!token) {
        setError('Admin session expired. Please log in again.');
        setLoading(false);
        return;
      }

      const response = await fetch(`${API_URL}/api/workshops`, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        throw new Error('Failed to load workshops');
      }

      const data = await response.json();
      setWorkshops(data.data.workshops || []);
    } catch (err) {
      console.error('Error loading workshops:', err);
      setError(err instanceof Error ? err.message : 'Failed to load workshops');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Data fetching pattern: loadWorkshops is async and sets state in callback
    loadWorkshops();
  }, [statusFilter, loadWorkshops]);

  const handleCreateWorkshop = () => {
    navigate('/admin/workshops/new');
  };

  const handleEditWorkshop = (workshopId: string) => {
    navigate(`/admin/workshops/${workshopId}`);
  };

  const handleDeleteWorkshop = async (workshopId: string, cohortName: string) => {
    if (!confirm(`Are you sure you want to delete "${cohortName}"? This will also delete all enrollments and cannot be undone.`)) {
      return;
    }

    try {
      // Get admin token
      const sessionData = sessionStorage.getItem('graceful_books_admin_session');
      const token = sessionData ? JSON.parse(sessionData).token : null;

      if (!token) {
        alert('Admin session expired. Please log in again.');
        return;
      }

      const response = await fetch(`${API_URL}/api/workshops/${workshopId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        throw new Error('Failed to delete workshop');
      }

      alert(`Workshop "${cohortName}" has been deleted.`);
      loadWorkshops(); // Reload the list
    } catch (err) {
      console.error('Error deleting workshop:', err);
      alert('Failed to delete workshop. Please try again.');
    }
  };

  const getStatusBadgeClass = (status: string) => {
    switch (status) {
      case 'draft':
        return styles.statusDraft;
      case 'open_registration':
        return styles.statusOpen;
      case 'registration_closed':
        return styles.statusClosed;
      case 'in_progress':
        return styles.statusInProgress;
      case 'completed':
        return styles.statusCompleted;
      case 'archived':
        return styles.statusArchived;
      default:
        return '';
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'draft':
        return 'Draft';
      case 'open_registration':
        return 'Open Registration';
      case 'registration_closed':
        return 'Registration Closed';
      case 'in_progress':
        return 'In Progress';
      case 'completed':
        return 'Completed';
      case 'archived':
        return 'Archived';
      default:
        return status;
    }
  };

  const formatDate = (date: Date) => {
    return new Date(date).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const calculateConversionRate = (converted: number, total: number) => {
    if (total === 0) return 0;
    return Math.round((converted / total) * 100);
  };

  // Get the effective status of a workshop, accounting for registration deadline
  // Uses timezone-aware comparison to check if deadline has passed in the workshop's timezone
  const getEffectiveStatus = (workshop: WorkshopAnalytics): string => {
    // If status is open_registration, check if deadline has passed IN THE WORKSHOP'S TIMEZONE
    if (workshop.status === 'open_registration' && workshop.registrationDeadline) {
      try {
        const timezone = workshop.primaryTimezone || 'America/Los_Angeles';

        // Get current time in the workshop's timezone
        const nowInWorkshopTz = toZonedTime(new Date(), timezone);

        // Parse the deadline as a literal time in the workshop's timezone
        // The stored value "2026-07-15T11:00:00.000Z" means "11:00 AM in workshop timezone"
        const deadlineParts = workshop.registrationDeadline.toString().split('T');
        const datePart = deadlineParts[0] ?? '';
        const timePart = deadlineParts[1];
        const dateComponents = datePart.split('-');
        const year = dateComponents[0] ?? '0';
        const month = dateComponents[1] ?? '1';
        const day = dateComponents[2] ?? '1';
        const timeComponents = timePart?.split(':') ?? ['0', '0'];
        const hours = timeComponents[0] ?? '0';
        const minutes = timeComponents[1] ?? '0';

        // Create a Date object representing the deadline time in the workshop's timezone
        const deadlineDate = new Date(
          parseInt(year),
          parseInt(month) - 1,
          parseInt(day),
          parseInt(hours),
          parseInt(minutes),
          0
        );

        // Compare: both times are now in the workshop's timezone
        if (nowInWorkshopTz > deadlineDate) {
          return 'registration_closed';
        }
      } catch (err) {
        console.error('Error checking deadline:', err);
      }
    }
    return workshop.status;
  };

  if (loading && workshops.length === 0) {
    return (
      <div className={styles.loading} role="status" aria-live="polite">
        <div className={styles.spinner} aria-hidden="true"></div>
        <span>Loading workshops...</span>
      </div>
    );
  }

  if (error && workshops.length === 0) {
    return (
      <div className={styles.error} role="alert">
        <h2>Error Loading Workshops</h2>
        <p>{error}</p>
        <button type="button" onClick={loadWorkshops} className={styles.retryButton}>
          Try Again
        </button>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <button
            type="button"
            onClick={() => navigate('/admin')}
            className={styles.backButton}
            aria-label="Back to dashboard"
          >
            ← Back to Dashboard
          </button>
          <h1 className={styles.title}>Workshops</h1>
          <p className={styles.subtitle}>
            Manage educational workshop cohorts, track enrollments, and monitor conversions.
          </p>
        </div>
        <button
          type="button"
          onClick={handleCreateWorkshop}
          className={styles.createButton}
          aria-label="Create new workshop"
        >
          <span aria-hidden="true">+</span> Create Workshop
        </button>
      </header>

      <div className={styles.controls}>
        <div className={styles.filterGroup}>
          <label htmlFor="status-filter" className={styles.filterLabel}>
            Filter by status:
          </label>
          <select
            id="status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as WorkshopStatus)}
            className={styles.filterSelect}
            aria-label="Filter workshops by status"
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="open_registration">Open Registration</option>
            <option value="registration_closed">Registration Closed</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </div>

      {workshops.length === 0 ? (
        <div className={styles.emptyState}>
          <div className={styles.emptyIcon} aria-hidden="true">
            📚
          </div>
          <h2>No workshops yet</h2>
          <p>Create your first educational workshop to get started.</p>
          <button
            type="button"
            onClick={handleCreateWorkshop}
            className={styles.emptyCreateButton}
          >
            Create First Workshop
          </button>
        </div>
      ) : (
        <div className={styles.tableContainer}>
          <table className={styles.table} role="table">
            <thead>
              <tr>
                <th scope="col">Cohort Name</th>
                <th scope="col">Status</th>
                <th scope="col">Workshop Date</th>
                <th scope="col">Enrolled</th>
                <th scope="col">Converted</th>
                <th scope="col">Conv. Rate</th>
                <th scope="col">Signup URL</th>
                <th scope="col" className={styles.actionsColumn}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {workshops.map((workshop) => (
                <tr
                  key={workshop.id}
                  className={styles.tableRow}
                  onClick={() => handleEditWorkshop(workshop.id)}
                  style={{ cursor: 'pointer' }}
                >
                  <td>
                    <div className={styles.workshopName}>
                      <span className={styles.cohortName}>{workshop.cohortName}</span>
                      <span className={styles.workshopType}>
                        {workshop.workshopType === 'in_person' ? '🏢 In Person' : '💻 Online'}
                      </span>
                    </div>
                  </td>
                  <td>
                    <span className={`${styles.statusBadge} ${getStatusBadgeClass(getEffectiveStatus(workshop))}`}>
                      {getStatusLabel(getEffectiveStatus(workshop))}
                    </span>
                  </td>
                  <td>{formatDate(workshop.workshopStartDatetime)}</td>
                  <td>
                    {workshop.enrollmentCount}
                    {workshop.maxEnrollment ? ` / ${workshop.maxEnrollment}` : ''}
                    {workshop.isFull && (
                      <span className={styles.fullBadge} aria-label="Workshop is full">
                        Full
                      </span>
                    )}
                  </td>
                  <td>{workshop.convertedCount || 0}</td>
                  <td>
                    <span className={styles.conversionRate}>
                      {calculateConversionRate(workshop.convertedCount || 0, workshop.enrollmentCount)}%
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigator.clipboard.writeText(`https://app.audacious.money/workshops/${workshop.slug}`);
                        alert('Signup URL copied to clipboard!');
                      }}
                      className={styles.copyUrlButton}
                      aria-label={`Copy signup URL for ${workshop.cohortName}`}
                      title={`https://app.audacious.money/workshops/${workshop.slug}`}
                    >
                      Copy URL
                    </button>
                  </td>
                  <td className={styles.actionsColumn}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleEditWorkshop(workshop.id);
                      }}
                      className={styles.actionButton}
                      aria-label={`Edit ${workshop.cohortName}`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/admin/workshops/${workshop.id}/enrollments`);
                      }}
                      className={styles.actionButton}
                      aria-label={`View enrollments for ${workshop.cohortName}`}
                    >
                      Enrollments ({workshop.enrollmentCount})
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteWorkshop(workshop.id, workshop.cohortName);
                      }}
                      className={styles.deleteButton}
                      aria-label={`Delete ${workshop.cohortName}`}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
