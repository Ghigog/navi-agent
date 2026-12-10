// Before `npm start`: on main, catch up with GitHub so the Navi you run is the one that was merged.
// Fast-forward only, uncommitted edits kept; off main, offline or diverged, it says so and starts anyway.
// Then, whenever package-lock.json is newer than what npm last installed, it runs npm install.
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

try {
  if (git('branch', '--show-current') !== 'main') process.exit(0);
  git('fetch', '--quiet', 'origin', 'main');
  const behind = Number(git('rev-list', '--count', 'HEAD..origin/main'));
  if (behind > 0) {
    git('merge', '--ff-only', '--autostash', 'origin/main');
    console.log(`sync-main: caught up ${behind} commit(s) from origin/main`);
  }
} catch (err) {
  const msg = err instanceof Error ? (err.stderr?.toString().trim() || err.message) : String(err);
  console.warn(`sync-main: not synced, starting anyway (${msg.split('\n')[0]})`);
}

// npm writes node_modules/.package-lock.json on every install. Older than the lock, or missing,
// means a dependency was added since (an earlier start pulled it but could not install it).
try {
  const mtime = (f) => { try { return statSync(f).mtimeMs; } catch { return 0; } };
  if (mtime('package-lock.json') > mtime('node_modules/.package-lock.json')) {
    console.log('sync-main: dependencies changed, running npm install');
    execFileSync('npm', ['install', '--no-audit', '--no-fund'], { stdio: 'inherit' });
  }
} catch (err) {
  console.warn(`sync-main: npm install failed, starting anyway (${err instanceof Error ? err.message.split('\n')[0] : String(err)})`);
}
