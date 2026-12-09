import type { Fetch } from '../http.ts';
import { compareVersions } from '../version.ts';
import { readBody, USER_AGENT } from './check.ts';

/**
 * Versions des plugins WordPress telles que le site en ligne les annonce : champ « Stable tag » de leur readme.txt
 * public. C'est la version déclarée par l'auteur dans ce fichier, pas forcément celle réellement installée : le
 * résultat reste une indication, jamais une alerte.
 */

export interface PluginVersion {
  slug: string;
  local: string;
  production: string;
}

export interface WpVersionsReport {
  /** Plugins interrogés. */
  checked: number;
  /** Ceux dont le readme.txt a pu être lu, avec un Stable tag exploitable. */
  plugins: PluginVersion[];
}

const MAX_PLUGINS = 40;
const DELAY = 300;
const TIMEOUT = 8000;
const MAX_BODY = 64 * 1024;

/** Stable tag d'un readme.txt de plugin ; `null` pour `trunk`, un champ absent ou une page qui n'est pas un readme. */
export function parseStableTag(body: string): string | null {
  if (!/^\s*===[^\n]+===/.test(body)) return null;
  const tag = body.match(/^Stable tag:[ \t]*([^\s]+)/im)?.[1];
  return tag && /^\d+(\.\d+)*/.test(tag) ? tag : null;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function readStableTag(fetcher: Fetch, url: string): Promise<string | null> {
  try {
    const res = await fetcher(url, { redirect: 'manual', headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT) });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return parseStableTag(await readBody(res, MAX_BODY));
  } catch {
    return null;
  }
}

/**
 * Lit le readme.txt public des plugins de la copie locale, un à la fois avec une pause entre deux requêtes, pour ne
 * pas solliciter le site. Requêtes GET en lecture seule, sans suivre les redirections.
 */
export async function checkWpPluginVersions(
  baseUrl: string,
  plugins: { slug: string; version: string }[],
  fetcher: Fetch = fetch,
  { sleep = pause }: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<WpVersionsReport> {
  const origin = new URL(baseUrl).origin;
  const asked = plugins.slice(0, MAX_PLUGINS);
  const found: PluginVersion[] = [];
  for (const [i, { slug, version }] of asked.entries()) {
    if (i > 0) await sleep(DELAY);
    const production = await readStableTag(fetcher, `${origin}/wp-content/plugins/${encodeURIComponent(slug)}/readme.txt`);
    if (production) found.push({ slug, local: version, production });
  }
  return { checked: asked.length, plugins: found };
}

/** Plugins dont la version annoncée en ligne diffère de la copie locale. */
export function versionGaps(report: WpVersionsReport): PluginVersion[] {
  return report.plugins.filter((p) => compareVersions(p.local, p.production) !== 0);
}
