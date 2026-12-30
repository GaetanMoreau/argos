const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

const hostname = (hostHeader: string) => hostHeader.replace(/:\d+$/, '').toLowerCase();

/**
 * L'interface n'a pas de compte : elle n'est sûre que tant qu'elle reste propre à cet ordinateur.
 * - Host local exigé : bloque le « DNS rebinding » (un domaine piégé qui pointe vers 127.0.0.1).
 * - Fetch Metadata : une requête lancée depuis une autre page (Sec-Fetch-Site autre que same-origin ou none)
 *   est refusée, sauf la navigation GET d'un lien vers l'interface. Un site tiers ne peut donc même pas
 *   déclencher de lecture (balise img, fetch no-cors) : sonder le disque via /api/inspect, par exemple.
 *   same-site n'est pas admis : en local, il couvre toute autre application ouverte sur localhost, quel que
 *   soit son port. Sans en-tête (outils en ligne de commande, navigateurs anciens), la requête passe.
 * - Requêtes qui modifient : Origin identique s'il est présent, et corps JSON obligatoire. Un site tiers ne peut
 *   envoyer du JSON qu'après une pré-vérification CORS, que le serveur ne valide jamais (CSRF).
 */
export function rejectRequest(req: {
  method: string;
  host?: string;
  origin?: string;
  contentType?: string;
  /** En-têtes Sec-Fetch-Site, Sec-Fetch-Mode et Sec-Fetch-Dest, envoyés par les navigateurs. */
  fetchSite?: string;
  fetchMode?: string;
  fetchDest?: string;
  /** Base de démonstration (`argos serve --demo`) : lecture seule. */
  demo?: boolean;
}): string | null {
  if (!req.host || !LOCAL_HOSTS.has(hostname(req.host))) return 'Hôte non autorisé';
  if (req.fetchSite && req.fetchSite !== 'same-origin' && req.fetchSite !== 'none') {
    const linkNavigation =
      req.method === 'GET' && req.fetchMode === 'navigate' && req.fetchDest !== 'object' && req.fetchDest !== 'embed';
    if (!linkNavigation) return 'Requête d’un autre site refusée';
  }
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return null;
  if (req.demo) return 'Démonstration : lecture seule';
  if (req.origin) {
    let origin: URL;
    try {
      origin = new URL(req.origin);
    } catch {
      return 'Origine invalide';
    }
    if (origin.host !== req.host) return 'Origine non autorisée';
  }
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && !req.contentType?.toLowerCase().startsWith('application/json')) {
    return 'Corps JSON attendu';
  }
  return null;
}

/** Garde un lien externe seulement s'il est en http(s) : une source compromise ne doit pas injecter `javascript:`. */
export function httpUrlOrNull(url: unknown): string | null {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;
}
