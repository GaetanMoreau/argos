import { keyStatus, writePageSpeedKey } from '../../../../src/core/pagespeed-key.ts';

export default defineEventHandler(async (event) => {
  const { key } = inputRecord(await readBody<unknown>(event));
  refuseWhenFromEnv();
  await withInput(() => writePageSpeedKey(typeof key === 'string' ? key : ''));
  return keyStatus();
});
