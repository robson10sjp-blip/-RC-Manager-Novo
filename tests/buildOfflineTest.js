import process from "node:process";
import { resolve } from "node:path";
import { build, preview } from "vite";

Object.assign(process.env, {
  VITE_FIREBASE_API_KEY: `AIza${"A".repeat(35)}`,
  VITE_FIREBASE_AUTH_DOMAIN: "demo-rc-manager-rules.firebaseapp.com",
  VITE_FIREBASE_PROJECT_ID: "demo-rc-manager-rules",
  VITE_FIREBASE_STORAGE_BUCKET: "demo-rc-manager-rules.appspot.com",
  VITE_FIREBASE_MESSAGING_SENDER_ID: "123456789",
  VITE_FIREBASE_APP_ID: "1:123456789:web:offline-test",
});
await build({
  mode: "offline-test",
  build: {
    outDir: "dist-offline-test",
    rollupOptions: {
      input: {
        app: resolve("index.html"),
        receiptExport: resolve("tests/receipt-export.html"),
      },
    },
  },
});
if (process.argv.includes("--serve")) {
  await preview({
    mode: "offline-test",
    build: { outDir: "dist-offline-test" },
    preview: { host: "127.0.0.1", port: 4178, strictPort: true },
  });
}
