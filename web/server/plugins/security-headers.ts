import { contentSecurityPolicy, inlineScriptHashes } from '../../../src/core/csp.ts';

/**
 * En-têtes des pages HTML, que routeRules ne peut pas calculer :
 * - CSP avec l'empreinte des scripts en ligne de Nuxt (carte d'imports, configuration publique). Ils changent
 *   avec le build et la configuration (mode démo), d'où un calcul à chaque rendu. Seuls les fragments écrits
 *   par le moteur de rendu (head, bodyAppend) sont lus, jamais le HTML des composants (body).
 *   Phase d'essai : Report-Only, les violations s'affichent dans la console sans rien bloquer.
 * - x-powered-by retiré : inutile d'annoncer la technologie du serveur.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:html', (html, { event }) => {
    const policy = contentSecurityPolicy(inlineScriptHashes([...html.head, ...html.bodyAppend]));
    setResponseHeader(event, 'Content-Security-Policy-Report-Only', policy);
  });
  nitroApp.hooks.hook('render:response', (response) => {
    if (response?.headers) delete response.headers['x-powered-by'];
  });
});
