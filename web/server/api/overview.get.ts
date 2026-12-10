import { recentChanges } from '../../../src/core/changes.ts';
import { overview } from '../../../src/core/queries.ts';

export default defineEventHandler(() => {
  const db = useArgosDb();
  return { ...overview(db), changes: recentChanges(db) };
});
