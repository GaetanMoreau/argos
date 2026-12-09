import { describe, expect, it } from 'vitest';
import { SEVERITY_LABELS, severityCount } from '../src/core/severity-format.ts';

describe('libellés de sévérité', () => {
  it('inconnue : « sévérité non publiée », jamais confondue avec faible', () => {
    expect(SEVERITY_LABELS.unknown).toBe('Sévérité non publiée');
    expect(SEVERITY_LABELS.unknown).not.toBe(SEVERITY_LABELS.low);
  });

  it('rapport client : décompte en français courant', () => {
    expect(severityCount('high', 3)).toBe('3 importants');
    expect(severityCount('low', 1)).toBe('1 mineur');
    expect(severityCount('unknown', 2)).toBe('2 de sévérité non publiée');
  });
});
