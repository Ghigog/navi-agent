import { defineConfig } from 'vitest/config';

// Agent worktrees live under .claude/ inside the repository; without this every one of them
// contributes its own copy of the suite to `npm test`.
export default defineConfig({
  test: { exclude: ['**/node_modules/**', '**/dist/**', '.claude/**', 'helper/**'] },
});
