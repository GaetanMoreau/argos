import { and, eq, inArray } from 'drizzle-orm';
import { detectAdapters } from './adapters/index.ts';
import { readPackageJson } from './adapters/javascript.ts';
import { join } from 'node:path';
import { detectFrameworks, detectPhpFrameworks } from './frameworks.ts';
import { readJsonIfExists } from './json.ts';
import type { Db } from './db/index.ts';
import { components, findingEvents, findings, httpChecks, scans, sites, vulnerabilities } from './db/schema.ts';
import { npmFixPaths } from './lockfiles/fix-path.ts';
import { phpFromReport, resolvePhp } from './php.ts';
import { markDirect, withLatestVersions } from './updates.ts';
import { runHttpCheck, type HttpReport } from './web/check.ts';
import { checkDomain, checkEmail } from './web/domain.ts';
import { checkExposures } from './web/exposure.ts';
import { checkCaa, checkMtaSts } from './web/dns-policies.ts';
import { checkWpPluginVersions } from './web/wp-versions.ts';
import { WEB_CHECKS, webMatches } from './web/findings.ts';
import type { Fetch } from './http.ts';
import { dedupe, type Component, type Match } from './types.ts';
import { queryEndOfLife, queryWordPressCore } from './vulns/eol.ts';
import { cvesOf, epssOf, loadEpss } from './vulns/epss.ts';
import { loadKev } from './vulns/kev.ts';
import { queryOsv } from './vulns/osv.ts';
import { queryWpVulnerability } from './vulns/wpvulnerability.ts';

const SOURCES = [queryOsv, queryWpVulnerability, queryEndOfLife, queryWordPressCore];

type Site = typeof sites.$inferSelect;
type Finding = typeof findings.$inferSelect;

export interface ScanResult {
  site: Site;
  error?: string;
  components: number;
  untracked: number;
  /** Failles nouvelles ou réapparues depuis le dernier scan. */
  opened: Finding[];
  /** Failles ouvertes jusque-là sans version corrigée, pour lesquelles un correctif vient d'être publié. */
  fixAvailable: Finding[];
  fixed: number;
}

interface ScanDeps {
  fetcher?: Fetch;
  /** Vérification du site en ligne (remplaçable dans les tests). */
  httpCheck?: (url: string) => Promise<HttpReport>;
  /** Fichiers exposés, domaine et e-mail (remplaçables dans les tests). */
  onlineChecks?: (
    report: HttpReport,
    stack: string[],
    components: Component[],
  ) => Promise<Pick<HttpReport, 'exposures' | 'domain' | 'email' | 'wpPlugins' | 'caa'>>;
}

/**
 * Fichiers exposés et, pour WordPress, versions des plugins annoncées en ligne (si le site répond) ; nom de domaine et
 * e-mail (indépendants du site).
 */
async function runOnlineChecks(
  db: Db,
  fetcher: Fetch,
  report: HttpReport,
  stack: string[],
  components: Component[],
  dkimSelector: string | null,
) {
  const base = report.finalUrl ?? report.url;
  const plugins = components.filter((c) => c.ecosystem === 'wp-plugin').map((c) => ({ slug: c.name, version: c.version }));
  const domain = await checkDomain(db, fetcher, new URL(base).hostname);
  const [exposures, email, wpPlugins, caa] = await Promise.all([
    report.error ? undefined : checkExposures(base, stack, fetcher, report.scripts),
    checkEmail(domain.domain, undefined, dkimSelector).then(async (e) =>
      e.mx && !e.error ? { ...e, mtaSts: await checkMtaSts(domain.domain, fetcher) } : e,
    ),
    report.error || !stack.includes('wordpress') || !plugins.length ? undefined : checkWpPluginVersions(base, plugins, fetcher),
    checkCaa(new URL(base).hostname, domain.domain),
  ]);
  return { exposures, domain, email, wpPlugins, caa };
}

/** Inventaire local d'un dossier (lockfiles et fichiers du projet, sans réseau) : la première étape du scan. */
export async function inventoryOf(path: string): Promise<{ stack: string[]; framework: string | null; components: Component[] }> {
  const found = await detectAdapters(path);
  if (!found.length) throw new Error(`Aucune stack reconnue dans ${path}`);
  const lists = await Promise.all(found.map((a) => a.inventory(path)));
  const stack = found.map((a) => a.id);
  const ids = stack.includes('javascript')
    ? detectFrameworks(await readPackageJson(path))
    : stack.includes('php')
      ? detectPhpFrameworks(await readJsonIfExists(join(path, 'composer.json')))
      : [];
  const framework = ids.join(',') || null;
  return { stack, framework, components: dedupe(lists.flat()) };
}

/**
 * Regroupe les correspondances par (écosystème, paquet, faille) : plusieurs versions installées → une seule ligne,
 * de dev seulement si toutes le sont, directe si au moins une l'est.
 */
function groupMatches(matches: Match[]) {
  const groups = new Map<string, { match: Match; versions: Set<string>; isDev: boolean; direct: boolean }>();
  for (const m of matches) {
    const key = `${m.component.ecosystem}|${m.component.name}|${m.vulnerability.id}`;
    const group = groups.get(key);
    if (group) {
      group.versions.add(m.component.version);
      group.isDev &&= m.component.isDev;
      group.direct ||= Boolean(m.component.direct);
    } else {
      groups.set(key, { match: m, versions: new Set([m.component.version]), isDev: m.component.isDev, direct: Boolean(m.component.direct) });
    }
  }
  return [...groups.values()];
}

export async function scanSite(db: Db, site: Site, { fetcher = fetch, httpCheck, onlineChecks }: ScanDeps = {}): Promise<ScanResult> {
  const scan = db.insert(scans).values({ siteId: site.id }).returning().get();
  try {
    const inv = await inventoryOf(site.path);

    // Site en ligne (en-têtes, HTTPS, certificat) d'abord : il peut révéler la vraie version de PHP.
    const httpReport = site.url ? await (httpCheck ?? ((url) => runHttpCheck(url, { fetcher })))(site.url) : null;
    const report = httpReport && {
      ...httpReport,
      ...(await (onlineChecks ?? ((r, stack, comps) => runOnlineChecks(db, fetcher, r, stack, comps, site.dkimSelector)))(httpReport, inv.stack, inv.components)),
    };
    inv.components = resolvePhp(inv.components, inv.stack, { manual: site.phpVersion, production: phpFromReport(report) });
    inv.components = await markDirect(site.path, inv.components);

    // Les sources de failles s'appuient sur l'identité des objets (composants « non suivis ») : les dernières versions
    // sont cherchées en parallèle et reportées par position.
    const [results, withLatest] = await Promise.all([
      Promise.all(SOURCES.map((query) => query(db, fetcher, inv.components))),
      withLatestVersions(db, fetcher, inv.components),
    ]);
    const matches = results.flatMap((r) => r.matches);
    const untracked = new Set(results.flatMap((r) => r.untracked));
    if (report) matches.push(...webMatches(report));
    // Vérification impossible (site, registre ou DNS injoignable) : ses alertes existantes restent ouvertes.
    const unevaluated: string[] = report
      ? [
          ...(report.error && !report.cert ? WEB_CHECKS.http : []),
          ...(!report.exposures ? WEB_CHECKS.exposures : []),
          ...(report.domain?.error ? WEB_CHECKS.domain : []),
          ...(report.email?.error || report.domain?.error === 'Domaine inconnu du registre' ? WEB_CHECKS.email : []),
          ...(!report.caa || report.caa.error || !report.cert ? WEB_CHECKS.caa : []),
          ...(report.email?.mtaSts?.status === 'unknown' ? WEB_CHECKS.mtaSts : []),
        ]
      : [];

    const kev = await loadKev(db, fetcher);
    const epss = await loadEpss(db, fetcher, matches.flatMap(({ vulnerability: v }) => cvesOf(v.id, v.aliases)));
    const now = new Date();

    // Dépendance npm indirecte avec un correctif : une simple mise à jour du lockfile suffit-elle ?
    const groups = groupMatches(matches);
    const indirect = groups.filter((g) => g.match.component.ecosystem === 'npm' && !g.direct && g.match.fixedIn);
    const paths = await npmFixPaths(
      db,
      fetcher,
      site.path,
      indirect.map((g) => ({ name: g.match.component.name, versions: [...g.versions], fixedIn: g.match.fixedIn! })),
    );
    const fixPaths = new Map(indirect.map((g, i) => [g, paths[i]]));

    const result = db.transaction((tx) => {
      tx.update(sites).set({ stack: inv.stack.join(','), framework: inv.framework }).where(eq(sites.id, site.id)).run();
      if (inv.components.length) {
        tx.insert(components)
          .values(inv.components.map((c, i) => ({ ...c, latest: withLatest[i].latest, scanId: scan.id, untracked: untracked.has(c) })))
          .run();
      }

      for (const { vulnerability: v } of matches) {
        const row = { ...v, aliases: v.aliases.join(',') };
        // Sans flux KEV disponible, on conserve la valeur connue.
        const kevFlag = kev ? { isKev: [v.id, ...v.aliases].some((id) => kev.has(id)) } : {};
        // Idem pour EPSS : une CVE dont le lot a échoué garde son score ; interrogée sans score publié, il est effacé.
        const score = epssOf(cvesOf(v.id, v.aliases), epss);
        const epssCols = score === undefined ? {} : { epss: score?.score ?? null, epssPercentile: score?.percentile ?? null };
        tx.insert(vulnerabilities)
          .values({ ...row, ...kevFlag, ...epssCols })
          .onConflictDoUpdate({ target: vulnerabilities.id, set: { ...row, ...kevFlag, ...epssCols } })
          .run();
      }

      const existing = tx.select().from(findings).where(eq(findings.siteId, site.id)).all();
      const keyOf = (f: { ecosystem: string; componentName: string; vulnerabilityId: string }) =>
        `${f.ecosystem}|${f.componentName}|${f.vulnerabilityId}`;
      const byKey = new Map(existing.map((f) => [keyOf(f), f]));
      const seen = new Set<string>();
      const opened: Finding[] = [];
      const fixAvailable: Finding[] = [];
      const events: (typeof findingEvents.$inferInsert)[] = [];

      for (const group of groups) {
        const { match, versions, isDev, direct } = group;
        const fixPath = fixPaths.get(group);
        const values = {
          siteId: site.id,
          ecosystem: match.component.ecosystem,
          componentName: match.component.name,
          vulnerabilityId: match.vulnerability.id,
          version: [...versions].join(','),
          isDev,
          direct,
          fixedIn: match.fixedIn,
          fixPath: fixPath ? JSON.stringify(fixPath) : null,
          lastSeenAt: now,
        };
        const key = keyOf(values);
        seen.add(key);
        const prev = byKey.get(key);
        if (!prev) {
          const row = tx.insert(findings).values({ ...values, firstSeenAt: now }).returning().get();
          opened.push(row);
          events.push({ scanId: scan.id, findingId: row.id, kind: 'opened' });
        } else {
          const reopened = prev.status === 'fixed';
          const row = tx
            .update(findings)
            .set({ ...values, ...(reopened && { status: 'open' as const }) })
            .where(eq(findings.id, prev.id))
            .returning()
            .get();
          if (reopened) {
            opened.push(row);
            events.push({ scanId: scan.id, findingId: row.id, kind: 'reopened' });
          } else if (prev.status === 'open' && !prev.fixedIn && row.fixedIn) {
            fixAvailable.push(row);
            events.push({ scanId: scan.id, findingId: row.id, kind: 'fix_available' });
          }
        }
      }

      const gone = existing
        .filter((f) => f.status !== 'fixed' && !seen.has(keyOf(f)) && !unevaluated.some((p) => f.vulnerabilityId.startsWith(p)))
        .map((f) => f.id);

      if (report) {
        tx.insert(httpChecks)
          .values({ siteId: site.id, scanId: scan.id, checkedAt: now, grade: report.grade ?? null, report: JSON.stringify(report) })
          .run();
      }
      if (gone.length) {
        tx.update(findings).set({ status: 'fixed' }).where(and(eq(findings.siteId, site.id), inArray(findings.id, gone))).run();
        events.push(...gone.map((findingId) => ({ scanId: scan.id, findingId, kind: 'fixed' as const })));
      }
      if (events.length) tx.insert(findingEvents).values(events).run();

      tx.update(scans).set({ status: 'ok', finishedAt: now, opened: opened.length, fixed: gone.length }).where(eq(scans.id, scan.id)).run();
      return { opened, fixAvailable, fixed: gone.length };
    });

    return { site, components: inv.components.length, untracked: untracked.size, ...result };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    // Un scan en erreur n'ouvre ni ne corrige rien : les failles connues restent en l'état.
    db.update(scans).set({ status: 'error', error, finishedAt: new Date(), opened: 0, fixed: 0 }).where(eq(scans.id, scan.id)).run();
    return { site, error, components: 0, untracked: 0, opened: [], fixAvailable: [], fixed: 0 };
  }
}

/** Scanne les sites un par un ; l'échec d'un site n'arrête pas les autres. */
export async function scanAll(db: Db, deps: ScanDeps = {}, onResult?: (r: ScanResult) => void): Promise<ScanResult[]> {
  const active = db.select().from(sites).where(eq(sites.archived, false)).all();
  const results: ScanResult[] = [];
  for (const site of active) {
    const result = await scanSite(db, site, deps);
    onResult?.(result);
    results.push(result);
  }
  return results;
}
