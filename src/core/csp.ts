import { createHash } from 'node:crypto';

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
/** Types que le navigateur exécute (ou lit comme une carte d'imports) : les autres, comme application/json, sont des données. */
const EXECUTABLE_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript', 'importmap']);

/**
 * Empreintes sha256 des scripts en ligne exécutables d'un fragment HTML, au format de la CSP.
 * À n'appliquer qu'aux fragments écrits par le moteur de rendu de Nuxt (tête du document, fin du body),
 * jamais au HTML rendu par les composants : une injection y serait autorisée avec le reste.
 */
export function inlineScriptHashes(fragments: string[]): string[] {
  const hashes = new Set<string>();
  for (const [, attrs = '', content = ''] of fragments.join('').matchAll(SCRIPT)) {
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i)?.[1]?.toLowerCase() ?? '';
    if (!EXECUTABLE_TYPES.has(type)) continue;
    hashes.add(`'sha256-${createHash('sha256').update(content, 'utf8').digest('base64')}'`);
  }
  return [...hashes];
}

/**
 * CSP des pages de l'interface : scripts de l'interface seulement ('self', pas de CDN) et les scripts en ligne
 * de Nuxt par leur empreinte ; ni plugin, ni <base>, ni formulaire vers un autre site, ni cadre.
 * Trusted Types (« newly available ») : un navigateur qui ne le connaît pas ignore la directive.
 */
export function contentSecurityPolicy(scriptHashes: string[]): string {
  return [
    `script-src 'self' ${[...scriptHashes, "'report-sample'"].join(' ')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "require-trusted-types-for 'script'",
  ].join('; ');
}
