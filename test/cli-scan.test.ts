import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { argos, tempDb } from './helpers/cli.ts';

// Chaque test lance plusieurs vrais processus argos : bien plus que les 5 s par défaut sur un runner de CI chargé.
describe('argos scan', { timeout: 30_000 }, () => {
  it('sans site : sort avec 0 et affiche le résumé', () => {
    const run = argos(['scan'], tempDb());
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('0 site(s) scanné(s)');
    expect(run.stdout).toContain('Rien de nouveau.');
  });

  it('site en erreur : 0 avec --fail-on-urgent, 3 avec --fail-on-error ; résumé écrit dans data/logs/scan.log', () => {
    const db = tempDb();
    const project = mkdtempSync(join(tmpdir(), 'argos-projet-'));
    mkdirSync(join(project, 'vide'));
    expect(argos(['client', 'add', 'Client'], db).status).toBe(0);
    expect(argos(['site', 'add', '--client', 'Client', '--path', join(project, 'vide')], db).status).toBe(0);

    const run = argos(['scan', '--quiet', '--fail-on-urgent'], db);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('1 site(s) scanné(s), 1 en erreur');
    expect(run.stdout).toContain('[ERREUR] vide');
    const log = join(db, '..', 'logs', 'scan.log');
    expect(readFileSync(log, 'utf8')).toContain('[ERREUR] vide');

    expect(argos(['scan', '--quiet', '--fail-on-urgent', '--fail-on-error'], db).status).toBe(3);
  });

  it('--quiet : seulement le résumé, pas la progression site par site', () => {
    const db = tempDb();
    const project = mkdtempSync(join(tmpdir(), 'argos-projet-'));
    argos(['client', 'add', 'Client'], db);
    argos(['site', 'add', '--client', 'Client', '--path', project], db);
    const verbose = argos(['scan'], db);
    const quiet = argos(['scan', '--quiet'], db);
    expect(verbose.stdout).toMatch(/^✗ argos-projet-/m);
    expect(quiet.stdout).not.toMatch(/^✗ argos-projet-/m);
    expect(quiet.stdout).toContain('[ERREUR] argos-projet-');
  });

  it('base inaccessible : sort avec 1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'argos-cli-'));
    writeFileSync(join(dir, 'fichier'), '');
    const run = argos(['scan'], join(dir, 'fichier', 'argos.db'));
    expect(run.status).toBe(1);
    expect(existsSync(join(dir, 'fichier', 'argos.db'))).toBe(false);
  });

  it('l’option --notify n’existe plus', () => {
    expect(argos(['scan', '--notify'], tempDb()).status).toBe(1);
  });
});
