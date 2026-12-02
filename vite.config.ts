import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed port during development and plain static files for release builds.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    target: "es2021",
    outDir: "dist",
  },
});
