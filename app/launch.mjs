// Puts the demo on Cloudflare in one go, with the account wrangler is signed in to.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { openShop, prepared } from './shop.mjs';

process.chdir(new URL('.', import.meta.url).pathname);
const site = /"name": "([^"]+)"/.exec(fs.readFileSync('pages/wrangler.jsonc', 'utf8'))[1];
const run = args => spawnSync('npx', ['wrangler', ...args], { stdio: 'inherit' }).status === 0;
const must = args => {
  if (!run(args)) {
    console.error('\nStopped: wrangler ' + args[0] + ' failed. See the message above.');
    process.exit(1);
  }
};

if (!fs.existsSync('.seed')) fs.writeFileSync('.seed', crypto.randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
const seed = fs.readFileSync('.seed', 'utf8').trim();
console.log('Making the test accounts on Stellar…');
openShop({ seed });
await prepared();

const secrets = new URL('.secrets.env', import.meta.url).pathname;
fs.writeFileSync(secrets, `BACKSTUB_SEED=${seed}\n`, { mode: 0o600 });
try {
  if (!run(['deploy', '--cwd', 'worker', '--secrets-file', secrets])) {
    console.error('\nStopped: the shop was not deployed. See the message above.');
    process.exitCode = 1;
  }
} finally {
  fs.rmSync(secrets);
}
if (!process.exitCode) {
  // --force keeps wrangler on Pages. Without it, "create" can publish the whole folder it runs in, so it also runs in pages/.
  const made = spawnSync(
    'npx',
    ['wrangler', 'pages', 'project', 'create', site, '--production-branch', 'main', '--force', '--cwd', 'pages'],
    { encoding: 'utf8' },
  );
  const said = made.stdout + made.stderr;
  if (made.status !== 0 && !/already exists/i.test(said)) {
    console.error(said);
    process.exit(1);
  }
  must(['pages', 'deploy', '--cwd', 'pages', '--project-name', site, '--branch', 'main']);
}
