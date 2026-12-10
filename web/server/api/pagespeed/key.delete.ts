import { deleteSecret } from '../../../../src/core/keychain.ts';
import { KEY_ACCOUNT } from '../../../../src/core/pagespeed.ts';

export default defineEventHandler(async () => {
  await deleteSecret(KEY_ACCOUNT);
  return { configured: false, masked: null };
});
