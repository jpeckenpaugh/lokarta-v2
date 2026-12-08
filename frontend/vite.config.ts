import { defineConfig, loadEnv } from 'vite';
import path from 'node:path';

export default defineConfig(({ mode }) => {
  // Read the root .env alongside frontend/.env so the backend and frontend
  // share one local configuration file.
  const envDir = path.resolve(process.cwd(), '..');
  const env = loadEnv(mode, envDir, '');

  const host = env.LOKARTA_HOST || '127.0.0.1';
  // Inside Docker the Vite server binds 0.0.0.0 while the API lives on the
  // `backend` service hostname. LOKARTA_BACKEND_HOST overrides just the proxy.
  const backendHost = env.LOKARTA_BACKEND_HOST || host;
  const backendPort = env.LOKARTA_PORT || '8000';
  const frontendPort = Number(env.LOKARTA_FRONTEND_PORT || 5173);

  return {
    envDir,
    server: {
      port: frontendPort,
      host,
      proxy: {
        '/api': {
          target: `http://${backendHost}:${backendPort}`,
          changeOrigin: true,
        },
      },
    },
  };
});
