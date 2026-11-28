import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, '.', 'VITE_');
  const runtimeEnv = (
    globalThis as unknown as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env;

  const basePath = runtimeEnv?.VITE_BASE_PATH || fileEnv.VITE_BASE_PATH || './';

  return {
    base: basePath,
    plugins: [react(), tailwindcss()],
  };
});
