import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'node',
    // The process specs start real child processes; a busy machine can take
    // several seconds per spec, which the 5 s default reads as a failure.
    testTimeout: 20_000,
  },
})
