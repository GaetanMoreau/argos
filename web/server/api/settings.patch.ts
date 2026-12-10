import { updateSettings } from '../../../src/core/settings.ts';

export default defineEventHandler(async (event) => {
  const patch = await readBody<unknown>(event);
  return withInput(() => updateSettings(useArgosDb(), patch));
});
