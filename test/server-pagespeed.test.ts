import { afterEach, describe, expect, it } from 'vitest';
import { refuseWhenFromEnv } from '../web/server/utils/pagespeed-key.ts';

describe('API de la clé PageSpeed', () => {
  const saved = process.env.ARGOS_PAGESPEED_KEY;
  afterEach(() => {
    if (saved === undefined) delete process.env.ARGOS_PAGESPEED_KEY;
    else process.env.ARGOS_PAGESPEED_KEY = saved;
  });

  it('clé venue de la variable d’environnement : remplacement et suppression refusés (409)', () => {
    process.env.ARGOS_PAGESPEED_KEY = 'cle-env-0000000000000000wxyz';
    expect(() => refuseWhenFromEnv()).toThrow(expect.objectContaining({ statusCode: 409 }));
  });

  it('sans variable : autorisés', () => {
    delete process.env.ARGOS_PAGESPEED_KEY;
    expect(() => refuseWhenFromEnv()).not.toThrow();
  });
});
