import { describe, expect, it } from 'vitest';
import { dataPrivacy } from '../src/core/platform.ts';

describe('dataPrivacy', () => {
  it('macOS et Linux : droits POSIX, lisible par le seul compte', () => {
    expect(dataPrivacy('darwin')).toBe('lisible par votre seul compte');
    expect(dataPrivacy('linux')).toBe('lisible par votre seul compte');
  });

  it('Windows : protégé seulement dans le dossier utilisateur', () => {
    expect(dataPrivacy('win32')).toBe('protégé des autres comptes si Argos est installé dans votre dossier utilisateur');
  });
});
