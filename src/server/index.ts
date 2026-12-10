import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import {
  canonicalModelHash,
  createApiApp,
  detectPromptInjection,
  type CritiquePayload,
  type SynthesizePayload,
} from "./api.ts";

export {
  canonicalModelHash,
  detectPromptInjection,
  type CritiquePayload,
  type SynthesizePayload,
};

export function resolveGroqKey(): string | null {
  const envKey = process.env.GROQ_API_KEY?.trim();
  if (envKey) return envKey;

  // Support local .env file seamlessly when running `npm start` or `npm run dev:server`
  const dotenvPath = path.resolve(process.cwd(), ".env");
  if (fs.existsSync(dotenvPath)) {
    const raw = fs.readFileSync(dotenvPath, "utf-8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      if (k === "GROQ_API_KEY") {
        const val = trimmed
          .slice(eqIdx + 1)
          .trim()
          .replace(/^["']|["']$/g, "");
        if (val) return val;
      }
    }
  }

  // Optional local dev helper path via env var (never hardcoded in source)
  const keyFile = process.env.GROQ_API_KEY_FILE?.trim();
  if (keyFile && fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, "utf-8");
    const match = raw.match(/(gsk_[A-Za-z0-9_]+)/);
    if (match) return match[1];
  }
  return null;
}

export function createApp() {
  const app = createApiApp({
    getApiKey: () => resolveGroqKey(),
  });

  // Serve built frontend bundle when dist/ exists (local production / single container)
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const distDir = path.resolve(__dirname, "../../dist");
  if (fs.existsSync(distDir)) {
    app.use("/*", serveStatic({ root: "./dist" }));
    app.get("*", (c) => {
      const indexHtml = fs.readFileSync(path.join(distDir, "index.html"), "utf-8");
      return c.html(indexHtml);
    });
  }

  return app;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const port = Number(process.env.PORT) || 7860;
  const app = createApp();
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`CausalForge server listening on http://0.0.0.0:${info.port}`);
  });
}
