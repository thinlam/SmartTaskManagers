import { describe, expect, it } from 'vitest';
import { loadSummaryModels } from './summaryModels.js';

describe('loadSummaryModels', () => {
  it('falls back to the default whitelist when unset', () => {
    const models = loadSummaryModels(undefined);
    expect(models.map((m) => m.modelKey)).toEqual(['gemma-3-12b-it', 'qwen3-32b']);
  });

  it('falls back to the default whitelist for a blank string', () => {
    expect(loadSummaryModels('   ')).toHaveLength(2);
  });

  it('parses a valid override', () => {
    const models = loadSummaryModels(
      JSON.stringify([
        { modelKey: 'x', label: 'X', hfModel: 'org/x', maxInputChars: 1000 },
      ]),
    );
    expect(models).toEqual([{ modelKey: 'x', label: 'X', hfModel: 'org/x', maxInputChars: 1000 }]);
  });

  it('throws on invalid JSON', () => {
    expect(() => loadSummaryModels('not json')).toThrow();
  });

  it('throws on an empty array', () => {
    expect(() => loadSummaryModels('[]')).toThrow();
  });

  it('throws when an entry is missing a required field', () => {
    expect(() => loadSummaryModels(JSON.stringify([{ modelKey: 'x', label: 'X' }]))).toThrow();
  });
});
