import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { bundleLicenses } from "../brand/notices.mjs";

export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [vue(), bundleLicenses("UI")],
  build: { outDir: "../../dist-renderer", emptyOutDir: true },
});
