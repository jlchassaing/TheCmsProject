import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    client: 'src/client.ts',
    themes: 'src/themes.ts',
    types: 'src/types.ts',
  },
  format: ['esm'],
  target: 'es2022',
  dts: {
    resolve: [/^@cms\//],
  },
  clean: true,
  splitting: true,
  sourcemap: true,
  noExternal: [/^@cms\//],
  external: ['react', 'react-dom', 'react/jsx-runtime', 'zod'],
});
