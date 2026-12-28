import '@testing-library/jest-dom'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import 'fake-indexeddb/auto'

// Polyfill Blob.text() for jsdom (missing in older jsdom versions)
if (typeof Blob !== 'undefined' && !Blob.prototype.text) {
  Blob.prototype.text = function(): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(reader.error)
      reader.readAsText(this)
    })
  }
}

// Polyfill File.text() for jsdom (File extends Blob)
if (typeof File !== 'undefined' && !File.prototype.text) {
  File.prototype.text = function(): Promise<string> {
    return Blob.prototype.text.call(this)
  }
}

// Cleanup after each test
afterEach(() => {
  cleanup()
  vi.clearAllMocks() // Clear all mock function calls between tests
})

// Mock window.matchMedia
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {}, // deprecated
    removeListener: () => {}, // deprecated
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  }),
})

// Mock rate limiter to always allow requests in tests
// Use importOriginal to preserve RateLimiter class for unit tests
vi.mock('../utils/rateLimiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/rateLimiter')>()

  // Create a real RateLimiter instance for tests, but with rate limiting disabled
  const testLimiter = new actual.RateLimiter()
  testLimiter.setEnabled(false) // Disable rate limiting for all tests except rate limiter's own tests

  return {
    ...actual, // Preserve RateLimiter class and other exports
    rateLimiter: testLimiter,
  }
})

// Mock argon2-browser module to prevent WASM issues in Node.js test environment
vi.mock('argon2-browser', () => {
  return {
    default: {
      ArgonType: {
        Argon2d: 0,
        Argon2i: 1,
        Argon2id: 2,
      },
      async hash(options: {
        pass: string
        salt: Uint8Array
        time: number
        mem: number
        parallelism: number
        hashLen: number
        type: number
      }) {
        // Use Web Crypto API to simulate argon2
        const encoder = new TextEncoder()
        const passBuffer = encoder.encode(options.pass)

        const keyMaterial = await crypto.subtle.importKey(
          'raw',
          passBuffer,
          'PBKDF2',
          false,
          ['deriveBits']
        )

        const derivedBits = await crypto.subtle.deriveBits(
          {
            name: 'PBKDF2',
            salt: options.salt as BufferSource,
            iterations: options.time * 100000,
            hash: 'SHA-256',
          },
          keyMaterial,
          options.hashLen * 8
        )

        return {
          hash: new Uint8Array(derivedBits),
          hashHex: Array.from(new Uint8Array(derivedBits))
            .map(b => b.toString(16).padStart(2, '0'))
            .join(''),
        }
      },
    },
  }
})

// Define window type extension for argon2
declare global {
  interface Window {
    argon2?: {
      ArgonType: {
        Argon2d: number;
        Argon2i: number;
        Argon2id: number;
      };
      hash(options: Argon2HashOptions): Promise<{ hash: Uint8Array; hashHex: string }>;
    };
  }
}

interface Argon2HashOptions {
  pass: string;
  salt: Uint8Array;
  time: number;
  mem: number;
  parallelism: number;
  hashLen: number;
  type: number;
}

// Also add argon2 to window for legacy browser-style access
if (typeof window !== 'undefined') {
  window.argon2 = {
    ArgonType: {
      Argon2d: 0,
      Argon2i: 1,
      Argon2id: 2,
    },
    async hash(options: {
      pass: string
      salt: Uint8Array
      time: number
      mem: number
      parallelism: number
      hashLen: number
      type: number
    }) {
      // Use Web Crypto API to simulate argon2
      const encoder = new TextEncoder()
      const passBuffer = encoder.encode(options.pass)

      const keyMaterial = await crypto.subtle.importKey(
        'raw',
        passBuffer,
        'PBKDF2',
        false,
        ['deriveBits']
      )

      const derivedBits = await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: options.salt as BufferSource,
          iterations: options.time * 100000,
          hash: 'SHA-256',
        },
        keyMaterial,
        options.hashLen * 8
      )

      return {
        hash: new Uint8Array(derivedBits),
        hashHex: Array.from(new Uint8Array(derivedBits))
          .map(b => b.toString(16).padStart(2, '0'))
          .join(''),
      }
    },
  }
}

// Mock Recharts components for testing
// Recharts doesn't render properly in jsdom because it needs to calculate SVG dimensions
vi.mock('recharts', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react') as typeof import('react')
  return {
    ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => React.createElement('div', { className: 'recharts-wrapper recharts-responsive-container' }, children),
    LineChart: ({ children }: { children?: React.ReactNode }) => React.createElement('div', { className: 'recharts-wrapper' }, children),
    BarChart: ({ children }: { children?: React.ReactNode }) => React.createElement('div', { className: 'recharts-wrapper' }, children),
    Line: () => React.createElement('div', { className: 'recharts-line' }),
    Bar: ({ dataKey }: { dataKey?: string }) => React.createElement('div', { className: 'recharts-bar', 'data-key': dataKey },
      React.createElement('div', { className: 'recharts-bar-rectangle' })
    ),
    XAxis: () => React.createElement('div', { className: 'recharts-xaxis', 'aria-hidden': 'true' }),
    YAxis: () => React.createElement('div', { className: 'recharts-yaxis', 'aria-hidden': 'true' }),
    Tooltip: () => React.createElement('div', { className: 'recharts-tooltip', 'aria-hidden': 'true' }),
    Legend: () => React.createElement('div', { className: 'recharts-legend recharts-legend-wrapper' }),
    CartesianGrid: () => React.createElement('div', { className: 'recharts-cartesian-grid', 'aria-hidden': 'true' }),
  }
})

// Mock brain.js (neural network library)
// This allows tests to run without native compilation dependencies
vi.mock('brain.js', () => {
  interface NeuralNetworkModel {
    trained?: boolean;
    dataCount?: number;
  }

  interface TrainingData {
    input: number[] | Record<string, number>;
    output: number[] | Record<string, number>;
  }

  interface TrainingOptions {
    iterations?: number;
    errorThresh?: number;
    log?: boolean;
  }

  class MockNeuralNetwork {
    private model: NeuralNetworkModel = {}

    constructor(_options?: Record<string, unknown>) {
      this.model = {}
    }

    train(data: TrainingData[], _options?: TrainingOptions) {
      // Store training data in mock model
      this.model = { trained: true, dataCount: data.length }
      return { error: 0.001, iterations: 100 }
    }

    async trainAsync(data: TrainingData[], _options?: TrainingOptions) {
      return this.train(data, _options)
    }

    run(input: number[] | Record<string, number>) {
      // Return mock predictions
      if (Array.isArray(input)) {
        return [0.8, 0.1, 0.1]
      }
      return { category1: 0.8, category2: 0.1, category3: 0.1 }
    }

    toJSON() {
      return this.model
    }

    fromJSON(json: NeuralNetworkModel) {
      this.model = json
    }
  }

  return {
    NeuralNetwork: MockNeuralNetwork,
    default: {
      NeuralNetwork: MockNeuralNetwork,
    },
  }
})
