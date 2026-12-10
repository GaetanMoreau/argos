import { describe, expect, it } from 'vitest';
import { InputError } from '../src/core/sites.ts';
import { inputRecord, oneOf, optionalString, positiveInteger, withInput } from '../web/server/utils/input.ts';

describe('validation des entrées HTTP', () => {
  it('valide les objets et les identifiants positifs', () => {
    expect(inputRecord({ id: 2 })).toEqual({ id: 2 });
    expect(positiveInteger('12')).toBe(12);
    expect(() => inputRecord(null)).toThrow(/Corps JSON invalide/);
    expect(() => positiveInteger('1.5')).toThrow(/Identifiant invalide/);
    expect(() => positiveInteger('1e2')).toThrow(/Identifiant invalide/);
    expect(() => positiveInteger(-1)).toThrow(/Identifiant invalide/);
  });

  it('valide les chaînes optionnelles et les valeurs énumérées', () => {
    expect(optionalString(undefined, 'Nom')).toBeUndefined();
    expect(optionalString(null, 'Nom', true)).toBeNull();
    expect(oneOf('open', ['open', 'ignored'] as const, 'Statut')).toBe('open');
    expect(() => optionalString(3, 'Nom')).toThrow(/texte attendu/);
    expect(() => oneOf('fixed', ['open', 'ignored'] as const, 'Statut')).toThrow(/Statut invalide/);
  });

  it('transforme les erreurs de saisie du cœur en réponses 400', async () => {
    await expect(
      withInput(() => {
        throw new InputError('Saisie invalide');
      }),
    ).rejects.toMatchObject({ statusCode: 400, statusMessage: 'Saisie invalide' });
  });
});
