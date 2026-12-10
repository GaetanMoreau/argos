import { KEY_ACCOUNT, maskKey } from '../../../../src/core/pagespeed.ts';
import { readSecret } from '../../../../src/core/keychain.ts';

/** Indique si une clé existe, sous forme masquée : la clé entière ne quitte jamais le trousseau. */
export default defineEventHandler(async () => {
  // Démonstration : clé fictive, pour ne montrer aucun fragment de la vraie clé sur une capture.
  const key = process.env.ARGOS_DEMO === '1' ? 'AIza-cle-de-demonstration-000' : await readSecret(KEY_ACCOUNT);
  return { configured: Boolean(key), masked: key ? maskKey(key) : null };
});
