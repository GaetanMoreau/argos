import { describe, expect, it } from 'vitest';
import { nextTabIndex } from '../web/app/utils/tablist.ts';

describe('nextTabIndex', () => {
  it('flèches en boucle, Début et Fin', () => {
    expect(nextTabIndex('ArrowRight', 0, 5)).toBe(1);
    expect(nextTabIndex('ArrowRight', 4, 5)).toBe(0);
    expect(nextTabIndex('ArrowLeft', 0, 5)).toBe(4);
    expect(nextTabIndex('ArrowLeft', 3, 5)).toBe(2);
    expect(nextTabIndex('Home', 3, 5)).toBe(0);
    expect(nextTabIndex('End', 1, 5)).toBe(4);
  });

  it('ignore les autres touches et un focus hors des onglets', () => {
    expect(nextTabIndex('Enter', 1, 5)).toBeNull();
    expect(nextTabIndex('ArrowDown', 1, 5)).toBeNull();
    expect(nextTabIndex('ArrowRight', -1, 5)).toBeNull();
    expect(nextTabIndex('ArrowRight', 0, 0)).toBeNull();
  });
});
