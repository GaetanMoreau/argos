import { appendFileSync, chmodSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from './db/index.ts';

export const logPath = join(dataDir, 'logs/scan.log');

/** Ajoute une entrée au journal des scans : dossier en 700 et fichier en 600, comme la base. */
export function appendScanLog(text: string, path = logPath) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  appendFileSync(path, `${text}\n\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}
