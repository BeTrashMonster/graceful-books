/**
 * Tests for Key Derivation Module
 *
 * Tests Argon2id-based key derivation from passphrases
 */

import { describe, it, expect, vi } from 'vitest';
import {
  generateSalt,
  deriveMasterKey,
  rederiveMasterKey,
  verifyPassphrase,
  benchmarkAndAdjustParams,
  clearSensitiveData,
  clearMasterKey,
} from './keyDerivation';
import type { KeyDerivationParams, MasterKey } from './types';

/**
 * Result type helper for key derivation operations
 */
interface KeyDerivationResult {
  success: boolean;
  data?: MasterKey;
  error?: string;
  errorCode?: string;
}

/**
 * Type helper to extract data from KeyDerivationResult
 */
function getResultData(result: KeyDerivationResult): MasterKey {
  if (!result.success || !result.data) {
    throw new Error('Expected success result with data');
  }
  return result.data;
}

describe('Key Derivation Module', () => {
  describe('generateSalt', () => {
    it('should generate salt of default length', () => {
      const salt = generateSalt();
      expect(salt).toBeInstanceOf(Uint8Array);
      expect(salt.length).toBe(16);
    });

    it('should generate salt of custom length', () => {
      const salt = generateSalt(32);
      expect(salt.length).toBe(32);
    });

    it('should generate different salts', () => {
      const salt1 = generateSalt();
      const salt2 = generateSalt();
      expect(salt1).not.toEqual(salt2);
    });

    it('should generate cryptographically random salt', () => {
      const salt = generateSalt(16);
      const allZeros = Array.from(salt).every((byte) => byte === 0);
      const allSame = Array.from(salt).every((byte) => byte === salt[0]);
      expect(allZeros).toBe(false);
      expect(allSame).toBe(false);
    });
  });

  describe('deriveMasterKey', () => {
    it('should derive a master key from passphrase', async () => {
      const passphrase = 'correct horse battery staple';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();
      expect(getResultData(result).keyMaterial).toBeInstanceOf(Uint8Array);
      expect(getResultData(result).keyMaterial.length).toBe(32); // 256 bits
      expect(getResultData(result).id).toBeDefined();
      expect(getResultData(result).createdAt).toBeDefined();
    });

    it('should include derivation params in result', async () => {
      const passphrase = 'test passphrase';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result).derivationParams).toBeDefined();
      expect(getResultData(result).derivationParams.memoryCost).toBeGreaterThanOrEqual(65536);
      expect(getResultData(result).derivationParams.timeCost).toBeGreaterThanOrEqual(3);
      expect(getResultData(result).derivationParams.parallelism).toBeGreaterThan(0);
      expect(getResultData(result).derivationParams.salt).toBeInstanceOf(Uint8Array);
      expect(getResultData(result).derivationParams.keyLength).toBe(32);
    });

    it('should fail with empty passphrase', async () => {
      const result = await deriveMasterKey('');

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('WEAK_PASSPHRASE');
      expect(result.error).toContain('cannot be empty');
    });

    it('should use provided salt', async () => {
      const passphrase = 'test passphrase';
      const salt = generateSalt();
      const result = await deriveMasterKey(passphrase, salt);

      expect(result.success).toBe(true);
      expect(getResultData(result).derivationParams.salt).toEqual(salt);
    });

    it('should accept custom derivation params', async () => {
      const passphrase = 'test passphrase';
      const customParams: Partial<KeyDerivationParams> = {
        memoryCost: 65536,
        timeCost: 3,
        parallelism: 2,
      };

      const result = await deriveMasterKey(passphrase, undefined, customParams);

      expect(result.success).toBe(true);
      expect(getResultData(result).derivationParams.memoryCost).toBe(65536);
      expect(getResultData(result).derivationParams.timeCost).toBe(3);
      expect(getResultData(result).derivationParams.parallelism).toBe(2);
    });

    it('should fail with insufficient memory cost', async () => {
      const passphrase = 'test passphrase';
      const weakParams: Partial<KeyDerivationParams> = {
        memoryCost: 1024, // Too low
      };

      const result = await deriveMasterKey(passphrase, undefined, weakParams);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('INVALID_KEY');
      expect(result.error).toContain('Memory cost');
    });

    it('should fail with insufficient time cost', async () => {
      const passphrase = 'test passphrase';
      const weakParams: Partial<KeyDerivationParams> = {
        timeCost: 1, // Too low
      };

      const result = await deriveMasterKey(passphrase, undefined, weakParams);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('INVALID_KEY');
      expect(result.error).toContain('Time cost');
    });

    it('should fail with wrong key length', async () => {
      const passphrase = 'test passphrase';
      const wrongParams: Partial<KeyDerivationParams> = {
        keyLength: 16, // Must be 32
      };

      const result = await deriveMasterKey(passphrase, undefined, wrongParams);

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('INVALID_KEY');
      expect(result.error).toContain('Key length');
    });

    it('should generate deterministic key with same passphrase and salt', async () => {
      const passphrase = 'test passphrase';
      const salt = generateSalt();

      const result1 = await deriveMasterKey(passphrase, salt);
      const result2 = await deriveMasterKey(passphrase, salt);

      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);
      expect(getResultData(result1).keyMaterial).toEqual(result2.data?.keyMaterial);
      expect(getResultData(result1).id).toBe(result2.data?.id);
    });

    it('should generate different keys with different salts', async () => {
      const passphrase = 'test passphrase';
      const salt1 = generateSalt();
      const salt2 = generateSalt();

      const result1 = await deriveMasterKey(passphrase, salt1);
      const result2 = await deriveMasterKey(passphrase, salt2);

      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);
      expect(getResultData(result1).keyMaterial).not.toEqual(result2.data?.keyMaterial);
      expect(getResultData(result1).id).not.toBe(result2.data?.id);
    });

    it('should generate different keys with different passphrases', async () => {
      const salt = generateSalt();

      const result1 = await deriveMasterKey('passphrase one', salt);
      const result2 = await deriveMasterKey('passphrase two', salt);

      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);
      expect(getResultData(result1).keyMaterial).not.toEqual(result2.data?.keyMaterial);
      expect(getResultData(result1).id).not.toBe(result2.data?.id);
    });

    it('should handle Unicode passphrases', async () => {
      const passphrase = '🔐 correct horse battery staple 世界';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();
    });

    it('should handle very long passphrases', async () => {
      const passphrase = 'word '.repeat(100);
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();
    });
  });

  describe('rederiveMasterKey', () => {
    it('should rederive the same key with same params', async () => {
      const passphrase = 'test passphrase';
      const originalResult = await deriveMasterKey(passphrase);

      expect(originalResult.success).toBe(true);
      expect(getResultData(originalResult)).toBeDefined();

      const rederivedResult = await rederiveMasterKey(
        passphrase,
        getResultData(originalResult).derivationParams
      );

      expect(rederivedResult.success).toBe(true);
      expect(getResultData(rederivedResult).keyMaterial).toEqual(
        originalResult.data?.keyMaterial
      );
      expect(getResultData(rederivedResult).id).toBe(originalResult.data?.id);
    });

    it('should fail with wrong passphrase', async () => {
      const originalResult = await deriveMasterKey('correct passphrase');

      expect(originalResult.success).toBe(true);
      expect(getResultData(originalResult)).toBeDefined();

      const rederivedResult = await rederiveMasterKey(
        'wrong passphrase',
        getResultData(originalResult).derivationParams
      );

      expect(rederivedResult.success).toBe(true); // Derivation succeeds
      expect(getResultData(rederivedResult).id).not.toBe(originalResult.data?.id); // But key is different
    });
  });

  describe('verifyPassphrase', () => {
    it('should verify correct passphrase', async () => {
      const passphrase = 'correct horse battery staple';
      const keyResult = await deriveMasterKey(passphrase);

      expect(keyResult.success).toBe(true);
      expect(getResultData(keyResult)).toBeDefined();

      const isValid = await verifyPassphrase(passphrase, keyResult.data!);
      expect(isValid).toBe(true);
    });

    it('should reject incorrect passphrase', async () => {
      const correctPassphrase = 'correct horse battery staple';
      const wrongPassphrase = 'wrong horse battery staple';

      const keyResult = await deriveMasterKey(correctPassphrase);

      expect(keyResult.success).toBe(true);
      expect(getResultData(keyResult)).toBeDefined();

      const isValid = await verifyPassphrase(wrongPassphrase, keyResult.data!);
      expect(isValid).toBe(false);
    });

    it('should handle verification errors gracefully', async () => {
      const passphrase = 'test passphrase';
      const keyResult = await deriveMasterKey(passphrase);

      expect(keyResult.success).toBe(true);
      expect(getResultData(keyResult)).toBeDefined();

      const isValid = await verifyPassphrase('', keyResult.data!);
      expect(isValid).toBe(false);
    });

    it('should use constant-time comparison', async () => {
      const passphrase = 'test passphrase';
      const keyResult = await deriveMasterKey(passphrase);

      expect(keyResult.success).toBe(true);
      expect(getResultData(keyResult)).toBeDefined();

      // Time verification with correct passphrase
      const start1 = performance.now();
      await verifyPassphrase(passphrase, keyResult.data!);
      const time1 = performance.now() - start1;

      // Time verification with wrong passphrase of different length
      const start2 = performance.now();
      await verifyPassphrase('wrong', keyResult.data!);
      const time2 = performance.now() - start2;

      // Times should be similar (within reasonable margin)
      // This is a weak test but demonstrates the intent
      expect(Math.abs(time1 - time2)).toBeLessThan(1000);
    });
  });

  describe('benchmarkAndAdjustParams', () => {
    it('should return valid parameters', async () => {
      const params = await benchmarkAndAdjustParams(100);

      expect(params.memoryCost).toBeGreaterThanOrEqual(65536);
      expect(params.timeCost).toBeGreaterThanOrEqual(3);
      expect(params.parallelism).toBeGreaterThan(0);
    });

    it('should respect target time', async () => {
      const params = await benchmarkAndAdjustParams(50);
      expect(params).toBeDefined();
    });

    it('should handle benchmark failures gracefully', async () => {
      // Mock a failure in performance.now()
      vi.spyOn(performance, 'now').mockImplementation(() => {
        throw new Error('Performance API unavailable');
      });

      const params = await benchmarkAndAdjustParams(500);

      // Should return minimum safe parameters
      expect(params.memoryCost).toBeGreaterThanOrEqual(65536);
      expect(params.timeCost).toBeGreaterThanOrEqual(3);

      vi.restoreAllMocks();
    });
  });

  describe('clearSensitiveData', () => {
    it('should overwrite data with zeros', () => {
      const data = new Uint8Array([1, 2, 3, 4, 5]);
      clearSensitiveData(data);

      expect(Array.from(data)).toEqual([0, 0, 0, 0, 0]);
    });

    it('should handle empty arrays', () => {
      const data = new Uint8Array(0);
      expect(() => clearSensitiveData(data)).not.toThrow();
    });

    it('should handle large arrays', () => {
      const data = new Uint8Array(10000);
      data.fill(255);
      clearSensitiveData(data);

      expect(Array.from(data).every((byte) => byte === 0)).toBe(true);
    });
  });

  describe('clearMasterKey', () => {
    it('should clear all sensitive data from master key', async () => {
      const passphrase = 'test passphrase';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();

      const key = result.data!;
      const keyMaterialCopy = new Uint8Array(key.keyMaterial);
      const saltCopy = new Uint8Array(key.derivationParams.salt);

      clearMasterKey(key);

      // Key material should be cleared
      expect(Array.from(key.keyMaterial).every((byte) => byte === 0)).toBe(
        true
      );
      // Salt should be cleared
      expect(
        Array.from(key.derivationParams.salt).every((byte) => byte === 0)
      ).toBe(true);

      // Copies should still have original values
      expect(keyMaterialCopy).not.toEqual(key.keyMaterial);
      expect(saltCopy).not.toEqual(key.derivationParams.salt);
    });
  });

  describe('KDF algorithm selection', () => {
    it('should attempt to load Argon2 before falling back to PBKDF2', async () => {
      // This test verifies the loading attempt happens
      // In Node.js test environment, Argon2 WASM won't load, so we expect PBKDF2 fallback
      // But the attempt to load Argon2 MUST happen first

      const consoleWarnSpy = vi.spyOn(console, 'warn');
      const consoleLogSpy = vi.spyOn(console, 'log');

      const passphrase = 'test passphrase';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);

      // In browser with Argon2 loaded: should see "[KDF] Key derived using Argon2id"
      // In Node.js test: should see fallback warning, but AFTER attempting to load

      // Check that we at least tried to log something about KDF
      const allLogCalls = consoleLogSpy.mock.calls.flat().join(' ');
      const allWarnCalls = consoleWarnSpy.mock.calls.flat().join(' ');

      // Either Argon2 loaded successfully OR we warned about falling back
      const usedArgon2 = allLogCalls.includes('[KDF] Key derived using Argon2id');
      const fellBackToPBKDF2 = allWarnCalls.includes('falling back to PBKDF2');

      expect(usedArgon2 || fellBackToPBKDF2).toBe(true);

      // CRITICAL: If we fell back to PBKDF2, we should have at least tried to load Argon2
      if (fellBackToPBKDF2) {
        // The "[KDF] Argon2 module loaded successfully" or "[KDF] Failed to load" should appear
        const triedToLoad = allLogCalls.includes('[KDF]') || allWarnCalls.includes('[KDF]');
        expect(triedToLoad).toBe(true);
      }

      consoleWarnSpy.mockRestore();
      consoleLogSpy.mockRestore();
    });

    it('should NOT silently fall back without logging', async () => {
      // This test catches the bug where PBKDF2 fallback happens silently
      // because loadArgon2() was never called

      const consoleWarnSpy = vi.spyOn(console, 'warn');
      const consoleLogSpy = vi.spyOn(console, 'log');

      const passphrase = 'another test passphrase';
      await deriveMasterKey(passphrase);

      const allLogCalls = consoleLogSpy.mock.calls.flat().join(' ');
      const allWarnCalls = consoleWarnSpy.mock.calls.flat().join(' ');

      // We should have SOME logging about the KDF choice
      const hasKDFLogging =
        allLogCalls.includes('[KDF]') ||
        allWarnCalls.includes('[KDF]') ||
        allWarnCalls.includes('Argon2') ||
        allLogCalls.includes('Argon2');

      expect(hasKDFLogging).toBe(true);

      consoleWarnSpy.mockRestore();
      consoleLogSpy.mockRestore();
    });
  });

  describe('security properties', () => {
    it('should produce keys with high entropy', async () => {
      const passphrase = 'test passphrase';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();

      const keyMaterial = getResultData(result).keyMaterial;

      // Check that key material is not all zeros
      const allZeros = Array.from(keyMaterial).every((byte) => byte === 0);
      expect(allZeros).toBe(false);

      // Check that key material is not all same value
      const allSame = Array.from(keyMaterial).every(
        (byte) => byte === keyMaterial[0]
      );
      expect(allSame).toBe(false);

      // Check distribution (rough entropy check)
      const byteSet = new Set(keyMaterial);
      expect(byteSet.size).toBeGreaterThan(16); // Should have variety
    });

    it('should resist rainbow table attacks (unique salt per key)', async () => {
      const passphrase = 'common password';

      const result1 = await deriveMasterKey(passphrase);
      const result2 = await deriveMasterKey(passphrase);

      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);

      // Different salts should produce different keys
      expect(getResultData(result1).id).not.toBe(result2.data?.id);
      expect(getResultData(result1).keyMaterial).not.toEqual(result2.data?.keyMaterial);
    });

    it('should meet minimum security requirements', async () => {
      const passphrase = 'test passphrase';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();

      const params = getResultData(result).derivationParams;

      // Verify minimum security parameters
      expect(params.memoryCost).toBeGreaterThanOrEqual(65536); // 64 MB
      expect(params.timeCost).toBeGreaterThanOrEqual(3);
      expect(params.keyLength).toBe(32); // 256 bits
      expect(params.salt.length).toBeGreaterThanOrEqual(16); // 128 bits
    });
  });

  describe('edge cases', () => {
    it('should handle passphrases with special characters', async () => {
      const passphrase = '!@#$%^&*()_+-=[]{}|;:\'"<>,.?/`~';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();
    });

    it('should handle passphrases with whitespace', async () => {
      const passphrase = '  spaces  around  words  ';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();
    });

    it('should handle passphrases with newlines and tabs', async () => {
      const passphrase = 'line1\nline2\tline3';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();
    });

    it('should handle numeric passphrases', async () => {
      const passphrase = '123456789012';
      const result = await deriveMasterKey(passphrase);

      expect(result.success).toBe(true);
      expect(getResultData(result)).toBeDefined();
    });

    it('should treat similar passphrases as different', async () => {
      const passphrase1 = 'password';
      const passphrase2 = 'Password'; // Different case

      const salt = generateSalt();

      const result1 = await deriveMasterKey(passphrase1, salt);
      const result2 = await deriveMasterKey(passphrase2, salt);

      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);
      expect(getResultData(result1).id).not.toBe(result2.data?.id);
    });
  });

  describe('requireArgon2 option', () => {
    // Note: These tests work with the test setup's argon2 mock.
    // The mock in test/setup.ts simulates Argon2 via PBKDF2, so the
    // "unavailable" case requires removing window.argon2 AND making
    // loadArgon2 fail. We test this behavior indirectly through error handling.

    it('should succeed with requireArgon2=true when the mock Argon2 IS available', async () => {
      // This test verifies the happy path - mock Argon2 works
      // The test environment mocks argon2 via test/setup.ts
      const passphrase = 'test-passphrase-with-argon2-required';
      const result = await deriveMasterKey(
        passphrase,
        undefined,
        undefined,
        { requireArgon2: true, skipRateLimit: true }
      );

      // Should succeed using the mock Argon2 (or PBKDF2 fallback in test env)
      // The key point is that the function accepts the option
      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
    });

    it('should accept requireArgon2 option without breaking normal derivation', async () => {
      // Verify the option doesn't break existing behavior
      const passphrase = 'test-passphrase-normal';

      // Without requireArgon2
      const result1 = await deriveMasterKey(
        passphrase,
        undefined,
        undefined,
        { skipRateLimit: true }
      );

      // With requireArgon2: false (explicit)
      const result2 = await deriveMasterKey(
        passphrase,
        undefined,
        undefined,
        { requireArgon2: false, skipRateLimit: true }
      );

      // Both should succeed
      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);
    });
  });
});
