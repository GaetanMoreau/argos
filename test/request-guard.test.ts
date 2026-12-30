import { describe, expect, it } from 'vitest';
import { httpUrlOrNull, rejectRequest } from '../src/core/request-guard.ts';

const local = { host: 'localhost:4000' };

describe('rejectRequest', () => {
  it('accepte les lectures locales, refuse un Host étranger (DNS rebinding)', () => {
    expect(rejectRequest({ ...local, method: 'GET' })).toBeNull();
    expect(rejectRequest({ host: '127.0.0.1:4000', method: 'GET' })).toBeNull();
    expect(rejectRequest({ host: '[::1]:4000', method: 'GET' })).toBeNull();
    expect(rejectRequest({ host: 'evil.example:4000', method: 'GET' })).toBe('Hôte non autorisé');
    expect(rejectRequest({ host: '192.168.1.180:4000', method: 'GET' })).toBe('Hôte non autorisé');
    expect(rejectRequest({ method: 'GET' })).toBe('Hôte non autorisé');
  });

  it('modifications : JSON de la même origine, ou sans Origin (outils en ligne de commande)', () => {
    const json = 'application/json';
    expect(rejectRequest({ ...local, method: 'POST', origin: 'http://localhost:4000', contentType: json })).toBeNull();
    expect(rejectRequest({ ...local, method: 'PATCH', contentType: `${json}; charset=utf-8` })).toBeNull();
    expect(rejectRequest({ ...local, method: 'DELETE', origin: 'http://localhost:4000' })).toBeNull();
  });

  it('refuse les requêtes forgées par un site tiers (CSRF)', () => {
    expect(rejectRequest({ ...local, method: 'POST', origin: 'https://evil.example', contentType: 'application/json' })).toBe('Origine non autorisée');
    expect(rejectRequest({ ...local, method: 'DELETE', origin: 'https://evil.example' })).toBe('Origine non autorisée');
    expect(rejectRequest({ ...local, method: 'POST', contentType: 'application/x-www-form-urlencoded' })).toBe('Corps JSON attendu');
    expect(rejectRequest({ ...local, method: 'POST', contentType: 'text/plain' })).toBe('Corps JSON attendu');
    expect(rejectRequest({ ...local, method: 'POST', origin: 'null', contentType: 'application/json' })).toBe('Origine invalide');
  });
});

describe('Fetch Metadata', () => {
  const browser = (fetchSite: string, fetchMode: string, fetchDest: string, method = 'GET') => ({
    ...local,
    method,
    fetchSite,
    fetchMode,
    fetchDest,
  });

  it('accepte l’interface elle-même, la barre d’adresse et les liens vers l’interface', () => {
    expect(rejectRequest(browser('same-origin', 'cors', 'empty'))).toBeNull();
    expect(rejectRequest(browser('same-origin', 'no-cors', 'script'))).toBeNull();
    expect(rejectRequest(browser('none', 'navigate', 'document'))).toBeNull();
    expect(rejectRequest(browser('cross-site', 'navigate', 'document'))).toBeNull();
    expect(rejectRequest(browser('same-site', 'navigate', 'document'))).toBeNull();
  });

  it('refuse les requêtes déclenchées par une autre page, même en lecture', () => {
    const refused = 'Requête d’un autre site refusée';
    // <img src="http://localhost:4000/api/inspect?path=…"> ou fetch(…, { mode: 'no-cors' }) depuis un site tiers.
    expect(rejectRequest(browser('cross-site', 'no-cors', 'image'))).toBe(refused);
    expect(rejectRequest(browser('cross-site', 'cors', 'empty'))).toBe(refused);
    expect(rejectRequest(browser('cross-site', 'navigate', 'iframe'))).toBeNull();
    expect(rejectRequest(browser('cross-site', 'navigate', 'object'))).toBe(refused);
    expect(rejectRequest(browser('cross-site', 'navigate', 'embed'))).toBe(refused);
    // Formulaire posté depuis un site tiers : une navigation, mais pas un GET.
    expect(rejectRequest(browser('cross-site', 'navigate', 'document', 'POST'))).toBe(refused);
    // Une autre application sur localhost (autre port) est same-site : refusée aussi.
    expect(rejectRequest(browser('same-site', 'no-cors', 'image'))).toBe(refused);
  });

  it('sans en-tête Sec-Fetch (outils en ligne de commande, navigateurs anciens), les règles habituelles s’appliquent', () => {
    expect(rejectRequest({ ...local, method: 'GET' })).toBeNull();
    expect(rejectRequest({ host: 'evil.example:4000', method: 'GET', fetchSite: 'same-origin' })).toBe('Hôte non autorisé');
  });
});

describe('mode démonstration', () => {
  it('lecture seule : les lectures passent, toute modification est refusée', () => {
    const json = 'application/json';
    expect(rejectRequest({ ...local, method: 'GET', demo: true })).toBeNull();
    expect(rejectRequest({ ...local, method: 'POST', origin: 'http://localhost:4000', contentType: json, demo: true })).toBe(
      'Démonstration : lecture seule',
    );
    expect(rejectRequest({ ...local, method: 'DELETE', demo: true })).toBe('Démonstration : lecture seule');
    // Les protections habituelles passent avant.
    expect(rejectRequest({ host: 'evil.example', method: 'POST', demo: true })).toBe('Hôte non autorisé');
  });
});

describe('httpUrlOrNull', () => {
  it('ne garde que les liens http(s)', () => {
    expect(httpUrlOrNull('https://wpscan.com/v/1')).toBe('https://wpscan.com/v/1');
    expect(httpUrlOrNull('javascript:alert(1)')).toBeNull();
    expect(httpUrlOrNull(' javascript:alert(1)')).toBeNull();
    expect(httpUrlOrNull('data:text/html,x')).toBeNull();
    expect(httpUrlOrNull(undefined)).toBeNull();
  });
});
