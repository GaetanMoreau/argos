import { describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { getJson, postJson, type Fetch } from '../src/core/http.ts';

describe('requêtes JSON', () => {
  it('envoie les bons en-têtes et un délai maximal', async () => {
    const fetcher = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => Response.json({ ok: true }));
    await getJson(openDb(':memory:'), fetcher as Fetch, 'https://example.test/data');
    await postJson(fetcher as Fetch, 'https://example.test/query', { value: 1 });

    const get = fetcher.mock.calls[0]![1] as RequestInit;
    const post = fetcher.mock.calls[1]![1] as RequestInit;
    expect(new Headers(get.headers).get('accept')).toBe('application/json');
    expect(new Headers(get.headers).has('content-type')).toBe(false);
    expect(get.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(post.headers).get('content-type')).toBe('application/json');
    expect(post.signal).toBeInstanceOf(AbortSignal);
  });
});
