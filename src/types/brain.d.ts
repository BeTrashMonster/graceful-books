/**
 * Type declarations for brain.js
 */

declare module 'brain.js' {
  export interface TrainingStats {
    iterations: number
    error: number
  }

  export interface NeuralNetworkJSON {
    sizes: number[]
    layers: Array<{
      weights: number[][]
      biases: number[]
    }>
    options: NeuralNetworkOptions
  }

  export interface NeuralNetworkOptions {
    hiddenLayers?: number[]
    activation?: 'sigmoid' | 'relu' | 'leaky-relu' | 'tanh'
    learningRate?: number
  }

  export interface TrainingOptions {
    iterations?: number
    errorThresh?: number
    log?: boolean | ((stats: TrainingStats) => void)
    logPeriod?: number
    learningRate?: number
    momentum?: number
    callback?: (stats: TrainingStats) => void
    callbackPeriod?: number
    timeout?: number
  }

  export interface TrainingData {
    input: number[] | Record<string, number>
    output: number[] | Record<string, number>
  }

  export class NeuralNetwork {
    constructor(options?: NeuralNetworkOptions)

    train(data: TrainingData[], options?: TrainingOptions): TrainingStats
    trainAsync(data: TrainingData[], options?: TrainingOptions): Promise<TrainingStats>
    run(input: number[] | Record<string, number>): number[] | Record<string, number>
    toJSON(): NeuralNetworkJSON
    fromJSON(json: NeuralNetworkJSON): void
  }
}
