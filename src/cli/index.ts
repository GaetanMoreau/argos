#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Command } from 'commander';
import { eq, sql } from 'drizzle-orm';
import { dbPath, demoDbPath, openDb, root, type Db } from '../core/db/index.ts';
import { createDemoDb } from '../core/demo.ts';
import { clients, sites } from '../core/db/schema.ts';
import { buildReport, formatSummary, scanExitCode } from '../core/report-summary.ts';
import { dataPrivacy } from '../core/platform.ts';
import { KEY_ENV, keyPath, readPageSpeedKey, writePageSpeedKey } from '../core/pagespeed-key.ts';
import { needsInitialPageSpeed, startPageSpeed, type PageSpeedResult } from '../core/pagespeed.ts';
import type { Priority } from '../core/priority.ts';
import { listFindings, setFindingStatus, siteDetail, type FindingFilters } from '../core/queries.ts';
import { scanAll, scanSite, type ScanResult } from '../core/scan.ts';
import { appendScanLog } from '../core/scan-log.ts';
import { createClient, createSite, deleteSite, discoverSites, InputError, trackedPaths, updateSite } from '../core/sites.ts';
import { updateLag } from '../core/version.ts';
import { formatEpss } from '../core/vulns/epss.ts';
import { buildSbom } from '../core/sbom.ts';
import { nuxtBin, openUrl, parsePort } from './system.ts';
import { table } from './table.ts';

// Ouverte au premier usage : `argos demo` et `argos serve --demo` ne doivent pas créer la base réelle.
let opened: Db | undefined;
const db = () => (opened ??= openDb());
const program = new Command('argos').description('Inventaire et veille de sécurité de sites web (WordPress, Kirby, Nuxt)');

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function findClient(ref: string) {
  const byId = /^\d+$/.test(ref) && db().select().from(clients).where(eq(clients.id, Number(ref))).get();
  return (
    byId ||
    db().select().from(clients).where(eq(clients.name, ref)).get() ||
    fail(`Client inconnu : ${ref}\n  Créez-le d’abord : argos client add "${ref}"`)
  );
}

function findSite(ref: string) {
  const byId = /^\d+$/.test(ref) && db().select().from(sites).where(eq(sites.id, Number(ref))).get();
  return byId || db().select().from(sites).where(eq(sites.name, ref)).get() || fail(`Site inconnu : ${ref}`);
}

/** Saisie masquée au terminal ; lue telle quelle si l'entrée est redirigée (`… | argos pagespeed key`). */
async function readHidden(prompt: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) {
    let data = '';
    for await (const chunk of stdin) data += chunk;
    return data.split(/\r?\n/)[0] ?? '';
  }
  stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  return new Promise((done) => {
    let value = '';
    const finish = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write('\n');
    };
    const onData = (chars: string) => {
      for (const c of chars) {
        if (c === '\u0003') {
          finish();
          process.exit(130); // Ctrl+C
        }
        if (c === '\r' || c === '\n' || c === '\u0004') return finish(), done(value);
        value = c === '\u007f' || c === '\b' ? value.slice(0, -1) : value + c;
      }
    };
    stdin.on('data', onData);
    stdin.resume();
  });
}

async function guard<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof InputError) fail(err.message);
    throw err;
  }
}

async function addSite(clientRef: string, dir: string, opts: { name?: string; url?: string; hosting?: string }) {
  const client = findClient(clientRef);
  const { site, stack } = await guard(() => createSite(db(), { clientId: client.id, path: dir, ...opts }));
  console.log(`✓ Site #${site.id} « ${site.name} » (${stack.join(', ') || 'stack non reconnue'})`);
  if (!stack.length) console.log('  ⚠ Aucune stack reconnue : le scan échouera tant que ce dossier n’est pas supporté.');
}

const client = program.command('client').description('Gérer les clients');

client
  .command('add <name>')
  .option('--notes <text>')
  .action(async (name: string, opts: { notes?: string }) => {
    const row = await guard(() => createClient(db(), name));
    if (opts.notes) db().update(clients).set({ notes: opts.notes }).where(eq(clients.id, row.id)).run();
    console.log(`✓ Client #${row.id} « ${row.name} »`);
  });

client.command('list').action(() => {
  const rows = db()
    .select({ id: clients.id, name: clients.name, sites: sql<number>`count(${sites.id})` })
    .from(clients)
    .leftJoin(sites, eq(sites.clientId, clients.id))
    .groupBy(clients.id)
    .orderBy(clients.name)
    .all();
  console.log(table(rows));
});

const site = program.command('site').description('Gérer les sites');

site
  .command('add')
  .requiredOption('--client <id|nom>')
  .requiredOption('--path <dossier>')
  .option('--name <nom>', 'par défaut : nom du dossier')
  .option('--url <url>')
  .option('--hosting <texte>')
  .action((opts) => addSite(opts.client, opts.path, opts));

site.command('list').action(() => {
  const rows = db()
    .select({ id: sites.id, client: clients.name, name: sites.name, stack: sites.stack, url: sites.url, path: sites.path })
    .from(sites)
    .innerJoin(clients, eq(clients.id, sites.clientId))
    .where(eq(sites.archived, false))
    .orderBy(clients.name, sites.name)
    .all();
  console.log(table(rows));
});

site
  .command('discover <dossier>')
  .description('Reconnaît un site dans le dossier, ou dans ses sous-dossiers (et les ajoute avec --client)')
  .option('--client <id|nom>', 'ajoute tous les sites trouvés à ce client')
  .action(async (dir: string, opts: { client?: string }) => {
    const root = resolve(dir);
    if (!existsSync(root)) fail(`Dossier introuvable : ${root}`);
    const known = trackedPaths(db());
    const all = await discoverSites(root);
    if (all.length === 1 && all[0].path === root && known(root)) return console.log(`Déjà enregistré : ${root}`);
    const found = all.filter((s) => !known(s.path)).map((s) => ({ path: s.path, stack: s.stack.join(',') }));
    if (!found.length) return console.log('Aucun nouveau site détecté.');
    if (!opts.client) {
      console.log(table(found));
      console.log('\nPour les ajouter : argos site discover <dossier> --client <id|nom>');
      return;
    }
    for (const f of found) await addSite(opts.client, f.path, {});
  });

site
  .command('archive <id|nom>')
  .description('Exclut le site des scans')
  .action((ref: string) => {
    const s = findSite(ref);
    db().update(sites).set({ archived: true }).where(eq(sites.id, s.id)).run();
    console.log(`✓ Site « ${s.name} » archivé`);
  });

site
  .command('set <id|nom>')
  .description('Modifie un site ; une valeur vide efface (ex. --php "" revient à l’estimation)')
  .option('--php <version>', 'version de PHP du serveur (ex. 8.5)')
  .option('--url <url>')
  .option('--hosting <texte>')
  .option('--dkim <sélecteur>', 'sélecteur DKIM du domaine, le nom avant « ._domainkey » (ex. s2024)')
  .action(async (ref: string, opts: { php?: string; url?: string; hosting?: string; dkim?: string }) => {
    const s = findSite(ref);
    const changes = {
      ...(opts.php !== undefined && { phpVersion: opts.php }),
      ...(opts.url !== undefined && { url: opts.url }),
      ...(opts.hosting !== undefined && { hosting: opts.hosting }),
      ...(opts.dkim !== undefined && { dkimSelector: opts.dkim }),
    };
    if (!Object.keys(changes).length) fail('Rien à modifier : --php, --url, --hosting ou --dkim');
    const row = await guard(() => updateSite(db(), s.id, changes));
    console.log(
      `✓ « ${row.name} » : PHP ${row.phpVersion ?? 'estimé'}, URL ${row.url ?? '—'}, hébergement ${row.hosting ?? '—'}, DKIM ${row.dkimSelector ?? 'sélecteurs courants'}`,
    );
    console.log(`  Pris en compte au prochain scan : argos scan --site ${row.id}`);
  });

site
  .command('remove <id|nom>')
  .description('Supprime le site et ses données Argos (les fichiers du projet ne sont pas touchés)')
  .option('--yes', 'confirme la suppression')
  .action(async (ref: string, opts: { yes?: boolean }) => {
    const s = findSite(ref);
    if (!opts.yes) {
      console.log(`Supprimer « ${s.name} » effacera son historique de scans, ses failles et son inventaire.`);
      console.log(`Les fichiers de ${s.path} ne sont pas touchés. Pour confirmer :`);
      console.log(`  argos site remove ${s.id} --yes`);
      return;
    }
    const result = await guard(() => deleteSite(db(), s.id));
    const n = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;
    console.log(`✓ Site « ${s.name} » supprimé (${n(result.scans, 'scan', 'scans')}, ${n(result.findings, 'faille', 'failles')} effacés)`);
  });

function printResult(r: ScanResult, say: (line: string) => void) {
  if (r.error) return say(`✗ ${r.site.name} : ${r.error}`);
  const parts = [`${r.components} composants`];
  if (r.untracked) parts.push(`${r.untracked} non suivi(s)`);
  if (r.opened.length) parts.push(`${r.opened.length} nouvelle(s) faille(s)`);
  if (r.fixed) parts.push(`${r.fixed} corrigée(s)`);
  if (r.fixAvailable.length) parts.push(`correctif disponible pour ${r.fixAvailable.length} faille(s)`);
  say(`${r.opened.length ? '⚠' : '✓'} ${r.site.name} : ${parts.join(', ')}`);
}

/** Premier scan d'un site : la ligne de commande attend PageSpeed (elle ne peut pas le laisser tourner après elle). */
async function initialPageSpeed(siteIds: number[], say: (line: string) => void) {
  const pending = siteIds.filter((i) => needsInitialPageSpeed(db(), i));
  if (!pending.length) return;
  if (!readPageSpeedKey()) {
    return say(`  PageSpeed non lancé pour ${pending.length} nouveau(x) site(s) : clé absente (argos pagespeed key)`);
  }
  for (const id of pending) {
    const name = db().select({ name: sites.name }).from(sites).where(eq(sites.id, id)).get()!.name;
    try {
      const { done } = await startPageSpeed(db(), id);
      printPageSpeed(name, await done, say);
    } catch (err) {
      say(`  PageSpeed ${name} : ${(err as Error).message}`);
    }
  }
}

function printPageSpeed(
  name: string,
  run: { status: string; error: string | null; result: string | null },
  say: (line: string) => void = console.log,
) {
  if (run.status !== 'ok' || !run.result) return say(`✗ PageSpeed ${name} : ${run.error}`);
  const { scores } = JSON.parse(run.result) as PageSpeedResult;
  say(
    `✓ PageSpeed ${name} (mobile) : performance ${scores.performance}, accessibilité ${scores.accessibility}, bonnes pratiques ${scores.bestPractices}, SEO ${scores.seo}`,
  );
}

program
  .command('scan')
  .description('Scanne les sites actifs ; fait pour être lancé par cron, systemd ou le Planificateur de tâches')
  .option('--site <id|nom>')
  .option('--quiet', 'n’affiche que le résumé final, pas la progression site par site')
  .option('--fail-on-urgent', 'sort avec le code 2 si une urgence est apparue (sinon 0)')
  .option('--fail-on-error', 'sort avec le code 3 si au moins un site est en erreur (sinon 0)')
  .addHelpText(
    'after',
    '\nCodes de sortie : 0 scan terminé, 1 erreur d’exécution, 2 urgence nouvelle (avec --fail-on-urgent),\n3 site en erreur (avec --fail-on-error). Le code 2 passe avant le 3.',
  )
  .action(async (opts: { site?: string; quiet?: boolean; failOnUrgent?: boolean; failOnError?: boolean }) => {
    const say = opts.quiet ? () => {} : (line: string) => console.log(line);
    const startedAt = new Date().toLocaleString('fr-FR');
    say(`— Scan du ${startedAt}`);
    const progress = (r: ScanResult) => printResult(r, say);
    const results = opts.site ? [await scanSite(db(), findSite(opts.site))] : await scanAll(db(), {}, progress);
    if (opts.site) progress(results[0]);
    await initialPageSpeed(
      results.filter((r) => !r.error).map((r) => r.site.id),
      say,
    );
    const report = buildReport(db(), results);
    const summary = formatSummary(report, results);
    console.log(`${opts.quiet ? '' : '\n'}${summary}`);
    appendScanLog(`— Scan du ${startedAt}\n${summary}`);
    process.exitCode = scanExitCode(report, results, opts);
  });

program
  .command('demo')
  .description('Crée (ou recrée) une base de démonstration aux données fictives, séparée de la vôtre')
  .action(async () => {
    const { clients: c, sites: n } = await createDemoDb(demoDbPath);
    console.log(`✓ Base de démonstration : ${demoDbPath} (${c} clients, ${n} sites fictifs)`);
    console.log('  Pour l’ouvrir : argos serve --demo');
  });

program
  .command('serve')
  .description('Interface web locale')
  .option('--port <port>', 'port HTTP', '4000')
  .option('--no-open', 'ne pas ouvrir le navigateur')
  .option('--dev', 'mode développement Nuxt (rechargement à chaud)')
  .option('--demo', 'ouvre la base de démonstration (données fictives, lecture seule)')
  .action(async (opts: { port: string; open: boolean; dev?: boolean; demo?: boolean }) => {
    const port = await guard(() => parsePort(opts.port));
    if (opts.demo && !existsSync(demoDbPath)) await createDemoDb(demoDbPath);
    // Boucle locale uniquement : l'interface n'a pas de compte et ne doit pas être joignable depuis le réseau.
    const env = {
      ...process.env,
      ARGOS_ROOT: root,
      ARGOS_DB: opts.demo ? demoDbPath : dbPath,
      ...(opts.demo && { ARGOS_DEMO: '1', NUXT_PUBLIC_DEMO: 'true' }),
      PORT: port,
      NUXT_PORT: port,
      HOST: '127.0.0.1',
      NITRO_HOST: '127.0.0.1',
    };
    const url = `http://localhost:${port}`;
    if (opts.dev) {
      spawn(process.execPath, [nuxtBin(root), 'dev', 'web', '--port', port, '--host', '127.0.0.1'], { cwd: root, env, stdio: 'inherit' });
      return;
    }
    if (uiNeedsBuild()) {
      console.log('Compilation de l’interface…');
      const build = spawnSync(process.execPath, [nuxtBin(root), 'build', 'web'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
      if (build.status !== 0) fail('La compilation de l’interface a échoué');
    }
    const server = spawn(process.execPath, [join(root, 'web/.output/server/index.mjs')], { env, stdio: 'inherit' });
    console.log(`✓ Argos sur ${url}${opts.demo ? ' (démonstration : données fictives, lecture seule)' : ''} (Ctrl+C pour arrêter)`);
    if (opts.open) setTimeout(() => openUrl(url), 800);
    server.on('exit', (code) => process.exit(code ?? 0));
  });

function uiNeedsBuild(): boolean {
  const output = join(root, 'web/.output/server/index.mjs');
  if (!existsSync(output)) return true;
  const builtAt = statSync(output).mtimeMs;
  const newest = (dir: string): number =>
    readdirSync(dir, { withFileTypes: true })
      .filter((e) => !['.output', '.nuxt', 'node_modules'].includes(e.name))
      .reduce((max, e) => {
        const path = join(dir, e.name);
        return Math.max(max, e.isDirectory() ? newest(path) : statSync(path).mtimeMs);
      }, 0);
  return Math.max(newest(join(root, 'web')), newest(join(root, 'src/core'))) > builtAt;
}

const pagespeed = program.command('pagespeed').description('Analyse PageSpeed Insights (mobile)');

pagespeed
  .command('key [cle]')
  .description('Enregistre la clé API Google (saisie masquée si elle n’est pas donnée)')
  .addHelpText(
    'after',
    `\nSans argument, la clé est demandée sans s’afficher. Donnée en argument, elle reste dans l’historique du shell.\nLa variable d’environnement ${KEY_ENV}, si elle existe, passe avant le fichier.`,
  )
  .action(async (key?: string) => {
    const value = key ?? (await readHidden('Clé API PageSpeed : '));
    await guard(() => writePageSpeedKey(value));
    console.log(`✓ Clé enregistrée dans ${keyPath} (${dataPrivacy()})`);
    if (process.env[KEY_ENV]?.trim()) console.log(`  ⚠ ${KEY_ENV} est définie : c’est elle qui sera utilisée.`);
  });

pagespeed
  .command('run <site>')
  .description('Analyse un site maintenant (15 à 40 s)')
  .action(async (ref: string) => {
    const s = findSite(ref);
    try {
      const { done } = await startPageSpeed(db(), s.id);
      printPageSpeed(s.name, await done);
    } catch (err) {
      fail((err as Error).message);
    }
  });

program
  .command('components <site>')
  .description('Inventaire du dernier scan réussi d’un site')
  .option('--all', 'inclut les dépendances de dev')
  .option('--untracked', 'uniquement les composants inconnus des bases de failles')
  .option('--outdated', 'uniquement les composants directs qui ont une version plus récente')
  .action((ref: string, opts: { all?: boolean; untracked?: boolean; outdated?: boolean }) => {
    const detail = siteDetail(db(), findSite(ref).id)!;
    const lastOk = detail.scans.find((scan) => scan.status === 'ok');
    if (!lastOk) fail(`Aucun scan réussi pour « ${detail.site.name} »`);
    const rows = detail.components
      .filter((c) => (opts.untracked ? c.untracked : opts.outdated ? updateLag(c.version, c.latest) : opts.all || !c.isDev))
      .map((c) => ({
        ecosystem: c.ecosystem,
        name: c.name,
        version: c.version,
        derniere: updateLag(c.version, c.latest) ? `${c.latest} (${updateLag(c.version, c.latest)})` : '',
        suivi: c.untracked ? 'non suivi' : '',
      }));
    console.log(`Scan du ${new Date(lastOk.at).toLocaleString('fr-FR')}`);
    console.log(table(rows));
  });

const PRIORITY_LABELS: Record<Priority, string> = {
  urgent: 'urgent',
  action: 'à planifier',
  info: 'à l’occasion',
  waiting: 'sans correctif',
  dev: 'dev',
};

program
  .command('findings')
  .description('Liste les failles')
  .option('--site <id|nom>')
  .option('--status <statut>', 'open | ignored | fixed | all', 'open')
  .option('--prod', 'masque les dépendances de dev')
  .action((opts: { site?: string; status: string; prod?: boolean }) => {
    const rows = listFindings(db(), {
      status: opts.status as FindingFilters['status'],
      siteId: opts.site ? findSite(opts.site).id : undefined,
      prodOnly: opts.prod,
    }).map((f) => ({
      id: f.id,
      site: f.siteName,
      severity: f.severity,
      kev: f.isKev ? 'KEV' : '',
      epss: f.epss == null ? '' : formatEpss(f.epss),
      package: `${f.component}@${f.version}`,
      priorite: PRIORITY_LABELS[f.priority],
      fixedIn: f.fixedIn,
      vuln: f.vulnId,
      summary: f.summary,
    }));
    console.log(rows.length ? table(rows, { summary: 60 }) : 'Aucune faille.');
  });

program
  .command('sbom <id|nom>')
  .description('Exporte l’inventaire du dernier scan réussi au format CycloneDX 1.6 (JSON)')
  .option('--output <fichier>', 'fichier à écrire (sinon : sortie standard)')
  .action(async (ref: string, opts: { output?: string }) => {
    const s = findSite(ref);
    const bom = await guard(() => buildSbom(db(), s.id));
    const json = `${JSON.stringify(bom, null, 2)}\n`;
    if (!opts.output) return void process.stdout.write(json);
    writeFileSync(opts.output, json);
    console.log(`✓ SBOM de « ${s.name} » : ${bom!.components.length} composants → ${opts.output}`);
  });

program
  .command('ignore <findingId>')
  .description('Ignore une faille (justification obligatoire)')
  .requiredOption('--note <raison>')
  .action((id: string, opts: { note: string }) => {
    if (!setFindingStatus(db(), Number(id), 'ignored', opts.note)) fail(`Faille #${id} introuvable ou déjà corrigée`);
    console.log(`✓ Faille #${id} ignorée`);
  });

await program.parseAsync();
