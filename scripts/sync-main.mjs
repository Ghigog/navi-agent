// Before `npm start`: on main, catch up with GitHub so the Navi you run is the one that was merged.
// Fast-forward only, uncommitted edits kept; off main, offline or diverged, it says so and starts anyway.
// When the catch-up changed package-lock.json, the new dependencies are installed too.
import { execFileSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

try {
  if (git('branch', '--show-current') !== 'main') process.exit(0);
  git('fetch', '--quiet', 'origin', 'main');
  const behind = Number(git('rev-list', '--count', 'HEAD..origin/main'));
  if (behind > 0) {
    const before = git('rev-parse', 'HEAD');
    git('merge', '--ff-only', '--autostash', 'origin/main');
    console.log(`sync-main: caught up ${behind} commit(s) from origin/main`);
    if (git('diff', '--name-only', before, 'HEAD', '--', 'package-lock.json') !== '') {
      console.log('sync-main: dependencies changed, running npm install');
      execFileSync('npm', ['install', '--no-audit', '--no-fund'], { stdio: 'inherit' });
    }
  }
} catch (err) {
  const msg = err instanceof Error ? (err.stderr?.toString().trim() || err.message) : String(err);
  console.warn(`sync-main: not synced, starting anyway (${msg.split('\n')[0]})`);
}
