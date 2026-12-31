import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { sentryPlugin } from "@yukino.js/sentry/vite";
import { fileURLToPath } from "node:url";
import { VitePWA } from "vite-plugin-pwa";
import { basename, resolve, join } from "node:path";
import { mkdirSync, readdirSync, renameSync } from "node:fs";
function moveSourcemaps(): Plugin {
  let outDir = "dist";
  return {
    name: "move-sourcemaps",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const mapDir = join(outDir, ".sourcemaps");
      const mapFiles: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const fullPath = join(dir, entry.name);
          if (entry.isDirectory()) {
            if (fullPath !== mapDir) walk(fullPath);
          } else if (entry.name.endsWith(".map")) {
            mapFiles.push(fullPath);
          }
        }
      };
      walk(outDir);
      if (mapFiles.length === 0) return;
      mkdirSync(mapDir, { recursive: true });
      for (const file of mapFiles) {
        renameSync(file, join(mapDir, basename(file)));
      }
      this.info(`moved ${mapFiles.length} sourcemap file(s) to ${mapDir}`);
    },
  };
}

function fetchPriorityHints(): Plugin {
  return {
    name: "fetch-priority-hints",
    enforce: "post",
    transformIndexHtml(html) {
      return html
        .replace(/<link rel="stylesheet"/g, '<link rel="stylesheet" fetchpriority="high"')
        .replace(
          /<script type="module" crossorigin/g,
          '<script type="module" crossorigin fetchpriority="high"',
        );
    },
  };
}

export default defineConfig({
  publicDir: resolve(import.meta.dirname, "public"),
  plugins: [
    react(),
    tailwindcss(),
    moveSourcemaps(),
    fetchPriorityHints(),
    sentryPlugin({ dsn: "/api/log" }),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: [
        "h-icon.svg",
        "h-mark.svg",
        "h-icon.png",
        "h-mark.png",
        "favicon.ico",
        "apple-touch-icon-180x180.png",
      ],
      manifest: {
        id: "/",
        name: "Yukino Chat",
        short_name: "Yukino",
        description: "Real-time chat with friends, groups and the Yukino assistant.",
        theme_color: "#f4f7f2",
        background_color: "#f4f7f2",
        display: "standalone",
        display_override: ["standalone", "minimal-ui"],
        categories: ["social", "communication"],
        scope: "/",
        start_url: "/",
        icons: [
          {
            src: "pwa-64x64.png",
            sizes: "64x64",
            type: "image/png",
          },
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        sourcemap: false,
        navigateFallbackDenylist: [/^\/api(?:\/|$)/],
        // Only precache the app shell. Fetch language grammars and diagrams on demand.
        globPatterns: [
          "*.js",
          "assets/index-*.js",
          "assets/rolldown-runtime-*.js",
          "**/*.{css,html,svg,png,woff2}",
        ],
        runtimeCaching: [
          {
            urlPattern: ({ sameOrigin, url }) =>
              sameOrigin && /^\/assets\/[\w.-]+\.js$/.test(url.pathname),
            handler: "CacheFirst",
            options: {
              cacheName: "yukino-lazy-js",
              expiration: { maxEntries: 80, maxAgeSeconds: 30 * 86400 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "google-fonts-cache",
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "gstatic-fonts-cache",
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  build: {
    sourcemap: "hidden",
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
