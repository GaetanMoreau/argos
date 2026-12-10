import { latestPageSpeed } from '../../../../../src/core/pagespeed.ts';
import { pageSpeedView } from '../../../../../src/core/queries.ts';

export default defineEventHandler((event) => {
  const id = routeId(event);
  return pageSpeedView(latestPageSpeed(useArgosDb(), [id]).get(id));
});
