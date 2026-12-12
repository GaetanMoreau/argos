import { keyStatus } from '../../../../src/core/pagespeed-key.ts';

/** Si une clé existe, sa source et ses 4 derniers caractères : la clé entière ne quitte jamais le serveur. */
export default defineEventHandler(() =>
  // Démonstration : clé fictive, pour ne montrer aucun fragment de la vraie clé sur une capture.
  process.env.ARGOS_DEMO === '1' ? { configured: true, source: 'fichier' as const, last4: '0000' } : keyStatus(),
);
