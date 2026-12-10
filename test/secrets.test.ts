import { describe, expect, it } from 'vitest';
import type { Fetch } from '../src/core/http.ts';
import { checkExposures } from '../src/core/web/exposure.ts';
import { findSecrets } from '../src/core/web/secrets.ts';

// Les fausses clés sont assemblées à l'exécution : écrites en clair, elles déclencheraient Gitleaks sur ce dépôt.
const join = (...parts: string[]) => parts.join('');
const jwt = (payload: object) =>
  [{ alg: 'HS256', typ: 'JWT' }, payload].map((p) => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.') + '.c2lnbmF0dXJl';

/** Partie aléatoire des fausses clés, gardée à part : Gitleaks signale toute chaîne de ce genre après le mot « secret ». */
const NOISE = 'Nq7Lm2Vx9Kc4Rt8Wz1Yb5Hd';

const FAKE = {
  privateKey: join('-----BEGIN ', 'RSA PRIVATE KEY-----\\n', 'MIIEowIBAAKCAQEA'.repeat(6), '\\n-----END RSA PRIVATE KEY-----'),
  stripe: join('sk', '_live_', '51Hx9TqLmPzRk2vB8nWc4YdJ'),
  stripeRestricted: join('rk', '_live_', '51Hx9TqLmPzRk2vB8nWc4YdJ'),
  awsId: join('AKIA', 'Q3EGRZ7XKM4TB2WP'),
  awsSecret: join('kW8r/Tq2', 'Lm9pZx4N', 'vB7cHy3J', 'd6Fs1Ga5', 'Re0Ui8Op'),
  supabaseService: jwt({ iss: 'supabase', ref: 'abcdefgh', role: 'service_role' }),
  supabaseServerKey: join('sb', '_secret_', NOISE),
};

const PUBLIC = {
  stripePublishable: join('pk', '_live_', '51Hx9TqLmPzRk2vB8nWc4YdJ'),
  stripeTest: join('sk', '_test_', '51Hx9TqLmPzRk2vB8nWc4YdJ'),
  supabaseAnon: jwt({ iss: 'supabase', ref: 'abcdefgh', role: 'anon' }),
  supabasePublishable: join('sb', '_publishable_', NOISE),
  firebase: join('AIza', 'SyD3kX9mQ2vL7pN4rT8wB1cF6hJ0gK5sYz'),
};

describe('findSecrets', () => {
  it('reconnaît chaque secret, même dans du code minifié', () => {
    expect(findSecrets(`var k="${FAKE.privateKey}";`)).toEqual(['private-key']);
    expect(findSecrets(`const s={key:"${FAKE.stripe}"}`)).toEqual(['stripe']);
    expect(findSecrets(`fetch(u,{headers:{Authorization:"Bearer ${FAKE.stripeRestricted}"}})`)).toEqual(['stripe']);
    expect(findSecrets(`new S3({accessKeyId:"${FAKE.awsId}",secretAccessKey:"${FAKE.awsSecret}"})`)).toEqual(['aws']);
    expect(findSecrets(`createClient(u,"${FAKE.supabaseService}")`)).toEqual(['supabase']);
    expect(findSecrets(`createClient(u,"${FAKE.supabaseServerKey}")`)).toEqual(['supabase']);
  });

  it('ne signale jamais les clés faites pour être publiques', () => {
    expect(findSecrets(Object.values(PUBLIC).map((k) => `"${k}"`).join(';'))).toEqual([]);
  });

  it('écarte les faux positifs courants', () => {
    // En-tête PEM seul : constante d'une bibliothèque de cryptographie, sans clé derrière.
    expect(findSecrets('if(s.indexOf("-----BEGIN "+"RSA PRIVATE KEY-----")===0)')).toEqual([]);
    expect(findSecrets(`const h="${join('-----BEGIN ', 'PRIVATE KEY-----')}";`)).toEqual([]);
    // Identifiant AWS sans secret à côté, ou exemple de la documentation AWS.
    expect(findSecrets(`"${FAKE.awsId}"`)).toEqual([]);
    expect(findSecrets(`"${join('AKIA', 'IOSFODNN7EXAMPLE')}","${join('wJalrXUtnFEMI/K7MDENG/', 'bPxRfiCYEXAMPLEKEY')}"`)).toEqual([]);
    // Empreinte SHA-1 (40 caractères hexadécimaux) près d'un identifiant : pas un secret AWS.
    expect(findSecrets(`"${FAKE.awsId}","${'a3f'.repeat(13)}e"`)).toEqual([]);
    // Jeton qui n'est pas un JWT lisible.
    expect(findSecrets('"eyJhbGciOi.eyJub3QganNvbg.x"')).toEqual([]);
  });
});

describe('checkExposures : secrets dans les scripts', () => {
  const site = (files: Record<string, string>) =>
    (async (url: string) => new Response(files[new URL(url).pathname] ?? 'Not found', { status: files[new URL(url).pathname] ? 200 : 404 })) as Fetch;
  const scripts = ['https://a.fr/assets/index-1.js', 'https://a.fr/assets/vendor-2.js'];

  it('signale le secret avec le script qui le contient, sans recopier le secret', async () => {
    const r = await checkExposures(
      'https://a.fr',
      ['javascript'],
      site({ '/assets/index-1.js': 'console.log(1)', '/assets/vendor-2.js': `x("${FAKE.stripe}")` }),
      scripts,
    );
    const stripe = r.find((e) => e.id === 'secret-stripe')!;
    expect(stripe).toMatchObject({ status: 'exposed', severity: 'high', url: 'https://a.fr/assets/vendor-2.js' });
    expect(JSON.stringify(r)).not.toContain(FAKE.stripe);
    expect(r.find((e) => e.id === 'secret-aws')?.status).toBe('ok');
  });

  it('scripts injoignables : inconnu ; autre stack : pas de recherche', async () => {
    const r = await checkExposures('https://a.fr', ['nuxt'], site({}), scripts);
    expect(r.filter((e) => e.id.startsWith('secret-')).every((e) => e.status === 'unknown')).toBe(true);
    const wp = await checkExposures('https://a.fr', ['wordpress'], site({ '/assets/index-1.js': `"${FAKE.stripe}"` }), scripts);
    expect(wp.some((e) => e.id.startsWith('secret-'))).toBe(false);
  });
});
