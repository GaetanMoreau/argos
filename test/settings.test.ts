import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db/index.ts';
import { settings } from '../src/core/db/schema.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const svg = (body: string) => `data:image/svg+xml;base64,${Buffer.from(body).toString('base64')}`;

describe('réglages', () => {
  it('valeurs par défaut : pas d’émetteur, Argos mentionné', () => {
    const db = openDb(':memory:');
    expect(getSettings(db)).toEqual({
      issuer: { name: '', activity: '', city: '', email: '', siret: '', logo: null, mentionArgos: true },
    });
  });

  it('le réglage des notifications macOS n’existe plus : ignoré, jamais enregistré', () => {
    const db = openDb(':memory:');
    expect(updateSettings(db, { notifications: 'urgent' })).not.toHaveProperty('notifications');
    expect(db.select().from(settings).all().map((r) => r.key)).toEqual(['issuer']);
  });

  it('enregistre l’émetteur nettoyé, garde ce qui n’est pas fourni', () => {
    const db = openDb(':memory:');
    const saved = updateSettings(db, { issuer: { name: '  Atelier   Nord ', siret: '123 456 789 00012', logo: PNG_1PX } });
    expect(saved.issuer).toMatchObject({ name: 'Atelier Nord', siret: '12345678900012', logo: PNG_1PX, mentionArgos: true });
    expect(getSettings(db)).toEqual(saved);
    expect(updateSettings(db, { issuer: { logo: null } }).issuer).toMatchObject({ name: 'Atelier Nord', logo: null });
  });

  it('refuse un e-mail, un SIRET, ou un logo invalides', () => {
    const db = openDb(':memory:');
    expect(() => updateSettings(db, { issuer: { email: 'pas-un-email' } })).toThrow(/E-mail invalide/);
    expect(() => updateSettings(db, { issuer: { siret: '1234' } })).toThrow(/14 chiffres/);
    expect(() => updateSettings(db, { issuer: { name: 'x'.repeat(121) } })).toThrow(/120 caractères/);
    expect(() => updateSettings(db, { issuer: { mentionArgos: 'oui' as never } })).toThrow(/oui ou non/);
    expect(() => updateSettings(db, { issuer: 'Atelier' as never })).toThrow(/champs attendus/);
    expect(() => updateSettings(db, { issuer: { logo: 'data:image/gif;base64,R0lGOD' } })).toThrow(/SVG ou PNG/);
    // Le type annoncé ne suffit pas : le contenu doit suivre.
    expect(() => updateSettings(db, { issuer: { logo: svg('<html>pas un svg</html>') } })).toThrow(/SVG valide/);
    expect(() => updateSettings(db, { issuer: { logo: `data:image/png;base64,${Buffer.from('faux').toString('base64')}` } })).toThrow(
      /PNG valide/,
    );
    expect(() => updateSettings(db, { issuer: { logo: svg(`<svg>${'x'.repeat(210_000)}</svg>`) } })).toThrow(/200 Ko/);
    expect(getSettings(db).issuer.name).toBe('');
    expect(updateSettings(db, { issuer: { logo: svg('<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"></svg>') } }).issuer.logo).toMatch(
      /^data:image\/svg\+xml/,
    );
  });
});
