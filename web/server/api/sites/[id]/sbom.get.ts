import { buildSbom, sbomFileName } from '../../../../../src/core/sbom.ts';

/** SBOM CycloneDX du dernier scan réussi, proposé en téléchargement. */
export default defineEventHandler(async (event) => {
  const bom = await withInput(() => buildSbom(useArgosDb(), Number(getRouterParam(event, 'id'))));
  if (!bom) throw createError({ statusCode: 404, statusMessage: 'Site introuvable' });
  setResponseHeaders(event, {
    'content-type': 'application/vnd.cyclonedx+json; charset=utf-8',
    'content-disposition': `attachment; filename="${sbomFileName(bom.metadata.component.name)}"`,
  });
  return JSON.stringify(bom, null, 2);
});
