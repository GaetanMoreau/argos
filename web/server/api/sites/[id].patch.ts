import { updateSiteWithPath } from '../../../../src/core/sites.ts';

export default defineEventHandler(async (event) => {
  const body = inputRecord(await readBody<unknown>(event));
  const path = optionalString(body.path, 'Dossier');
  const changes = {
    ...(body.url !== undefined && { url: optionalString(body.url, 'URL', true) }),
    ...(body.hosting !== undefined && { hosting: optionalString(body.hosting, 'Hébergement', true) }),
    ...(body.phpVersion !== undefined && { phpVersion: optionalString(body.phpVersion, 'Version de PHP', true) }),
    ...(body.dkimSelector !== undefined && { dkimSelector: optionalString(body.dkimSelector, 'Sélecteur DKIM', true) }),
  };
  const id = routeId(event);
  const row = await withInput(() => updateSiteWithPath(useArgosDb(), id, { path, ...changes }));
  return { id: row.id, path: row.path, url: row.url, hosting: row.hosting, phpVersion: row.phpVersion, dkimSelector: row.dkimSelector };
});
