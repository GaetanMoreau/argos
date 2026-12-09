import type { Db } from './db/index.ts';
import { frameworkComponent, frameworkLabel } from './frameworks.ts';
import { siteDetail } from './queries.ts';
import { updateLag } from './version.ts';

const DAY = 24 * 60 * 60 * 1000;

type Detail = NonNullable<ReturnType<typeof siteDetail>>;
type Finding = Detail['findings'][number];

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'unknown'];

const STACK_NAMES: Record<string, [string, string, string]> = {
  wordpress: ['WordPress', 'wp-core', 'wordpress'],
  kirby: ['Kirby', 'packagist', 'getkirby/cms'],
  nuxt: ['Nuxt', 'npm', 'nuxt'],
  php: ['PHP', '', ''],
  javascript: ['JavaScript', '', ''],
};

const isLifecycle = (f: Finding) => /^(EOL-|WP-CORE-)/.test(f.vulnId);

/** Noms parlants pour le client ; les autres composants gardent leur nom technique. */
const FRIENDLY_NAMES: Record<string, string> = {
  'getkirby/cms': 'Kirby',
  wordpress: 'WordPress',
  nuxt: 'Nuxt',
  nodejs: 'Node.js',
  php: 'PHP',
};
const friendly = (component: string) => FRIENDLY_NAMES[component] ?? component;
const isUrgent = (f: Finding) => f.priority === 'urgent';

/**
 * `2026-11-20` → `20 nov. 2026`, la forme qu'emploie le reste du rapport (certificat, domaine). Date calendaire, sans
 * décalage de fuseau.
 */
const frDay = (iso: string) => new Date(iso.slice(0, 10)).toLocaleDateString('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' });
/** Date `31/12/2025` des libellés de fin de support → même forme que les autres dates du rapport. */
const frDayFromSlashes = (d: string) => {
  const m = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? frDay(`${m[3]}-${m[2]}-${m[1]}`) : d;
};
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}/.test(v);

/** Avertissements DNS et e-mail, formulés comme l'action qui les règle. */
const DNS_ACTIONS: Record<string, string> = {
  'DNS-NO-SPF': 'Publier un enregistrement SPF pour le domaine',
  'DNS-SPF-PERMISSIVE': 'Restreindre l’enregistrement SPF, aujourd’hui ouvert à tous les serveurs (« +all »)',
  'DNS-NO-DMARC': 'Publier une politique DMARC pour le domaine',
  'DNS-DMARC-NONE': 'Passer la politique DMARC de « p=none » à « quarantine » ou « reject »',
  'DNS-NOMAIL-UNPROTECTED': 'Protéger le domaine contre l’usurpation (SPF « -all » et DMARC « p=reject »), il n’envoie pas d’e-mails',
  'DNS-DKIM-MISSING': 'Vérifier la signature DKIM des e-mails, sans clé pour le sélecteur indiqué',
  'DNS-MTA-STS-BROKEN': 'Corriger la politique MTA-STS, publiée mais inutilisable',
};

/** Certificat, nom de domaine, HTTPS : action et échéance (la date est la « version » du finding). */
function siteAction(f: Finding, d: Detail): string {
  const date = isDay(f.version) ? frDay(f.version) : null;
  if (f.vulnId === 'WEB-NO-HTTPS') return 'Activer le HTTPS sur le site';
  if (f.vulnId === 'TLS-UNTRUSTED') return 'Remplacer le certificat de sécurité, refusé par les navigateurs';
  if (f.vulnId === 'DNS-CAA-MISMATCH') {
    const cert = d.http?.cert?.validTo;
    return cert
      ? `Corriger l’enregistrement CAA avant le ${frDay(cert)}, date de renouvellement du certificat`
      : 'Corriger l’enregistrement CAA avant le prochain renouvellement du certificat';
  }
  const what = f.vulnId.startsWith('TLS-') ? 'le certificat de sécurité' : 'le nom de domaine';
  if (f.vulnId.endsWith('-EXPIRED')) return `Renouveler ${what} dès que possible${date ? ` : il a expiré le ${date}` : ''}`;
  return `Renouveler ${what}${date ? ` avant le ${date}` : ' sans attendre'}`;
}

/** Fichier ou page exposé (`EXPOSED-<id>`) : ce qu'il faut faire, dans une phrase. */
const EXPOSURE_ACTIONS: Record<string, string> = {
  GIT: 'Bloquer l’accès public au dépôt Git du site (.git)',
  ENV: 'Bloquer l’accès public au fichier .env et changer les mots de passe qu’il contient',
  PHPINFO: 'Supprimer la page phpinfo() publique',
  'SERVER-STATUS': 'Bloquer l’accès public à la page d’état d’Apache',
  COMPOSER: 'Bloquer l’accès public au fichier composer.json',
  'DS-STORE': 'Supprimer les fichiers .DS_Store publiés avec le site',
  'WP-CONFIG-BACKUP': 'Supprimer la copie de wp-config.php et changer le mot de passe de la base de données',
  'WP-DEBUG-LOG': 'Bloquer l’accès public au journal de débogage WordPress',
  'WP-USERS': 'Masquer la liste publique des comptes WordPress',
  'WP-XMLRPC': 'Désactiver xmlrpc.php s’il ne sert pas',
  'WP-UPLOADS-LISTING': 'Désactiver le listage du dossier /wp-content/uploads/',
  'WP-README': 'Bloquer l’accès public au fichier readme.html de WordPress',
  'KIRBY-CONTENT': 'Bloquer l’accès direct au dossier content/ de Kirby',
  'KIRBY-VERSION': 'Bloquer l’accès public au fichier kirby/composer.json',
  SOURCEMAP: 'Ne plus publier les source maps du site',
  'SECRET-PRIVATE-KEY': 'Remplacer la clé privée et la retirer du JavaScript public',
  'SECRET-STRIPE': 'Révoquer la clé secrète Stripe et la retirer du JavaScript public',
  'SECRET-AWS': 'Révoquer les identifiants AWS et les retirer du JavaScript public',
  'SECRET-SUPABASE': 'Révoquer la clé service_role Supabase et la retirer du JavaScript public',
};

/** Action pour un fichier exposé ; à défaut de phrase dédiée, son titre sans l'explication qui suit le deux-points. */
export function exposureAction(vulnId: string, summary: string | null): string {
  const action = EXPOSURE_ACTIONS[vulnId.replace(/^EXPOSED-/, '')];
  if (action) return action;
  const head = (summary || vulnId).split(' : ')[0];
  const lower = /^\p{Lu}\p{Ll}/u.test(head) ? head[0].toLowerCase() + head.slice(1) : head;
  return `Bloquer l’accès public (${lower})`;
}

const blockAction = (f: Finding) => exposureAction(f.vulnId, f.summary);

/** Fin de support, cœur WordPress : la mise à jour à faire et son échéance. */
function lifecycleAction(f: Finding): string {
  const summary = f.summary ?? f.vulnId;
  const target = f.fixedIn ? ` vers ${f.fixedIn}` : '';
  if (f.vulnId === 'WP-CORE-INSECURE') return 'Mettre à jour WordPress dès que possible : version jugée non sûre par wordpress.org';
  if (f.vulnId === 'WP-CORE-OUTDATED') return `Mettre à jour WordPress${target}`;
  const soon = summary.match(/^(.*) : fin de support le (\S+)$/);
  if (soon) return `Mettre à jour ${soon[1]}${target} avant le ${frDayFromSlashes(soon[2])}, date de sa fin de support`;
  const ended = summary.match(/^(.*) n'est plus maintenu depuis le (\S+)$/);
  if (ended) return `Mettre à jour ${ended[1]}${target || ' vers une version maintenue'} : plus de correctif de sécurité depuis le ${frDayFromSlashes(ended[2])}`;
  return summary;
}

/**
 * Actions recommandées, de la plus urgente à la moins urgente, formulées pour le client : chacune dit quoi faire, et
 * avant quand si une échéance existe. Une faille de code se corrige par une mise à jour : on regroupe donc par
 * composant plutôt que de lister chaque faille. Au plus un deux-points par phrase.
 */
function recommendations(d: Detail): string[] {
  const open = d.findings.filter((f) => f.status === 'open' && !f.isDev && f.priority !== 'waiting');
  const out: string[] = [];

  for (const f of open.filter((f) => /^(TLS-|DOMAIN-)|^WEB-NO-HTTPS$/.test(f.vulnId))) out.push(siteAction(f, d));
  for (const f of open.filter((f) => f.vulnId.startsWith('EXPOSED-') && f.severity !== 'low')) out.push(blockAction(f));

  // Composant déjà hors support ou « non sûr » : sa ligne de cycle de vie dit déjà de le mettre à jour. Une fin de
  // support seulement prochaine ne dispense pas de corriger ses failles tout de suite.
  const lifecycleComponents = new Set(open.filter((f) => isLifecycle(f) && !f.vulnId.startsWith('EOL-SOON-')).map((f) => f.component));
  const byComponent = new Map<string, Finding[]>();
  for (const f of open.filter((f) => isUrgent(f) && f.ecosystem !== 'web' && !isLifecycle(f) && !lifecycleComponents.has(f.component))) {
    byComponent.set(f.component, [...(byComponent.get(f.component) ?? []), f]);
  }
  for (const [component, list] of byComponent) {
    const target = list.map((f) => f.fixedIn).filter(Boolean).sort().at(-1);
    out.push(`Mettre à jour ${friendly(component)}${target ? ` vers ${target}` : ''} : ${list.length > 1 ? `${list.length} failles de sécurité` : 'une faille de sécurité'} corrigée${list.length > 1 ? 's' : ''}`);
  }
  for (const f of open.filter(isLifecycle)) out.push(lifecycleAction(f));
  if (open.some((f) => f.vulnId === 'WEB-NO-HTTPS-REDIRECT')) out.push('Rediriger automatiquement http:// vers https://');
  for (const f of open.filter((f) => f.vulnId.startsWith('DNS-'))) {
    out.push(f.vulnId === 'DNS-CAA-MISMATCH' ? siteAction(f, d) : (DNS_ACTIONS[f.vulnId] ?? f.summary ?? f.vulnId));
  }
  for (const f of open.filter((f) => f.vulnId.startsWith('EXPOSED-') && f.severity === 'low')) out.push(blockAction(f));

  const grade = d.http?.grade;
  if (grade && ['D', 'E', 'F'].includes(grade)) out.push(`Ajouter les en-têtes de sécurité manquants (note actuelle : ${grade})`);
  const perf = d.pagespeed?.result?.scores.performance;
  if (perf != null && perf < 90) out.push(`Améliorer la vitesse d’affichage sur mobile (note actuelle : ${perf}/100)`);
  const majors = d.components.filter((c) => c.direct && updateLag(c.version, c.latest) === 'major').length;
  if (majors) out.push(`Planifier ${majors} mise${majors > 1 ? 's' : ''} à jour majeure${majors > 1 ? 's' : ''} de composants`);

  return [...new Set(out)];
}

function siteReport(d: Detail, since: number) {
  // Sans correctif publié, une faille n'est pas un problème ouvert : elle est surveillée.
  const open = d.findings.filter((f) => f.status === 'open' && !f.isDev && f.priority !== 'waiting');
  const watched = d.findings.filter((f) => f.status === 'open' && f.priority === 'waiting');
  const fixed = d.findings.filter((f) => f.status === 'fixed' && !f.isDev && Date.parse(f.lastSeenAt) >= since);
  const withVersion = (label: string, ecosystem: string, name: string) => {
    const version = d.components.find((c) => c.ecosystem === ecosystem && c.name === name)?.version;
    return version ? `${label} ${version}` : label;
  };
  // Un projet JavaScript ou PHP se présente au client par ses frameworks (« Next.js 15.1.0 »), pas par « JavaScript ».
  const technologies = d.site.stack.flatMap((s) =>
    (s === 'javascript' || s === 'php') && d.site.framework.length
      ? d.site.framework.map((id) => {
          const pkg = frameworkComponent(id);
          return withVersion(frameworkLabel([id])!, pkg?.ecosystem ?? 'npm', pkg?.name ?? id);
        })
      : [withVersion(...(STACK_NAMES[s] ?? [s, '', '']))],
  );
  const updates = d.components.filter((c) => c.direct && updateLag(c.version, c.latest));
  const status = d.site.status === 'critical' ? 'action' : d.site.status === 'warning' ? 'watch' : d.site.status === 'ok' ? 'healthy' : 'unknown';

  return {
    id: d.site.id,
    name: d.site.name,
    url: d.site.url,
    status,
    technologies,
    php: d.php?.manual ?? d.php?.version ?? null,
    lastScanAt: d.scans.find((s) => s.status === 'ok')?.at ?? null,
    online: {
      grade: d.http?.grade ?? null,
      https: d.http?.https ?? null,
      certExpiresAt: d.http?.cert?.validTo ?? null,
      domain: d.http?.domain?.domain ?? null,
      domainExpiresAt: d.http?.domain?.expiresAt ?? null,
      performance: d.pagespeed?.result?.scores.performance ?? null,
      accessibility: d.pagespeed?.result?.scores.accessibility ?? null,
    },
    open: {
      total: open.length,
      urgent: open.filter(isUrgent).length,
      bySeverity: Object.fromEntries(
        SEVERITY_ORDER.map((s) => [s, open.filter((f) => f.severity === s).length]).filter(([, n]) => n),
      ) as Record<string, number>,
    },
    fixed: {
      total: fixed.length,
      items: [...new Map(fixed.map((f) => [`${f.component}|${f.summary}`, f])).values()]
        .slice(0, 8)
        .map((f) => ({ component: friendly(f.component), summary: f.summary ?? f.vulnId, severity: f.severity })),
    },
    /** Failles connues, surveillées, sans correctif publié à ce jour. */
    watched: { total: watched.length, components: [...new Set(watched.map((f) => friendly(f.component)))] },
    ignored: d.findings.filter((f) => f.status === 'ignored').length,
    updates: { total: updates.length, major: updates.filter((c) => updateLag(c.version, c.latest) === 'major').length },
    recommendations: recommendations(d),
  };
}

/** Rapport de maintenance d'un site, lisible par le client : état, corrections de la période, recommandations. */
export function siteMaintenanceReport(db: Db, siteId: number, days = 30, now = Date.now()) {
  const detail = siteDetail(db, siteId, now);
  if (!detail) return null;
  return {
    client: detail.client,
    generatedAt: new Date(now).toISOString(),
    days,
    site: siteReport(detail, now - days * DAY),
  };
}
