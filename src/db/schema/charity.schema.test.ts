/**
 * Charity Schema Tests
 */

import { describe, it, expect } from 'vitest';
import {
  createDefaultCharity,
  validateCharity,
  getCategoryDisplay,
  getCategoryDescription,
} from './charity.schema';
import { CharityCategory } from '../../types/database.types';
import type { Charity } from '../../types/database.types';

describe('Charity Schema', () => {
  describe('createDefaultCharity', () => {
    it('should create a charity with all required fields', () => {
      const charity = createDefaultCharity(
        'Test Charity',
        '12-3456789',
        'A test charity description',
        CharityCategory.EDUCATION,
        'https://testcharity.org'
      );

      expect(charity.name).toBe('Test Charity');
      expect(charity.description).toBe('A test charity description');
      expect(charity.category).toBe('EDUCATION');
      expect(charity.website).toBe('https://testcharity.org');
      expect(charity.active).toBe(true);
      expect(charity.logo).toBeNull();
    });

    it('should include logo when provided', () => {
      const charity = createDefaultCharity(
        'Test Charity',
        '23-4567890',
        'Description',
        CharityCategory.HEALTH,
        'https://testcharity.org',
        undefined,
        'test-logo'
      );

      expect(charity.logo).toBe('test-logo');
    });
  });

  describe('validateCharity', () => {
    it('should pass validation for valid charity', () => {
      const charity = createDefaultCharity(
        'Valid Charity',
        '34-5678901',
        'Valid description',
        CharityCategory.EDUCATION,
        'https://validcharity.org'
      );

      const errors = validateCharity(charity);
      expect(errors).toHaveLength(0);
    });

    it('should fail validation when name is missing', () => {
      const charity = {
        name: '',
        description: 'Test description',
        category: 'education',
        website: 'https://test.org',
      };

      const errors = validateCharity(charity as Partial<Charity>);
      expect(errors).toContain('name is required');
    });

    it('should fail validation when description is missing', () => {
      const charity = {
        name: 'Test Charity',
        description: '',
        category: 'education',
        website: 'https://test.org',
      };

      const errors = validateCharity(charity as Partial<Charity>);
      expect(errors).toContain('description is required');
    });

    it('should fail validation when category is missing', () => {
      const charity = {
        name: 'Test Charity',
        description: 'Test description',
        website: 'https://test.org',
      };

      const errors = validateCharity(charity as Partial<Charity>);
      expect(errors).toContain('category is required');
    });

    it('should fail validation when website is missing', () => {
      const charity = {
        name: 'Test Charity',
        description: 'Test description',
        category: 'education',
        website: '',
      };

      const errors = validateCharity(charity as Partial<Charity>);
      expect(errors).toContain('website is required');
    });

    it('should fail validation for invalid website URL', () => {
      const charity = {
        name: 'Test Charity',
        description: 'Test description',
        category: 'education',
        website: 'not-a-valid-url',
      };

      const errors = validateCharity(charity as Partial<Charity>);
      expect(errors).toContain('website must be a valid URL');
    });

    it('should collect multiple validation errors', () => {
      const charity = {
        name: '',
        description: '',
        website: 'invalid-url',
      };

      const errors = validateCharity(charity as Partial<Charity>);
      expect(errors.length).toBeGreaterThan(1);
      expect(errors).toContain('name is required');
      expect(errors).toContain('description is required');
    });
  });

  describe('getCategoryDisplay', () => {
    it('should return correct display name for each category', () => {
      expect(getCategoryDisplay(CharityCategory.EDUCATION)).toBe('Education');
      expect(getCategoryDisplay(CharityCategory.ENVIRONMENT)).toBe('Environment');
      expect(getCategoryDisplay(CharityCategory.HEALTH)).toBe('Health');
      expect(getCategoryDisplay(CharityCategory.POVERTY)).toBe('Poverty Relief');
      expect(getCategoryDisplay(CharityCategory.ANIMAL_WELFARE)).toBe('Animal Welfare');
      expect(getCategoryDisplay(CharityCategory.HUMAN_RIGHTS)).toBe('Human Rights');
      expect(getCategoryDisplay(CharityCategory.DISASTER_RELIEF)).toBe('Disaster Relief');
      expect(getCategoryDisplay(CharityCategory.ARTS_CULTURE)).toBe('Arts & Culture');
      expect(getCategoryDisplay(CharityCategory.COMMUNITY)).toBe('Community Development');
      expect(getCategoryDisplay(CharityCategory.OTHER)).toBe('Other');
    });
  });

  describe('getCategoryDescription', () => {
    it('should return descriptive text for each category', () => {
      expect(getCategoryDescription(CharityCategory.EDUCATION)).toContain('learning');
      expect(getCategoryDescription(CharityCategory.ENVIRONMENT)).toContain('natural');
      expect(getCategoryDescription(CharityCategory.HEALTH)).toContain('health');
      expect(getCategoryDescription(CharityCategory.POVERTY)).toContain('economic');
      expect(getCategoryDescription(CharityCategory.ANIMAL_WELFARE)).toContain('animals');
      expect(getCategoryDescription(CharityCategory.HUMAN_RIGHTS)).toContain('equality');
      expect(getCategoryDescription(CharityCategory.DISASTER_RELIEF)).toContain('disaster');
      expect(getCategoryDescription(CharityCategory.ARTS_CULTURE)).toContain('creative');
      expect(getCategoryDescription(CharityCategory.COMMUNITY)).toContain('communities');
      expect(getCategoryDescription(CharityCategory.OTHER)).toContain('charitable');
    });
  });
});
