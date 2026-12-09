import type { StackAdapter } from '../types.ts';
import { javascript } from './javascript.ts';
import { kirby } from './kirby.ts';
import { nuxt } from './nuxt.ts';
import { php } from './php.ts';
import { wordpress } from './wordpress.ts';

export const adapters: StackAdapter[] = [nuxt, kirby, wordpress, php, javascript];

/**
 * Adaptateurs qui reconnaissent le projet. Ceux de repli (projet PHP ou JavaScript générique) ne sont essayés que si
 * aucun autre ne l'a reconnu : un site Kirby avec un build front reste un site Kirby. Entre replis, le premier qui
 * reconnaît le projet l'emporte : un Laravel avec un build Vite est un projet PHP, dont l'inventaire inclut le npm.
 */
export async function detectAdapters(dir: string): Promise<StackAdapter[]> {
  const detect = async (list: StackAdapter[]) => {
    const results = await Promise.all(list.map((a) => a.detect(dir)));
    return list.filter((_, i) => results[i]);
  };
  const found = await detect(adapters.filter((a) => !a.fallback));
  if (found.length) return found;
  for (const fallback of adapters.filter((a) => a.fallback)) {
    if (await fallback.detect(dir)) return [fallback];
  }
  return [];
}
