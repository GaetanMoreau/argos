import { createSite, createSiteWithClient, type NewSite } from '../../../../src/core/sites.ts';

/** Ajoute un site ; `newClient` crée le client au passage. */
export default defineEventHandler(async (event) => {
  const raw = inputRecord(await readBody<unknown>(event));
  const body: Partial<NewSite> & { newClient?: string } = {
    path: optionalString(raw.path, 'Dossier'),
    name: optionalString(raw.name, 'Nom'),
    url: optionalString(raw.url, 'URL'),
    hosting: optionalString(raw.hosting, 'Hébergement'),
    phpVersion: optionalString(raw.phpVersion, 'Version de PHP'),
    dkimSelector: optionalString(raw.dkimSelector, 'Sélecteur DKIM'),
    newClient: optionalString(raw.newClient, 'Client'),
    clientId: raw.clientId === undefined ? undefined : positiveInteger(raw.clientId, 'Client'),
  };
  const db = useArgosDb();
  return withInput(async () => {
    if (!body.path?.trim()) throw createError({ statusCode: 400, statusMessage: 'Le dossier du projet est obligatoire' });
    const { clientId, newClient, ...fields } = body;
    const input = { ...fields, path: body.path };
    const result = newClient?.trim()
      ? await createSiteWithClient(db, input, newClient)
      : await createSite(db, { ...input, clientId: positiveInteger(clientId, 'Client') });
    const { site, stack } = result;
    return { id: site.id, name: site.name, stack };
  });
});
