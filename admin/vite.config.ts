import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// The admin app is served by FastAPI under /admin/ in production.
// During development, /api is proxied to the local server. Set VITE_API_TARGET
// (for example http://127.0.0.1:8010 in admin/.env.local) when the API runs on
// a port other than 8000.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  return {
    base: "/admin/",
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        "/api": {
          target: env.VITE_API_TARGET || "http://127.0.0.1:8000",
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
    },
  };
});
