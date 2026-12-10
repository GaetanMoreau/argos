import { setFindingStatus } from '../../../../src/core/queries.ts';

export default defineEventHandler(async (event) => {
  const body = inputRecord(await readBody<unknown>(event));
  const status = oneOf(body.status, ['open', 'ignored'] as const, 'Statut');
  const note = optionalString(body.note, 'Raison');
  if (status === 'ignored' && !note?.trim()) {
    throw createError({ statusCode: 400, statusMessage: 'Une raison est obligatoire pour ignorer une faille' });
  }
  const row = setFindingStatus(useArgosDb(), routeId(event), status, note?.trim());
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Faille introuvable ou déjà corrigée' });
  return { id: row.id, status: row.status, note: row.note };
});
