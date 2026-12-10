import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { clients, findingEvents, findings, scans, sites, vulnerabilities } from '../src/core/db/schema.ts';
import { recentChanges } from '../src/core/changes.ts';

describe('recentChanges', () => {
  const db = openDb(':memory:');
  const client = db.insert(clients).values({ name: 'Atelier' }).returning().get();
  const site = db.insert(sites).values({ clientId: client.id, name: 'Boutique', path: '/tmp/boutique' }).returning().get();
  const archived = db.insert(sites).values({ clientId: client.id, name: 'Ancien', path: '/tmp/ancien', archived: true }).returning().get();
  const scan = (siteId: number, at: string) =>
    db.insert(scans).values({ siteId, status: 'ok', startedAt: new Date(at), finishedAt: new Date(at) }).returning().get().id;
  const older = scan(site.id, '2026-12-08T09:00:00Z');
  const last = scan(site.id, '2026-12-09T09:00:00Z');
  const archivedScan = scan(archived.id, '2026-12-09T09:00:00Z');

  db.insert(vulnerabilities)
    .values([
      { id: 'KEV-1', source: 'osv', severity: 'medium', summary: 'Exploitée', isKev: true },
      { id: 'MED-1', source: 'osv', severity: 'medium', summary: 'XSS' },
      { id: 'MED-2', source: 'osv', severity: 'high', summary: 'RCE' },
      { id: 'MAL-2026-1', source: 'osv', severity: 'critical', summary: 'Paquet malveillant' },
      { id: 'TLS-EXPIRING-30', source: 'http', severity: 'medium', summary: 'Certificat HTTPS bientôt expiré : 12 jours' },
    ])
    .run();
  const finding = (vulnerabilityId: string, componentName: string, extra: Partial<typeof findings.$inferInsert> = {}, siteId = site.id) =>
    db
      .insert(findings)
      .values({ siteId, ecosystem: 'npm', componentName, version: '1.0', vulnerabilityId, fixedIn: '1.1', ...extra })
      .returning()
      .get().id;
  const event = (scanId: number, findingId: number, kind: 'opened' | 'reopened' | 'fix_available' | 'fixed') =>
    db.insert(findingEvents).values({ scanId, findingId, kind }).run();

  event(last, finding('KEV-1', 'laravel/framework', { ecosystem: 'packagist' }), 'opened');
  event(last, finding('MED-1', 'lodash'), 'opened');
  event(last, finding('MED-2', 'lodash'), 'reopened');
  event(last, finding('MED-1', 'vite', { isDev: true }), 'opened');
  event(last, finding('MAL-2026-1', 'evil', { isDev: true, fixedIn: null }), 'opened');
  event(last, finding('MED-1', 'axios', { status: 'ignored' }), 'opened');
  event(last, finding('MED-1', 'gsap', { status: 'fixed' }), 'fixed');
  event(last, finding('TLS-EXPIRING-30', 'boutique.example', { ecosystem: 'web', status: 'fixed' }), 'fixed');
  event(older, finding('MED-2', 'ancienne', { status: 'fixed' }), 'fixed');
  event(archivedScan, finding('MED-1', 'lodash', {}, archived.id), 'opened');

  it('dernier scan de chaque site actif : une ligne par composant et type, urgences d’abord, corrections à la fin', () => {
    expect(recentChanges(db).map(({ tone, text }) => [tone, text])).toEqual([
      ['critical', 'Faille exploitée dans laravel/framework'],
      ['critical', '2 nouvelles failles dans lodash'],
      ['critical', 'Paquet malveillant : evil'],
      ['ok', 'Faille corrigée dans gsap'],
      ['ok', 'Certificat HTTPS renouvelé'],
    ]);
    expect(recentChanges(db)[0]).toMatchObject({ at: '2026-12-09T09:00:00.000Z', site: 'Boutique', client: 'Atelier' });
  });
});
