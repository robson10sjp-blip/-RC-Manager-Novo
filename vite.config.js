import { defineConfig, loadEnv } from "vite";
import process from "node:process";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { validateFirebaseBuildEnv } from "./src/firebase/configValidation.js";

export default defineConfig(({ command, mode }) => {
  if (command === "build") {
    validateFirebaseBuildEnv(loadEnv(mode, process.cwd(), "VITE_FIREBASE_"));
  }

  return {
  plugins: [
    react(),

    {
      name: "rc-safe-demo-entry",
      apply: "serve",
      configureServer(server) {
        if (server.config.mode === "readonly") return;

        server.middlewares.use((request, response, next) => {
          if (request.url === "/") {
            request.url = "/preview.html";
          }

          next();
        });
      },
    },

    VitePWA({
      registerType: "autoUpdate",

      includeAssets: [
        "favicon.ico",
        "apple-touch-icon.png",
        "icon-192.png",
        "icon-512.png",
        "fonts/great-vibes-latin.woff2",
        "fonts/great-vibes-latin-ext.woff2",
        "fonts/playfair-display-latin.woff2",
        "fonts/playfair-display-latin-ext.woff2",
        "fonts/poppins-latin-400.woff2",
        "fonts/poppins-latin-500.woff2",
        "fonts/poppins-latin-600.woff2",
        "fonts/poppins-latin-700.woff2",
        "fonts/poppins-latin-800.woff2",
        "fonts/poppins-latin-ext-400.woff2",
        "fonts/poppins-latin-ext-500.woff2",
        "fonts/poppins-latin-ext-600.woff2",
        "fonts/poppins-latin-ext-700.woff2",
        "fonts/poppins-latin-ext-800.woff2",
      ],

      manifest: {
        name: "RC Manager",
        short_name: "RC Manager",
        description: "Gestão inteligente da RC Confecções",

        theme_color: "#1e293b",
        background_color: "#f8fafc",
        display: "standalone",
        orientation: "portrait",

        start_url: "/",
        scope: "/",

        icons: [
          {
            src: "/icon-192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "/icon-512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },

      workbox: {
        navigateFallback: "/index.html",
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,

      },
    }),
  ],
  };
});