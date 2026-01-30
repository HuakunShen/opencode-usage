import { defineConfig } from 'tsdown'

export default defineConfig({
  exports: true,
  // Add shebang for CLI execution
  dts: true,
  format: 'esm',
})
