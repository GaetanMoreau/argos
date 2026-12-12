// Test de fumée : `argos serve --demo` répond 200 sur la boucle locale, puis s'arrête avec son serveur.
import { spawn, spawnSync } from 'node:child_process';

const port = '4100';
const url = `http://127.0.0.1:${port}/`;
const windows = process.platform === 'win32';
const server = spawn(process.execPath, ['src/cli/index.ts', 'serve', '--demo', '--no-open', '--port', port], {
  stdio: 'inherit',
  detached: !windows, // groupe de processus : le serveur Nuxt lancé par la commande s'arrête avec elle
});

let status = 0;
const deadline = Date.now() + 120_000;
while (Date.now() < deadline && status !== 200) {
  // HTTP voulu : l'interface d'Argos n'écoute que sur la boucle locale (127.0.0.1), sans TLS ; rien ne sort de la machine.
  // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
  status = await fetch(url).then((res) => res.status, () => 0);
  if (status !== 200) await new Promise((done) => setTimeout(done, 1000));
}

if (windows) spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f']);
else process.kill(-server.pid, 'SIGTERM');

if (status !== 200) {
  console.error(`✗ ${url} : ${status || 'pas de réponse'}`);
  process.exit(1);
}
console.log(`✓ ${url} : 200`);
