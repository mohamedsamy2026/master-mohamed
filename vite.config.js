import { defineConfig } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'


export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    babel({ presets: [reactCompilerPreset()] })
  ],
  // Vite 8 uses Rolldown. Split stable vendor libraries into cacheable chunks;
  // keep existing React.lazy route boundaries and test the built preview before release.
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-runtime',
              test: /[\\/]node_modules[\\/](?:react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'supabase-sdk',
              test: /[\\/]node_modules[\\/]@supabase[\\/]/,
              priority: 20,
            },
            {
              name: 'fontawesome',
              test: /[\\/]node_modules[\\/]@fortawesome[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  server: {
    open: true
  }
})
