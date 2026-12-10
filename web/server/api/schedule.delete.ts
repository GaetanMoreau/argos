import { scheduleStatus, uninstall } from '../../../src/core/schedule.ts';

export default defineEventHandler(async () => {
  await uninstall();
  return scheduleStatus();
});
