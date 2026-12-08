import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
 
// The report UI lives in ui/ but reads ../reports/*.json and ../src/schema/diagnosis.js from the repo.
export default defineConfig({
  root: "ui",
  plugins: [react()],
});
 