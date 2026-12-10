import { describe, expect, it } from 'vitest';
import { classifyFinding, type ClassifiableFinding } from '../src/core/priority.ts';

const dep = (over: Partial<ClassifiableFinding> = {}): ClassifiableFinding => ({
  ecosystem: 'npm',
  vulnId: 'GHSA-1',
  source: 'osv',
  severity: 'high',
  isKev: false,
  isDev: false,
  fixedIn: '1.2.3',
  ...over,
});

describe('classifyFinding', () => {
  it('urgent : paquet malveillant (MAL-), même sans correctif, même en dépendance de dev', () => {
    expect(classifyFinding(dep({ vulnId: 'MAL-2025-1234', fixedIn: null, severity: 'unknown' }))).toBe('urgent');
    expect(classifyFinding(dep({ vulnId: 'MAL-2025-1234', fixedIn: null, isDev: true }))).toBe('urgent');
    // Identifiant GHSA, alias MAL- : même traitement.
    expect(classifyFinding(dep({ vulnId: 'GHSA-xxxx', aliases: 'CVE-2025-1,MAL-2025-99', fixedIn: null }))).toBe('urgent');
    expect(classifyFinding(dep({ vulnId: 'GHSA-xxxx', aliases: 'CVE-2025-1', fixedIn: null }))).toBe('waiting');
  });

  it('urgent : critique ou haute avec un correctif', () => {
    expect(classifyFinding(dep({ severity: 'critical' }))).toBe('urgent');
    expect(classifyFinding(dep({ severity: 'high' }))).toBe('urgent');
  });

  it('urgent : faille exploitée (KEV), même sans correctif ni sévérité connue', () => {
    expect(classifyFinding(dep({ isKev: true, fixedIn: null, severity: 'low' }))).toBe('urgent');
    expect(classifyFinding(dep({ isKev: true, fixedIn: null, severity: 'unknown' }))).toBe('urgent');
  });

  it('action : moyenne avec un correctif', () => {
    expect(classifyFinding(dep({ severity: 'medium' }))).toBe('action');
  });

  it('info : faible avec un correctif', () => {
    expect(classifyFinding(dep({ severity: 'low' }))).toBe('info');
  });

  it('action : sévérité non publiée avec un correctif, jamais traitée comme faible', () => {
    expect(classifyFinding(dep({ severity: 'unknown' }))).toBe('action');
    expect(classifyFinding(dep({ severity: 'unknown', ecosystem: 'web', fixedIn: null, source: 'http' }))).toBe('action');
    // Sans correctif : surveillée comme les autres ; paquet malveillant : urgent quoi qu'il arrive.
    expect(classifyFinding(dep({ severity: 'unknown', fixedIn: null }))).toBe('waiting');
    expect(classifyFinding(dep({ vulnId: 'MAL-2026-7', severity: 'unknown', fixedIn: '2.0.0' }))).toBe('urgent');
  });

  it('waiting : faille de dépendance sans version corrigée, quelle que soit la sévérité', () => {
    for (const severity of ['critical', 'high', 'medium', 'low', 'unknown'] as const) {
      expect(classifyFinding(dep({ severity, fixedIn: null }))).toBe('waiting');
      expect(classifyFinding(dep({ severity, fixedIn: '' }))).toBe('waiting');
    }
    expect(
      classifyFinding(dep({ ecosystem: 'wp-plugin', source: 'wpvulnerability', vulnId: 'abc', fixedIn: null })),
    ).toBe('waiting');
  });

  it('dev : dépendance de développement, même critique ou exploitée', () => {
    expect(classifyFinding(dep({ isDev: true, severity: 'critical' }))).toBe('dev');
    expect(classifyFinding(dep({ isDev: true, isKev: true }))).toBe('dev');
    expect(classifyFinding(dep({ isDev: true, fixedIn: null }))).toBe('dev');
  });

  it('configuration du site (web) : toujours une action possible', () => {
    const web = (severity: ClassifiableFinding['severity']) =>
      classifyFinding(dep({ ecosystem: 'web', source: 'http', vulnId: 'DNS-DMARC-NONE', severity, fixedIn: null }));
    expect(web('low')).toBe('info');
    expect(web('medium')).toBe('action');
    expect(web('high')).toBe('urgent');
  });

  it('pseudo-failles (fin de support, cœur WordPress, plugin fermé) : jamais en attente', () => {
    const pseudo = (vulnId: string, source: string, severity: ClassifiableFinding['severity']) =>
      classifyFinding(dep({ vulnId, source, severity, fixedIn: null }));
    expect(pseudo('EOL-node-18', 'endoflife', 'high')).toBe('urgent');
    expect(pseudo('EOL-SOON-kirby-4', 'endoflife', 'medium')).toBe('action');
    expect(pseudo('WP-CORE-INSECURE', 'wordpress.org', 'high')).toBe('urgent');
    expect(pseudo('WP-CLOSED-wp-plugin-foo', 'wpvulnerability', 'medium')).toBe('action');
  });

  it('source inconnue sans correctif : classée par sévérité plutôt que masquée', () => {
    expect(classifyFinding(dep({ source: 'autre', fixedIn: null, severity: 'high' }))).toBe('urgent');
  });
});
