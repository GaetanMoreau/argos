import { createError } from 'h3';
import { KEY_ENV, keyStatus } from '../../../src/core/pagespeed-key.ts';

/** Une clé donnée par ARGOS_PAGESPEED_KEY se change là où elle est définie, pas depuis l'interface. */
export function refuseWhenFromEnv() {
  if (keyStatus().source === 'env') {
    throw createError({ statusCode: 409, statusMessage: `La clé vient de la variable ${KEY_ENV} : modifiez-la là où elle est définie` });
  }
}
