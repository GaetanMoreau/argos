import { describe, expect, it } from 'vitest';
import { SEVERITY_LABELS } from '../src/core/severity-format.ts';

describe('libellés de sévérité', () => {
  it('inconnue : « sévérité non publiée », jamais confondue avec faible', () => {
    expect(SEVERITY_LABELS.unknown).toBe('Sévérité non publiée');
    expect(SEVERITY_LABELS.unknown).not.toBe(SEVERITY_LABELS.low);
  });
});
