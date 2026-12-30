import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Les jetons de couleur sont lus dans main.css même : changer une couleur sans tenir les seuils
// WCAG (4,5:1 pour le texte, 3:1 pour un contour de contrôle ou un graphique) fait échouer ce test.
const css = readFileSync(new URL('../web/app/assets/main.css', import.meta.url), 'utf8');
const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));

function token(name: string): string {
  const m = root.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, 'i'));
  if (!m) throw new Error(`Jeton --${name} introuvable ou pas en #rrggbb`);
  return m[1]!;
}

function rgb(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

// color-mix(in srgb, a p%, b), comme le calcule le navigateur.
function mix(a: string, b: string, p: number): string {
  const [ca, cb] = [rgb(a), rgb(b)];
  return '#' + ca.map((v, i) => Math.round(v * p + cb[i]! * (1 - p)).toString(16).padStart(2, '0')).join('');
}

const grounds = ['bg', 'surface', 'surface-2', 'sheet'];

describe('contrastes des jetons de main.css', () => {
  it.each(['text', 'text-2', 'text-3', 'text-4', 'accent', 'critical', 'warning', 'ok'])(
    'texte --%s : au moins 4,5:1 sur papier, panneau, survol et feuille',
    (name) => {
      for (const g of grounds) expect(ratio(token(name), token(g)), `--${name} sur --${g}`).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(['critical', 'warning', 'ok'])('étiquette --%s : au moins 4,5:1 sur sa teinte à 10 %', (name) => {
    for (const g of grounds) {
      const tint = mix(token(name), token(g), 0.1);
      expect(ratio(token(name), tint), `--${name} sur sa teinte posée sur --${g}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(['border-control', 'unknown'])('contour --%s : au moins 3:1 sur papier, panneau, survol et feuille', (name) => {
    for (const g of grounds) expect(ratio(token(name), token(g)), `--${name} sur --${g}`).toBeGreaterThanOrEqual(3);
  });

  it('texte blanc des boutons principal et danger : au moins 4,5:1', () => {
    expect(ratio(token('sheet'), token('accent'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('sheet'), token('accent-hover'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('sheet'), token('critical'))).toBeGreaterThanOrEqual(4.5);
  });
});
