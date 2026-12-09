import { describe, expect, it } from 'vitest';
import { worstStatus } from '../src/core/site-status.ts';

describe('worstStatus', () => {
  it('retient l’état le plus grave des sites d’un client', () => {
    expect(worstStatus(['ok', 'warning', 'critical'])).toBe('critical');
    expect(worstStatus(['ok', 'warning'])).toBe('warning');
    expect(worstStatus(['ok', 'ok'])).toBe('ok');
  });

  it('un site jamais scanné ou en erreur empêche le client de paraître sain', () => {
    expect(worstStatus(['ok', 'unknown'])).toBe('unknown');
    expect(worstStatus(['warning', 'unknown'])).toBe('warning');
    expect(worstStatus([])).toBe('unknown');
  });
});
