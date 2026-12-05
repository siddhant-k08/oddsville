import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the page talks to a local world service; in production both share one address.
const world = process.env.WORLD_URL ?? "http://localhost:8787";
const api = ["/snapshot", "/health", "/ens", "/broker", "/demo", "/residents", "/guest", "/quote", "/leaderboard", "/markets", "/uniswap", "/defi", "/bot", "/agents", "/reckoning", "/admin/"];

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      ...Object.fromEntries(api.map((path) => [path, world])),
      "/ws": { target: world.replace(/^http/, "ws"), ws: true },
    },
  },
  build: { chunkSizeWarningLimit: 1100 },
});
