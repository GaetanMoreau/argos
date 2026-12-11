import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { InputError } from '../core/sites.ts';

/** `--port` : entier de 1 à 65535, seul morceau de l'adresse de l'interface qui vienne de l'utilisateur. */
export function parsePort(value: string): string {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) throw new InputError(`Port invalide : ${value} (attendu : 1 à 65535)`);
  return value;
}

/**
 * Programme qui ouvre l'adresse dans le navigateur par défaut. Sous Windows, `start` est une commande de cmd, qui
 * interprète ses arguments : seule l'adresse de l'interface locale, au port vérifié, peut lui être passée.
 */
export function openCommand(url: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (!/^http:\/\/localhost:\d{1,5}$/.test(url)) throw new Error(`Adresse inattendue : ${url}`);
  if (platform === 'darwin') return ['open', [url]];
  if (platform === 'win32') return ['cmd', ['/c', 'start', '""', url]];
  return ['xdg-open', [url]];
}

/** Ouvre le navigateur ; en cas d'échec (pas de bureau, xdg-open absent), l'adresse reste affichée dans le terminal. */
export function openUrl(url: string) {
  const fallback = () => console.log(`  Ouvrez ${url} dans votre navigateur.`);
  const [command, args] = openCommand(url);
  // `""` (titre de la fenêtre de start) doit arriver tel quel à cmd : pas de guillemets ajoutés par Node.
  const child = spawn(command, args, { stdio: 'ignore', windowsVerbatimArguments: command === 'cmd' });
  child.on('error', fallback);
  child.on('exit', (code) => code && fallback());
  child.unref();
}

/** Nuxt lancé par le Node courant : `npx` est `npx.cmd` sous Windows, que spawn ne trouve pas sans shell. */
export const nuxtBin = (root: string) => join(root, 'node_modules', 'nuxt', 'bin', 'nuxt.mjs');
