/**
 * Secrets laissés dans le JavaScript public. Motifs à haute confiance seulement : un secret signalé doit en être un.
 * Les clés conçues pour être publiques (Stripe `pk_`, Supabase `anon` ou `sb_publishable_`, Firebase web) ne sont
 * jamais recherchées. Le secret trouvé n'est ni renvoyé ni stocké : seule sa nature l'est.
 */

export type SecretKind = 'private-key' | 'stripe' | 'aws' | 'supabase';

/** En-tête PEM suivi d'un vrai contenu (une bibliothèque de cryptographie contient l'en-tête seul). */
const PRIVATE_KEY = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----(?:\\[nr]|\s)*[A-Za-z0-9+/=]{64,}/;
/** Clé secrète (`sk_`) ou restreinte (`rk_`) de production ; les clés de test ne donnent accès à rien de réel. */
const STRIPE = /\b[sr]k_live_[0-9a-zA-Z]{24,}\b/;
const AWS_ID = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
/** Secret AWS : 40 caractères entre guillemets, avec majuscules et minuscules (une empreinte SHA-1 n'en a pas). */
const AWS_SECRET = /["'`]([A-Za-z0-9/+]{40})["'`]/g;
const AWS_WINDOW = 300;
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]+/g;
const SUPABASE_SECRET = /\bsb_secret_[A-Za-z0-9_-]{20,}/;

function hasAwsPair(js: string): boolean {
  for (const id of js.matchAll(AWS_ID)) {
    if (id[0].includes('EXAMPLE')) continue;
    const start = Math.max(0, id.index - AWS_WINDOW);
    const around = js.slice(start, id.index + id[0].length + AWS_WINDOW);
    for (const [, secret] of around.matchAll(AWS_SECRET)) {
      if (/[a-z]/.test(secret) && /[A-Z]/.test(secret) && !secret.includes('EXAMPLE')) return true;
    }
  }
  return false;
}

/** Jeton Supabase dont le contenu décodé donne le rôle `service_role` (le rôle `anon` est public par conception). */
function hasServiceRole(js: string): boolean {
  for (const [, payload] of js.matchAll(JWT)) {
    try {
      if (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))?.role === 'service_role') return true;
    } catch {
      // Pas un JWT lisible : ignoré.
    }
  }
  return false;
}

export function findSecrets(js: string): SecretKind[] {
  const found: SecretKind[] = [];
  if (PRIVATE_KEY.test(js)) found.push('private-key');
  if (STRIPE.test(js)) found.push('stripe');
  if (hasAwsPair(js)) found.push('aws');
  if (SUPABASE_SECRET.test(js) || hasServiceRole(js)) found.push('supabase');
  return found;
}

export const SECRET_TITLES: Record<SecretKind, string> = {
  'private-key': 'Clé privée dans le JavaScript public',
  stripe: 'Clé secrète Stripe dans le JavaScript public : paiements et remboursements possibles par n’importe qui',
  aws: 'Identifiants AWS dans le JavaScript public : accès au compte AWS',
  supabase: 'Clé service_role Supabase dans le JavaScript public : base de données accessible sans restriction',
};
