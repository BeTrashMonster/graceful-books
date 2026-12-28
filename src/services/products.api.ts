/**
 * Subscription Products API Service
 *
 * Handles fetching available Graceful Books subscription products and pricing.
 * NOTE: This is for Graceful Books billing/subscriptions, NOT user inventory products.
 * User inventory products use the Product type from database.types.ts.
 */

import { api } from './api';

/**
 * Represents a Graceful Books subscription product (e.g., "Graceful Books Pro").
 * NOT to be confused with user inventory Product in database.types.ts.
 */
export interface SubscriptionProduct {
  id: string; // UUID from database
  name: string;
  slug: string;
  description: string;
  price_usd: number;
  billing_cycle: 'monthly' | 'per_product';
  stripe_price_id: string | null;
  active: boolean;
  sort_order: number;
}

/**
 * Get all active subscription products
 */
export async function getSubscriptionProducts(): Promise<SubscriptionProduct[]> {
  const response = await api.get<{ data: SubscriptionProduct[] }>('/products');
  // Convert price_usd from string to number (PostgreSQL returns DECIMAL as string)
  return response.data.map(product => ({
    ...product,
    price_usd: typeof product.price_usd === 'string' ? parseFloat(product.price_usd) : product.price_usd,
  }));
}

/**
 * Get a specific subscription product by slug
 */
export async function getSubscriptionProductBySlug(slug: string): Promise<SubscriptionProduct> {
  const response = await api.get<{ data: SubscriptionProduct }>(`/products/${slug}`);
  // Convert price_usd from string to number (PostgreSQL returns DECIMAL as string)
  return {
    ...response.data,
    price_usd: typeof response.data.price_usd === 'string' ? parseFloat(response.data.price_usd) : response.data.price_usd,
  };
}
