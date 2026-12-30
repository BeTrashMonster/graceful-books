/**
 * WhatISell Component
 *
 * Unified catalog view for products and services.
 * Displays items with filter toggle and grouped view.
 *
 * Features:
 * - Filter toggle: All | Products | Services
 * - Grouped list when "All" is selected
 * - Search functionality
 * - Create/edit via modal
 * - Celebration milestones
 * - WCAG 2.1 AA accessible
 */

import { type FC, useState, useMemo, useEffect } from 'react'
import { useProducts } from '../../hooks/useProducts'
import { CatalogForm, type CatalogFormData } from './CatalogForm'
import { Modal } from '../modals/Modal'
import { Button } from '../core/Button'
import type { Product } from '../../types/database.types'
import { ProductType } from '../../types/database.types'

/**
 * Map CatalogFormData to Product format for database operations
 */
function mapFormToProduct(
  data: CatalogFormData,
  companyId: string
): Omit<Product, 'id' | 'created_at' | 'updated_at' | 'deleted_at'> {
  return {
    company_id: companyId,
    type: data.type === 'product' ? ProductType.PRODUCT : ProductType.SERVICE,
    name: data.name,
    sku: data.sku || null,
    description: data.description || null,
    unit_price: data.price.toString(),
    cost: data.cost?.toString() || null,
    income_account_id: data.incomeAccountId || null,
    expense_account_id: data.expenseAccountId || null,
    taxable: data.taxable,
    active: data.isActive,
    version_vector: {},
  }
}

/**
 * Map CatalogFormData to partial Product for update operations
 */
function mapFormToProductUpdate(
  data: CatalogFormData
): Partial<Omit<Product, 'id' | 'company_id' | 'created_at' | 'updated_at' | 'deleted_at' | 'version_vector'>> {
  return {
    type: data.type === 'product' ? ProductType.PRODUCT : ProductType.SERVICE,
    name: data.name,
    sku: data.sku || null,
    description: data.description || null,
    unit_price: data.price.toString(),
    cost: data.cost?.toString() || null,
    income_account_id: data.incomeAccountId || null,
    expense_account_id: data.expenseAccountId || null,
    taxable: data.taxable,
    active: data.isActive,
  }
}
import styles from './WhatISell.module.css'

type CatalogFilter = 'all' | 'product' | 'service'
type ViewMode = 'cards' | 'table'
type SortColumn = 'name' | 'sku' | 'type' | 'margin' | 'cost' | 'price'
type SortDirection = 'asc' | 'desc'
type SectionOrder = 'products-first' | 'services-first'

export interface WhatISellProps {
  /**
   * Current company ID
   */
  companyId: string
}

type ModalState =
  | { type: 'closed' }
  | { type: 'create'; defaultType?: 'product' | 'service' }
  | { type: 'edit'; item: Product }
  | { type: 'delete'; item: Product }

/**
 * Format price for display (prices stored as strings in database)
 */
function formatPrice(price: string | number): string {
  const numericPrice = typeof price === 'string' ? parseFloat(price) : price
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(numericPrice)
}

/**
 * Calculate gross margin
 */
function getMargin(price: string | number, cost: string | null | undefined): string | null {
  const numericPrice = typeof price === 'string' ? parseFloat(price) : price
  const numericCost = cost ? (typeof cost === 'string' ? parseFloat(cost) : cost) : undefined
  if (!numericCost || numericCost === 0 || numericPrice === 0) return null
  const margin = ((numericPrice - numericCost) / numericPrice) * 100
  return `${margin.toFixed(0)}%`
}

/**
 * WhatISell Component
 */
// localStorage keys for persisting user preferences
const STORAGE_KEY_FILTER = 'whatISell.filter'
const STORAGE_KEY_VIEW = 'whatISell.viewMode'
const STORAGE_KEY_SORT_COLUMN = 'whatISell.sortColumn'
const STORAGE_KEY_SORT_DIR = 'whatISell.sortDirection'
const STORAGE_KEY_SECTION_ORDER = 'whatISell.sectionOrder'

const VALID_SORT_COLUMNS: SortColumn[] = ['name', 'sku', 'type', 'margin', 'cost', 'price']
const VALID_SORT_DIRS: SortDirection[] = ['asc', 'desc']
const VALID_SECTION_ORDERS: SectionOrder[] = ['products-first', 'services-first']

/**
 * Load saved preference from localStorage
 */
function loadPreference<T>(key: string, defaultValue: T, validValues: T[]): T {
  try {
    const saved = localStorage.getItem(key)
    if (saved && validValues.includes(saved as T)) {
      return saved as T
    }
  } catch {
    // localStorage not available
  }
  return defaultValue
}

/**
 * Save preference to localStorage
 */
function savePreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // localStorage not available
  }
}

export const WhatISell: FC<WhatISellProps> = ({ companyId }) => {
  const { all, products, services, isLoading, create, update, remove } = useProducts({
    companyId,
    isActive: true,
  })

  // Load persisted preferences
  const [filter, setFilterState] = useState<CatalogFilter>(() =>
    loadPreference(STORAGE_KEY_FILTER, 'all', ['all', 'product', 'service'])
  )
  const [viewMode, setViewModeState] = useState<ViewMode>(() =>
    loadPreference(STORAGE_KEY_VIEW, 'cards', ['cards', 'table'])
  )
  const [sortColumn, setSortColumnState] = useState<SortColumn>(() =>
    loadPreference(STORAGE_KEY_SORT_COLUMN, 'name', VALID_SORT_COLUMNS)
  )
  const [sortDirection, setSortDirectionState] = useState<SortDirection>(() =>
    loadPreference(STORAGE_KEY_SORT_DIR, 'asc', VALID_SORT_DIRS)
  )
  const [sectionOrder, setSectionOrderState] = useState<SectionOrder>(() =>
    loadPreference(STORAGE_KEY_SECTION_ORDER, 'products-first', VALID_SECTION_ORDERS)
  )
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [modalState, setModalState] = useState<ModalState>({ type: 'closed' })
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Get the selected item
  const selectedItem = useMemo(() => {
    if (!selectedItemId) return null
    return all.find(item => item.id === selectedItemId) || null
  }, [selectedItemId, all])

  // Wrapped setters that persist to localStorage
  const setFilter = (value: CatalogFilter) => {
    setFilterState(value)
    savePreference(STORAGE_KEY_FILTER, value)
  }

  const setViewMode = (value: ViewMode) => {
    setViewModeState(value)
    savePreference(STORAGE_KEY_VIEW, value)
  }

  // Toggle section order (products first vs services first)
  const toggleSectionOrder = () => {
    const newOrder = sectionOrder === 'products-first' ? 'services-first' : 'products-first'
    setSectionOrderState(newOrder)
    savePreference(STORAGE_KEY_SECTION_ORDER, newOrder)
  }

  // Handle sort column click - toggle direction if same column, otherwise set new column with asc
  const handleSort = (column: SortColumn) => {
    if (column === sortColumn) {
      const newDir = sortDirection === 'asc' ? 'desc' : 'asc'
      setSortDirectionState(newDir)
      savePreference(STORAGE_KEY_SORT_DIR, newDir)
    } else {
      setSortColumnState(column)
      setSortDirectionState('asc')
      savePreference(STORAGE_KEY_SORT_COLUMN, column)
      savePreference(STORAGE_KEY_SORT_DIR, 'asc')
    }
  }

  // Calculate margin value for sorting (returns number or null)
  const getMarginValue = (price: string | number, cost: string | null | undefined): number | null => {
    const numericPrice = typeof price === 'string' ? parseFloat(price) : price
    const numericCost = cost ? (typeof cost === 'string' ? parseFloat(cost) : cost) : undefined
    if (!numericCost || numericCost === 0 || numericPrice === 0) return null
    return ((numericPrice - numericCost) / numericPrice) * 100
  }

  // Sort items based on current sort state
  const sortItems = (items: Product[]): Product[] => {
    return [...items].sort((a, b) => {
      let comparison = 0

      switch (sortColumn) {
        case 'name':
          comparison = a.name.localeCompare(b.name)
          break
        case 'sku':
          comparison = (a.sku || '').localeCompare(b.sku || '')
          break
        case 'type':
          comparison = a.type.localeCompare(b.type)
          break
        case 'price':
          comparison = parseFloat(a.unit_price) - parseFloat(b.unit_price)
          break
        case 'cost': {
          const aCost = a.cost ? parseFloat(a.cost) : -Infinity
          const bCost = b.cost ? parseFloat(b.cost) : -Infinity
          comparison = aCost - bCost
          break
        }
        case 'margin': {
          const aMargin = getMarginValue(a.unit_price, a.cost) ?? -Infinity
          const bMargin = getMarginValue(b.unit_price, b.cost) ?? -Infinity
          comparison = aMargin - bMargin
          break
        }
      }

      return sortDirection === 'asc' ? comparison : -comparison
    })
  }

  // Filter and search items
  const filteredItems = useMemo(() => {
    let items = all

    // Apply type filter
    if (filter === 'product') {
      items = products
    } else if (filter === 'service') {
      items = services
    }

    // Apply search
    if (searchQuery.trim()) {
      const term = searchQuery.toLowerCase()
      items = items.filter(
        (item) =>
          item.name.toLowerCase().includes(term) ||
          item.sku?.toLowerCase().includes(term) ||
          item.description?.toLowerCase().includes(term)
      )
    }

    return items
  }, [all, products, services, filter, searchQuery])

  // Auto-select first item when list loads or when selected item is no longer in filtered list
  useEffect(() => {
    if (viewMode !== 'table') return

    // Check if currently selected item is in the filtered list
    const selectedInFiltered = selectedItemId && filteredItems.some(item => item.id === selectedItemId)

    // If no selection or selection not in filtered list, select first item
    if (!selectedInFiltered && filteredItems.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Data initialization: auto-select first item when filtered list changes
      setSelectedItemId(filteredItems[0]!.id)
    }
  }, [filteredItems, selectedItemId, viewMode])

  // Group items for "All" view
  const groupedItems = useMemo(() => {
    if (filter !== 'all') return null

    return {
      products: filteredItems.filter((item) => item.type === 'PRODUCT'),
      services: filteredItems.filter((item) => item.type === 'SERVICE'),
    }
  }, [filteredItems, filter])

  // Handlers
  const handleCreate = (defaultType?: 'product' | 'service') => {
    setModalState({ type: 'create', defaultType })
  }

  const handleEdit = (item: Product) => {
    setModalState({ type: 'edit', item })
  }

  const handleCloseModal = () => {
    setModalState({ type: 'closed' })
    setIsSubmitting(false)
  }

  const handleFormSubmit = async (data: CatalogFormData) => {
    setIsSubmitting(true)

    try {
      if (modalState.type === 'create') {
        const productData = mapFormToProduct(data, companyId)
        const result = await create(productData)

        if (result.success) {
          handleCloseModal()
        } else {
          alert(`We couldn't add that item. ${result.error!.message}`)
        }
      } else if (modalState.type === 'edit') {
        const updateData = mapFormToProductUpdate(data)
        const result = await update(modalState.item.id, updateData)

        if (result.success) {
          handleCloseModal()
        } else {
          alert(`We couldn't save those changes. ${result.error!.message}`)
        }
      }
    } catch (error) {
      console.error('Error submitting form:', error)
      alert('Something unexpected happened. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (modalState.type !== 'delete') return

    setIsSubmitting(true)

    try {
      const result = await remove(modalState.item.id)

      if (result.success) {
        handleCloseModal()
      } else {
        alert(`We couldn't remove that item. ${result.error!.message}`)
      }
    } catch (error) {
      console.error('Error deleting item:', error)
      alert('Something unexpected happened. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  // Render item card
  const renderItemCard = (item: Product) => (
    <div
      key={item.id}
      className={`${styles.itemCard} ${item.type === 'PRODUCT' ? styles.itemCardProduct : styles.itemCardService}`}
      onClick={() => handleEdit(item)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          handleEdit(item)
        }
      }}
    >
      <div className={styles.itemMain}>
        <div className={styles.itemHeader}>
          <span className={styles.itemName}>{item.name}</span>
          {item.sku && <span className={styles.itemSku}>{item.sku}</span>}
        </div>
        {item.description && (
          <p className={styles.itemDescription}>{item.description}</p>
        )}
      </div>
      <div className={styles.itemMeta}>
        <span className={styles.itemPrice}>{formatPrice(item.unit_price)}</span>
        {item.cost !== null && (
          <span className={styles.itemMargin}>
            {getMargin(item.unit_price, item.cost)} margin
          </span>
        )}
        <div className={styles.itemTags}>
          {item.taxable && <span className={styles.tagTaxable}>Taxable</span>}
        </div>
      </div>
    </div>
  )

  // Note: Table render functions and sort indicators removed - using master-detail layout instead
  // See renderItemList() and renderDetailPanel() for current implementation

  // Render item list for master-detail view (left panel)
  const renderItemList = () => {
    const sortedItems = sortItems(filteredItems)
    return (
      <div className={styles.itemList}>
        <div className={styles.itemListHeader}>
          <h3 className={styles.itemListTitle}>
            {filter === 'all' ? 'All Items' : filter === 'product' ? 'Products' : 'Services'} ({sortedItems.length})
          </h3>
          <div className={styles.listSortControls}>
            <select
              value={sortColumn}
              onChange={(e) => handleSort(e.target.value as SortColumn)}
              className={styles.sortSelect}
              aria-label="Sort by"
            >
              <option value="name">Name</option>
              <option value="price">Price</option>
              <option value="type">Type</option>
              <option value="sku">SKU</option>
              <option value="margin">Margin</option>
              <option value="cost">Cost</option>
            </select>
            <button
              onClick={() => {
                const newDir = sortDirection === 'asc' ? 'desc' : 'asc'
                setSortDirectionState(newDir)
                savePreference(STORAGE_KEY_SORT_DIR, newDir)
              }}
              className={styles.sortDirectionButton}
              aria-label={`Sort ${sortDirection === 'asc' ? 'descending' : 'ascending'}`}
            >
              {sortDirection === 'asc' ? '↑' : '↓'}
            </button>
          </div>
        </div>
        <div className={styles.itemListContent}>
          {sortedItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setSelectedItemId(item.id)}
              className={`${styles.listItem} ${selectedItemId === item.id ? styles.listItemSelected : ''}`}
            >
              <div className={styles.listItemInfo}>
                <span className={styles.listItemName}>{item.name}</span>
                <div className={styles.listItemMeta}>
                  <span className={`${styles.typeTag} ${item.type === 'PRODUCT' ? styles.typeTagProduct : styles.typeTagService}`}>
                    {item.type === 'PRODUCT' ? 'Product' : 'Service'}
                  </span>
                  {item.sku && <span>{item.sku}</span>}
                </div>
              </div>
              <span className={styles.listItemPrice}>{formatPrice(item.unit_price)}</span>
            </button>
          ))}
          {sortedItems.length === 0 && (
            <div className={styles.emptyState}>
              <p>No items found</p>
            </div>
          )}
        </div>
      </div>
    )
  }

  // Render detail panel for selected item (right panel)
  const renderDetailPanel = () => {
    if (!selectedItem) {
      return (
        <div className={styles.detailPanel}>
          <div className={styles.detailPanelEmpty}>
            <h3>Select an item</h3>
            <p>Choose a product or service from the list to view details</p>
          </div>
        </div>
      )
    }

    const margin = selectedItem.type === 'PRODUCT' && selectedItem.cost !== null
      ? (((parseFloat(selectedItem.unit_price) - parseFloat(selectedItem.cost)) / parseFloat(selectedItem.unit_price)) * 100).toFixed(0)
      : null

    return (
      <div className={styles.detailPanel}>
        {/* Header */}
        <div className={styles.detailHeader}>
          <div className={styles.detailHeaderLeft}>
            <div className={styles.detailHeaderTop}>
              <h2 className={styles.detailName}>{selectedItem.name}</h2>
              <span className={`${styles.typeTag} ${selectedItem.type === 'PRODUCT' ? styles.typeTagProduct : styles.typeTagService}`}>
                {selectedItem.type === 'PRODUCT' ? 'Product' : 'Service'}
              </span>
              <Button variant="outline" size="sm" onClick={() => handleEdit(selectedItem)} className={styles.editButton}>
                Edit
              </Button>
            </div>
            {selectedItem.description && (
              <p className={styles.detailDescription}>{selectedItem.description}</p>
            )}
          </div>
          <div className={styles.detailHeaderStats}>
            <div className={styles.detailStat}>
              <span className={styles.detailStatLabel}>Price</span>
              <span className={styles.detailStatValue}>{formatPrice(selectedItem.unit_price)}</span>
            </div>
            {selectedItem.type === 'PRODUCT' && selectedItem.cost !== null && (
              <>
                <div className={styles.detailStat}>
                  <span className={styles.detailStatLabel}>Cost</span>
                  <span className={styles.detailStatValue}>{formatPrice(selectedItem.cost)}</span>
                </div>
                <div className={styles.detailStat}>
                  <span className={styles.detailStatLabel}>Margin</span>
                  <span className={`${styles.detailStatValue} ${styles.detailStatValueGreen}`}>{margin}%</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Info Grid */}
        <div className={styles.detailInfoGrid}>
          <div className={styles.detailInfoItem}>
            <span className={styles.detailInfoLabel}>SKU / Item Code</span>
            <span className={styles.detailInfoValue}>{selectedItem.sku || '—'}</span>
          </div>
          <div className={styles.detailInfoItem}>
            <span className={styles.detailInfoLabel}>Taxable</span>
            <span className={styles.detailInfoValue}>{selectedItem.taxable ? 'Yes' : 'No'}</span>
          </div>
          <div className={styles.detailInfoItem}>
            <span className={styles.detailInfoLabel}>Status</span>
            <span className={styles.detailInfoValue}>{selectedItem.active ? 'Active' : 'Inactive'}</span>
          </div>
        </div>

        {/* Recent Invoices Section */}
        <div className={styles.detailSection}>
          <h3 className={styles.detailSectionTitle}>Recent Invoices</h3>
          <div className={styles.detailSectionEmpty}>
            No invoices yet for this {selectedItem.type === 'PRODUCT' ? 'product' : 'service'}
          </div>
        </div>

        {/* Top Customers Section */}
        <div className={styles.detailSection}>
          <h3 className={styles.detailSectionTitle}>Top Customers</h3>
          <div className={styles.detailSectionEmpty}>
            No customer data available yet
          </div>
        </div>
      </div>
    )
  }

  // Render master-detail view
  const renderMasterDetailView = () => {
    return (
      <div className={styles.mainContent}>
        {renderItemList()}
        {renderDetailPanel()}
      </div>
    )
  }

  // Empty state content
  const renderEmptyState = () => {
    if (isLoading) {
      return (
        <div className={styles.emptyState}>
          <p>Loading your catalog...</p>
        </div>
      )
    }

    if (searchQuery) {
      return (
        <div className={styles.emptyState}>
          <p>No items match "{searchQuery}"</p>
          <Button variant="outline" size="sm" onClick={() => setSearchQuery('')}>
            Clear search
          </Button>
        </div>
      )
    }

    const filterLabel = filter === 'product' ? 'products' : filter === 'service' ? 'services' : 'items'

    return (
      <div className={styles.emptyState}>
        <div className={styles.emptyIcon}>
          {filter === 'service' ? '🛠️' : filter === 'product' ? '📦' : '🏷️'}
        </div>
        <h3>No {filterLabel} yet</h3>
        <p>
          {filter === 'product'
            ? 'Products are physical items you sell to customers.'
            : filter === 'service'
            ? 'Services are time-based or expertise-based offerings.'
            : 'Add the products and services you offer to your customers.'}
        </p>
        <Button
          variant="primary"
          onClick={() => handleCreate(filter === 'all' ? undefined : filter)}
        >
          Add {filter === 'all' ? 'Item' : filter === 'product' ? 'Product' : 'Service'}
        </Button>
      </div>
    )
  }

  return (
    <div className={styles.container}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.filterRow}>
          <div className={styles.filterToggle}>
            <button
              className={`${styles.filterButton} ${filter === 'all' ? styles.filterButtonActive : ''}`}
              onClick={() => setFilter('all')}
            >
              All ({all.length})
            </button>
            <button
              className={`${styles.filterButton} ${filter === 'product' ? styles.filterButtonActive : ''}`}
              onClick={() => setFilter('product')}
            >
              Products ({products.length})
            </button>
            <button
              className={`${styles.filterButton} ${filter === 'service' ? styles.filterButtonActive : ''}`}
              onClick={() => setFilter('service')}
            >
              Services ({services.length})
            </button>
          </div>

          <div className={styles.viewToggle}>
            <button
              className={`${styles.viewButton} ${viewMode === 'cards' ? styles.viewButtonActive : ''}`}
              onClick={() => setViewMode('cards')}
            >
              Cards
            </button>
            <button
              className={`${styles.viewButton} ${viewMode === 'table' ? styles.viewButtonActive : ''}`}
              onClick={() => setViewMode('table')}
            >
              Table
            </button>
          </div>
        </div>

        <div className={styles.headerActions}>
          <div className={styles.searchWrapper}>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search items..."
              className={styles.searchInput}
              aria-label="Search products and services"
            />
            {searchQuery && (
              <button
                className={styles.searchClear}
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>
          <Button variant="primary" onClick={() => handleCreate()}>
            Add Item
          </Button>
        </div>
      </div>

      {/* Content */}
      <div className={styles.content}>
        {filteredItems.length === 0 ? (
          renderEmptyState()
        ) : viewMode === 'table' ? (
          // Master-detail view
          renderMasterDetailView()
        ) : filter === 'all' && groupedItems ? (
          // Grouped card view - respects section order
          <div className={styles.groupedView}>
            {/* First Section */}
            {sectionOrder === 'products-first' ? (
              // Products first
              <>
                {groupedItems.products.length > 0 ? (
                  <div className={styles.group}>
                    <div className={`${styles.groupHeader} ${styles.groupHeaderProduct}`}>
                      <button
                        className={styles.reorderButton}
                        onClick={toggleSectionOrder}
                        aria-label="Move Products section down"
                        title="Move down"
                      >
                        ↓
                      </button>
                      <h3 className={styles.groupTitle}>Products</h3>
                      <span className={styles.groupCount}>{groupedItems.products.length}</span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleCreate('product')}
                        className={styles.groupAddButton}
                      >
                        Add Product
                      </Button>
                    </div>
                    <div className={styles.itemGrid}>
                      {groupedItems.products.map(renderItemCard)}
                    </div>
                  </div>
                ) : (
                  <div className={`${styles.groupEmpty} ${styles.groupEmptyProduct}`}>
                    <button
                      className={styles.reorderButton}
                      onClick={toggleSectionOrder}
                      aria-label="Move Products section down"
                      title="Move down"
                    >
                      ↓
                    </button>
                    <span>No products yet</span>
                    <Button variant="outline" size="sm" onClick={() => handleCreate('product')}>
                      Add Product
                    </Button>
                  </div>
                )}

                {groupedItems.services.length > 0 ? (
                  <div className={styles.group}>
                    <div className={`${styles.groupHeader} ${styles.groupHeaderService}`}>
                      <button
                        className={styles.reorderButton}
                        onClick={toggleSectionOrder}
                        aria-label="Move Services section up"
                        title="Move up"
                      >
                        ↑
                      </button>
                      <h3 className={styles.groupTitle}>Services</h3>
                      <span className={styles.groupCount}>{groupedItems.services.length}</span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleCreate('service')}
                        className={styles.groupAddButton}
                      >
                        Add Service
                      </Button>
                    </div>
                    <div className={styles.itemGrid}>
                      {groupedItems.services.map(renderItemCard)}
                    </div>
                  </div>
                ) : (
                  <div className={`${styles.groupEmpty} ${styles.groupEmptyService}`}>
                    <button
                      className={styles.reorderButton}
                      onClick={toggleSectionOrder}
                      aria-label="Move Services section up"
                      title="Move up"
                    >
                      ↑
                    </button>
                    <span>No services yet</span>
                    <Button variant="outline" size="sm" onClick={() => handleCreate('service')}>
                      Add Service
                    </Button>
                  </div>
                )}
              </>
            ) : (
              // Services first
              <>
                {groupedItems.services.length > 0 ? (
                  <div className={styles.group}>
                    <div className={`${styles.groupHeader} ${styles.groupHeaderService}`}>
                      <button
                        className={styles.reorderButton}
                        onClick={toggleSectionOrder}
                        aria-label="Move Services section down"
                        title="Move down"
                      >
                        ↓
                      </button>
                      <h3 className={styles.groupTitle}>Services</h3>
                      <span className={styles.groupCount}>{groupedItems.services.length}</span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleCreate('service')}
                        className={styles.groupAddButton}
                      >
                        Add Service
                      </Button>
                    </div>
                    <div className={styles.itemGrid}>
                      {groupedItems.services.map(renderItemCard)}
                    </div>
                  </div>
                ) : (
                  <div className={`${styles.groupEmpty} ${styles.groupEmptyService}`}>
                    <button
                      className={styles.reorderButton}
                      onClick={toggleSectionOrder}
                      aria-label="Move Services section down"
                      title="Move down"
                    >
                      ↓
                    </button>
                    <span>No services yet</span>
                    <Button variant="outline" size="sm" onClick={() => handleCreate('service')}>
                      Add Service
                    </Button>
                  </div>
                )}

                {groupedItems.products.length > 0 ? (
                  <div className={styles.group}>
                    <div className={`${styles.groupHeader} ${styles.groupHeaderProduct}`}>
                      <button
                        className={styles.reorderButton}
                        onClick={toggleSectionOrder}
                        aria-label="Move Products section up"
                        title="Move up"
                      >
                        ↑
                      </button>
                      <h3 className={styles.groupTitle}>Products</h3>
                      <span className={styles.groupCount}>{groupedItems.products.length}</span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleCreate('product')}
                        className={styles.groupAddButton}
                      >
                        Add Product
                      </Button>
                    </div>
                    <div className={styles.itemGrid}>
                      {groupedItems.products.map(renderItemCard)}
                    </div>
                  </div>
                ) : (
                  <div className={`${styles.groupEmpty} ${styles.groupEmptyProduct}`}>
                    <button
                      className={styles.reorderButton}
                      onClick={toggleSectionOrder}
                      aria-label="Move Products section up"
                      title="Move up"
                    >
                      ↑
                    </button>
                    <span>No products yet</span>
                    <Button variant="outline" size="sm" onClick={() => handleCreate('product')}>
                      Add Product
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          // Flat card view
          <div className={styles.itemGrid}>
            {filteredItems.map(renderItemCard)}
          </div>
        )}
      </div>

      {/* Create/Edit Modal */}
      {(modalState.type === 'create' || modalState.type === 'edit') && (
        <Modal
          isOpen
          onClose={handleCloseModal}
          title={
            modalState.type === 'create'
              ? 'Add to Catalog'
              : `Edit ${modalState.item.type === 'PRODUCT' ? 'Product' : 'Service'}`
          }
          headerStyle={{
            background: 'linear-gradient(135deg, #4b006e 0%, #6b21a8 100%)',
            color: 'white',
          }}
        >
          <CatalogForm
            item={modalState.type === 'edit' ? modalState.item : undefined}
            companyId={companyId}
            onSubmit={handleFormSubmit}
            onCancel={handleCloseModal}
            isSubmitting={isSubmitting}
            defaultType={modalState.type === 'create' ? modalState.defaultType : undefined}
          />
        </Modal>
      )}

      {/* Delete Confirmation Modal */}
      {modalState.type === 'delete' && (
        <Modal isOpen onClose={handleCloseModal} title="Remove Item">
          <div style={{ padding: '1rem' }}>
            <p>
              Are you sure you want to remove <strong>{modalState.item.name}</strong>?
            </p>
            <p style={{ color: '#6b7280', fontSize: '0.875rem' }}>
              This item will be deactivated and hidden from your catalog. It won't affect any existing invoices that use it.
            </p>
            <div style={{ display: 'flex', gap: '1rem', marginTop: '1.5rem', justifyContent: 'flex-end' }}>
              <Button variant="outline" onClick={handleCloseModal} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={handleConfirmDelete}
                loading={isSubmitting}
                disabled={isSubmitting}
              >
                Remove Item
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
