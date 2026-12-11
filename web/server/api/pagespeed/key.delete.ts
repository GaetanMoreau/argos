import { deletePageSpeedKey, keyStatus } from '../../../../src/core/pagespeed-key.ts';

export default defineEventHandler(() => {
  refuseWhenFromEnv();
  deletePageSpeedKey();
  return keyStatus();
});
