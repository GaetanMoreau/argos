import { contentSecurityPolicy, inlineScriptHashes } from '../../../src/core/csp.ts';

/**
 * En-têtes des pages HTML, que routeRules ne peut pas calculer :
 * - CSP avec l'empreinte des scripts en ligne de Nuxt (carte d'imports, configuration publique). Ils changent
 *   avec le build et la configuration (mode démo), d'où un calcul à chaque rendu. Seuls les fragments écrits
 *   par le moteur de rendu (head, bodyAppend) sont lus, jamais le HTML des composants (body).
 *   Appliquée en production. En mode dev (nuxt dev), elle reste en Report-Only : les outils de développement
 *   (surcouche d'erreur de Vite) injectent du HTML qu'il ne faut pas bloquer ; les violations s'y affichent
 *   dans la console, ce qui signale une régression avant le build.
 * - x-powered-by retiré : inutile d'annoncer la technologie du serveur.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:html', (html, { event }) => {
    const policy = contentSecurityPolicy(inlineScriptHashes([...html.head, ...html.bodyAppend]));
    // Remplace le frame-ancestors seul posé par routeRules (nuxt.config.ts), repris dans cette politique.
    setResponseHeader(event, import.meta.dev ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy', policy);
  });
  nitroApp.hooks.hook('render:response', (response) => {
    if (response?.headers) delete response.headers['x-powered-by'];
  });
});
