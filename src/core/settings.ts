import type { Db } from './db/index.ts';
import { settings } from './db/schema.ts';
import { InputError } from './sites.ts';

/** Notifications macOS du scan quotidien : urgences tout de suite et le reste en résumé, urgences seulement, ou aucune. */
export type NotificationMode = 'all' | 'urgent' | 'none';
const MODES: NotificationMode[] = ['all', 'urgent', 'none'];

/** Émetteur des rapports de maintenance : sans nom, l'en-tête du rapport n'affiche que le titre. */
export interface Issuer {
  name: string;
  activity: string;
  city: string;
  email: string;
  siret: string;
  /** Image en data URL (PNG ou SVG), affichée par une balise <img> : un SVG n'y exécute aucun script. */
  logo: string | null;
  mentionArgos: boolean;
}

export interface Settings {
  issuer: Issuer;
  notifications: NotificationMode;
}

const DEFAULTS: Settings = {
  issuer: { name: '', activity: '', city: '', email: '', siret: '', logo: null, mentionArgos: true },
  notifications: 'all',
};

const MAX_LOGO = 200 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function getSettings(db: Db): Settings {
  const stored = new Map(db.select().from(settings).all().map((r) => [r.key, JSON.parse(r.value)]));
  return {
    issuer: { ...DEFAULTS.issuer, ...stored.get('issuer') },
    notifications: MODES.includes(stored.get('notifications')) ? stored.get('notifications') : DEFAULTS.notifications,
  };
}

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw new InputError(`${label} : texte attendu`);
  const clean = value.trim().replace(/\s+/g, ' ');
  if (clean.length > max) throw new InputError(`${label} : ${max} caractères au plus`);
  return clean;
}

/** Logo en data URL : PNG ou SVG, 200 Ko au plus, contenu vérifié et pas seulement le type annoncé. */
function logo(value: unknown): string | null {
  if (value === null || value === '') return null;
  const m = typeof value === 'string' ? value.match(/^data:image\/(png|svg\+xml);base64,([A-Za-z0-9+/]+=*)$/) : null;
  if (!m) throw new InputError('Logo : fichier SVG ou PNG attendu');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > MAX_LOGO) throw new InputError('Logo : 200 Ko au plus');
  const valid = m[1] === 'png' ? bytes.subarray(0, 8).equals(PNG) : /<svg[\s>]/i.test(bytes.subarray(0, 4096).toString('utf8'));
  if (!valid) throw new InputError(`Logo : ce fichier n’est pas un ${m[1] === 'png' ? 'PNG' : 'SVG'} valide`);
  return value as string;
}

function normalizeIssuer(input: Record<string, unknown>): Issuer {
  const email = text(input.email, 'E-mail', 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError(`E-mail invalide : ${email}`);
  const siret = text(input.siret, 'SIRET', 20).replace(/\s/g, '');
  if (siret && !/^\d{14}$/.test(siret)) throw new InputError('SIRET invalide : 14 chiffres attendus');
  if (typeof input.mentionArgos !== 'boolean') throw new InputError('Mention d’Argos : oui ou non attendu');
  return {
    name: text(input.name, 'Nom', 120),
    activity: text(input.activity, 'Activité', 120),
    city: text(input.city, 'Ville', 80),
    email,
    siret,
    logo: logo(input.logo),
    mentionArgos: input.mentionArgos,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Enregistre les réglages fournis (les autres restent tels quels) et renvoie l'ensemble à jour. */
export function updateSettings(db: Db, patch: unknown): Settings {
  if (!isRecord(patch)) throw new InputError('Réglages : champs attendus');
  const { issuer, notifications } = patch;
  if (issuer !== undefined && !isRecord(issuer)) throw new InputError('Émetteur : champs attendus');
  const current = getSettings(db);
  const next: Settings = {
    issuer: issuer === undefined ? current.issuer : normalizeIssuer({ ...current.issuer, ...issuer }),
    notifications: notifications === undefined ? current.notifications : (notifications as NotificationMode),
  };
  if (!MODES.includes(next.notifications)) throw new InputError('Notifications : réglage inconnu');
  db.transaction((tx) => {
    for (const [key, value] of Object.entries(next)) {
      const row = { key, value: JSON.stringify(value) };
      tx.insert(settings).values(row).onConflictDoUpdate({ target: settings.key, set: row }).run();
    }
  });
  return next;
}
