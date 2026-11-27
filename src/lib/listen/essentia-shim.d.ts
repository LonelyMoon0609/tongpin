declare module "essentia.js/dist/essentia-wasm.es.js" {
  export const EssentiaWASM: {
    calledRun?: boolean;
    onRuntimeInitialized?: () => void;
    EssentiaJS: new (debug?: boolean) => unknown;
    arrayToVector: (input: Float32Array) => { delete: () => void };
    vectorToArray: (input: { delete: () => void }) => Float32Array;
  };
}

declare module "essentia.js/dist/essentia.js-core.es.js" {
  export default class Essentia {
    constructor(wasm: unknown, isDebug?: boolean);
    arrayToVector(input: Float32Array): { delete: () => void };
    vectorToArray(input: { delete?: () => void }): Float32Array;
    RhythmExtractor2013(
      signal: unknown,
      maxTempo?: number,
      method?: string,
      minTempo?: number,
    ): {
      bpm: number;
      confidence: number;
      ticks?: { delete?: () => void };
      estimates?: { delete?: () => void };
      bpmIntervals?: { delete?: () => void };
    };
    KeyExtractor(audio: unknown): {
      key: string;
      scale: string;
      strength: number;
    };
  }
}
