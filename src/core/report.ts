import { and, asc, eq, gte } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { scans } from './db/schema.ts';
import { frameworkComponent, frameworkLabel } from './frameworks.ts';
import { isMalicious } from './priority.ts';
import { listFindings, siteDetail } from './queries.ts';
import { getSettings } from './settings.ts';
import { updateLag } from './version.ts';

const DAY = 24 * 60 * 60 * 1000;

type Detail = NonNullable<ReturnType<typeof siteDetail>>;
type Finding = Detail['findings'][number];

/** Couleur d'un état dans le rapport : à faire en priorité, à planifier, rien à faire. */
type Tone = 'critical' | 'warning' | 'ok';

/** Ligne de « État du site » : l'élément, son état en quelques mots, et le fait qui le justifie. */
interface StateRow {
  label: string;
  state: string;
  tone: Tone;
  detail: string | null;
}

/** Correction relevée sur la période ; `date` : premier scan qui ne voyait plus le problème. */
interface Intervention {
  date: string | null;
  text: string;
}

/** Action à prévoir ; `due` seulement si l'échéance est connue (certificat, domaine, fin de support). */
interface TodoItem {
  action: string;
  due: string | null;
  priority: boolean;
}

/** Composant qui porte la version de chaque stack : libellé, écosystème, nom. */
const STACK_COMPONENTS: Record<string, [string, string, string]> = {
  wordpress: ['WordPress', 'wp-core', 'wordpress'],
  kirby: ['Kirby', 'packagist', 'getkirby/cms'],
  nuxt: ['Nuxt', 'npm', 'nuxt'],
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
const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const lowerFirst = (s: string) => (/^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
/** Titre d'une alerte sans l'explication qui suit le deux-points. */
export const head = (f: { summary: string | null; vulnId: string }) => (f.summary || f.vulnId).split(' : ')[0].replace(/\.$/, '');

/** Date calendaire `AAAA-MM-JJ…` lue sans décalage de fuseau. */
const day = (iso: string) => new Date(iso.slice(0, 10));
/** `2026-12-21` → `21/12/2026`. */
const numDay = (iso: string) => day(iso).toLocaleDateString('fr-FR', { timeZone: 'UTC' });
/** `2026-12-21` → `21 décembre 2026`. */
const longDay = (iso: string) => day(iso).toLocaleDateString('fr-FR', { dateStyle: 'long', timeZone: 'UTC' });
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}/.test(v);
/** `31/12/2025` des libellés de fin de support → `2025-12-31`. */
const fromSlashes = (d: string) => d.split('/').reverse().join('-');

/** Fin de support lue dans le libellé : composant, date (`AAAA-MM-JJ`) et si elle est déjà passée. */
function lifecycleOf(f: Finding): { name: string; date: string; ended: boolean } | null {
  const summary = f.summary ?? '';
  const soon = summary.match(/^(.*) : fin de support le (\d{2}\/\d{2}\/\d{4})$/);
  if (soon) return { name: soon[1], date: fromSlashes(soon[2]), ended: false };
  const ended = summary.match(/^(.*) n'est plus maintenu depuis le (\d{2}\/\d{2}\/\d{4})$/);
  return ended ? { name: ended[1], date: fromSlashes(ended[2]), ended: true } : null;
}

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
/** Réglage e-mail concerné par chaque avertissement DNS. */
const DNS_SETTINGS: Record<string, string> = {
  'DNS-NO-SPF': 'SPF',
  'DNS-SPF-PERMISSIVE': 'SPF',
  'DNS-NO-DMARC': 'DMARC',
  'DNS-DMARC-NONE': 'DMARC',
  'DNS-NOMAIL-UNPROTECTED': 'SPF et DMARC',
  'DNS-DKIM-MISSING': 'DKIM',
  'DNS-MTA-STS-BROKEN': 'MTA-STS',
};
const isMailAlert = (f: Finding) => f.vulnId.startsWith('DNS-') && f.vulnId !== 'DNS-CAA-MISMATCH';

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
  return action ?? `Bloquer l’accès public (${lowerFirst(head({ summary, vulnId }))})`;
}

/** Problèmes ouverts à traiter : ni dépendance de dev, ni faille sans correctif publié (elle est surveillée). */
const openFindings = (d: Detail) => d.findings.filter((f) => f.status === 'open' && !f.isDev && f.priority !== 'waiting');

/** Certificat, nom de domaine, HTTPS : l'action, et l'échéance quand la date est connue (la « version » du finding). */
function siteTodo(f: Finding, d: Detail): Omit<TodoItem, 'priority'> {
  const date = isDay(f.version) ? f.version : null;
  if (f.vulnId === 'WEB-NO-HTTPS') return { action: 'Activer le HTTPS sur le site', due: null };
  if (f.vulnId === 'TLS-UNTRUSTED') return { action: 'Remplacer le certificat HTTPS, refusé par les navigateurs', due: null };
  if (f.vulnId === 'DNS-CAA-MISMATCH') {
    return { action: 'Corriger l’enregistrement CAA avant le renouvellement du certificat', due: d.http?.cert?.validTo ?? null };
  }
  const what = f.vulnId.startsWith('TLS-') ? 'le certificat HTTPS' : 'le nom de domaine';
  if (f.vulnId.endsWith('-EXPIRED')) return { action: `Renouveler ${what}${date ? `, expiré le ${numDay(date)}` : ', expiré'}`, due: null };
  return { action: `Renouveler ${what}`, due: date };
}

/** Fin de support, cœur WordPress, extension fermée : la mise à jour à faire, et la date de fin de support à venir. */
function lifecycleTodo(f: Finding): Omit<TodoItem, 'priority'> {
  const target = f.fixedIn ? ` vers ${f.fixedIn}` : '';
  if (f.vulnId === 'WP-CORE-INSECURE') return { action: 'Mettre à jour WordPress, version jugée non sûre par wordpress.org', due: null };
  if (f.vulnId === 'WP-CORE-OUTDATED') return { action: `Mettre à jour WordPress${target}`, due: null };
  const eol = lifecycleOf(f);
  if (!eol) return { action: f.summary ?? f.vulnId, due: null };
  if (!eol.ended) return { action: `Mettre à jour ${eol.name}${target} avant sa fin de support`, due: eol.date };
  return {
    action: `Mettre à jour ${eol.name}${target || ' vers une version maintenue'}, sans correctif de sécurité depuis le ${numDay(eol.date)}`,
    due: null,
  };
}

/**
 * Actions à prévoir, celles à faire en priorité d'abord, formulées pour le client : chacune dit quoi faire, et
 * l'échéance à part quand elle est connue. Une faille de code se corrige par une mise à jour : on regroupe donc par
 * composant plutôt que de lister chaque faille. Au plus un deux-points par phrase.
 */
function todo(d: Detail): TodoItem[] {
  const open = openFindings(d);
  const out: TodoItem[] = [];
  const add = (item: Omit<TodoItem, 'priority'>, priority: boolean) =>
    out.push({ ...item, due: item.due ? `avant le ${numDay(item.due)}` : null, priority });

  for (const f of open.filter((f) => /^(TLS-|DOMAIN-)|^WEB-NO-HTTPS$/.test(f.vulnId))) add(siteTodo(f, d), isUrgent(f));
  for (const f of open.filter((f) => f.vulnId.startsWith('EXPOSED-') && f.severity !== 'low')) {
    add({ action: exposureAction(f.vulnId, f.summary), due: null }, isUrgent(f));
  }

  // Composant déjà hors support ou « non sûr » : sa ligne de cycle de vie dit déjà de le mettre à jour. Une fin de
  // support seulement prochaine ne dispense pas de corriger ses failles tout de suite.
  const lifecycleComponents = new Set(open.filter((f) => isLifecycle(f) && !f.vulnId.startsWith('EOL-SOON-')).map((f) => f.component));
  const byComponent = new Map<string, Finding[]>();
  for (const f of open.filter((f) => f.priority !== 'info' && f.ecosystem !== 'web' && !isLifecycle(f) && !lifecycleComponents.has(f.component))) {
    byComponent.set(f.component, [...(byComponent.get(f.component) ?? []), f]);
  }
  for (const [component, list] of byComponent) {
    const name = friendly(component);
    const priority = list.some(isUrgent);
    if (list.some((f) => isMalicious(f.vulnId, f.aliases))) {
      add({ action: `Retirer le paquet malveillant ${name} et changer les mots de passe du serveur`, due: null }, true);
      continue;
    }
    const closed = list.find((f) => f.vulnId.startsWith('WP-CLOSED-'));
    if (closed) add({ action: `Remplacer ${name}, fermé sur wordpress.org et sans mises à jour`, due: null }, priority);
    const vulns = list.filter((f) => f !== closed);
    if (!vulns.length) continue;
    const target = vulns.map((f) => f.fixedIn).filter(Boolean).sort().at(-1);
    const fixes = vulns.length > 1 ? `${vulns.length} failles de sécurité` : 'une faille de sécurité';
    add({ action: `Mettre à jour ${name}${target ? ` vers ${target}` : ''}, qui corrige ${fixes}`, due: null }, priority);
  }
  for (const f of open.filter(isLifecycle)) add(lifecycleTodo(f), isUrgent(f));
  if (open.some((f) => f.vulnId === 'WEB-NO-HTTPS-REDIRECT')) add({ action: 'Rediriger automatiquement http:// vers https://', due: null }, false);
  for (const f of open.filter((f) => f.vulnId.startsWith('DNS-'))) {
    const item = f.vulnId === 'DNS-CAA-MISMATCH' ? siteTodo(f, d) : { action: DNS_ACTIONS[f.vulnId] ?? f.summary ?? f.vulnId, due: null };
    add(item, isUrgent(f));
  }
  for (const f of open.filter((f) => f.vulnId.startsWith('EXPOSED-') && f.severity === 'low')) {
    add({ action: exposureAction(f.vulnId, f.summary), due: null }, false);
  }

  const grade = d.http?.grade;
  if (grade && ['D', 'E', 'F'].includes(grade)) add({ action: `Ajouter les en-têtes de sécurité manquants (note actuelle ${grade})`, due: null }, false);
  const perf = d.pagespeed?.result?.scores.performance;
  if (perf != null && perf < 90) add({ action: 'Améliorer la vitesse d’affichage sur mobile', due: null }, false);
  const majors = d.components.filter((c) => c.direct && !c.isDev && updateLag(c.version, c.latest) === 'major').length;
  if (majors) add({ action: `Planifier ${count(majors, 'mise à jour majeure', 'mises à jour majeures')} de composants`, due: null }, false);

  const unique = [...new Map(out.map((t) => [t.action, t])).values()];
  return [...unique.filter((t) => t.priority), ...unique.filter((t) => !t.priority)];
}

/** Couleur d'un élément d'après ses problèmes ouverts. */
const toneOf = (list: Finding[]): Tone => (list.some(isUrgent) ? 'critical' : list.length ? 'warning' : 'ok');

/** Stack (WordPress, Kirby, framework) ou PHP : version, fin de support, failles et mise à jour disponible. */
function componentRow(d: Detail, label: string, ecosystem: string, name: string, version?: string | null): StateRow | null {
  const component = d.components.find((c) => c.ecosystem === ecosystem && c.name === name);
  const installed = version ?? component?.version;
  if (!installed) return null;
  const issues = openFindings(d).filter((f) => f.ecosystem === ecosystem && f.component === name);
  const eol = issues.map(lifecycleOf).find(Boolean);
  const vulns = issues.filter((f) => !isLifecycle(f));
  const lag = component ? updateLag(component.version, component.latest) : null;
  const update = lag || issues.some((f) => f.vulnId === 'WP-CORE-OUTDATED');
  const state = issues.some((f) => f.vulnId === 'WP-CORE-INSECURE')
    ? 'Version non sûre'
    : eol?.ended
      ? 'Plus maintenu'
      : vulns.length
        ? count(vulns.length, 'faille à corriger', 'failles à corriger')
        : eol
          ? 'Fin de support proche'
          : update
            ? 'Mise à jour disponible'
            : 'À jour';
  const detail = [
    `Version ${installed}`,
    eol && (eol.ended ? `sans correctif depuis le ${numDay(eol.date)}` : `fin de support le ${numDay(eol.date)}`),
    lag && component?.latest && `${component.latest} disponible`,
  ];
  return { label, state, tone: issues.length ? toneOf(issues) : update ? 'warning' : 'ok', detail: detail.filter(Boolean).join(', ') };
}

/** Composants qui ont leur propre ligne : stack, frameworks et PHP. */
function stackComponents(d: Detail): [string, string, string][] {
  return d.site.stack.flatMap((s): [string, string, string][] => {
    if (STACK_COMPONENTS[s]) return [STACK_COMPONENTS[s]];
    if (s !== 'javascript' && s !== 'php') return [];
    return d.site.framework.flatMap((id) => {
      const pkg = frameworkComponent(id);
      return pkg ? [[frameworkLabel([id])!, pkg.ecosystem, pkg.name] as [string, string, string]] : [];
    });
  });
}

/** Extensions (WordPress) ou dépendances : celles à mettre à jour, en signalant celles qui ont une faille. */
function dependenciesRow(d: Detail, own: Set<string>): StateRow | null {
  const wordpress = d.site.stack.includes('wordpress');
  const mine = (c: { ecosystem: string; name: string }) =>
    c.ecosystem !== 'runtime' && c.ecosystem !== 'web' && !own.has(`${c.ecosystem}|${c.name}`) && (!wordpress || c.ecosystem.startsWith('wp-'));
  const direct = d.components.filter((c) => c.direct && !c.isDev && mine(c));
  if (!direct.length) return null;
  const issues = openFindings(d).filter((f) => f.priority !== 'info' && !isLifecycle(f) && mine({ ecosystem: f.ecosystem, name: f.component }));
  // Une extension fermée sur wordpress.org n'a pas de faille connue : elle n'aura simplement plus de mises à jour.
  const flagged = new Map<string, string>();
  for (const f of issues) if (flagged.get(f.component) !== 'faille') flagged.set(f.component, f.vulnId.startsWith('WP-CLOSED-') ? 'fermée' : 'faille');
  const lagging = direct.filter((c) => updateLag(c.version, c.latest) && !flagged.has(c.name)).map((c) => c.name);
  const names = [...[...flagged].map(([n, why]) => `${friendly(n)} (${why})`), ...lagging.map(friendly)];
  const kind = wordpress ? ['extension', 'extensions'] : ['dépendance directe', 'dépendances directes'];
  const shown = names.length > 4 ? [...names.slice(0, 3), `et ${names.length - 3} autres`] : names;
  return {
    label: wordpress ? 'Extensions' : 'Dépendances',
    state: names.length ? `${names.length} à mettre à jour` : 'À jour',
    tone: issues.length ? toneOf(issues) : names.length ? 'warning' : 'ok',
    detail: names.length ? shown.join(', ') : count(direct.length, kind[0], kind[1]),
  };
}

/** Section « État du site » : un élément par ligne, les problèmes d'abord. */
function stateRows(d: Detail): StateRow[] {
  const open = openFindings(d);
  const http = d.http;
  const rows: (StateRow | null)[] = [];

  if (http?.error) {
    rows.push({ label: 'Site en ligne', state: 'Injoignable', tone: 'critical', detail: `Aucune réponse lors de la vérification du ${numDay(http.checkedAt)}` });
  } else if (http) {
    const tls = open.filter((f) => /^TLS-|^WEB-NO-HTTPS$/.test(f.vulnId));
    const cert = http.cert;
    const has = (prefix: string) => tls.some((f) => f.vulnId.startsWith(prefix));
    if (http.https === false || cert || tls.length) rows.push({
      label: 'Certificat HTTPS',
      state: http.https === false ? 'Absent' : cert?.trusted === false ? 'Refusé' : has('TLS-EXPIRED') ? 'Expiré' : has('TLS-EXPIRING') ? 'À renouveler' : 'Valide',
      tone: toneOf(tls),
      detail:
        http.https === false
          ? 'Le site est servi sans HTTPS'
          : cert
            ? `${has('TLS-EXPIRED') ? 'Expiré le' : cert.trusted === false ? 'Refusé par les navigateurs, expire le' : has('TLS-EXPIRING') ? 'Expire le' : 'Jusqu’au'} ${numDay(cert.validTo)}`
            : null,
    });
    const exposed = open.filter((f) => f.vulnId.startsWith('EXPOSED-'));
    if (http.exposures || exposed.length) {
      rows.push({
        label: 'Fichiers sensibles',
        state: exposed.length ? count(exposed.length, 'exposé', 'exposés') : 'Aucun exposé',
        tone: toneOf(exposed),
        detail: exposed.length ? exposed.map(head).join(', ') : count(http.exposures?.length ?? 0, 'adresse vérifiée', 'adresses vérifiées'),
      });
    }
  }

  const own = stackComponents(d);
  rows.push(dependenciesRow(d, new Set(own.map(([, ecosystem, name]) => `${ecosystem}|${name}`))));
  if (d.php) rows.push(componentRow(d, 'PHP du serveur', 'runtime', 'php', d.php.manual ?? d.php.version));

  const perf = d.pagespeed?.result;
  if (perf) {
    const score = perf.scores.performance;
    const top = [...perf.issues].filter((i) => i.category === 'performance').sort((a, b) => (b.savingsMs ?? 0) - (a.savingsMs ?? 0))[0];
    rows.push({
      label: 'Vitesse sur mobile',
      state: `${score} / 100`,
      tone: score >= 90 ? 'ok' : score >= 50 ? 'warning' : 'critical',
      detail: score < 90 && top ? top.title : null,
    });
  }
  for (const [label, ecosystem, name] of own) rows.push(componentRow(d, label, ecosystem, name));

  const mail = open.filter(isMailAlert);
  if (mail.length) {
    rows.push({
      label: 'E-mails du domaine',
      state: count(mail.length, 'réglage à corriger', 'réglages à corriger'),
      tone: toneOf(mail),
      detail: [...new Set(mail.map((f) => DNS_SETTINGS[f.vulnId] ?? head(f)))].join(', '),
    });
  }

  const domain = open.filter((f) => f.vulnId.startsWith('DOMAIN-'));
  const expiresAt = http?.domain?.expiresAt;
  if (expiresAt || domain.length) {
    const expired = domain.some((f) => f.vulnId === 'DOMAIN-EXPIRED');
    rows.push({
      label: 'Nom de domaine',
      state: expired ? 'Expiré' : domain.length ? 'À renouveler' : 'Renouvelé',
      tone: toneOf(domain),
      detail: expiresAt ? `${expired ? 'Expiré le' : 'Jusqu’au'} ${numDay(expiresAt)}` : null,
    });
  }

  const rank: Record<Tone, number> = { critical: 0, warning: 1, ok: 2 };
  return rows.filter((r): r is StateRow => Boolean(r)).sort((a, b) => rank[a.tone] - rank[b.tone]);
}

/** Correction d'une alerte du site en ligne, dite comme ce qui a été fait. */
export function webIntervention(f: { vulnId: string; summary: string | null }): string {
  if (f.vulnId === 'TLS-UNTRUSTED') return 'Certificat HTTPS remplacé.';
  if (f.vulnId.startsWith('TLS-')) return 'Certificat HTTPS renouvelé.';
  if (f.vulnId === 'WEB-NO-HTTPS') return 'HTTPS activé sur le site.';
  if (f.vulnId === 'WEB-NO-HTTPS-REDIRECT') return 'Redirection de http:// vers https:// mise en place.';
  if (f.vulnId.startsWith('DOMAIN-')) return 'Nom de domaine renouvelé.';
  if (f.vulnId.startsWith('EXPOSED-')) return `Accès public fermé : ${lowerFirst(head(f))}.`;
  if (f.vulnId.startsWith('DNS-')) return `Réglage DNS corrigé : ${lowerFirst(head(f))}.`;
  return `${head(f)} : corrigé.`;
}

/**
 * Corrections de la période, datées du premier scan réussi qui ne voyait plus le problème. Les failles d'un même
 * composant corrigées ensemble ne font qu'une intervention : la mise à jour.
 */
function interventions(db: Db, d: Detail, since: number): Intervention[] {
  const fixed = listFindings(db, { siteId: d.site.id, status: 'fixed' }).filter((f) => !f.isDev && Date.parse(f.lastSeenAt) >= since);
  if (!fixed.length) return [];
  const okScans = db
    .select({ at: scans.startedAt })
    .from(scans)
    .where(and(eq(scans.siteId, d.site.id), eq(scans.status, 'ok'), gte(scans.startedAt, new Date(since))))
    .orderBy(asc(scans.startedAt))
    .all()
    .map((s) => s.at.getTime());
  const fixedAt = (f: Finding) => {
    const at = okScans.find((t) => t > Date.parse(f.lastSeenAt));
    return at ? new Date(at).toISOString() : null;
  };

  const groups = new Map<string, { date: string | null; list: Finding[] }>();
  for (const f of fixed) {
    const date = fixedAt(f);
    const key = f.ecosystem === 'web' ? `${f.vulnId}|${date}` : `${f.ecosystem}|${f.component}|${date}`;
    const group = groups.get(key) ?? { date, list: [] };
    group.list.push(f);
    groups.set(key, group);
  }

  const out = [...groups.values()].map(({ date, list }): Intervention => {
    const [first] = list;
    if (first.ecosystem === 'web') return { date, text: webIntervention(first) };
    const name = friendly(first.component);
    const now =
      first.ecosystem === 'runtime' && first.component === 'php'
        ? d.php?.version
        : d.components.find((c) => c.ecosystem === first.ecosystem && c.name === first.component)?.version;
    const change = !now
      ? `${name} n’est plus installé.`
      : now !== first.version
        ? `Mise à jour de ${name} de ${first.version} vers ${now}.`
        : `Correction sur ${name} ${now}.`;
    const vulns = list.filter((f) => !isLifecycle(f) && !f.vulnId.startsWith('WP-CLOSED-'));
    const summaries = vulns.map(head);
    const listed = summaries.length > 3 ? [...summaries.slice(0, 2), `et ${summaries.length - 2} autres`] : summaries;
    const flaws = vulns.length ? ` ${vulns.length > 1 ? 'Failles corrigées' : 'Faille corrigée'} : ${listed.join(' ; ')}.` : '';
    return { date, text: change + flaws };
  });
  return out.sort((a, b) => (a.date ?? '9').localeCompare(b.date ?? '9'));
}

/** Section « En bref » : état du site, puis ce qui est à faire et ce qui a été fait, en quelques phrases. */
function brief(d: Detail, items: TodoItem[], done: Intervention[]): string {
  const parts: string[] = [];
  const http = d.http;
  if (http?.error) parts.push(`Le site ne répondait pas lors de la vérification du ${longDay(http.checkedAt)}.`);
  else if (http?.statusCode && http.statusCode >= 400) parts.push(`Le site répondait par une erreur ${http.statusCode} lors de la dernière vérification.`);
  else if (http) parts.push('Le site est en ligne.');

  const priority = items.filter((t) => t.priority);
  const planned = items.filter((t) => !t.priority);
  const firstDue = (list: TodoItem[]) => {
    const due = list.find((t) => t.due)?.due;
    return due ? `, ${list.length > 1 ? 'dont un ' : ''}${due}` : '';
  };
  if (!items.length) parts.push('Aucune action n’est à prévoir pour le moment.');
  if (priority.length) parts.push(`${count(priority.length, 'point est', 'points sont')} à traiter en priorité${firstDue(priority)}.`);
  if (planned.length) {
    const what = priority.length ? count(planned.length, 'autre point est', 'autres points sont') : count(planned.length, 'point est', 'points sont');
    parts.push(`${what} à planifier${firstDue(planned)}.`);
  }
  parts.push(done.length ? `${count(done.length, 'intervention', 'interventions')} sur la période.` : 'Aucune intervention sur la période.');

  const watched = d.findings.filter((f) => f.status === 'open' && f.priority === 'waiting').length;
  if (watched) {
    parts.push(`${count(watched, 'faille sans correctif publié reste', 'failles sans correctif publié restent')} sous surveillance, à corriger dès qu’une mise à jour paraîtra.`);
  }
  const ignored = d.findings.filter((f) => f.status === 'ignored' && !f.isDev).length;
  if (ignored) parts.push(`${count(ignored, 'point a été écarté', 'points ont été écartés')} après analyse, sans risque pour ce site.`);
  return parts.join(' ');
}

/**
 * Rapport de maintenance d'un site, lisible par le client : en bref, état du site, interventions de la période et
 * actions à prévoir. Numéroté par l'année et le mois de fin de période.
 */
export function siteMaintenanceReport(db: Db, siteId: number, days = 30, now = Date.now()) {
  const d = siteDetail(db, siteId, now);
  if (!d) return null;
  const end = new Date(now);
  const items = todo(d);
  const done = interventions(db, d, now - days * DAY);
  return {
    issuer: getSettings(db).issuer,
    client: d.client,
    number: `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}`,
    generatedAt: end.toISOString(),
    days,
    site: {
      id: d.site.id,
      name: d.site.name,
      url: d.site.url,
      lastScanAt: d.scans.find((s) => s.status === 'ok')?.at ?? null,
      brief: brief(d, items, done),
      state: stateRows(d),
      interventions: done,
      todo: items,
    },
  };
}
