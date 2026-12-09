import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // Tauri watches Rust separately. Runtime databases and WebView2 profiles are not source files.
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/release-artifacts/**", "**/.superpowers/**"] } },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "chrome105",
    minify: "esbuild",
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/three/")) return "vendor-three";
          if (id.includes("node_modules/@tiptap/") || id.includes("node_modules/prosemirror")) return "vendor-tiptap";
          if (id.includes("node_modules/mind-elixir")) return "vendor-mind-elixir";
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/") || id.includes("node_modules/scheduler/")) return "vendor-react";
          if (id.includes("node_modules/lucide-react/")) return "vendor-icons";
        }
      }
    }
  }
});
