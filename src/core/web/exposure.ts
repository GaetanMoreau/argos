import { mapLimit, type Fetch } from '../http.ts';
import type { Severity } from '../types.ts';
import { readBody, USER_AGENT } from './check.ts';
import { findSecrets, SECRET_TITLES, type SecretKind } from './secrets.ts';

interface Probe {
  id: string;
  /** Chemins essayés dans l'ordre ; le premier exposé suffit. */
  paths: string[];
  /** Stacks concernées ; absent = tous les sites. */
  stacks?: string[];
  severity: Severity;
  title: string;
  /** Le contenu prouve l'exposition : beaucoup de serveurs répondent 200 avec leur page d'erreur. */
  matches: (body: string) => boolean;
}

const isHtml = (body: string) => /<(!doctype|html|head|body)\b/i.test(body.slice(0, 2000));
const isJson = (body: string, test: (json: any) => boolean) => {
  try {
    return test(JSON.parse(body));
  } catch {
    return false;
  }
};

const PROBES: Probe[] = [
  {
    id: 'git',
    paths: ['/.git/HEAD'],
    severity: 'critical',
    title: 'Dépôt Git exposé : code source et historique téléchargeables',
    matches: (b) => /^(ref: refs\/|[0-9a-f]{40}\s*$)/.test(b),
  },
  {
    id: 'env',
    paths: ['/.env'],
    severity: 'critical',
    title: 'Fichier .env exposé : mots de passe et clés lisibles',
    matches: (b) => !isHtml(b) && /^[A-Z][A-Z0-9_]*=/m.test(b),
  },
  {
    id: 'phpinfo',
    paths: ['/phpinfo.php', '/info.php'],
    severity: 'high',
    title: 'Page phpinfo() publique : configuration complète du serveur',
    matches: (b) => /phpinfo\(\)|<title>PHP \d/i.test(b),
  },
  {
    id: 'server-status',
    paths: ['/server-status'],
    severity: 'medium',
    title: 'Page d’état d’Apache publique : requêtes et visiteurs en cours',
    matches: (b) => /Apache Server Status/i.test(b),
  },
  {
    id: 'composer',
    paths: ['/composer.json', '/composer.lock'],
    severity: 'low',
    title: 'composer.json public : dépendances et versions exposées',
    matches: (b) => isJson(b, (j) => Boolean(j.require || j.packages)),
  },
  {
    id: 'ds-store',
    paths: ['/.DS_Store'],
    severity: 'low',
    title: 'Fichier .DS_Store public : liste des fichiers du dossier',
    matches: (b) => b.includes('Bud1'),
  },
  {
    id: 'wp-config-backup',
    paths: ['/wp-config.php.bak', '/wp-config.php~', '/wp-config.php.old', '/wp-config.php.save', '/wp-config.txt'],
    stacks: ['wordpress'],
    severity: 'critical',
    title: 'Copie de wp-config.php lisible : identifiants de la base exposés',
    matches: (b) => /DB_(PASSWORD|NAME|USER)/.test(b),
  },
  {
    id: 'wp-debug-log',
    paths: ['/wp-content/debug.log'],
    stacks: ['wordpress'],
    severity: 'high',
    title: 'Journal de débogage WordPress public : chemins et erreurs du serveur',
    matches: (b) => !isHtml(b) && /PHP (Fatal|Warning|Notice|Deprecated|Parse)|^\[\d{2}-\w{3}-\d{4}/m.test(b),
  },
  {
    id: 'wp-users',
    paths: ['/wp-json/wp/v2/users'],
    stacks: ['wordpress'],
    severity: 'medium',
    title: 'Liste des comptes WordPress publique : identifiants de connexion devinables',
    matches: (b) => isJson(b, (j) => Array.isArray(j) && j.some((u) => typeof u?.slug === 'string')),
  },
  {
    id: 'wp-xmlrpc',
    paths: ['/xmlrpc.php'],
    stacks: ['wordpress'],
    severity: 'medium',
    title: 'xmlrpc.php actif : porte d’entrée pour les attaques par force brute',
    matches: (b) => /XML-RPC server accepts POST requests only/i.test(b),
  },
  {
    id: 'wp-uploads-listing',
    paths: ['/wp-content/uploads/'],
    stacks: ['wordpress'],
    severity: 'medium',
    title: 'Contenu de /wp-content/uploads/ listé par le serveur',
    matches: (b) => /<title>Index of/i.test(b),
  },
  {
    id: 'wp-readme',
    paths: ['/readme.html'],
    stacks: ['wordpress'],
    severity: 'low',
    title: 'readme.html public : version de WordPress exposée',
    matches: (b) => /WordPress/.test(b) && /ReadMe|Lisez-moi/i.test(b),
  },
  {
    id: 'kirby-content',
    paths: ['/content/site.txt'],
    stacks: ['kirby'],
    severity: 'medium',
    title: 'Dossier content/ de Kirby lisible directement (brouillons compris)',
    matches: (b) => !isHtml(b) && /^Title:/m.test(b),
  },
  {
    id: 'kirby-version',
    paths: ['/kirby/composer.json'],
    stacks: ['kirby'],
    severity: 'low',
    title: 'kirby/composer.json public : version de Kirby exposée',
    matches: (b) => isJson(b, (j) => j.name === 'getkirby/cms'),
  },
];

/** Identifiants de toutes les vérifications d'exposition (finding `EXPOSED-<ID en majuscules>`). */
export const EXPOSURE_IDS: string[] = [
  ...PROBES.map((p) => p.id),
  'sourcemap',
  ...Object.keys(SECRET_TITLES).map((kind) => `secret-${kind}`),
];

/** Stacks dont le site public est une application JavaScript compilée. */
const JS_STACKS = ['nuxt', 'javascript'];
const MAX_SCRIPTS = 3;

/**
 * Scripts principaux de la page : `<script src>` servis par le site lui-même (les scripts tiers ne sont pas son code),
 * en adresse absolue, dans l'ordre de la page.
 */
export function mainScripts(html: string, pageUrl: string): string[] {
  const origin = new URL(pageUrl).origin;
  const found: string[] = [];
  for (const [, , src] of html.matchAll(/<script\b[^>]*?\ssrc\s*=\s*(["'])([^"']+)\1/gi)) {
    let url: URL;
    try {
      url = new URL(src, pageUrl);
    } catch {
      continue;
    }
    if (url.origin !== origin || found.includes(url.href)) continue;
    found.push(url.href);
    if (found.length === MAX_SCRIPTS) break;
  }
  return found;
}

/** Contenu d'une source map (v3) : lu sur un début de fichier, une source map entière dépasse souvent la limite lue. */
const isSourceMap = (b: string) => /^\s*\{/.test(b) && /"version"\s*:\s*3\b/.test(b) && /"(sources|mappings)"\s*:/.test(b);

/** Source map publiée à côté de chaque script principal (`<script>.map`). */
function sourceMapProbe(scripts: string[]): Probe {
  return {
    id: 'sourcemap',
    paths: scripts.map((s) => {
      const url = new URL(s);
      return `${url.pathname}.map`;
    }),
    severity: 'low',
    title: 'Source maps publiques : le code source du site est lisible tel qu’écrit',
    matches: isSourceMap,
  };
}

/** Un bundle principal pèse souvent plusieurs centaines de Kio : on en lit assez pour couvrir le cas courant. */
const MAX_SCRIPT = 3 * 1024 * 1024;

/** Secrets cherchés dans les scripts principaux : une vérification par nature de secret. */
async function checkSecrets(fetcher: Fetch, scripts: string[]): Promise<Exposure[]> {
  const read = await mapLimit(scripts, 3, async (url) => {
    const res = await probePath(fetcher, url, MAX_SCRIPT);
    return { url, body: res?.status === 200 ? res.body : null };
  });
  const found = new Map<SecretKind, string>();
  for (const { url, body } of read) {
    for (const kind of body ? findSecrets(body) : []) if (!found.has(kind)) found.set(kind, url);
  }
  const status: ExposureStatus = read.some((r) => r.body !== null) ? 'ok' : 'unknown';
  return (Object.keys(SECRET_TITLES) as SecretKind[]).map((kind) => ({
    id: `secret-${kind}`,
    title: SECRET_TITLES[kind],
    severity: 'high',
    status: found.has(kind) ? 'exposed' : status,
    url: found.get(kind) ?? scripts[0],
  }));
}

type ExposureStatus = 'exposed' | 'ok' | 'unknown';

export interface Exposure {
  id: string;
  title: string;
  severity: Severity;
  status: ExposureStatus;
  /** Adresse du fichier exposé, ou chemin principal vérifié. */
  url: string;
}

const TIMEOUT = 8000;
const MAX_BODY = 64 * 1024;

async function probePath(fetcher: Fetch, url: string, limit = MAX_BODY): Promise<{ status: number; body: string } | null> {
  try {
    const res = await fetcher(url, { redirect: 'manual', headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT) });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return { status: res.status, body: '' };
    }
    return { status: 200, body: await readBody(res, limit) };
  } catch {
    return null;
  }
}

/**
 * Cherche les fichiers sensibles laissés accessibles en production. Requêtes GET en lecture seule, sans suivre les
 * redirections (une redirection n'expose rien), et seulement les vérifications de la stack du site.
 */
export async function checkExposures(
  baseUrl: string,
  stack: string[],
  fetcher: Fetch = fetch,
  /** Scripts principaux de la page d'accueil (voir `mainScripts`) : sans eux, pas de vérification des source maps. */
  scripts: string[] = [],
): Promise<Exposure[]> {
  const origin = new URL(baseUrl).origin;
  const probes = PROBES.filter((p) => !p.stacks || p.stacks.some((s) => stack.includes(s)));
  const own = scripts.filter((s) => new URL(s).origin === origin);
  const jsSite = own.length > 0 && JS_STACKS.some((s) => stack.includes(s));
  if (jsSite) probes.push(sourceMapProbe(own));
  const files = mapLimit(probes, 4, async (probe): Promise<Exposure> => {
    let reachable = false;
    for (const path of probe.paths) {
      const res = await probePath(fetcher, origin + path);
      if (res) reachable = true;
      if (res?.status === 200 && probe.matches(res.body)) {
        return { id: probe.id, title: probe.title, severity: probe.severity, status: 'exposed', url: origin + path };
      }
    }
    return { id: probe.id, title: probe.title, severity: probe.severity, status: reachable ? 'ok' : 'unknown', url: origin + probe.paths[0] };
  });
  const [exposures, secrets] = await Promise.all([files, jsSite ? checkSecrets(fetcher, own) : []]);
  return [...exposures, ...secrets];
}
