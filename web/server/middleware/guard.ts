import { rejectRequest } from '../../../src/core/request-guard.ts';

export default defineEventHandler((event) => {
  const reason = rejectRequest({
    method: event.method,
    host: getRequestHeader(event, 'host'),
    origin: getRequestHeader(event, 'origin'),
    contentType: getRequestHeader(event, 'content-type'),
    fetchSite: getRequestHeader(event, 'sec-fetch-site'),
    fetchMode: getRequestHeader(event, 'sec-fetch-mode'),
    fetchDest: getRequestHeader(event, 'sec-fetch-dest'),
    demo: process.env.ARGOS_DEMO === '1',
  });
  if (reason) throw createError({ statusCode: 403, statusMessage: reason });
});
