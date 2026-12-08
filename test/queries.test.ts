import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { clients, findings, scans, sites, vulnerabilities } from '../src/core/db/schema.ts';
import { overview, siteDetail } from '../src/core/queries.ts';

type Vuln = typeof vulnerabilities.$inferInsert;
type Row = { vuln: Vuln; ecosystem?: string; fixedIn?: string | null; isDev?: boolean; status?: 'open' | 'ignored' | 'fixed' };

/** Un site scanné avec succès et les findings donnés. */
function siteWith(rows: Row[], url: string | null = null) {
  const db = openDb(':memory:');
  const client = db.insert(clients).values({ name: 'Client' }).returning().get();
  const site = db.insert(sites).values({ clientId: client.id, name: 'site', path: '/tmp/argos-inexistant', url }).returning().get();
  db.insert(scans).values({ siteId: site.id, status: 'ok' }).run();
  for (const [i, r] of rows.entries()) {
    db.insert(vulnerabilities).values(r.vuln).onConflictDoNothing().run();
    db.insert(findings)
      .values({
        siteId: site.id,
        ecosystem: r.ecosystem ?? 'npm',
        componentName: `pkg-${i}`,
        version: '1.0.0',
        vulnerabilityId: r.vuln.id,
        fixedIn: r.fixedIn === undefined ? '1.0.1' : r.fixedIn,
        isDev: r.isDev ?? false,
        status: r.status ?? 'open',
      })
      .run();
  }
  const view = () => overview(db).clients[0].sites[0];
  return { db, siteId: site.id, view };
}

const osv = (id: string, severity: Vuln['severity'], isKev = false): Vuln => ({ id, source: 'osv', severity, isKev });

describe('état des sites', () => {
  it('seulement des failles sans correctif (hors KEV) : vert, avec le nombre en attente', () => {
    const { db, siteId, view } = siteWith([
      { vuln: osv('GHSA-C', 'critical'), fixedIn: null },
      { vuln: osv('GHSA-H', 'high'), fixedIn: null },
    ]);
    expect(view().status).toBe('ok');
    expect(view().counts).toMatchObject({ waiting: 2, urgent: 0, critical: 0, high: 0, total: 2 });
    expect(siteDetail(db, siteId)!.site.status).toBe('ok');
    expect(siteDetail(db, siteId)!.counts.waiting).toBe(2);
    expect(overview(db).totals).toMatchObject({ critical: 0, warning: 0, openFindings: 0, waiting: 2 });
  });

  it('DMARC absent seul : vert', () => {
    const { view } = siteWith([
      { vuln: { id: 'DNS-DMARC-NONE', source: 'http', severity: 'low' }, ecosystem: 'web', fixedIn: null },
    ]);
    expect(view().status).toBe('ok');
    expect(view().counts).toMatchObject({ info: 1, low: 1 });
  });

  it('faille moyenne corrigeable : orange', () => {
    expect(siteWith([{ vuln: osv('GHSA-M', 'medium') }]).view().status).toBe('warning');
  });

  it('faille haute corrigeable : rouge, comptée comme urgente', () => {
    const { db, view } = siteWith([{ vuln: osv('GHSA-H', 'high') }, { vuln: osv('GHSA-W', 'critical'), fixedIn: null }]);
    expect(view().status).toBe('critical');
    expect(view().counts).toMatchObject({ urgent: 1, high: 1, critical: 0, waiting: 1 });
    expect(overview(db).totals).toMatchObject({ critical: 1, openFindings: 1, waiting: 1 });
  });

  it('faille exploitée sans correctif : rouge', () => {
    expect(siteWith([{ vuln: osv('GHSA-K', 'low', true), fixedIn: null }]).view().status).toBe('critical');
  });

  it('plugin fermé et fin de support : signalés même sans version corrigée', () => {
    expect(
      siteWith([{ vuln: { id: 'WP-CLOSED-wp-plugin-x', source: 'wpvulnerability', severity: 'medium' }, ecosystem: 'wp-plugin', fixedIn: null }])
        .view().status,
    ).toBe('warning');
    expect(
      siteWith([{ vuln: { id: 'EOL-php-7.4', source: 'endoflife', severity: 'high' }, ecosystem: 'runtime', fixedIn: null }]).view().status,
    ).toBe('critical');
  });

  it('dépendances de dev et failles ignorées : sans effet', () => {
    const { view } = siteWith([
      { vuln: osv('GHSA-D', 'critical', true), isDev: true },
      { vuln: osv('GHSA-I', 'critical'), status: 'ignored' },
    ]);
    expect(view().status).toBe('ok');
    expect(view().counts).toMatchObject({ dev: 1, total: 1, critical: 0, kev: 0 });
  });

  it('chaque faille de la fiche site porte sa catégorie', () => {
    const { db, siteId } = siteWith([{ vuln: osv('GHSA-W', 'high'), fixedIn: null }, { vuln: osv('GHSA-M', 'medium') }]);
    const byId = Object.fromEntries(siteDetail(db, siteId)!.findings.map((f) => [f.vulnId, f.priority]));
    expect(byId).toEqual({ 'GHSA-W': 'waiting', 'GHSA-M': 'action' });
  });
});

describe('indicateurs configuration et dépendances', () => {
  const web = (id: string, severity: Vuln['severity']): Row => ({
    vuln: { id, source: 'http', severity },
    ecosystem: 'web',
    fixedIn: null,
  });

  it('chacun son état, l’état global est le plus grave des deux', () => {
    const { db, siteId, view } = siteWith([web('WEB-NO-HTTPS-REDIRECT', 'medium'), { vuln: osv('GHSA-H', 'high') }], 'https://a.fr');
    expect(view().indicators).toEqual({ config: 'warning', deps: 'critical' });
    expect(view().status).toBe('critical');
    expect(siteDetail(db, siteId)!.site.indicators).toEqual({ config: 'warning', deps: 'critical' });
  });

  it('configuration urgente, dépendances en attente de correctif', () => {
    const { view } = siteWith([web('TLS-EXPIRED', 'critical'), { vuln: osv('GHSA-W', 'critical'), fixedIn: null }], 'https://a.fr');
    expect(view().indicators).toEqual({ config: 'critical', deps: 'ok' });
  });

  it('site sans URL : configuration non vérifiée', () => {
    expect(siteWith([]).view().indicators).toEqual({ config: null, deps: 'ok' });
  });

  it('site jamais scanné : les deux inconnus', () => {
    const { db } = siteWith([], 'https://a.fr');
    db.delete(scans).run();
    expect(overview(db).clients[0].sites[0].indicators).toEqual({ config: 'unknown', deps: 'unknown' });
  });
});

describe('tri des failles', () => {
  it('EPSS départage à sévérité égale, sans passer devant KEV ni une sévérité plus haute', () => {
    const { db, siteId } = siteWith([
      { vuln: { ...osv('HIGH-BAS', 'high'), epss: 0.001, epssPercentile: 0.2 } },
      { vuln: { ...osv('MEDIUM-HAUT', 'medium'), epss: 0.9, epssPercentile: 0.999 } },
      { vuln: osv('HIGH-SANS', 'high') },
      { vuln: { ...osv('HIGH-HAUT', 'high'), epss: 0.4, epssPercentile: 0.98 } },
      { vuln: osv('KEV', 'low', true) },
      { vuln: { ...osv('CRITICAL', 'critical'), epss: 0.0001, epssPercentile: 0.01 } },
    ]);
    const detail = siteDetail(db, siteId)!;
    expect(detail.findings.map((f) => f.vulnId)).toEqual(['KEV', 'CRITICAL', 'HIGH-HAUT', 'HIGH-BAS', 'HIGH-SANS', 'MEDIUM-HAUT']);
    expect(detail.findings.find((f) => f.vulnId === 'HIGH-HAUT')).toMatchObject({ epss: 0.4, epssPercentile: 0.98 });
  });
});
