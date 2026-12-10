import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import type { Fetch } from '../src/core/http.ts';
import { cvesOf, epssOf, formatEpss, isNotableEpss, loadEpss } from '../src/core/vulns/epss.ts';

/** Faux service FIRST : répond pour les CVE connues, note les requêtes reçues. */
function fakeFirst(scores: Record<string, [number, number]>, fail: (url: string) => boolean = () => false) {
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    calls.push(url);
    if (fail(url)) return new Response('indisponible', { status: 503 });
    const asked = new URL(url).searchParams.get('cve')!.split(',');
    const data = asked
      .filter((cve) => scores[cve])
      .map((cve) => ({ cve, epss: String(scores[cve][0]), percentile: String(scores[cve][1]), date: '2026-12-08' }));
    return new Response(JSON.stringify({ status: 'OK', data }));
  }) as Fetch;
  return { fetcher, calls };
}

describe('cvesOf', () => {
  it('identifiant et alias CVE, sans doublon', () => {
    expect(cvesOf('GHSA-xxxx', ['CVE-2024-1', 'PYSEC-1', 'CVE-2024-1'])).toEqual(['CVE-2024-1']);
    expect(cvesOf('CVE-2025-9', ['CVE-2025-10'])).toEqual(['CVE-2025-9', 'CVE-2025-10']);
    expect(cvesOf('EOL-nuxt-3', [])).toEqual([]);
  });
});

describe('loadEpss', () => {
  it('interroge par lots triés et lit score et percentile', async () => {
    const cves = Array.from({ length: 150 }, (_, i) => `CVE-2024-${1000 + i}`);
    const { fetcher, calls } = fakeFirst({ 'CVE-2024-1000': [0.42, 0.991], 'CVE-2024-1149': [0.0004, 0.08] });
    const scores = await loadEpss(openDb(':memory:'), fetcher, [...cves].reverse());
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('cve=CVE-2024-1000,CVE-2024-1001');
    expect(scores.get('CVE-2024-1000')).toEqual({ score: 0.42, percentile: 0.991 });
    expect(scores.get('CVE-2024-1149')).toEqual({ score: 0.0004, percentile: 0.08 });
    // Interrogée sans score publié : connue comme « pas de score », distincte d'une CVE non interrogée.
    expect(scores.has('CVE-2024-1001')).toBe(true);
    expect(scores.get('CVE-2024-1001')).toBeNull();
  });

  it('cache de 24 h, et un lot en échec laisse ses CVE inconnues', async () => {
    const db = openDb(':memory:');
    const first = fakeFirst({ 'CVE-2024-1': [0.2, 0.9] });
    await loadEpss(db, first.fetcher, ['CVE-2024-1']);
    await loadEpss(db, first.fetcher, ['CVE-2024-1']);
    expect(first.calls).toHaveLength(1);

    const down = fakeFirst({}, () => true);
    const scores = await loadEpss(openDb(':memory:'), down.fetcher, ['CVE-2024-1']);
    expect(scores.has('CVE-2024-1')).toBe(false);
  });

  it('aucune CVE : aucune requête', async () => {
    const { fetcher, calls } = fakeFirst({});
    expect((await loadEpss(openDb(':memory:'), fetcher, [])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe('epssOf', () => {
  const scores = new Map([
    ['CVE-1', { score: 0.1, percentile: 0.9 }],
    ['CVE-2', { score: 0.3, percentile: 0.97 }],
    ['CVE-3', null],
  ]);
  it('score le plus élevé des CVE de la faille ; null si aucune n’a de score ; undefined si rien n’a été interrogé', () => {
    expect(epssOf(['CVE-1', 'CVE-2'], scores)).toEqual({ score: 0.3, percentile: 0.97 });
    expect(epssOf(['CVE-3'], scores)).toBeNull();
    expect(epssOf(['CVE-9'], scores)).toBeUndefined();
    expect(epssOf([], scores)).toBeUndefined();
  });
});

describe('formatEpss', () => {
  it('pourcentage lisible, « < 1 % » plutôt qu’un zéro trompeur, mise en avant à partir de 10 %', () => {
    expect(formatEpss(0.4213)).toBe('42 %');
    expect(formatEpss(0.0351)).toBe('3,5 %');
    expect(formatEpss(0.0004)).toBe('< 1 %');
    expect([0.1, 0.099].map(isNotableEpss)).toEqual([true, false]);
  });
});
