// Admin Dashboard - Unified Email Signups View with Actions (v0.1.1)
// Updated: 2026-04-10 19:32 - Added Edit/Unsubscribe/Delete actions
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const API_URL = 'https://api.audacious.money';

interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  companyName: string | null;
  supportKey: string;
  accountStatus: string;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  subscriptionStatus: string | null;
  productCount: number;
}

interface UserProduct {
  id: string;
  productId: string;
  name: string;
  slug: string;
  status: string;
  activatedAt: string;
  expiresAt: string | null;
  stripeSubscriptionId: string | null;
  stripeCustomerId: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
}

interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  price_usd: number;
  active: boolean;
}

interface CPGLaunchSignup {
  id: string;
  email: string;
  first_name: string;
  last_name: string | null;
  business_name: string | null;
  created_at: string;
  notified_at: string | null;
  converted_to_user_id: string | null;
  unsubscribed_at: string | null;
}

interface AllSignup {
  id: string;
  email: string;
  first_name: string;
  last_name: string | null;
  business_name: string | null;
  tag: 'cpg' | 'home' | 'bookkeeping';
  created_at: string;
  unsubscribed_at: string | null;
  notified_at: string | null;
  converted_to_user_id: string | null;
}

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [_cpgSignups, setCpgSignups] = useState<CPGLaunchSignup[]>([]);
  const [allSignups, setAllSignups] = useState<AllSignup[]>([]);
  const [tagFilter, setTagFilter] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openActionMenu, setOpenActionMenu] = useState<string | null>(null);
  const [editingSignup, setEditingSignup] = useState<AllSignup | null>(null);
  const [_deletingSignup, setDeletingSignup] = useState<AllSignup | null>(null);
  const [showPasswordChange, setShowPasswordChange] = useState(false);
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [userProducts, setUserProducts] = useState<Record<string, UserProduct[]>>({});
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [showAddProduct, setShowAddProduct] = useState<string | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string>('');

  // Get admin session
  const getAdminSession = () => {
    const sessionData = sessionStorage.getItem('graceful_books_admin_session');
    if (!sessionData) {
      return null;
    }
    return JSON.parse(sessionData);
  };

  const session = getAdminSession();

  // Redirect to login if no session
  useEffect(() => {
    if (!session) {
      navigate('/admin/login');
    }
  }, [session, navigate]);

  // Fetch users and products
  useEffect(() => {
    const fetchData = async () => {
      const currentSession = getAdminSession();
      if (!currentSession) return;

      try {
        // Fetch users
        const usersResponse = await fetch(`${API_URL}/admin/users`, {
          headers: {
            'Authorization': `Bearer ${currentSession.token}`,
          },
        });

        const usersData = await usersResponse.json();

        if (!usersResponse.ok) {
          throw new Error(usersData.error?.message || 'Failed to fetch users');
        }

        setUsers(usersData.data.users);

        // Fetch CPG launch signups
        const cpgSignupsResponse = await fetch(`${API_URL}/admin/cpg-launch-signups`, {
          headers: {
            'Authorization': `Bearer ${currentSession.token}`,
          },
        });

        const cpgSignupsData = await cpgSignupsResponse.json();

        if (cpgSignupsResponse.ok) {
          setCpgSignups(cpgSignupsData.data.signups || []);
        }

        // Fetch all signups (unified view)
        const tagParam = tagFilter ? `?tag=${tagFilter}` : '';
        const allSignupsResponse = await fetch(`${API_URL}/admin/all-signups${tagParam}`, {
          headers: {
            'Authorization': `Bearer ${currentSession.token}`,
          },
        });

        const allSignupsData = await allSignupsResponse.json();
        console.log('All signups response:', {
          ok: allSignupsResponse.ok,
          status: allSignupsResponse.status,
          data: allSignupsData
        });

        if (allSignupsResponse.ok) {
          console.log('Setting all signups:', allSignupsData.data.signups);
          setAllSignups(allSignupsData.data.signups || []);
        } else {
          console.error('Failed to fetch all signups:', allSignupsData);
        }

        // Fetch all products
        const productsResponse = await fetch(`${API_URL}/products`);
        const productsData = await productsResponse.json();

        if (productsResponse.ok) {
          setAllProducts(productsData.data || []);
        }
      } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : 'An error occurred';
        setError(errorMessage);
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [tagFilter]);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(false);

    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordError('New passwords do not match');
      return;
    }

    try {
      const response = await fetch(`${API_URL}/admin/me/password`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          currentPassword: passwordForm.currentPassword,
          newPassword: passwordForm.newPassword,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || 'Failed to change password');
      }

      setPasswordSuccess(true);
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setTimeout(() => {
        setShowPasswordChange(false);
        setPasswordSuccess(false);
      }, 2000);
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'An error occurred';
      setPasswordError(errorMessage);
    }
  };

  const handleLogout = () => {
    sessionStorage.removeItem('graceful_books_admin_session');
    navigate('/admin/login');
  };

  const handleUnsubscribeSignup = async (signup: AllSignup) => {
    if (!session) return;

    const confirmMsg = signup.unsubscribed_at
      ? `Resubscribe ${signup.email}?`
      : `Unsubscribe ${signup.email} from the ${signup.tag.toUpperCase()} list?`;

    if (!confirm(confirmMsg)) return;

    try {
      const response = await fetch(`${API_URL}/admin/signups/${signup.tag}/${signup.id}/unsubscribe`, {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${session.token}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || 'Failed to update subscription status');
      }

      // Refresh data
      const tagParam = tagFilter ? `?tag=${tagFilter}` : '';
      const allSignupsResponse = await fetch(`${API_URL}/admin/all-signups${tagParam}`, {
        headers: {
          'Authorization': `Bearer ${session.token}`,
        },
      });
      const allSignupsData = await allSignupsResponse.json();
      if (allSignupsResponse.ok) {
        setAllSignups(allSignupsData.data.signups || []);
      }

      setOpenActionMenu(null);
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'An error occurred';
      alert(`Error: ${errorMessage}`);
    }
  };

  const handleDeleteSignup = async (signup: AllSignup) => {
    if (!session) return;

    if (!confirm(`Permanently delete ${signup.email} from the ${signup.tag.toUpperCase()} list? This cannot be undone.`)) {
      setDeletingSignup(null);
      return;
    }

    try {
      const response = await fetch(`${API_URL}/admin/signups/${signup.tag}/${signup.id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${session.token}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || 'Failed to delete signup');
      }

      // Refresh data
      const tagParam = tagFilter ? `?tag=${tagFilter}` : '';
      const allSignupsResponse = await fetch(`${API_URL}/admin/all-signups${tagParam}`, {
        headers: {
          'Authorization': `Bearer ${session.token}`,
        },
      });
      const allSignupsData = await allSignupsResponse.json();
      if (allSignupsResponse.ok) {
        setAllSignups(allSignupsData.data.signups || []);
      }

      setOpenActionMenu(null);
      setDeletingSignup(null);
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'An error occurred';
      alert(`Error: ${errorMessage}`);
      setDeletingSignup(null);
    }
  };

  const fetchUserProducts = async (userId: string) => {
    if (!session) return;

    try {
      const response = await fetch(`${API_URL}/admin/users/${userId}/products`, {
        headers: {
          'Authorization': `Bearer ${session.token}`,
        },
      });

      const data = await response.json();

      if (response.ok) {
        setUserProducts((prev) => ({ ...prev, [userId]: data.data.products || [] }));
      } else {
        console.error('Error fetching user products:', data.error?.message);
        setUserProducts((prev) => ({ ...prev, [userId]: [] }));
        alert(`Error loading products: ${data.error?.message || 'Unknown error'}`);
      }
    } catch (err: unknown) {
      console.error('Error fetching user products:', err);
      setUserProducts((prev) => ({ ...prev, [userId]: [] }));
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      alert(`Error loading products: ${errorMessage}`);
    }
  };

  const handleToggleUser = async (userId: string) => {
    if (expandedUserId === userId) {
      setExpandedUserId(null);
    } else {
      setExpandedUserId(userId);
      if (!userProducts[userId]) {
        await fetchUserProducts(userId);
      }
    }
  };

  const handleDeleteUser = async (userId: string, userEmail: string) => {
    if (!session) return;

    if (!confirm(`Are you sure you want to delete user ${userEmail}? This action cannot be undone.`)) {
      return;
    }

    try {
      const response = await fetch(`${API_URL}/admin/users/${userId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${session.token}`,
        },
      });

      const data = await response.json();

      console.log('Delete response:', { status: response.status, data });

      if (!response.ok) {
        const errorMsg = data.error?.message || data.message || JSON.stringify(data);
        console.error('Delete failed:', errorMsg);
        throw new Error(errorMsg);
      }

      // Remove user from list and close if expanded
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      if (expandedUserId === userId) {
        setExpandedUserId(null);
      }
      // Clean up user products from state
      setUserProducts((prev) => {
        const newState = { ...prev };
        delete newState[userId];
        return newState;
      });
      alert('User deleted successfully');
    } catch (err: unknown) {
      console.error('Delete user error:', err);
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      alert(`Error deleting user: ${errorMessage}`);
    }
  };

  const handleAddProduct = async (userId: string) => {
    if (!session || !selectedProductId) {
      alert('Please select a product first');
      return;
    }

    try {
      const response = await fetch(`${API_URL}/admin/users/${userId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          productId: selectedProductId,
          status: 'active',
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || 'Failed to add product');
      }

      // Refresh user products
      await fetchUserProducts(userId);
      setShowAddProduct(null);
      setSelectedProductId('');
      alert('Product added successfully!');
    } catch (err: unknown) {
      console.error('Error adding product:', err);
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      alert(`Error adding product: ${errorMessage}`);
    }
  };

  const handleRemoveProduct = async (userId: string, productId: string, productName: string) => {
    if (!session) return;

    if (!confirm(`Remove ${productName} from this user?`)) {
      return;
    }

    try {
      const response = await fetch(`${API_URL}/admin/users/${userId}/products/${productId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${session.token}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || 'Failed to remove product');
      }

      // Refresh user products
      await fetchUserProducts(userId);
      alert('Product removed successfully!');
    } catch (err: unknown) {
      console.error('Error removing product:', err);
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      alert(`Error removing product: ${errorMessage}`);
    }
  };

  if (isLoading) {
    return <div style={{ padding: '2rem', textAlign: 'center' }}>Loading...</div>;
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f9fafb', padding: '2rem' }}>
      <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
        {/* Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '2rem',
          }}
        >
          <div>
            <h1 style={{ fontSize: '1.875rem', fontWeight: 700, marginBottom: '0.5rem' }}>
              Admin Dashboard
            </h1>
            <p style={{ color: '#6b7280' }}>
              Welcome, {session?.admin?.firstName || 'Admin'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: '1rem' }}>
            <button
              onClick={() => navigate('/admin/users')}
              style={{
                padding: '0.5rem 1rem',
                backgroundColor: '#1e3a5f',
                color: 'white',
                border: 'none',
                borderRadius: '0.375rem',
                cursor: 'pointer',
                fontSize: '0.875rem',
                fontWeight: 600,
              }}
            >
              User Management
            </button>
            <button
              onClick={() => navigate('/admin/workshops')}
              style={{
                padding: '0.5rem 1rem',
                backgroundColor: '#8b5cf6',
                color: 'white',
                border: 'none',
                borderRadius: '0.375rem',
                cursor: 'pointer',
                fontSize: '0.875rem',
                fontWeight: 600,
              }}
            >
              Workshop Management
            </button>
            <button
              onClick={() => navigate('/admin/charities')}
              style={{
                padding: '0.5rem 1rem',
                backgroundColor: '#10b981',
                color: 'white',
                border: 'none',
                borderRadius: '0.375rem',
                cursor: 'pointer',
                fontSize: '0.875rem',
                fontWeight: 600,
              }}
            >
              Charity Management
            </button>
            <button
              onClick={() => navigate('/admin/security')}
              style={{
                padding: '0.5rem 1rem',
                backgroundColor: '#9b2c2c',
                color: 'white',
                border: 'none',
                borderRadius: '0.375rem',
                cursor: 'pointer',
                fontSize: '0.875rem',
                fontWeight: 600,
              }}
            >
              Security Dashboard
            </button>
            <button
              onClick={() => setShowPasswordChange(true)}
              style={{
                padding: '0.5rem 1rem',
                backgroundColor: '#6366f1',
                color: 'white',
                border: 'none',
                borderRadius: '0.375rem',
                cursor: 'pointer',
                fontSize: '0.875rem',
              }}
            >
              Change Password
            </button>
            <button
              onClick={handleLogout}
              style={{
                padding: '0.5rem 1rem',
                backgroundColor: '#dc2626',
                color: 'white',
                border: 'none',
                borderRadius: '0.375rem',
                cursor: 'pointer',
                fontSize: '0.875rem',
              }}
            >
              Logout
            </button>
          </div>
        </div>

        {/* All Email Signups - Unified Table */}
        <div
          style={{
            backgroundColor: 'white',
            borderRadius: '0.5rem',
            boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1)',
            overflow: 'hidden',
            marginBottom: '2rem',
          }}
        >
          <div style={{ padding: '1.5rem', borderBottom: '1px solid #e5e7eb', backgroundColor: '#f0fdf4' }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 600, color: '#4b006e' }}>
              📧 All Email Signups ({allSignups.length})
            </h2>
            <p style={{ fontSize: '0.875rem', color: '#6b7280', marginTop: '0.25rem' }}>
              Unified view of all email signups across CPG, Home, and Bookkeeping lists
            </p>

            {/* Tag Filter */}
            <div style={{ marginTop: '1rem' }}>
              <label style={{ fontSize: '0.875rem', fontWeight: 600, color: '#4b006e', marginRight: '0.5rem' }}>
                Filter by list:
              </label>
              <select
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                style={{
                  padding: '0.5rem 1rem',
                  borderRadius: '0.375rem',
                  border: '2px solid #d1d5db',
                  fontSize: '0.875rem',
                  backgroundColor: 'white',
                  cursor: 'pointer',
                }}
              >
                <option value="">All Lists</option>
                <option value="cpg">CPG (Product Costing Tool)</option>
                <option value="home">Home (Main Waitlist)</option>
                <option value="bookkeeping">Bookkeeping Suite</option>
              </select>
            </div>
          </div>

          {allSignups.length === 0 ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: '#6b7280' }}>
              No signups yet
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', fontSize: '0.875rem' }}>
                <thead style={{ backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                  <tr>
                    <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>Name</th>
                    <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>Email</th>
                    <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>List</th>
                    <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>Business</th>
                    <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>Signed Up</th>
                    <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '0.75rem', textAlign: 'center', fontWeight: 600 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {allSignups.map((signup) => (
                    <tr key={`${signup.tag}-${signup.id}`} style={{ borderBottom: '1px solid #e5e7eb' }}>
                      <td style={{ padding: '0.75rem' }}>
                        {signup.first_name} {signup.last_name || ''}
                      </td>
                      <td style={{ padding: '0.75rem' }}>{signup.email}</td>
                      <td style={{ padding: '0.75rem' }}>
                        <span
                          style={{
                            padding: '0.25rem 0.5rem',
                            borderRadius: '0.25rem',
                            fontSize: '0.75rem',
                            fontWeight: 600,
                            backgroundColor: signup.tag === 'cpg' ? '#dbeafe' : signup.tag === 'home' ? '#dcfce7' : '#fef3c7',
                            color: signup.tag === 'cpg' ? '#1e40af' : signup.tag === 'home' ? '#16a34a' : '#92400e',
                          }}
                        >
                          {signup.tag === 'cpg' ? 'CPG' : signup.tag === 'home' ? 'HOME' : 'BOOKKEEPING'}
                        </span>
                      </td>
                      <td style={{ padding: '0.75rem' }}>{signup.business_name || '-'}</td>
                      <td style={{ padding: '0.75rem' }}>
                        {new Date(signup.created_at).toLocaleDateString()}
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        <span
                          style={{
                            padding: '0.25rem 0.5rem',
                            borderRadius: '0.25rem',
                            fontSize: '0.75rem',
                            fontWeight: 600,
                            backgroundColor: signup.unsubscribed_at
                              ? '#fee2e2'
                              : signup.converted_to_user_id
                              ? '#dcfce7'
                              : '#fef3c7',
                            color: signup.unsubscribed_at
                              ? '#991b1b'
                              : signup.converted_to_user_id
                              ? '#16a34a'
                              : '#92400e',
                          }}
                        >
                          {signup.unsubscribed_at
                            ? 'Unsubscribed'
                            : signup.converted_to_user_id
                            ? 'Converted'
                            : 'Waiting'}
                        </span>
                      </td>
                      <td style={{ padding: '0.75rem', textAlign: 'center', position: 'relative' }}>
                        <button
                          onClick={() => setOpenActionMenu(openActionMenu === `${signup.tag}-${signup.id}` ? null : `${signup.tag}-${signup.id}`)}
                          style={{
                            padding: '0.25rem 0.75rem',
                            borderRadius: '0.375rem',
                            border: '1px solid #d1d5db',
                            backgroundColor: 'white',
                            cursor: 'pointer',
                            fontSize: '0.875rem',
                            fontWeight: 500,
                          }}
                        >
                          ⋮
                        </button>
                        {openActionMenu === `${signup.tag}-${signup.id}` && (
                          <div
                            style={{
                              position: 'absolute',
                              right: '0.5rem',
                              top: '100%',
                              marginTop: '0.25rem',
                              backgroundColor: 'white',
                              border: '1px solid #e5e7eb',
                              borderRadius: '0.5rem',
                              boxShadow: '0 4px 6px rgba(0, 0, 0, 0.1)',
                              zIndex: 10,
                              minWidth: '150px',
                            }}
                          >
                            <button
                              onClick={() => handleUnsubscribeSignup(signup)}
                              style={{
                                display: 'block',
                                width: '100%',
                                padding: '0.75rem 1rem',
                                textAlign: 'left',
                                border: 'none',
                                backgroundColor: 'transparent',
                                cursor: 'pointer',
                                fontSize: '0.875rem',
                                borderBottom: '1px solid #e5e7eb',
                              }}
                              onMouseOver={(e) => e.currentTarget.style.backgroundColor = '#f9fafb'}
                              onMouseOut={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                            >
                              {signup.unsubscribed_at ? '↻ Resubscribe' : '✕ Unsubscribe'}
                            </button>
                            <button
                              onClick={() => setEditingSignup(signup)}
                              style={{
                                display: 'block',
                                width: '100%',
                                padding: '0.75rem 1rem',
                                textAlign: 'left',
                                border: 'none',
                                backgroundColor: 'transparent',
                                cursor: 'pointer',
                                fontSize: '0.875rem',
                                borderBottom: '1px solid #e5e7eb',
                              }}
                              onMouseOver={(e) => e.currentTarget.style.backgroundColor = '#f9fafb'}
                              onMouseOut={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                            >
                              ✎ Edit Details
                            </button>
                            <button
                              onClick={() => handleDeleteSignup(signup)}
                              style={{
                                display: 'block',
                                width: '100%',
                                padding: '0.75rem 1rem',
                                textAlign: 'left',
                                border: 'none',
                                backgroundColor: 'transparent',
                                cursor: 'pointer',
                                fontSize: '0.875rem',
                                color: '#dc2626',
                              }}
                              onMouseOver={(e) => e.currentTarget.style.backgroundColor = '#fee2e2'}
                              onMouseOut={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                            >
                              🗑 Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Edit Signup Modal */}
        {editingSignup && (
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(0, 0, 0, 0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 50,
            }}
            onClick={() => setEditingSignup(null)}
          >
            <div
              style={{
                backgroundColor: 'white',
                borderRadius: '0.5rem',
                padding: '2rem',
                maxWidth: '500px',
                width: '90%',
                boxShadow: '0 20px 25px rgba(0, 0, 0, 0.15)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <h3 style={{ fontSize: '1.25rem', fontWeight: 600, color: '#4b006e', marginBottom: '1rem' }}>
                Edit Signup Details
              </h3>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, marginBottom: '0.5rem' }}>
                  Email
                </label>
                <input
                  type="email"
                  value={editingSignup.email}
                  readOnly
                  style={{
                    width: '100%',
                    padding: '0.5rem',
                    border: '1px solid #d1d5db',
                    borderRadius: '0.375rem',
                    backgroundColor: '#f9fafb',
                    cursor: 'not-allowed',
                  }}
                />
              </div>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, marginBottom: '0.5rem' }}>
                  First Name
                </label>
                <input
                  type="text"
                  value={editingSignup.first_name}
                  onChange={(e) => setEditingSignup({ ...editingSignup, first_name: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '0.5rem',
                    border: '1px solid #d1d5db',
                    borderRadius: '0.375rem',
                  }}
                />
              </div>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, marginBottom: '0.5rem' }}>
                  Last Name
                </label>
                <input
                  type="text"
                  value={editingSignup.last_name || ''}
                  onChange={(e) => setEditingSignup({ ...editingSignup, last_name: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '0.5rem',
                    border: '1px solid #d1d5db',
                    borderRadius: '0.375rem',
                  }}
                />
              </div>
              {editingSignup.tag === 'cpg' && (
                <div style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, marginBottom: '0.5rem' }}>
                    Business Name
                  </label>
                  <input
                    type="text"
                    value={editingSignup.business_name || ''}
                    onChange={(e) => setEditingSignup({ ...editingSignup, business_name: e.target.value })}
                    style={{
                      width: '100%',
                      padding: '0.5rem',
                      border: '1px solid #d1d5db',
                      borderRadius: '0.375rem',
                    }}
                  />
                </div>
              )}
              <div style={{ display: 'flex', gap: '1rem', marginTop: '1.5rem' }}>
                <button
                  onClick={() => setEditingSignup(null)}
                  style={{
                    flex: 1,
                    padding: '0.75rem',
                    borderRadius: '0.375rem',
                    border: '1px solid #d1d5db',
                    backgroundColor: 'white',
                    cursor: 'pointer',
                    fontWeight: 500,
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={async () => {
                    if (!session) return;
                    try {
                      const response = await fetch(`${API_URL}/admin/signups/${editingSignup.tag}/${editingSignup.id}`, {
                        method: 'PATCH',
                        headers: {
                          'Content-Type': 'application/json',
                          'Authorization': `Bearer ${session.token}`,
                        },
                        body: JSON.stringify({
                          firstName: editingSignup.first_name,
                          lastName: editingSignup.last_name,
                          businessName: editingSignup.business_name,
                        }),
                      });

                      const data = await response.json();

                      if (!response.ok) {
                        throw new Error(data.error?.message || 'Failed to update signup');
                      }

                      // Refresh data
                      const tagParam = tagFilter ? `?tag=${tagFilter}` : '';
                      const allSignupsResponse = await fetch(`${API_URL}/admin/all-signups${tagParam}`, {
                        headers: {
                          'Authorization': `Bearer ${session.token}`,
                        },
                      });
                      const allSignupsData = await allSignupsResponse.json();
                      if (allSignupsResponse.ok) {
                        setAllSignups(allSignupsData.data.signups || []);
                      }

                      setEditingSignup(null);
                    } catch (err: unknown) {
                      const errorMessage = err instanceof Error ? err.message : 'An error occurred';
                      alert(`Error: ${errorMessage}`);
                    }
                  }}
                  style={{
                    flex: 1,
                    padding: '0.75rem',
                    borderRadius: '0.375rem',
                    border: 'none',
                    backgroundColor: '#4b006e',
                    color: 'white',
                    cursor: 'pointer',
                    fontWeight: 500,
                  }}
                >
                  Save Changes
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Users Table */}
        <div
          style={{
            backgroundColor: 'white',
            borderRadius: '0.5rem',
            boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1)',
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '1.5rem', borderBottom: '1px solid #e5e7eb' }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 600 }}>Users ({users.length})</h2>
          </div>

          {error && (
            <div
              style={{
                padding: '1rem',
                backgroundColor: '#fee2e2',
                color: '#dc2626',
                fontSize: '0.875rem',
              }}
            >
              {error}
            </div>
          )}

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', fontSize: '0.875rem' }}>
              <thead style={{ backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                <tr>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600, width: '40px' }}></th>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>Name</th>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>Email</th>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>
                    User ID
                  </th>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>
                    Company
                  </th>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>
                    Support Key
                  </th>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>
                    Status
                  </th>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>
                    Last Login
                  </th>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>
                    Created
                  </th>
                  <th style={{ padding: '0.75rem', textAlign: 'left', fontWeight: 600 }}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <>
                    <tr key={user.id} style={{ borderBottom: '1px solid #e5e7eb' }}>
                      <td style={{ padding: '0.75rem' }}>
                        <button
                          onClick={() => handleToggleUser(user.id)}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            fontSize: '1rem',
                            padding: '0.25rem',
                          }}
                        >
                          {expandedUserId === user.id ? '▼' : '▶'}
                        </button>
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        {user.firstName} {user.lastName}
                      </td>
                      <td style={{ padding: '0.75rem' }}>{user.email}</td>
                      <td
                        style={{
                          padding: '0.75rem',
                          fontFamily: 'monospace',
                          fontSize: '0.7rem',
                          maxWidth: '120px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          cursor: 'pointer',
                        }}
                        title={user.id}
                        onClick={() => {
                          navigator.clipboard.writeText(user.id);
                          alert('User ID copied to clipboard!');
                        }}
                      >
                        {user.id.substring(0, 8)}...
                      </td>
                      <td style={{ padding: '0.75rem' }}>{user.companyName || '-'}</td>
                      <td style={{ padding: '0.75rem', fontFamily: 'monospace', fontSize: '0.75rem' }}>
                        {user.supportKey}
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        {user.subscriptionStatus ? (
                          <span
                            style={{
                              padding: '0.25rem 0.5rem',
                              borderRadius: '0.25rem',
                              fontSize: '0.75rem',
                              fontWeight: 600,
                              backgroundColor:
                                user.subscriptionStatus === 'trialing' ? '#fef3c7' :
                                user.subscriptionStatus === 'active' ? '#dcfce7' :
                                user.subscriptionStatus === 'past_due' ? '#fee2e2' :
                                user.subscriptionStatus === 'paused' ? '#fef3c7' :
                                user.subscriptionStatus === 'cancelled' || user.subscriptionStatus === 'canceled' ? '#f3f4f6' :
                                user.subscriptionStatus === 'expired' ? '#fee2e2' :
                                user.subscriptionStatus === 'payment_failed' ? '#fee2e2' :
                                user.subscriptionStatus === 'incomplete' ? '#fef3c7' :
                                user.subscriptionStatus === 'incomplete_expired' ? '#fee2e2' :
                                user.subscriptionStatus === 'unpaid' ? '#fee2e2' :
                                '#f3f4f6',
                              color:
                                user.subscriptionStatus === 'trialing' ? '#f59e0b' :
                                user.subscriptionStatus === 'active' ? '#16a34a' :
                                user.subscriptionStatus === 'past_due' ? '#dc2626' :
                                user.subscriptionStatus === 'paused' ? '#f59e0b' :
                                user.subscriptionStatus === 'cancelled' || user.subscriptionStatus === 'canceled' ? '#6b7280' :
                                user.subscriptionStatus === 'expired' ? '#dc2626' :
                                user.subscriptionStatus === 'payment_failed' ? '#dc2626' :
                                user.subscriptionStatus === 'incomplete' ? '#f59e0b' :
                                user.subscriptionStatus === 'incomplete_expired' ? '#dc2626' :
                                user.subscriptionStatus === 'unpaid' ? '#dc2626' :
                                '#6b7280',
                            }}
                          >
                            {user.subscriptionStatus === 'trialing' ? '🎁 TRIAL' :
                             user.subscriptionStatus === 'paused' ? '⏸️ PAUSED' :
                             user.subscriptionStatus === 'past_due' ? '⚠️ PAST DUE' :
                             user.subscriptionStatus === 'canceled' || user.subscriptionStatus === 'cancelled' ? 'CANCELLED' :
                             user.subscriptionStatus === 'payment_failed' ? '❌ PAYMENT FAILED' :
                             user.subscriptionStatus.toUpperCase().replace('_', ' ')}
                          </span>
                        ) : (
                          <span style={{ fontSize: '0.75rem', color: '#9ca3af' }}>
                            No Products
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '0.75rem', fontSize: '0.75rem', color: '#6b7280' }}>
                        {user.lastLoginAt
                          ? new Date(user.lastLoginAt).toLocaleDateString()
                          : 'Never'}
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        {new Date(user.createdAt).toLocaleDateString()}
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        <button
                          onClick={() => handleDeleteUser(user.id, user.email)}
                          style={{
                            padding: '0.375rem 0.75rem',
                            backgroundColor: '#dc2626',
                            color: 'white',
                            border: 'none',
                            borderRadius: '0.375rem',
                            cursor: 'pointer',
                            fontSize: '0.75rem',
                          }}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                    {expandedUserId === user.id && (
                      <tr key={`${user.id}-products`} style={{ backgroundColor: '#f9fafb' }}>
                        <td colSpan={10} style={{ padding: '1rem' }}>
                          <div style={{ marginLeft: '2rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <h4 style={{ fontWeight: 600, fontSize: '0.875rem' }}>Products</h4>
                              <button
                                onClick={() => setShowAddProduct(user.id)}
                                style={{
                                  padding: '0.375rem 0.75rem',
                                  backgroundColor: '#3b82f6',
                                  color: 'white',
                                  border: 'none',
                                  borderRadius: '0.375rem',
                                  cursor: 'pointer',
                                  fontSize: '0.75rem',
                                }}
                              >
                                + Add Product
                              </button>
                            </div>

                            {showAddProduct === user.id && (
                              <div style={{ marginBottom: '1rem', padding: '0.75rem', backgroundColor: 'white', borderRadius: '0.375rem', border: '1px solid #e5e7eb' }}>
                                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                  <select
                                    value={selectedProductId}
                                    onChange={(e) => setSelectedProductId(e.target.value)}
                                    style={{
                                      flex: 1,
                                      padding: '0.5rem',
                                      border: '1px solid #d1d5db',
                                      borderRadius: '0.375rem',
                                      fontSize: '0.875rem',
                                    }}
                                  >
                                    <option value="">Select a product...</option>
                                    {allProducts && allProducts.length > 0 ? (
                                      allProducts
                                        .filter(p => !userProducts[user.id]?.find(up => up.productId === p.id))
                                        .map((product) => (
                                          <option key={product.id} value={product.id}>
                                            {product.name}
                                          </option>
                                        ))
                                    ) : (
                                      <option value="" disabled>No products available</option>
                                    )}
                                  </select>
                                  <button
                                    onClick={() => handleAddProduct(user.id)}
                                    disabled={!selectedProductId}
                                    style={{
                                      padding: '0.5rem 1rem',
                                      backgroundColor: selectedProductId ? '#16a34a' : '#e5e7eb',
                                      color: selectedProductId ? 'white' : '#6b7280',
                                      border: 'none',
                                      borderRadius: '0.375rem',
                                      cursor: selectedProductId ? 'pointer' : 'not-allowed',
                                      fontSize: '0.75rem',
                                    }}
                                  >
                                    Add
                                  </button>
                                  <button
                                    onClick={() => { setShowAddProduct(null); setSelectedProductId(''); }}
                                    style={{
                                      padding: '0.5rem 1rem',
                                      backgroundColor: '#e5e7eb',
                                      color: '#374151',
                                      border: 'none',
                                      borderRadius: '0.375rem',
                                      cursor: 'pointer',
                                      fontSize: '0.75rem',
                                    }}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}

                            {(() => {
                              const products = userProducts[user.id];
                              return products && products.length > 0 ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                {products.map((product) => (
                                  <div
                                    key={product.id}
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'flex-start',
                                      padding: '0.75rem',
                                      backgroundColor: 'white',
                                      borderRadius: '0.375rem',
                                      border: '1px solid #e5e7eb',
                                    }}
                                  >
                                    <div style={{ flex: 1 }}>
                                      <div style={{ fontWeight: 600, fontSize: '0.875rem', marginBottom: '0.25rem' }}>
                                        {product.name}
                                      </div>
                                      <div style={{ fontSize: '0.75rem', color: '#6b7280', marginBottom: '0.25rem' }}>
                                        Status: <span
                                          style={{
                                            fontWeight: 600,
                                            color:
                                              product.status === 'trialing' ? '#f59e0b' :
                                              product.status === 'active' ? '#16a34a' :
                                              product.status === 'past_due' ? '#dc2626' :
                                              product.status === 'paused' ? '#f59e0b' :
                                              product.status === 'cancelled' || product.status === 'canceled' ? '#6b7280' :
                                              product.status === 'expired' ? '#dc2626' :
                                              product.status === 'payment_failed' ? '#dc2626' :
                                              product.status === 'incomplete' ? '#f59e0b' :
                                              product.status === 'incomplete_expired' ? '#dc2626' :
                                              product.status === 'unpaid' ? '#dc2626' :
                                              '#6b7280',
                                          }}
                                        >
                                          {product.status === 'trialing' ? '🎁 TRIAL' :
                                           product.status === 'paused' ? '⏸️ PAUSED' :
                                           product.status === 'past_due' ? '⚠️ PAST DUE' :
                                           product.status === 'canceled' || product.status === 'cancelled' ? 'CANCELLED' :
                                           product.status === 'payment_failed' ? '❌ PAYMENT FAILED' :
                                           product.status.toUpperCase().replace('_', ' ')}
                                        </span>
                                        {(product.status === 'trialing' || product.status === 'paused') && product.currentPeriodEnd && (
                                          <span style={{ color: '#f59e0b', fontWeight: 600 }}>
                                            {' '}(ends {new Date(product.currentPeriodEnd).toLocaleDateString()})
                                          </span>
                                        )}
                                        {' • '}
                                        Activated: {new Date(product.activatedAt).toLocaleDateString()}
                                      </div>
                                      {product.stripeSubscriptionId && (
                                        <div style={{ fontSize: '0.7rem', color: '#6b7280', fontFamily: 'monospace', marginTop: '0.5rem' }}>
                                          <div
                                            style={{ cursor: 'pointer', marginBottom: '0.25rem' }}
                                            title="Click to copy Subscription ID"
                                            onClick={() => {
                                              navigator.clipboard.writeText(product.stripeSubscriptionId!);
                                              alert('Subscription ID copied!');
                                            }}
                                          >
                                            📋 Sub: {product.stripeSubscriptionId}
                                          </div>
                                          {product.stripeCustomerId && (
                                            <div
                                              style={{ cursor: 'pointer' }}
                                              title="Click to copy Customer ID"
                                              onClick={() => {
                                                navigator.clipboard.writeText(product.stripeCustomerId!);
                                                alert('Customer ID copied!');
                                              }}
                                            >
                                              📋 Cust: {product.stripeCustomerId}
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                    <button
                                      onClick={() => handleRemoveProduct(user.id, product.productId, product.name)}
                                      style={{
                                        padding: '0.375rem 0.75rem',
                                        backgroundColor: '#dc2626',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '0.375rem',
                                        cursor: 'pointer',
                                        fontSize: '0.75rem',
                                        marginLeft: '1rem',
                                      }}
                                    >
                                      Remove
                                    </button>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div style={{ padding: '1rem', textAlign: 'center', color: '#6b7280', fontSize: '0.875rem' }}>
                                No products assigned
                              </div>
                            );
                            })()}
                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Password Change Modal */}
        {showPasswordChange && (
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(0, 0, 0, 0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 50,
            }}
            onClick={() => setShowPasswordChange(false)}
          >
            <div
              style={{
                backgroundColor: 'white',
                padding: '2rem',
                borderRadius: '0.5rem',
                maxWidth: '400px',
                width: '100%',
                margin: '1rem',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <h3 style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: '1.5rem' }}>
                Change Password
              </h3>

              {passwordError && (
                <div
                  style={{
                    padding: '0.75rem',
                    marginBottom: '1rem',
                    backgroundColor: '#fee2e2',
                    color: '#dc2626',
                    borderRadius: '0.375rem',
                    fontSize: '0.875rem',
                  }}
                >
                  {passwordError}
                </div>
              )}

              {passwordSuccess && (
                <div
                  style={{
                    padding: '0.75rem',
                    marginBottom: '1rem',
                    backgroundColor: '#dcfce7',
                    color: '#16a34a',
                    borderRadius: '0.375rem',
                    fontSize: '0.875rem',
                  }}
                >
                  Password changed successfully!
                </div>
              )}

              <form onSubmit={handlePasswordChange}>
                <div style={{ marginBottom: '1rem' }}>
                  <label
                    style={{
                      display: 'block',
                      marginBottom: '0.5rem',
                      fontSize: '0.875rem',
                      fontWeight: 500,
                    }}
                  >
                    Current Password
                  </label>
                  <input
                    type="password"
                    value={passwordForm.currentPassword}
                    onChange={(e) =>
                      setPasswordForm({ ...passwordForm, currentPassword: e.target.value })
                    }
                    required
                    style={{
                      width: '100%',
                      padding: '0.5rem 0.75rem',
                      border: '1px solid #d1d5db',
                      borderRadius: '0.375rem',
                      fontSize: '0.875rem',
                    }}
                  />
                </div>

                <div style={{ marginBottom: '1rem' }}>
                  <label
                    style={{
                      display: 'block',
                      marginBottom: '0.5rem',
                      fontSize: '0.875rem',
                      fontWeight: 500,
                    }}
                  >
                    New Password
                  </label>
                  <input
                    type="password"
                    value={passwordForm.newPassword}
                    onChange={(e) =>
                      setPasswordForm({ ...passwordForm, newPassword: e.target.value })
                    }
                    required
                    style={{
                      width: '100%',
                      padding: '0.5rem 0.75rem',
                      border: '1px solid #d1d5db',
                      borderRadius: '0.375rem',
                      fontSize: '0.875rem',
                    }}
                  />
                  <p style={{ marginTop: '0.25rem', fontSize: '0.75rem', color: '#6b7280' }}>
                    8+ chars, uppercase, lowercase, number, special character
                  </p>
                </div>

                <div style={{ marginBottom: '1.5rem' }}>
                  <label
                    style={{
                      display: 'block',
                      marginBottom: '0.5rem',
                      fontSize: '0.875rem',
                      fontWeight: 500,
                    }}
                  >
                    Confirm New Password
                  </label>
                  <input
                    type="password"
                    value={passwordForm.confirmPassword}
                    onChange={(e) =>
                      setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })
                    }
                    required
                    style={{
                      width: '100%',
                      padding: '0.5rem 0.75rem',
                      border: '1px solid #d1d5db',
                      borderRadius: '0.375rem',
                      fontSize: '0.875rem',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', gap: '1rem' }}>
                  <button
                    type="button"
                    onClick={() => setShowPasswordChange(false)}
                    style={{
                      flex: 1,
                      padding: '0.75rem',
                      backgroundColor: '#e5e7eb',
                      color: '#374151',
                      border: 'none',
                      borderRadius: '0.375rem',
                      cursor: 'pointer',
                      fontSize: '0.875rem',
                      fontWeight: 600,
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    style={{
                      flex: 1,
                      padding: '0.75rem',
                      backgroundColor: '#6366f1',
                      color: 'white',
                      border: 'none',
                      borderRadius: '0.375rem',
                      cursor: 'pointer',
                      fontSize: '0.875rem',
                      fontWeight: 600,
                    }}
                  >
                    Change Password
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
