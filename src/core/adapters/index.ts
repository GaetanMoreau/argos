import type { StackAdapter } from '../types.ts';
import { javascript } from './javascript.ts';
import { kirby } from './kirby.ts';
import { nuxt } from './nuxt.ts';
import { wordpress } from './wordpress.ts';

export const adapters: StackAdapter[] = [nuxt, kirby, wordpress, javascript];

/**
 * Adaptateurs qui reconnaissent le projet. Ceux de repli (projet JavaScript générique) ne sont essayés que si aucun
 * autre ne l'a reconnu : un site Kirby avec un build front reste un site Kirby.
 */
export async function detectAdapters(dir: string): Promise<StackAdapter[]> {
  const detect = async (list: StackAdapter[]) => {
    const results = await Promise.all(list.map((a) => a.detect(dir)));
    return list.filter((_, i) => results[i]);
  };
  const found = await detect(adapters.filter((a) => !a.fallback));
  return found.length ? found : detect(adapters.filter((a) => a.fallback));
}
