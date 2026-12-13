export interface SummaryModelConfig {
  /** Short id the frontend sends; never the raw Hugging Face model id (whitelist key). */
  modelKey: string;
  label: string;
  hfModel: string;
  /** Rough character budget before the input must be chunked — see services/summarize.ts. */
  maxInputChars: number;
}

const DEFAULT_MODELS: SummaryModelConfig[] = [
  {
    modelKey: 'gemma-3-12b-it',
    label: 'Gemma 3 12B',
    hfModel: 'google/gemma-3-12b-it',
    maxInputChars: 24_000,
  },
  {
    modelKey: 'qwen3-32b',
    label: 'Qwen3 32B',
    hfModel: 'Qwen/Qwen3-32B',
    maxInputChars: 24_000,
  },
];

function isSummaryModelConfig(value: unknown): value is SummaryModelConfig {
  const v = value as Partial<SummaryModelConfig> | null;
  return (
    typeof v?.modelKey === 'string' &&
    v.modelKey.length > 0 &&
    typeof v.label === 'string' &&
    v.label.length > 0 &&
    typeof v.hfModel === 'string' &&
    v.hfModel.length > 0 &&
    typeof v.maxInputChars === 'number' &&
    Number.isFinite(v.maxInputChars) &&
    v.maxInputChars > 0
  );
}

/**
 * Reads the model whitelist from SUMMARY_MODELS (JSON array), falling back to
 * DEFAULT_MODELS when the variable is unset — so the feature works out of the
 * box, and adding a model in production is just an env var change, not a
 * code change. Fails fast (like the rest of loadConfig()) if the variable is
 * set but malformed, instead of silently ignoring it.
 */
export function loadSummaryModels(raw: string | undefined): SummaryModelConfig[] {
  if (!raw || !raw.trim()) return DEFAULT_MODELS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Biến môi trường SUMMARY_MODELS không phải JSON hợp lệ.');
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every(isSummaryModelConfig)) {
    throw new Error(
      'Biến môi trường SUMMARY_MODELS phải là mảng JSON các {modelKey, label, hfModel, maxInputChars}.',
    );
  }
  return parsed;
}
