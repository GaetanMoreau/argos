import type { StackAdapter } from '../types.ts';
import { declares, javascriptInventory, readPackageJson } from './javascript.ts';

export const nuxt: StackAdapter = {
  id: 'nuxt',

  async detect(dir) {
    return declares(await readPackageJson(dir), 'nuxt');
  },

  inventory: javascriptInventory,
};
