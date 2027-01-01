const { existsSync, readFileSync } = require('fs');
const { resolve } = require('path');

if (!process.env.DATABASE_URL) {
  let admin = process.env.WINDOWS_DATABASE_ADMIN_URL;
  if (!admin && existsSync('.env')) {
    const line = readFileSync('.env', 'utf8').split(/\r?\n/).find((l) => /^WINDOWS_DATABASE_ADMIN_URL=/.test(l.trim()));
    if (line) admin = line.trim().slice('WINDOWS_DATABASE_ADMIN_URL='.length).replace(/^['"]|['"]$/g, '');
  }
  if (!admin) {
    console.error('Set DATABASE_URL, or WINDOWS_DATABASE_ADMIN_URL in .env');
    process.exit(1);
  }
  const url = new URL(admin);
  url.pathname = '/research_os';
  process.env.DATABASE_URL = url.toString();
}

// The worker runs in this process: a shell, npx and the tsx command around it would each hold memory for as long as it runs.
import('tsx').then(() => {
  process.argv[1] = resolve(__dirname, '..', 'src', 'workers', 'research-worker.ts');
  require('module').runMain();
});
