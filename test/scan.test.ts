import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/core/db/index.ts';
import { clients, findingEvents, findings, httpCache, scans, sites, vulnerabilities } from '../src/core/db/schema.ts';
import type { Fetch } from '../src/core/http.ts';
import { scanSite } from '../src/core/scan.ts';

/** Faux OSV : `vulnerable` associe `nom@version` à des identifiants de failles. */
function fakeOsv(vulnerable: Record<string, string[]>, fixed: string | null = '3.12.4'): Fetch {
  return (async (url: string, init?: RequestInit) => {
    const json = (body: unknown) => new Response(JSON.stringify(body));
    if (url.endsWith('/querybatch')) {
      const { queries } = JSON.parse(String(init?.body));
      return json({
        results: queries.map((q: any) => ({ vulns: (vulnerable[`${q.package.name}@${q.version}`] ?? []).map((id) => ({ id })) })),
      });
    }
    const id = url.split('/').pop()!;
    return json({
      id,
      summary: `Faille ${id}`,
      database_specific: { severity: 'HIGH' },
      affected: [...new Set(Object.keys(vulnerable).map((k) => k.slice(0, k.lastIndexOf('@'))))].map((name) => ({
        package: { ecosystem: 'npm', name },
        ranges: [{ events: [{ introduced: '0' }, ...(fixed ? [{ fixed }] : [])] }],
      })),
    });
  }) as Fetch;
}

function writeProject(dir: string, nuxtVersion: string) {
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { nuxt: '^3' } }));
  writeFileSync(
    join(dir, 'package-lock.json'),
    JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/nuxt': { version: nuxtVersion } } }),
  );
}

describe('scanSite', () => {
  let db: Db;
  let dir: string;
  let site: typeof sites.$inferSelect;

  beforeEach(() => {
    db = openDb(':memory:');
    dir = mkdtempSync(join(tmpdir(), 'argos-'));
    const client = db.insert(clients).values({ name: 'Moi' }).returning().get();
    site = db.insert(sites).values({ clientId: client.id, name: 'site', path: dir }).returning().get();
  });

  it('ouvre, conserve puis ferme une faille au fil des scans', async () => {
    const fetcher = fakeOsv({ 'nuxt@3.10.0': ['GHSA-1'] });

    writeProject(dir, '3.10.0');
    const first = await scanSite(db, site, { fetcher });
    expect(first.error).toBeUndefined();
    expect(first.opened.map((f) => [f.componentName, f.vulnerabilityId, f.fixedIn])).toEqual([['nuxt', 'GHSA-1', '3.12.4']]);
    expect(db.select().from(sites).where(eq(sites.id, site.id)).get()?.stack).toBe('nuxt');

    const second = await scanSite(db, site, { fetcher });
    expect(second.opened).toEqual([]);

    writeProject(dir, '3.12.4');
    const third = await scanSite(db, site, { fetcher });
    expect(third.fixed).toBe(1);
    expect(db.select().from(findings).get()?.status).toBe('fixed');

    // L'historique garde ce que chaque scan a ouvert et corrigé.
    const counts = db.select({ opened: scans.opened, fixed: scans.fixed }).from(scans).orderBy(scans.id).all();
    expect(counts).toEqual([
      { opened: 1, fixed: 0 },
      { opened: 0, fixed: 0 },
      { opened: 0, fixed: 1 },
    ]);
    // Et chaque changement, faille par faille, pour le panneau « Depuis le dernier scan ».
    expect(db.select({ scanId: findingEvents.scanId, kind: findingEvents.kind }).from(findingEvents).orderBy(findingEvents.scanId).all()).toEqual([
      { scanId: 1, kind: 'opened' },
      { scanId: 3, kind: 'fixed' },
    ]);
  });

  it('un scan en erreur n’ouvre ni ne corrige rien', async () => {
    const result = await scanSite(db, site, { fetcher: fakeOsv({}) }); // dossier vide : aucune stack reconnue
    expect(result.error).toBeDefined();
    expect(db.select({ opened: scans.opened, fixed: scans.fixed }).from(scans).get()).toEqual({ opened: 0, fixed: 0 });
  });

  it('ne ré-alerte pas une faille ignorée, ré-alerte une faille réapparue', async () => {
    const fetcher = fakeOsv({ 'nuxt@3.10.0': ['GHSA-1', 'GHSA-2'] });
    writeProject(dir, '3.10.0');
    await scanSite(db, site, { fetcher });
    db.update(findings).set({ status: 'ignored', note: 'pas exposé' }).where(eq(findings.vulnerabilityId, 'GHSA-1')).run();
    db.update(findings).set({ status: 'fixed' }).where(eq(findings.vulnerabilityId, 'GHSA-2')).run();

    const again = await scanSite(db, site, { fetcher });
    expect(again.opened.map((f) => f.vulnerabilityId)).toEqual(['GHSA-2']);
    expect(db.select({ kind: findingEvents.kind }).from(findingEvents).where(eq(findingEvents.scanId, 2)).all()).toEqual([{ kind: 'reopened' }]);
    expect(db.select().from(findings).where(eq(findings.vulnerabilityId, 'GHSA-1')).get()?.status).toBe('ignored');
  });

  it('marque les failles présentes dans le catalogue CISA KEV via leurs alias', async () => {
    const osv = fakeOsv({ 'nuxt@3.10.0': ['GHSA-1'] });
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes('cisa.gov')) return new Response(JSON.stringify({ vulnerabilities: [{ cveID: 'CVE-2024-1' }] }));
      const res = await osv(url, init);
      if (!url.includes('/vulns/')) return res;
      return new Response(JSON.stringify({ ...(await res.json()), aliases: ['CVE-2024-1'] }));
    }) as Fetch;
    writeProject(dir, '3.10.0');
    await scanSite(db, site, { fetcher });
    expect(db.select().from(vulnerabilities).where(eq(vulnerabilities.id, 'GHSA-1')).get()?.isKev).toBe(true);
  });

  it('score EPSS via les alias CVE : enregistré, conservé si FIRST ne répond pas, effacé s’il disparaît', async () => {
    const osv = fakeOsv({ 'nuxt@3.10.0': ['GHSA-1'] });
    const withEpss = (first: () => Response) =>
      (async (url: string, init?: RequestInit) => {
        if (url.includes('api.first.org')) return first();
        const res = await osv(url, init);
        if (!url.includes('/vulns/')) return res;
        return new Response(JSON.stringify({ ...(await res.json()), aliases: ['CVE-2024-1'] }));
      }) as Fetch;
    const epss = () => db.select().from(vulnerabilities).where(eq(vulnerabilities.id, 'GHSA-1')).get();
    writeProject(dir, '3.10.0');

    await scanSite(db, site, { fetcher: withEpss(() => new Response(JSON.stringify({ data: [{ cve: 'CVE-2024-1', epss: '0.42', percentile: '0.991' }] }))) });
    expect(epss()).toMatchObject({ epss: 0.42, epssPercentile: 0.991 });

    db.delete(httpCache).run();
    await scanSite(db, site, { fetcher: withEpss(() => new Response('indisponible', { status: 503 })) });
    expect(epss()).toMatchObject({ epss: 0.42, epssPercentile: 0.991 });

    db.delete(httpCache).run();
    await scanSite(db, site, { fetcher: withEpss(() => new Response(JSON.stringify({ data: [] }))) });
    expect(epss()).toMatchObject({ epss: null, epssPercentile: null });
  });

  it('enregistre si la faille touche une dépendance directe (une des versions regroupées suffit)', async () => {
    const fetcher = fakeOsv({ 'nuxt@3.10.0': ['GHSA-1'], 'h3@1.0.0': ['GHSA-2'], 'ufo@1.0.0': ['GHSA-3'], 'ufo@2.0.0': ['GHSA-3'] });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { nuxt: '^3', ufo: '^2' } }));
    writeFileSync(
      join(dir, 'package-lock.json'),
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': {},
          'node_modules/nuxt': { version: '3.10.0' },
          'node_modules/h3': { version: '1.0.0' },
          'node_modules/ufo': { version: '2.0.0' },
          'node_modules/nuxt/node_modules/ufo': { version: '1.0.0' },
        },
      }),
    );
    await scanSite(db, site, { fetcher });
    const direct = Object.fromEntries(db.select().from(findings).all().map((f) => [f.componentName, f.direct]));
    expect(direct).toEqual({ nuxt: true, h3: false, ufo: true });
  });

  it('dépendance indirecte : enregistre si une simple mise à jour suffit à la corriger', async () => {
    // fakeOsv : correctif en 3.12.4 pour toutes les failles.
    const fetcher = fakeOsv({ 'nuxt@3.10.0': ['GHSA-1'], 'h3@3.10.0': ['GHSA-2'], 'ufo@3.10.0': ['GHSA-3'] });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { nuxt: '^3' } }));
    writeFileSync(
      join(dir, 'package-lock.json'),
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': { dependencies: { nuxt: '^3' } },
          'node_modules/nuxt': { version: '3.10.0', dependencies: { h3: '^3.10.0', ufo: '~3.10.0' } },
          'node_modules/h3': { version: '3.10.0' },
          'node_modules/ufo': { version: '3.10.0' },
        },
      }),
    );
    await scanSite(db, site, { fetcher });
    const paths = Object.fromEntries(db.select().from(findings).all().map((f) => [f.componentName, f.fixPath && JSON.parse(f.fixPath)]));
    expect(paths).toEqual({
      nuxt: null,
      h3: { by: 'update', manager: 'npm' },
      ufo: { by: 'parent', manager: 'npm', blockers: [{ name: 'nuxt', range: '~3.10.0' }] },
    });
  });

  it('signale les failles ouvertes dont un correctif vient d’être publié', async () => {
    writeProject(dir, '3.10.0');
    const first = await scanSite(db, site, { fetcher: fakeOsv({ 'nuxt@3.10.0': ['GHSA-1', 'GHSA-2'] }, null) });
    expect(first.opened.map((f) => f.fixedIn)).toEqual([null, null]);
    expect(first.fixAvailable).toEqual([]);
    db.update(findings).set({ status: 'ignored', note: 'pas exposé' }).where(eq(findings.vulnerabilityId, 'GHSA-2')).run();

    db.delete(httpCache).run(); // détails des failles en cache 24 h
    const second = await scanSite(db, site, { fetcher: fakeOsv({ 'nuxt@3.10.0': ['GHSA-1', 'GHSA-2'] }) });
    expect(second.opened).toEqual([]);
    // La faille ignorée ne compte pas.
    expect(second.fixAvailable.map((f) => [f.vulnerabilityId, f.fixedIn])).toEqual([['GHSA-1', '3.12.4']]);
    expect(db.select({ kind: findingEvents.kind }).from(findingEvents).where(eq(findingEvents.scanId, 2)).all()).toEqual([{ kind: 'fix_available' }]);

    const third = await scanSite(db, site, { fetcher: fakeOsv({ 'nuxt@3.10.0': ['GHSA-1', 'GHSA-2'] }) });
    expect(third.fixAvailable).toEqual([]);
  });

  it('projet JavaScript : enregistre le framework, recalculé à chaque scan', async () => {
    const fetcher = fakeOsv({});
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { next: '^16', react: '^19' } }));
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/next': { version: '16.1.0' } } }));
    await scanSite(db, site, { fetcher });
    expect(db.select().from(sites).where(eq(sites.id, site.id)).get()).toMatchObject({ stack: 'javascript', framework: 'next' });

    writeProject(dir, '3.10.0'); // devient un projet Nuxt
    await scanSite(db, site, { fetcher });
    expect(db.select().from(sites).where(eq(sites.id, site.id)).get()).toMatchObject({ stack: 'nuxt', framework: null });
  });

  it('enregistre l’erreur sans toucher aux failles', async () => {
    const result = await scanSite(db, site, { fetcher: fakeOsv({}) });
    expect(result.error).toMatch(/Aucune stack reconnue/);
  });
});
