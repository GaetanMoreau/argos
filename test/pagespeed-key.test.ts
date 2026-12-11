import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deletePageSpeedKey, keyStatus, readPageSpeedKey, writePageSpeedKey } from '../src/core/pagespeed-key.ts';

const KEY = 'cle-de-test-00000000000000006789';
const tempKeyFile = () => join(mkdtempSync(join(tmpdir(), 'argos-key-')), 'data', 'pagespeed-key');

describe('clé PageSpeed', () => {
  it('variable d’environnement d’abord, puis le fichier', () => {
    const path = tempKeyFile();
    writePageSpeedKey(KEY, path);
    expect(readPageSpeedKey({ path, env: {} })).toEqual({ key: KEY, source: 'fichier' });
    expect(readPageSpeedKey({ path, env: { ARGOS_PAGESPEED_KEY: ' cle-env-000000000000000000 ' } })).toEqual({
      key: 'cle-env-000000000000000000',
      source: 'env',
    });
    // Variable vide : comme absente.
    expect(readPageSpeedKey({ path, env: { ARGOS_PAGESPEED_KEY: '' } })?.source).toBe('fichier');
  });

  it('aucune clé : null', () => {
    expect(readPageSpeedKey({ path: tempKeyFile(), env: {} })).toBeNull();
  });

  it.skipIf(process.platform === 'win32')('fichier créé en 0600, droits resserrés s’il existait déjà', () => {
    const path = tempKeyFile();
    writePageSpeedKey(KEY, path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    writeFileSync(path, 'ancienne', { mode: 0o644 });
    writePageSpeedKey(KEY, path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readFileSync(path, 'utf8').trim()).toBe(KEY);
  });

  it('refuse une clé invalide', () => {
    const path = tempKeyFile();
    expect(() => writePageSpeedKey('trop courte', path)).toThrow(/Clé API invalide/);
    expect(existsSync(path)).toBe(false);
  });

  it('suppression : sans effet si le fichier n’existe pas', () => {
    const path = tempKeyFile();
    writePageSpeedKey(KEY, path);
    deletePageSpeedKey(path);
    expect(existsSync(path)).toBe(false);
    expect(() => deletePageSpeedKey(path)).not.toThrow();
  });

  it('état exposé par l’API : existence, source et 4 derniers caractères, jamais la clé', () => {
    const path = tempKeyFile();
    expect(keyStatus({ path, env: {} })).toEqual({ configured: false, source: null, last4: null });
    writePageSpeedKey(KEY, path);
    const status = keyStatus({ path, env: {} });
    expect(status).toEqual({ configured: true, source: 'fichier', last4: '6789' });
    expect(JSON.stringify(status)).not.toContain(KEY.slice(0, 8));
    expect(keyStatus({ path, env: { ARGOS_PAGESPEED_KEY: 'cle-env-0000000000000000wxyz' } })).toEqual({
      configured: true,
      source: 'env',
      last4: 'wxyz',
    });
  });
});
