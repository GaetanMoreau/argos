import { describe, expect, it } from 'vitest';
import { openCommand, parsePort } from '../src/cli/system.ts';

describe('ouverture du navigateur', () => {
  it('refuse toute autre adresse que l’interface locale (cmd interprète ses arguments)', () => {
    expect(() => openCommand('http://localhost:4000&calc', 'win32')).toThrow();
    expect(() => openCommand('https://exemple.fr', 'darwin')).toThrow();
  });
});

describe('port de l’interface', () => {
  it('entier entre 1 et 65535', () => {
    expect(parsePort('4000')).toBe('4000');
    expect(() => parsePort('4000&calc')).toThrow(/Port invalide/);
    expect(() => parsePort('70000')).toThrow(/Port invalide/);
    expect(() => parsePort('0')).toThrow(/Port invalide/);
  });
});
