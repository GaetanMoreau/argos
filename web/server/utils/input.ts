import { createError, getRouterParam, type H3Event } from 'h3';
import { InputError } from '../../../src/core/sites.ts';

const invalid = (message: string): never => {
  throw createError({ statusCode: 400, statusMessage: message });
};

export function inputRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid('Corps JSON invalide');
  return value as Record<string, unknown>;
}

export function positiveInteger(value: unknown, label = 'Identifiant'): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number <= 0) invalid(`${label} invalide`);
  return number;
}

export const routeId = (event: H3Event): number => positiveInteger(getRouterParam(event, 'id'));

export function optionalString(value: unknown, label: string, nullable = false): string | null | undefined {
  if (value === undefined) return undefined;
  if (nullable && value === null) return null;
  if (typeof value !== 'string') invalid(`${label} : texte attendu`);
  return value as string;
}

export function oneOf<const T extends readonly string[]>(value: unknown, allowed: T, label: string): T[number] {
  if (typeof value !== 'string' || !allowed.includes(value)) invalid(`${label} invalide`);
  return value as T[number];
}

/** Transforme une erreur de saisie du cœur en réponse 400 lisible. */
export async function withInput<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof InputError) throw createError({ statusCode: 400, statusMessage: err.message });
    throw err;
  }
}
