/**
 * The stamp of the build this code came from (emotions.md § 10). `build.mjs` writes a new one into
 * every bundle it makes for deployment, so it changes on a redeploy and stays the same across
 * restarts of one build. A run from source (`npm start`, `npm run core`, `npm run dev`, the tests)
 * carries `DEV_STAMP` instead, which `redeploy.ts` never acts on.
 */

declare const __NAVI_BUILD_STAMP__: string | undefined;

export const DEV_STAMP = 'dev';

export const BUILD_STAMP: string =
  typeof __NAVI_BUILD_STAMP__ === 'string' && __NAVI_BUILD_STAMP__ !== '' ? __NAVI_BUILD_STAMP__ : DEV_STAMP;
