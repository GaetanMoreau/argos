import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { clients, findings, sites } from '../src/core/db/schema.ts';
import type { Fetch } from '../src/core/http.ts';
import { scanSite } from '../src/core/scan.ts';
import type { HttpReport } from '../src/core/web/check.ts';
import { caaAllows, checkCaa, checkMtaSts, type MtaStsInfo } from '../src/core/web/dns-policies.ts';
import { webMatches } from '../src/core/web/findings.ts';

const dnsError = (code: string) => Object.assign(new Error(code), { code });

/** Faux résolveur : CAA, TXT et MX par nom ; un nom absent répond ENODATA. */
function resolver(zone: { caa?: Record<string, object[]>; txt?: Record<string, string[]>; mx?: Record<string, string[]> }, fail?: string) {
  const get = <T>(table: Record<string, T> | undefined, name: string): T => {
    if (fail) throw dnsError(fail);
    const v = table?.[name];
    if (v === undefined) throw dnsError('ENODATA');
    return v;
  };
  return {
    resolveCaa: async (name: string) => get(zone.caa, name) as any,
    resolveTxt: async (name: string) => get(zone.txt, name).map((r) => [r]),
    resolveMx: async (name: string) => get(zone.mx, name).map((exchange) => ({ exchange, priority: 10 })),
  };
}

describe('checkCaa', () => {
  it('remonte de l’hôte vers le domaine, lit les autorités autorisées (paramètres ignorés)', async () => {
    const r = resolver({ caa: { 'a.fr': [{ critical: 0, issue: 'letsencrypt.org; validationmethods=dns-01' }, { critical: 0, issuewild: 'sectigo.com' }, { critical: 0, iodef: 'mailto:x@a.fr' }] } });
    expect(await checkCaa('www.a.fr', 'a.fr', r)).toEqual({ domain: 'a.fr', issue: ['letsencrypt.org'], error: null });
  });

  it('« ; » seul : aucune autorité autorisée ; sans balise issue : pas de restriction', async () => {
    expect(await checkCaa('a.fr', 'a.fr', resolver({ caa: { 'a.fr': [{ critical: 0, issue: ';' }] } }))).toEqual({ domain: 'a.fr', issue: [], error: null });
    expect(await checkCaa('a.fr', 'a.fr', resolver({ caa: { 'a.fr': [{ critical: 0, issuewild: 'pki.goog' }] } }))).toEqual({ domain: 'a.fr', issue: null, error: null });
  });

  it('absent : rien ; DNS en panne : erreur', async () => {
    expect(await checkCaa('www.a.fr', 'a.fr', resolver({}))).toEqual({ domain: null, issue: null, error: null });
    expect((await checkCaa('a.fr', 'a.fr', resolver({}, 'ETIMEOUT'))).error).toBe('DNS injoignable (ETIMEOUT)');
  });

  it('caaAllows : autorités courantes reconnues d’après l’émetteur du certificat, inconnues non jugées', () => {
    expect(caaAllows(["Let's Encrypt"], ['letsencrypt.org'])).toBe(true);
    expect(caaAllows(["Let's Encrypt"], ['sectigo.com'])).toBe(false);
    expect(caaAllows(['Google Trust Services'], ['pki.goog'])).toBe(true);
    expect(caaAllows(['Amazon'], ['amazontrust.com'])).toBe(true);
    expect(caaAllows(["Let's Encrypt"], [])).toBe(false);
    expect(caaAllows(['Autorité Inconnue SA'], ['letsencrypt.org'])).toBeNull();
  });
});

describe('checkMtaSts', () => {
  const policy = (body: string, status = 200) =>
    (async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://mta-sts.a.fr/.well-known/mta-sts.txt');
      expect(init?.redirect).toBe('manual');
      return new Response(body, { status });
    }) as Fetch;
  const zone = { txt: { '_mta-sts.a.fr': ['v=STSv1; id=20261209'] }, mx: { 'a.fr': ['mx1.mail.example.', 'mx2.mail.example'] } };
  const GOOD = 'version: STSv1\nmode: enforce\nmx: *.mail.example\nmax_age: 604800\n';

  it('absent sans enregistrement _mta-sts', async () => {
    expect(await checkMtaSts('a.fr', policy(GOOD), resolver({ mx: zone.mx }))).toEqual({ status: 'absent' });
  });

  it('politique valide : mode lu, MX couverts par le joker', async () => {
    expect(await checkMtaSts('a.fr', policy(GOOD), resolver(zone))).toEqual({ status: 'ok', mode: 'enforce' });
    expect(await checkMtaSts('a.fr', policy(GOOD.replace('enforce', 'testing')), resolver(zone))).toEqual({ status: 'ok', mode: 'testing' });
  });

  it('configurations cassées : MX non couvert, fichier absent ou invalide, redirection', async () => {
    const broken = async (fetcher: Fetch, r = resolver(zone)) => (await checkMtaSts('a.fr', fetcher, r)).problem;
    expect(await broken(policy('version: STSv1\nmode: enforce\nmx: mx1.mail.example\nmax_age: 86400\n'))).toBe('Serveur de messagerie non couvert par la politique : mx2.mail.example');
    expect(await broken(policy('Not found', 404))).toBe('Fichier de politique inaccessible (HTTP 404)');
    expect(await broken(policy('', 301))).toBe('Fichier de politique inaccessible (HTTP 301)');
    expect(await broken(policy('<!doctype html><p>Accueil</p>'))).toBe('Fichier de politique invalide');
    expect(await broken(policy('version: STSv1\nmode: strict\nmx: *.mail.example\nmax_age: 1\n'))).toBe('Fichier de politique invalide');
  });

  it('hôte mta-sts inexistant ou certificat refusé : cassé ; délai dépassé : non vérifiable', async () => {
    const throwing = (code: string) =>
      (async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code } });
      }) as unknown as Fetch;
    expect(await checkMtaSts('a.fr', throwing('ENOTFOUND'), resolver(zone))).toEqual({ status: 'broken', problem: 'Hôte mta-sts.a.fr introuvable' });
    expect(await checkMtaSts('a.fr', throwing('CERT_HAS_EXPIRED'), resolver(zone))).toEqual({ status: 'broken', problem: 'Certificat HTTPS refusé (CERT_HAS_EXPIRED)' });
    expect(await checkMtaSts('a.fr', throwing('UND_ERR_CONNECT_TIMEOUT'), resolver(zone))).toEqual({ status: 'unknown' });
    expect(await checkMtaSts('a.fr', policy(GOOD), resolver(zone, 'ETIMEOUT'))).toEqual({ status: 'unknown' });
  });

  it('mode none : pas de contrôle des MX', async () => {
    expect(await checkMtaSts('a.fr', policy('version: STSv1\nmode: none\nmax_age: 86400\n'), resolver(zone))).toEqual({ status: 'ok', mode: 'none' });
  });
});

describe('alertes CAA et MTA-STS', () => {
  const base: HttpReport = {
    url: 'https://a.fr',
    checkedAt: '',
    error: null,
    finalUrl: 'https://a.fr/',
    https: true,
    httpsRedirect: true,
    cert: { validTo: '2099-01-01T00:00:00.000Z', issuer: "Let's Encrypt", trusted: true, error: null },
    domain: { domain: 'a.fr', expiresAt: '2099-01-01T00:00:00Z', registrar: 'X', error: null },
  };
  const email = (mtaSts?: MtaStsInfo) => ({ mx: true, spf: 'v=spf1 -all', dmarc: { record: 'v=DMARC1; p=reject', policy: 'reject' }, dkim: [], error: null, mtaSts });
  const ids = (r: HttpReport) => webMatches(r).map((m) => [m.vulnerability.id, m.vulnerability.severity]);

  it('CAA incompatible avec l’autorité du certificat : medium ; compatible, absent ou autorité inconnue : rien', () => {
    expect(ids({ ...base, caa: { domain: 'a.fr', issue: ['sectigo.com'], error: null } })).toEqual([['DNS-CAA-MISMATCH', 'medium']]);
    expect(ids({ ...base, caa: { domain: 'a.fr', issue: ['letsencrypt.org'], error: null } })).toEqual([]);
    expect(ids({ ...base, caa: { domain: null, issue: null, error: null } })).toEqual([]);
    expect(ids({ ...base, cert: { ...base.cert!, issuer: 'Inconnue' }, caa: { domain: 'a.fr', issue: ['sectigo.com'], error: null } })).toEqual([]);
  });

  it('MTA-STS cassé : medium ; absent ou non vérifiable : rien', () => {
    expect(ids({ ...base, email: email({ status: 'broken', problem: 'x' }) })).toEqual([['DNS-MTA-STS-BROKEN', 'medium']]);
    expect(ids({ ...base, email: email({ status: 'absent' }) })).toEqual([]);
    expect(ids({ ...base, email: email({ status: 'unknown' }) })).toEqual([]);
  });
});

describe('scan : CAA ou MTA-STS non vérifiable = alerte conservée', () => {
  it('garde DNS-CAA-MISMATCH et DNS-MTA-STS-BROKEN ouverts tant que la vérification échoue', async () => {
    const db = openDb(':memory:');
    const dir = mkdtempSync(join(tmpdir(), 'argos-dns-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { nuxt: '^4' } }));
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {} } }));
    const client = db.insert(clients).values({ name: 'A' }).returning().get();
    const site = db.insert(sites).values({ clientId: client.id, name: 's', path: dir, url: 'https://a.fr' }).returning().get();
    const fetcher = (async () => new Response(JSON.stringify({ results: [] }))) as Fetch;
    const report: HttpReport = {
      url: 'https://a.fr',
      checkedAt: '',
      error: null,
      finalUrl: 'https://a.fr/',
      https: true,
      httpsRedirect: true,
      cert: { validTo: '2099-01-01T00:00:00.000Z', issuer: "Let's Encrypt", trusted: true, error: null },
    };
    const domain = { domain: 'a.fr', expiresAt: '2099-01-01T00:00:00Z', registrar: 'X', error: null };
    const mail = (mtaSts: object) => ({ mx: true, spf: 'v=spf1 -all', dmarc: { record: 'v=DMARC1; p=reject', policy: 'reject' }, dkim: [], error: null, mtaSts });
    const status = (id: string) => db.select().from(findings).where(eq(findings.vulnerabilityId, id)).get()?.status;
    const scan = (caa: object, mtaSts: object) =>
      scanSite(db, site, { fetcher, httpCheck: async () => report, onlineChecks: async () => ({ domain, caa: caa as any, email: mail(mtaSts) as any }) });

    await scan({ domain: 'a.fr', issue: ['sectigo.com'], error: null }, { status: 'broken', problem: 'x' });
    expect([status('DNS-CAA-MISMATCH'), status('DNS-MTA-STS-BROKEN')]).toEqual(['open', 'open']);
    await scan({ domain: null, issue: null, error: 'DNS injoignable (ETIMEOUT)' }, { status: 'unknown' });
    expect([status('DNS-CAA-MISMATCH'), status('DNS-MTA-STS-BROKEN')]).toEqual(['open', 'open']);
    await scan({ domain: 'a.fr', issue: ['letsencrypt.org'], error: null }, { status: 'ok', mode: 'enforce' });
    expect([status('DNS-CAA-MISMATCH'), status('DNS-MTA-STS-BROKEN')]).toEqual(['fixed', 'fixed']);
  });
});
