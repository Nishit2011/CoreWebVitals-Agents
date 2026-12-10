import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

// Serves the UI from ui/ and the JSON API (src/server/api.js) from the same local server.
const api = {
  name: "cwv-api",
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url.startsWith("/api/")) return next();
      // Loaded at run time so Node runs the real files (Vite would otherwise bundle them into the config).
      const { handleApi } = await import(pathToFileURL(resolve("src/server/api.js")).href);
      handleApi(req, res);
    });
  },
};

export default defineConfig({
  root: "ui",
  plugins: [react(), api],
  server: {
    host: "127.0.0.1", // this machine only: the API can start paid runs
    watch: { ignored: ["**/reports/**", "**/sites.json"] }, // new reports must not reload the page
  },
});
