import { createApiApp } from "./api.ts";

interface WorkerEnv {
  GROQ_API_KEY?: string;
}

const app = createApiApp({
  getApiKey: (c) => {
    const env = (c.env ?? {}) as WorkerEnv;
    return env.GROQ_API_KEY?.trim() || null;
  },
});

export default {
  fetch(request: Request, env: WorkerEnv, ctx: unknown) {
    return app.fetch(request, env, ctx as never);
  },
};
