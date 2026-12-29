import { configDefaults, defineConfig } from 'vitest/config';

const TIMING = '**/*.timing.test.{ts,tsx}';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'tests',
          exclude: [...configDefaults.exclude, TIMING],
          sequence: { groupOrder: 0 },
        },
      },
      {
        // Tests with a time limit: one file at a time once the rest are done, so none slows another.
        test: {
          name: 'timing',
          include: [TIMING],
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
