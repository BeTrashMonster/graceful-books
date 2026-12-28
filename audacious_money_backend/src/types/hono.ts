/**
 * Type extensions for Hono Context
 *
 * Extends the Hono context with custom variables used throughout the application
 */

import type { Pool } from 'pg';
import type { Permission } from '../config/permissions.js';
import type { Workshop, WorkshopEnrollment } from './workshop.types.js';

/**
 * JWT payload structure for user authentication
 */
export interface JwtPayload {
  sub: string;      // User ID
  email: string;    // User email
  role?: string;    // User role (optional)
  iat?: number;     // Issued at timestamp
  exp?: number;     // Expiration timestamp
}

/**
 * Custom variables that can be set in the Hono context
 */
export type HonoVariables = {
  db: Pool;
  validatedData: unknown;
  validatedQuery: unknown;
  validatedParams: unknown;
  userId: string;
  userEmail: string;
  userRole: string;
  adminId: string;
  adminEmail: string;
  adminRole: string;
  adminPermissions: Permission[] | ['*'];
  jwtPayload: JwtPayload;
  workshopEnrollment: WorkshopEnrollment | null;
  workshop: Workshop | null;
};

/**
 * Extended Hono environment type
 */
export type HonoEnv = {
  Variables: HonoVariables;
};
