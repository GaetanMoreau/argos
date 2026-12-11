import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from './db/index.ts';
import { InputError } from './sites.ts';

/** Variable d'environnement prioritaire sur le fichier : la clé reste hors du disque. */
export const KEY_ENV = 'ARGOS_PAGESPEED_KEY';
/** Dans le dossier de données d'Argos, exclu de Git ; jamais dans la base, les journaux ni le SBOM. */
export const keyPath = join(dataDir, 'pagespeed-key');

export type KeySource = 'env' | 'fichier';

interface KeyLocation {
  path?: string;
  env?: NodeJS.ProcessEnv;
}

export function readPageSpeedKey({ path = keyPath, env = process.env }: KeyLocation = {}): { key: string; source: KeySource } | null {
  const fromEnv = env[KEY_ENV]?.trim();
  if (fromEnv) return { key: fromEnv, source: 'env' };
  if (!existsSync(path)) return null;
  const fromFile = readFileSync(path, 'utf8').trim();
  return fromFile ? { key: fromFile, source: 'fichier' } : null;
}

/** Une clé Google (« AIza… ») : lettres, chiffres, tirets et soulignés. */
export function validKey(key: string): string {
  const clean = key.trim();
  if (!/^[\w-]{20,}$/.test(clean)) throw new InputError('Clé API invalide (attendu : AIza…)');
  return clean;
}

/**
 * Fichier en 0600, lisible par le seul compte courant ; un fichier existant est resserré avant d'être réécrit.
 * Sous Windows, ces droits sont sans effet : seul le dossier utilisateur protège le fichier (voir `dataPrivacy`).
 */
export function writePageSpeedKey(key: string, path = keyPath) {
  const clean = validKey(key);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (existsSync(path)) chmodSync(path, 0o600);
  writeFileSync(path, `${clean}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function deletePageSpeedKey(path = keyPath) {
  rmSync(path, { force: true });
}

/** Ce que l'interface peut savoir de la clé : si elle existe, d'où elle vient et ses 4 derniers caractères. */
export function keyStatus(location: KeyLocation = {}) {
  const found = readPageSpeedKey(location);
  return { configured: Boolean(found), source: found?.source ?? null, last4: found ? found.key.slice(-4) : null };
}
