// Projet JavaScript d'exemple (package.json et lockfile, une dépendance) ; affiche son chemin.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = join(mkdtempSync(join(tmpdir(), 'argos-ci-')), 'projet');
mkdirSync(dir);
const pkg = { name: 'projet', version: '1.0.0', dependencies: { 'is-number': '7.0.0' } };
writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2));
writeFileSync(
  join(dir, 'package-lock.json'),
  JSON.stringify(
    {
      name: 'projet',
      version: '1.0.0',
      lockfileVersion: 3,
      requires: true,
      packages: {
        '': pkg,
        'node_modules/is-number': {
          version: '7.0.0',
          resolved: 'https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz',
          integrity: 'sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==',
        },
      },
    },
    null,
    2,
  ),
);
console.log(dir);
