import { install, parseTime, scheduleStatus } from '../../../src/core/schedule.ts';

/** Installe (ou réinstalle à une autre heure) le scan quotidien, comme `argos schedule install --at`. */
export default defineEventHandler(async (event) => {
  const { at } = inputRecord(await readBody<unknown>(event));
  const time = await withInput(() => parseTime(typeof at === 'string' ? at : ''));
  await install(...time);
  return scheduleStatus();
});
