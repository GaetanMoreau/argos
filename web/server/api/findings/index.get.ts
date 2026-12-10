import { listFindings, type FindingFilters } from '../../../../src/core/queries.ts';

// La page Failles charge tous les statuts d'un coup : onglets, compteurs et filtres se calculent dans le navigateur.
export default defineEventHandler((event) => {
  const q = getQuery(event);
  const status: FindingFilters['status'] = q.status === undefined ? 'open' : oneOf(q.status, ['open', 'ignored', 'fixed', 'all'] as const, 'Statut');
  return listFindings(useArgosDb(), { status });
});
