import { dataPrivacy } from '../../../src/core/platform.ts';
import { pathPlaceholder } from '../../../src/core/sites.ts';

/** Ce que l'interface doit savoir du système qui fait tourner Argos. */
export default defineEventHandler(() => ({ pathPlaceholder: pathPlaceholder(), dataPrivacy: dataPrivacy() }));
