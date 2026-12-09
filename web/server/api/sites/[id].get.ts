import { siteDetail } from '../../../../src/core/queries.ts';

export default defineEventHandler((event) => {
  // Démo : les dossiers des sites fictifs n'existent pas, leur date de copie locale est simulée.
  const detail = siteDetail(useArgosDb(), Number(getRouterParam(event, 'id')), Date.now(), { demo: process.env.ARGOS_DEMO === '1' });
  if (!detail) throw createError({ statusCode: 404, statusMessage: 'Site introuvable' });
  return detail;
});
