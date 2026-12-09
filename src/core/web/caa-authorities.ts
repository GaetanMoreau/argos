/**
 * Correspondance entre l'émetteur d'un certificat et ses identifiants CAA. Module sans dépendance : l'interface
 * l'utilise aussi dans le navigateur.
 */

/** Identifiants CAA des autorités courantes, reconnues d'après le nom d'émetteur du certificat. */
const AUTHORITIES: { issuer: RegExp; caa: string[] }[] = [
  { issuer: /let'?s ?encrypt/i, caa: ['letsencrypt.org'] },
  { issuer: /sectigo|comodo|zerossl/i, caa: ['sectigo.com', 'comodoca.com'] },
  { issuer: /digicert/i, caa: ['digicert.com'] },
  { issuer: /google trust/i, caa: ['pki.goog'] },
  { issuer: /globalsign/i, caa: ['globalsign.com'] },
  { issuer: /amazon/i, caa: ['amazon.com', 'amazontrust.com', 'awstrust.com', 'amazonaws.com'] },
];
const KNOWN = new Set(AUTHORITIES.flatMap((a) => a.caa));

/**
 * Le CAA autorise-t-il l'autorité qui a émis le certificat ? `null` si on ne peut pas trancher : autorité absente de
 * la table, ou identifiant CAA inconnu qui pourrait être un alias de cette autorité.
 */
export function caaAllows(issuers: string[], issue: string[]): boolean | null {
  const authority = AUTHORITIES.find((a) => issuers.some((name) => a.issuer.test(name)));
  if (!authority) return null;
  if (issue.some((v) => authority.caa.includes(v))) return true;
  return issue.every((v) => KNOWN.has(v)) ? false : null;
}
