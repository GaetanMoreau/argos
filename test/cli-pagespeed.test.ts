import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { argos, tempDb } from './helpers/cli.ts';

const KEY = 'cle-de-test-00000000000000006789';

// Chaque test lance plusieurs vrais processus argos : bien plus que les 5 s par défaut sur un runner de CI chargé.
describe('argos pagespeed key', { timeout: 30_000 }, () => {
  it('sans argument : lit la clé sur l’entrée (saisie masquée au terminal) et l’écrit dans data/pagespeed-key', () => {
    const db = tempDb();
    const run = argos(['pagespeed', 'key'], db, { input: `${KEY}\n` });
    expect(run.status).toBe(0);
    expect(run.stdout).not.toContain(KEY);
    expect(readFileSync(join(db, '..', 'pagespeed-key'), 'utf8').trim()).toBe(KEY);
  });

  it('avec la clé en argument : toujours accepté', () => {
    const db = tempDb();
    expect(argos(['pagespeed', 'key', KEY], db).status).toBe(0);
    expect(readFileSync(join(db, '..', 'pagespeed-key'), 'utf8').trim()).toBe(KEY);
  });

  it('clé invalide : refusée avec le code 1', () => {
    const run = argos(['pagespeed', 'key'], tempDb(), { input: 'courte\n' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Clé API invalide');
  });

  it('l’aide signale le risque de l’historique du shell', () => {
    expect(argos(['pagespeed', 'key', '--help'], tempDb()).stdout).toMatch(/historique/);
  });
});
