// Before `npm start`: on main, catch up with GitHub so the Navi you run is the one that was merged.
// Fast-forward only, uncommitted edits kept; off main, offline or diverged, it says so and starts anyway.
import { execFileSync } from 'node:child_process';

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
