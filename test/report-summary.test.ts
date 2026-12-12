import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { vulnerabilities } from '../src/core/db/schema.ts';
import { buildReport, formatSummary, scanExitCode } from '../src/core/report-summary.ts';
import type { ScanResult } from '../src/core/scan.ts';

describe('buildReport', () => {
  const db = openDb(':memory:');
  db.insert(vulnerabilities)
    .values([
      { id: 'CRIT', source: 'osv', severity: 'critical', summary: 'RCE' },
      { id: 'MED', source: 'osv', severity: 'medium', summary: 'XSS' },
      { id: 'KEV', source: 'osv', severity: 'medium', summary: 'Exploitée', isKev: true },
      { id: 'DEV', source: 'osv', severity: 'critical', summary: 'Outil de build' },
      { id: 'NOFIX', source: 'osv', severity: 'critical', summary: 'Sans correctif' },
      { id: 'MAL-2025-1', source: 'osv', severity: 'critical', summary: 'Paquet malveillant : à supprimer immédiatement' },
    ])
    .run();

  const finding = (vulnerabilityId: string, componentName: string, isDev = false, fixedIn: string | null = '1.1') =>
    ({ vulnerabilityId, componentName, ecosystem: 'npm', version: '1.0', isDev, fixedIn }) as ScanResult['opened'][number];
  const result = (name: string, opened: ScanResult['opened'], error?: string, fixAvailable: ScanResult['opened'] = []) =>
    ({ site: { name }, opened, fixAvailable, error, components: 1, untracked: 0, fixed: 0 }) as ScanResult;

  it('sépare urgences (critical/high/KEV hors dev) et résumé', () => {
    const report = buildReport(db, [
      result('site-a', [finding('MED', 'a'), finding('CRIT', 'b'), finding('DEV', 'vite', true)]),
      result('site-b', [finding('KEV', 'c')]),
      result('site-c', [], 'Aucune stack reconnue'),
    ]);
    expect(report.urgent?.title).toBe('⚠ 2 alerte(s) urgente(s)');
    expect(report.urgent?.body).toBe(
      '[EXPLOITÉE] site-b · c@1.0 → 1.1\n   Exploitée\n[critical] site-a · b@1.0 → 1.1\n   RCE',
    );
    expect(report.digest?.body).toBe(
      '[critical] site-a · vite@1.0 → 1.1\n   Outil de build\n[medium] site-a · a@1.0 → 1.1\n   XSS\n[ERREUR] site-c : Aucune stack reconnue',
    );
  });

  it('faille sans correctif publié : jamais urgente, signalée dans le résumé', () => {
    const report = buildReport(db, [result('site-a', [finding('NOFIX', 'a', false, null)])]);
    expect(report.urgent).toBeNull();
    expect(report.digest?.body).toBe('[critical, sans correctif] site-a · a@1.0\n   Sans correctif');
  });

  it('correctif publié : urgent si la faille le devient, sinon dans le résumé', () => {
    const report = buildReport(db, [
      result('site-a', [], undefined, [finding('NOFIX', 'a', false, '2.0'), finding('MED', 'b', false, '1.1')]),
    ]);
    expect(report.urgent?.title).toBe('⚠ 1 alerte(s) urgente(s)');
    expect(report.urgent?.body).toBe('[critical, correctif disponible] site-a · a@1.0 → 2.0\n   Sans correctif');
    expect(report.digest?.body).toBe('[medium, correctif disponible] site-a · b@1.0 → 1.1\n   XSS');
  });

  it('paquet malveillant : urgent même sans correctif ni en dev, étiqueté comme tel', () => {
    const report = buildReport(db, [result('site-a', [finding('MAL-2025-1', 'evil', true, null)])]);
    expect(report.urgent?.body).toBe('[MALVEILLANT] site-a · evil@1.0\n   Paquet malveillant : à supprimer immédiatement');
  });

  it('rien à signaler → aucun message', () => {
    expect(buildReport(db, [result('site-a', [])])).toEqual({ urgent: null, digest: null });
  });

  it('résumé texte : urgences d’abord, puis le reste', () => {
    const results = [result('site-a', [finding('MED', 'a'), finding('CRIT', 'b')]), result('site-c', [], 'Aucune stack reconnue')];
    const text = formatSummary(buildReport(db, results), results);
    expect(text).toBe(
      [
        '2 site(s) scanné(s), 1 en erreur',
        '',
        '⚠ 1 alerte(s) urgente(s)',
        '[critical] site-a · b@1.0 → 1.1\n   RCE',
        '',
        'Argos : résumé du scan',
        '[medium] site-a · a@1.0 → 1.1\n   XSS\n[ERREUR] site-c : Aucune stack reconnue',
      ].join('\n'),
    );
  });

  it('résumé texte : rien de nouveau', () => {
    const results = [result('site-a', [])];
    expect(formatSummary(buildReport(db, results), results)).toBe('1 site(s) scanné(s)\n\nRien de nouveau.');
  });

  it('code de sortie : 2 pour une urgence seulement avec --fail-on-urgent', () => {
    const urgent = buildReport(db, [result('site-a', [finding('CRIT', 'b')])]);
    const calm = buildReport(db, [result('site-a', [finding('MED', 'a')], 'erreur')]);
    const ok = [result('site-a', [])];
    expect(scanExitCode(urgent, ok, { failOnUrgent: true })).toBe(2);
    expect(scanExitCode(urgent, ok, {})).toBe(0);
    expect(scanExitCode(calm, ok, { failOnUrgent: true })).toBe(0);
  });

  it('code de sortie : 3 pour un site en erreur seulement avec --fail-on-error ; 2 prioritaire', () => {
    const errored = [result('site-a', []), result('site-b', [], 'Aucune stack reconnue')];
    const ok = [result('site-a', [])];
    const urgent = buildReport(db, [result('site-a', [finding('CRIT', 'b')])]);
    const calm = buildReport(db, errored);
    expect(scanExitCode(calm, errored, { failOnError: true })).toBe(3);
    expect(scanExitCode(calm, errored, {})).toBe(0);
    expect(scanExitCode(calm, ok, { failOnError: true })).toBe(0);
    expect(scanExitCode(urgent, errored, { failOnUrgent: true, failOnError: true })).toBe(2);
    expect(scanExitCode(urgent, errored, { failOnError: true })).toBe(3);
  });
});
