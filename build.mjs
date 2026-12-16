// esbuild wiring. Main and preload are bundled to CommonJS because Electron's preload loader
// wants CJS; the renderer stays ESM and is loaded as a module.

import { build, context } from 'esbuild';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
// The build stamp (emotions.md § 10, src/core/redeploy.ts): new on every build made to be deployed,
// so the first start of a redeploy resets her. `--dev` and `--watch` builds are runs from source
// and carry 'dev', which never resets anything.
const dev = watch || process.argv.includes('--dev');
const stamp = dev ? 'dev' : `${new Date().toISOString()}-${randomBytes(4).toString('hex')}`;

// Which commit this build is, shown in Settings › Diagnostics so the running Navi can be checked
// against main at a glance. "+edits" when the folder had uncommitted changes.
const commit = (() => {
  try {
    const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', '--untracked-files=no') === '' ? '' : '+edits');
  } catch {
    return 'unknown';
  }
})();

const targets = [
  { entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.cjs', platform: 'node', format: 'cjs' },
  { entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload/index.cjs', platform: 'node', format: 'cjs' },
  { entryPoints: ['src/main/chat-preload.ts'], outfile: 'dist/preload/chat.cjs', platform: 'node', format: 'cjs' },
  { entryPoints: ['src/main/bubble-preload.ts'], outfile: 'dist/preload/bubble.cjs', platform: 'node', format: 'cjs' },
  { entryPoints: ['src/main/settings-preload.ts'], outfile: 'dist/preload/settings.cjs', platform: 'node', format: 'cjs' },
  { entryPoints: ['src/main/onboarding-preload.ts'], outfile: 'dist/preload/onboarding.cjs', platform: 'node', format: 'cjs' },
  // Headless core (ADR 0002). packages: 'external' because bundling ws's CJS into ESM breaks its
  // require of node builtins; node_modules is on disk wherever it runs.
  { entryPoints: ['src/core/main.ts'], outfile: 'dist/core/main.js', platform: 'node', format: 'esm', packages: 'external' },
  // The Android overlay's WebView page (EPIC-9); Gradle consumes this directory as an asset. An IIFE,
  // not a module: the WebView loads it from file:///android_asset, where module scripts are refused.
  { entryPoints: ['src/renderer/android-fairy.ts'], outfile: 'android/app/src/main/assets/fairy/android-fairy.js', platform: 'browser', format: 'iife' },
  // The compact chat on Android: the shim, then chat.ts itself, unforked (T5). An IIFE for the same reason.
  { entryPoints: ['src/renderer/android-chat.ts'], outfile: 'android/app/src/main/assets/chat/android-chat.js', platform: 'browser', format: 'iife', target: 'es2022' },
  // Her Settings in the phone app: the shim, then settings.ts itself, unforked. Answered by the Mac.
  { entryPoints: ['src/renderer/android-settings.ts'], outfile: 'android/app/src/main/assets/settings/android-settings.js', platform: 'browser', format: 'iife', target: 'es2022' },
  { entryPoints: ['src/renderer/app.ts'], outfile: 'dist/renderer/app.js', platform: 'browser', format: 'esm' },
  { entryPoints: ['src/renderer/chat.ts'], outfile: 'dist/renderer/chat.js', platform: 'browser', format: 'esm' },
  { entryPoints: ['src/renderer/settings.ts'], outfile: 'dist/renderer/settings.js', platform: 'browser', format: 'esm' },
  { entryPoints: ['src/renderer/onboarding.ts'], outfile: 'dist/renderer/onboarding.js', platform: 'browser', format: 'esm' },
];

await mkdir('dist/renderer', { recursive: true });
await cp('src/renderer/index.html', 'dist/renderer/index.html');
// Navi Glass, the design tokens and controls every window links to.
await cp('src/renderer/glass.css', 'dist/renderer/glass.css');
await cp('src/renderer/chat.html', 'dist/renderer/chat.html');
await cp('src/renderer/settings.html', 'dist/renderer/settings.html');
await cp('src/renderer/onboarding.html', 'dist/renderer/onboarding.html');
// No entry point of its own: marker.html carries its own inline script, because the window it
// belongs to lives for 600ms and has no IPC surface to justify a preload.
await cp('src/renderer/marker.html', 'dist/renderer/marker.html');
// Same reasoning for bubble.html's script — it is small enough to stay inline even though, unlike
// marker.html, it does have a preload (naviBubble) to talk to.
await cp('src/renderer/bubble.html', 'dist/renderer/bubble.html');

await mkdir('android/app/src/main/assets/fairy', { recursive: true });
await cp('src/renderer/android-fairy.html', 'android/app/src/main/assets/fairy/android-fairy.html');

// chat.html as it is, except that it loads the shim's bundle (which loads chat.ts) in place of chat.js.
await mkdir('android/app/src/main/assets/chat', { recursive: true });
await cp('src/renderer/glass.css', 'android/app/src/main/assets/chat/glass.css');
const chatHtml = await readFile('src/renderer/chat.html', 'utf8');
await writeFile('android/app/src/main/assets/chat/chat.html', chatHtml.replace('<script type="module" src="./chat.js">', '<script src="./android-chat.js">').replace('<title>', '<meta name="viewport" content="width=device-width, initial-scale=1" />\n<title>'));

// settings.html the same way: the shim's bundle in place of settings.js, at phone width.
await mkdir('android/app/src/main/assets/settings', { recursive: true });
await cp('src/renderer/glass.css', 'android/app/src/main/assets/settings/glass.css');
const settingsHtml = await readFile('src/renderer/settings.html', 'utf8');
await writeFile('android/app/src/main/assets/settings/settings.html', settingsHtml.replace('<script type="module" src="./settings.js">', '<script src="./android-settings.js">').replace('<title>', '<meta name="viewport" content="width=device-width, initial-scale=1" />\n<title>'));

for (const t of targets) {
  const config = { ...t, bundle: true, sourcemap: true, target: 'node20', external: ['electron', 'koffi', '@anthropic-ai/claude-agent-sdk'], define: { __NAVI_BUILD_STAMP__: JSON.stringify(stamp), __NAVI_COMMIT__: JSON.stringify(commit) } };
  if (watch) {
    const ctx = await context(config);
    await ctx.watch();
  } else {
    await build(config);
  }
}

console.log(watch ? 'watching…' : `built ${commit} (stamp ${stamp})`);
