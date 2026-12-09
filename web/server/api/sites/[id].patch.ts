import { moveSite, updateSite } from '../../../../src/core/sites.ts';

export default defineEventHandler(async (event) => {
  const { path, ...changes } = await readBody<{
    path?: string;
    url?: string | null;
    hosting?: string | null;
    phpVersion?: string | null;
    dkimSelector?: string | null;
  }>(event);
  const db = useArgosDb();
  const id = Number(getRouterParam(event, 'id'));
  const row = await withInput(async () => {
    const moved = path === undefined ? null : await moveSite(db, id, path);
    return moved && !Object.keys(changes).length ? moved : updateSite(db, id, changes);
  });
  return { id: row.id, path: row.path, url: row.url, hosting: row.hosting, phpVersion: row.phpVersion, dkimSelector: row.dkimSelector };
});
