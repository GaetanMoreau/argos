import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const cli = join(import.meta.dirname, '../src/cli/index.ts');

/** Lance la vraie commande sur une base de test, sans réseau (aucun site scannable ne va jusqu'aux bases de failles). */
function argos(args: string[], db: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, ARGOS_DB: db };
  delete env.ARGOS_PAGESPEED_KEY;
  return spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8', timeout: 30_000 });
}

const tempDb = () => join(mkdtempSync(join(tmpdir(), 'argos-cli-')), 'data', 'argos.db');

describe('argos scan', () => {
  it('sans site : sort avec 0 et affiche le résumé', () => {
    const run = argos(['scan'], tempDb());
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('0 site(s) scanné(s)');
    expect(run.stdout).toContain('Rien de nouveau.');
  });

  it('site en erreur : 0, même avec --fail-on-urgent ; résumé écrit dans data/logs/scan.log', () => {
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
