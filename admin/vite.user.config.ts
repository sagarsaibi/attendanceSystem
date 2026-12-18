import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// The public browser scanner is its own app at /user: this config builds
// admin/scanner into admin/dist-user with base /user/, separate from the admin
// SPA in admin/dist so a kiosk loads no admin code, routes or session handling.
// During development, /api is proxied to the local server (VITE_API_TARGET in
// admin/.env.local overrides the default port 8000 target).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  return {
    root: "scanner",
    base: "/user/",
    plugins: [react()],
    server: {
      port: 5174,
      strictPort: true,
      proxy: {
        "/api": {
          target: env.VITE_API_TARGET || "http://127.0.0.1:8000",
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: "../dist-user",
      emptyOutDir: true,
    },
  };
});
