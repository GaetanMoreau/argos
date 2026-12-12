import { describe, expect, it } from 'vitest';
import { lastSegment, scanOverdue, shortPath } from '../web/app/utils/format.ts';

describe('scanOverdue', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');

  it('aucun scan : en retard', () => {
    expect(scanOverdue(null, now)).toBe(true);
  });

  it('dernier scan il y a moins de 2 jours : à jour', () => {
    expect(scanOverdue('2026-12-10T09:00:00Z', now)).toBe(false);
    expect(scanOverdue('2026-12-09T12:00:01Z', now)).toBe(false);
  });

  it('dernier scan il y a plus de 2 jours : en retard', () => {
    expect(scanOverdue('2026-12-09T11:59:59Z', now)).toBe(true);
  });
});

describe('chemins affichés', () => {
  it('raccourcit un chemin long, avec / ou \\', () => {
    expect(shortPath('/Users/moi/Sites/clients/mon-site')).toBe('…/clients/mon-site');
    expect(shortPath('C:\\Users\\moi\\Sites\\clients\\mon-site')).toBe('…\\clients\\mon-site');
    expect(shortPath('/Sites/a')).toBe('/Sites/a');
  });

  it('dernier dossier d’un chemin, avec / ou \\', () => {
    expect(lastSegment('/Users/moi/odyssee/apps/web/')).toBe('web');
    expect(lastSegment('C:\\odyssee\\apps\\web')).toBe('web');
  });
});
