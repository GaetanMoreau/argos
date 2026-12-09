import { promises as dns, type CaaRecord, type MxRecord } from 'node:dns';
import type { Fetch } from '../http.ts';
import { readBody, USER_AGENT } from './check.ts';

export { caaAllows } from './caa-authorities.ts';

/**
 * Politiques publiées dans le DNS : CAA (autorités autorisées à émettre un certificat) et MTA-STS (chiffrement
 * obligatoire des e-mails reçus). Leur absence est seulement affichée ; seule une configuration qui casse quelque
 * chose (renouvellement du certificat bloqué, e-mails refusés) devient une alerte.
 */

type Resolver = {
  resolveCaa: (name: string) => Promise<CaaRecord[]>;
  resolveTxt: (name: string) => Promise<string[][]>;
  resolveMx: (name: string) => Promise<MxRecord[]>;
};

const NO_RECORD = ['ENODATA', 'ENOTFOUND'];
const codeOf = (err: unknown) => String((err as any)?.code ?? (err as Error)?.message);

export interface CaaInfo {
  /** Nom où les enregistrements CAA ont été trouvés (hérités du parent), `null` s'il n'y en a pas. */
  domain: string | null;
  /** Autorités autorisées par la balise `issue` ; `[]` = aucune ; `null` = pas de restriction. */
  issue: string[] | null;
  error: string | null;
}

/** CAA de l'hôte, sinon de ses parents jusqu'au domaine : le premier nom qui en publie s'applique. */
export async function checkCaa(hostname: string, domain: string, resolver: Resolver = dns): Promise<CaaInfo> {
  const labels = hostname.split('.');
  const names = labels.map((_, i) => labels.slice(i).join('.'));
  const candidates = names.slice(0, Math.max(1, names.indexOf(domain) + 1));
  try {
    for (const name of candidates) {
      let records: CaaRecord[];
      try {
        records = await resolver.resolveCaa(name);
      } catch (err) {
        if (NO_RECORD.includes((err as any)?.code)) continue;
        throw err;
      }
      if (!records.length) continue;
      const issue = records.filter((r) => typeof r.issue === 'string').map((r) => String(r.issue).split(';')[0].trim().toLowerCase());
      return { domain: name, issue: issue.length ? issue.filter(Boolean) : null, error: null };
    }
    return { domain: null, issue: null, error: null };
  } catch (err) {
    return { domain: null, issue: null, error: `DNS injoignable (${codeOf(err)})` };
  }
}

export interface MtaStsInfo {
  /** `absent` : pas d'enregistrement ; `broken` : publiée mais inutilisable ; `unknown` : vérification impossible. */
  status: 'absent' | 'ok' | 'broken' | 'unknown';
  mode?: 'enforce' | 'testing' | 'none';
  problem?: string;
}

const TIMEOUT = 8000;

/** Fichier de politique (RFC 8461) : `clé: valeur` par ligne ; `null` s'il est invalide. */
function parsePolicy(body: string): { mode: 'enforce' | 'testing' | 'none'; mx: string[] } | null {
  const fields = new Map<string, string[]>();
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(/^([a-z_]+):\s*(.+?)\s*$/i);
    if (m) fields.set(m[1].toLowerCase(), [...(fields.get(m[1].toLowerCase()) ?? []), m[2]]);
  }
  const mode = fields.get('mode')?.[0];
  const mx = (fields.get('mx') ?? []).map((v) => v.toLowerCase());
  if (fields.get('version')?.[0] !== 'STSv1' || !/^\d+$/.test(fields.get('max_age')?.[0] ?? '')) return null;
  if (mode !== 'enforce' && mode !== 'testing' && mode !== 'none') return null;
  if (mode !== 'none' && !mx.length) return null;
  return { mode, mx };
}

/** `*.mail.example` couvre `mx1.mail.example` (un seul label à gauche), pas `mail.example`. */
const covers = (pattern: string, host: string) =>
  pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) && !host.slice(0, -pattern.length + 1).includes('.') : host === pattern;

export async function checkMtaSts(domain: string, fetcher: Fetch = fetch, resolver: Resolver = dns): Promise<MtaStsInfo> {
  let mxHosts: string[];
  try {
    let txt: string[] = [];
    try {
      txt = (await resolver.resolveTxt(`_mta-sts.${domain}`)).map((parts) => parts.join(''));
    } catch (err) {
      if (!NO_RECORD.includes((err as any)?.code)) throw err;
    }
    if (!txt.some((r) => /^v=STSv1\b/i.test(r))) return { status: 'absent' };
    mxHosts = (await resolver.resolveMx(domain)).map((r) => r.exchange.toLowerCase().replace(/\.$/, ''));
  } catch {
    return { status: 'unknown' };
  }

  const host = `mta-sts.${domain}`;
  let res: Response;
  try {
    // La RFC interdit de suivre une redirection : une politique servie ainsi est inutilisable.
    res = await fetcher(`https://${host}/.well-known/mta-sts.txt`, {
      redirect: 'manual',
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (err) {
    const code = String((err as any)?.cause?.code ?? '');
    if (code === 'ENOTFOUND') return { status: 'broken', problem: `Hôte ${host} introuvable` };
    if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(code)) return { status: 'broken', problem: `Certificat HTTPS refusé (${code})` };
    return { status: 'unknown' };
  }
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => {});
    return { status: 'broken', problem: `Fichier de politique inaccessible (HTTP ${res.status})` };
  }
  const policy = parsePolicy(await readBody(res, 64 * 1024).catch(() => ''));
  if (!policy) return { status: 'broken', problem: 'Fichier de politique invalide' };
  if (policy.mode !== 'none') {
    const uncovered = mxHosts.filter((h) => !policy.mx.some((p) => covers(p, h)));
    if (uncovered.length) return { status: 'broken', problem: `Serveur de messagerie non couvert par la politique : ${uncovered.join(', ')}` };
  }
  return { status: 'ok', mode: policy.mode };
}
