import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { vulnerabilities } from '../src/core/db/schema.ts';
import { applyNotificationMode, buildReport } from '../src/core/notify.ts';
import type { ScanResult } from '../src/core/scan.ts';
import { buildPlist, parseTime, scheduledNode, scheduledTime } from '../src/core/schedule.ts';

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
    expect(report.urgent?.short).toBe('site-b, site-a\nExploitée');
    expect(report.digest?.short).toBe('2 nouveauté(s) : site-a\n1 site(s) en erreur');
    expect(report.digest?.body).toContain('[ERREUR] site-c : Aucune stack reconnue');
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
    expect(report.digest?.short).toBe('Correctif disponible pour : b (site-a)');
    expect(report.digest?.body).toBe('[medium, correctif disponible] site-a · b@1.0 → 1.1\n   XSS');
  });

  it('paquet malveillant : urgent même sans correctif ni en dev, étiqueté comme tel', () => {
    const report = buildReport(db, [result('site-a', [finding('MAL-2025-1', 'evil', true, null)])]);
    expect(report.urgent?.body).toBe('[MALVEILLANT] site-a · evil@1.0\n   Paquet malveillant : à supprimer immédiatement');
  });

  it('rien à signaler → aucun message', () => {
    expect(buildReport(db, [result('site-a', [])])).toEqual({ urgent: null, digest: null });
  });

  it('réglage des notifications : urgences seulement, ou aucune', () => {
    const report = buildReport(db, [result('site-a', [finding('CRIT', 'b'), finding('MED', 'a')])]);
    expect(applyNotificationMode(report, 'all')).toEqual(report);
    expect(applyNotificationMode(report, 'urgent')).toEqual({ urgent: report.urgent, digest: null });
    expect(applyNotificationMode(report, 'none')).toEqual({ urgent: null, digest: null });
  });
});

describe('buildPlist', () => {
  it('planifie `scan --notify` à l’heure demandée', () => {
    const plist = buildPlist(7, 30);
    expect(plist).toContain('<string>scan</string>\n    <string>--notify</string>');
    expect(plist).toMatch(/<key>Hour<\/key>\s*<integer>7<\/integer>\s*<key>Minute<\/key>\s*<integer>30<\/integer>/);
  });

  it('l’heure se relit dans l’agent installé', () => {
    expect(scheduledTime(buildPlist(7, 5))).toBe('07:05');
    expect(scheduledTime(buildPlist(21, 30))).toBe('21:30');
    expect(scheduledTime('<plist></plist>')).toBeNull();
  });

  it('le Node de l’agent se relit pour détecter une réinstallation nécessaire', () => {
    expect(scheduledNode(buildPlist(9, 0))).toBe(process.execPath);
    expect(scheduledNode('<plist></plist>')).toBeNull();
  });

  it('heure saisie : HH:MM, rejetée sinon', () => {
    expect(parseTime(' 9:05 ')).toEqual([9, 5]);
    expect(() => parseTime('24:00')).toThrow('Heure invalide');
    expect(() => parseTime('9h')).toThrow('Heure invalide');
  });
});
