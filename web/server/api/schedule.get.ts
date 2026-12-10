import { scheduleStatus } from '../../../src/core/schedule.ts';

// Démonstration : agent simulé, comme la date de copie locale des sites fictifs. L'agent réel scanne une autre base.
export default defineEventHandler(() =>
  process.env.ARGOS_DEMO === '1' ? { active: true, at: '09:00', needsReinstall: false } : scheduleStatus(),
);
