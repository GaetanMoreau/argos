import { listFindings, type FindingFilters } from '../../../../src/core/queries.ts';

// La page Failles charge tous les statuts d'un coup : onglets, compteurs et filtres se calculent dans le navigateur.
export default defineEventHandler((event) => {
  const q = getQuery(event);
  return listFindings(useArgosDb(), { status: (q.status as FindingFilters['status']) ?? 'open' });
});
