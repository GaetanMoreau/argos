import { relative } from 'node:path';
import { dbPath, root } from '../../../src/core/db/index.ts';
import { getSettings } from '../../../src/core/settings.ts';

export default defineEventHandler(() => {
  const inRoot = relative(root, dbPath);
  return { ...getSettings(useArgosDb()), database: inRoot.startsWith('..') ? dbPath : inRoot };
});
