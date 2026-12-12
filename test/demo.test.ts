import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { findings, sites, vulnerabilities } from '../src/core/db/schema.ts';
import { createDemoDb } from '../src/core/demo.ts';
import { overview, siteDetail } from '../src/core/queries.ts';
import { siteMaintenanceReport } from '../src/core/report.ts';

const NOW = Date.parse('2026-12-08T10:00:00Z');

describe('base de démonstration', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function demo() {
    // Aucune requête réseau : un appel à fetch ferait échouer le test.
    vi.stubGlobal('fetch', () => {
      throw new Error('réseau interdit en mode démo');
    });
    const path = join(mkdtempSync(join(tmpdir(), 'argos-demo-')), 'demo.db');
    await createDemoDb(path, NOW);
    return { path, db: openDb(path) };
  }

  it('illustre tous les états de site', async () => {
    const { db } = await demo();
    const all = overview(db).clients.flatMap((c) => c.sites);
    const statuses = new Set(all.map((s) => s.status));
    expect(statuses).toEqual(new Set(['critical', 'warning', 'ok', 'unknown']));
    // Un site vert qui a pourtant des failles en attente de correctif, et un site vert sans rien.
    expect(all.some((s) => s.status === 'ok' && s.counts.waiting > 0)).toBe(true);
    expect(all.some((s) => s.status === 'ok' && s.counts.total === 0)).toBe(true);
    // Un scan en erreur, avec sa cause courte.
    expect(all.some((s) => s.lastScan?.status === 'error' && s.lastScan.reason === 'aucun lockfile')).toBe(true);
    // Les deux indicateurs prennent des valeurs différentes d'un site à l'autre.
    expect(new Set(all.map((s) => s.indicators.config))).toContain(null);
    expect(all.some((s) => s.indicators.config !== s.indicators.deps && s.status !== 'unknown')).toBe(true);
  });

  it('l’historique des scans montre des nouveautés et des corrections', async () => {
    const { db } = await demo();
    const scans = overview(db).clients.flatMap((c) => c.sites).flatMap((s) => siteDetail(db, s.id, NOW)!.scans);
    expect(scans.every((s) => s.opened !== null && s.fixed !== null)).toBe(true);
    expect(scans.some((s) => s.opened! > 0)).toBe(true);
    expect(scans.some((s) => s.fixed! > 0)).toBe(true);
    expect(scans.some((s) => s.httpGrade)).toBe(true);
  });

  it('contient les cas à montrer : dev, fichier exposé, certificat, KEV, fin de support, plugin fermé, indications de correction', async () => {
    const { db } = await demo();
    const rows = db.select().from(findings).all();
    const ids = rows.map((f) => f.vulnerabilityId);
    expect(rows.some((f) => f.isDev)).toBe(true);
    expect(ids.some((id) => id.startsWith('EXPOSED-'))).toBe(true);
    expect(ids).toContain('TLS-EXPIRING-30');
    expect(ids.some((id) => id.startsWith('EOL-'))).toBe(true);
    expect(ids.some((id) => id.startsWith('WP-CLOSED-'))).toBe(true);
    expect(db.select().from(vulnerabilities).all().some((v) => v.isKev)).toBe(true);
    expect(db.select().from(vulnerabilities).all().some((v) => v.epss != null && v.epss >= 0.1)).toBe(true);
    const paths = rows.flatMap((f) => (f.fixPath ? [JSON.parse(f.fixPath).by] : []));
    expect(new Set(paths)).toEqual(new Set(['update', 'parent']));
    expect(rows.some((f) => f.status === 'ignored' && f.note)).toBe(true);
  });

  it('fiche site et rapport complets : inventaire, sécurité en ligne, PageSpeed, corrections récentes', async () => {
    const { db } = await demo();
    // Site désigné par son nom : l'ordre des clients ne doit pas changer le site vérifié.
    const site = overview(db).clients.flatMap((c) => c.sites).find((s) => s.name === 'Site vitrine')!;
    expect(site).toMatchObject({ status: 'critical' });
    expect(site.httpGrade).toBeTruthy();
    const detail = siteDetail(db, site.id, NOW)!;
    expect(detail.components.length).toBeGreaterThan(3);
    expect(detail.http?.grade).toBeTruthy();
    expect(detail.pagespeed?.result?.scores.performance).toBeTypeOf('number');
    expect(detail.scans.length).toBeGreaterThan(1);
    const report = siteMaintenanceReport(db, site.id, 30, NOW)!;
    expect(report.site.interventions.length).toBeGreaterThan(0);
    expect(report.issuer).toMatchObject({ name: 'Atelier Démo', mentionArgos: true });
  });

  it('copie locale : dossier fictif introuvable hors démo, date simulée et stable en démo, avant le dernier scan', async () => {
    const { db } = await demo();
    const sites = overview(db).clients.flatMap((c) => c.sites);
    for (const s of sites) {
      expect(siteDetail(db, s.id, NOW)!.site.copyModifiedAt).toBeNull();
      const detail = siteDetail(db, s.id, NOW, { demo: true })!;
      const copy = Date.parse(detail.site.copyModifiedAt!);
      expect(copy).toBe(Date.parse(siteDetail(db, s.id, NOW, { demo: true })!.site.copyModifiedAt!));
      expect(copy).toBeLessThan(detail.scans[0] ? Date.parse(detail.scans[0].at) : NOW);
    }
    // Une copie ancienne, pour montrer l'avertissement sur un site WordPress.
    const association = sites.find((s) => s.name === 'Site de l’association')!;
    expect(association.stack).toContain('wordpress');
    const copy = siteDetail(db, association.id, NOW, { demo: true })!.site.copyModifiedAt!;
    expect(NOW - Date.parse(copy)).toBeGreaterThan(90 * 86_400_000);
  });

  it('projets JavaScript : React et Next.js affichés, source map exposée détectée par le vrai code', async () => {
    const { db } = await demo();
    const all = overview(db).clients.flatMap((c) => c.sites);
    const frameworks = all.filter((s) => s.stack.includes('javascript')).map((s) => s.framework);
    expect(frameworks).toEqual(expect.arrayContaining([['react'], ['next']]));
    const ids = db.select().from(findings).all().map((f) => f.vulnerabilityId);
    expect(ids).toContain('EXPOSED-SOURCEMAP');
    expect(ids).toContain('EOL-react-17');
    expect(ids).toContain('DNS-DKIM-MISSING');
    expect(ids).toEqual(expect.arrayContaining(['DNS-CAA-MISMATCH', 'DNS-MTA-STS-BROKEN']));
  });

  it('WordPress : écart possible entre la version en ligne et la copie locale, lu par le vrai code', async () => {
    const { db } = await demo();
    const wp = overview(db).clients.flatMap((c) => c.sites).find((s) => s.stack.includes('wordpress') && s.url)!;
    const report = siteDetail(db, wp.id, NOW)!.http!;
    expect(report.wpPlugins?.plugins).toContainEqual({ slug: 'formulaire-contact-pro', local: '2.3.0', production: '2.4.3' });
  });

  it('données fictives seulement : domaines réservés .example, chemins inexistants', async () => {
    const { db } = await demo();
    for (const s of db.select().from(sites).all()) {
      if (s.url) expect(new URL(s.url).hostname).toMatch(/\.example$/);
      expect(existsSync(s.path)).toBe(false);
    }
  });

  it('recrée la base à chaque appel, sans doublon', async () => {
    const { path, db } = await demo();
    const before = db.select().from(sites).all().length;
    // Windows refuse de supprimer un fichier ouvert : la base est fermée avant d'être recréée.
    db.$client.close();
    await createDemoDb(path, NOW);
    expect(openDb(path).select().from(sites).all()).toHaveLength(before);
  });
});
