import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inventoryOf } from '../src/core/scan.ts';
import { scanErrorReason } from '../src/core/scan-error.ts';

function project(files: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'argos-scan-error-'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(content));
  return dir;
}

async function reasonOf(dir: string) {
  const message = await inventoryOf(dir).then(
    () => null,
    (err: Error) => err.message,
  );
  expect(message).toContain(dir);
  return scanErrorReason(message);
}

describe('scanErrorReason', () => {
  it('messages réels de l’inventaire : la cause sans le chemin', async () => {
    expect(await reasonOf(project({}))).toBe('aucune stack reconnue');
    expect(await reasonOf(project({ 'package.json': { dependencies: { vue: '^3.5.0' } } }))).toBe('aucun lockfile');
    expect(await reasonOf(project({ 'composer.json': { require: { 'laravel/framework': '^11.0' } } }))).toBe('aucun composer.lock');
  });

  it('erreurs système et réseau', () => {
    expect(scanErrorReason("EACCES: permission denied, open '/Users/moi/Sites/a/package-lock.json'")).toBe('accès refusé');
    expect(scanErrorReason("ENOENT: no such file or directory, open '/Users/moi/Sites/a/wp-includes/version.php'")).toBe(
      'fichier introuvable',
    );
    expect(scanErrorReason('POST https://api.osv.dev/v1/querybatch → HTTP 503')).toBe('service en ligne injoignable');
    expect(scanErrorReason('fetch failed')).toBe('service en ligne injoignable');
    expect(scanErrorReason('Workspace apps/web absent du package-lock.json')).toBe('workspace absent du lockfile');
  });

  it('cause inconnue ou absente : null, le détail reste sur la fiche', () => {
    expect(scanErrorReason('Unexpected token } in JSON at position 42')).toBeNull();
    expect(scanErrorReason(null)).toBeNull();
    expect(scanErrorReason('')).toBeNull();
  });
});
