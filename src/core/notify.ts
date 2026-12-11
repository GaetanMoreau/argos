import { inArray } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { vulnerabilities } from './db/schema.ts';
import { appleScriptString, exec } from './macos.ts';
import { classifyFinding, isMalicious } from './priority.ts';
import type { ScanResult } from './scan.ts';
import type { NotificationMode } from './settings.ts';

interface Message {
  title: string;
  /** Texte court pour la notification macOS. */
  short: string;
  /** Détail complet, écrit dans le journal du scan. */
  body: string;
}

export interface Report {
  urgent: Message | null;
  digest: Message | null;
}

const RANK = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 } as const;

/**
 * Urgent : finding nouveau, ou dont un correctif vient d'être publié, de catégorie `urgent` (voir `classifyFinding`) ;
 * une faille sans correctif publié ne l'est jamais. Le reste (y compris les erreurs de scan) part dans le résumé.
 */
export function buildReport(db: Db, results: ScanResult[]): Report {
  const events = results.flatMap((r) => [
    ...r.opened.map((f) => ({ site: r.site.name, f, fixAvailable: false })),
    ...r.fixAvailable.map((f) => ({ site: r.site.name, f, fixAvailable: true })),
  ]);
  const ids = [...new Set(events.map((o) => o.f.vulnerabilityId))];
  const vulns = new Map(
    ids.length ? db.select().from(vulnerabilities).where(inArray(vulnerabilities.id, ids)).all().map((v) => [v.id, v]) : [],
  );

  const lines = events
    .map(({ site, f, fixAvailable }) => {
      const v = vulns.get(f.vulnerabilityId)!;
      const priority = classifyFinding({ ...f, vulnId: v.id, aliases: v.aliases, source: v.source, severity: v.severity, isKev: v.isKev });
      const urgent = priority === 'urgent';
      const state = fixAvailable ? ', correctif disponible' : priority === 'waiting' ? ', sans correctif' : '';
      const tag = isMalicious(v.id, v.aliases) ? 'MALVEILLANT' : v.isKev ? 'EXPLOITÉE' : `${v.severity}${state}`;
      const fix = f.fixedIn ? ` → ${f.fixedIn}` : '';
      return {
        urgent,
        fixAvailable,
        rank: v.isKev ? -1 : RANK[v.severity],
        site,
        component: f.componentName,
        text: `[${tag}] ${site} · ${f.componentName}@${f.version}${fix}\n   ${v.summary ?? v.id}`,
      };
    })
    .sort((a, b) => a.rank - b.rank);

  const urgent = lines.filter((l) => l.urgent);
  const rest = lines.filter((l) => !l.urgent && !l.fixAvailable);
  const fixes = lines.filter((l) => !l.urgent && l.fixAvailable);
  const errors = results.filter((r) => r.error).map((r) => `${r.site.name} : ${r.error}`);
  const sitesOf = (ls: typeof lines) => [...new Set(ls.map((l) => l.site))].join(', ');

  return {
    urgent: urgent.length
      ? {
          title: `⚠ ${urgent.length} alerte(s) urgente(s)`,
          short: `${sitesOf(urgent)}\n${urgent[0].text.split('\n')[1].trim()}`,
          body: urgent.map((l) => l.text).join('\n'),
        }
      : null,
    digest:
      rest.length || fixes.length || errors.length
        ? {
            title: 'Argos : résumé du scan',
            short: [
              rest.length && `${rest.length} nouveauté(s) : ${sitesOf(rest)}`,
              fixes.length && `Correctif disponible pour : ${[...new Set(fixes.map((l) => `${l.component} (${l.site})`))].join(', ')}`,
              errors.length && `${errors.length} site(s) en erreur`,
            ]
              .filter(Boolean)
              .join('\n'),
            body: [...rest, ...fixes].map((l) => l.text).concat(errors.map((e) => `[ERREUR] ${e}`)).join('\n'),
          }
        : null,
  };
}

/** Résumé de fin de scan, affiché et écrit dans le journal : le bilan, puis les urgences, puis le reste. */
export function formatSummary(report: Report, results: ScanResult[]): string {
  const errors = results.filter((r) => r.error).length;
  const head = `${results.length} site(s) scanné(s)${errors ? `, ${errors} en erreur` : ''}`;
  const messages = [report.urgent, report.digest].filter((m) => m !== null).map((m) => `${m.title}\n${m.body}`);
  return [head, ...(messages.length ? messages : ['Rien de nouveau.'])].join('\n\n');
}

/** 2 si une urgence est apparue et que l'appelant (cron, CI) veut le savoir par le code de sortie, sinon 0. */
export function scanExitCode(report: Report, failOnUrgent: boolean): 0 | 2 {
  return failOnUrgent && report.urgent ? 2 : 0;
}

/** Ce que le réglage « Notifications » laisse afficher ; le journal du scan garde le rapport entier. */
export function applyNotificationMode(report: Report, mode: NotificationMode): Report {
  return { urgent: mode === 'none' ? null : report.urgent, digest: mode === 'all' ? report.digest : null };
}

async function notifyMac(m: Message, urgent: boolean) {
  const sound = urgent ? ' sound name "Basso"' : '';
  await exec('osascript', ['-e', `display notification ${appleScriptString(m.short)} with title ${appleScriptString(m.title)}${sound}`]);
}

/** Affiche le rapport en notifications macOS ; renvoie les échecs. */
export async function sendReport(report: Report): Promise<string[]> {
  const failures: string[] = [];
  for (const [message, urgent] of [
    [report.urgent, true],
    [report.digest, false],
  ] as const) {
    if (message) await notifyMac(message, urgent).catch((e) => failures.push(e.message));
  }
  return failures;
}
