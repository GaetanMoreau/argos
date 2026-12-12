import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = join(import.meta.dirname, '../../src/cli/index.ts');

/** Lance la vraie commande sur une base de test, sans clé PageSpeed héritée de l'environnement. */
export function argos(args: string[], db: string, { input, env = {} }: { input?: string; env?: NodeJS.ProcessEnv } = {}) {
  const full: NodeJS.ProcessEnv = { ...process.env, ARGOS_DB: db, ...env };
  if (!('ARGOS_PAGESPEED_KEY' in env)) delete full.ARGOS_PAGESPEED_KEY;
  return spawnSync(process.execPath, [cli, ...args], { env: full, input, encoding: 'utf8', timeout: 30_000 });
}

export const tempDb = () => join(mkdtempSync(join(tmpdir(), 'argos-cli-')), 'data', 'argos.db');
