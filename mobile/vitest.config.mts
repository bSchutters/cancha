import { defineConfig } from 'vitest/config'

// Only the pure logic is unit-tested here: it imports nothing from React Native.
export default defineConfig({
  test: { include: ['src/logic/**/*.test.ts'], environment: 'node' },
})
