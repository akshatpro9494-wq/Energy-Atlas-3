import { createApiApp } from '../src/server/app.js';

/**
 * Vercel Serverless Function entry point.
 * Reuses the exact same Express API app as /server.ts (AI Studio / Google Cloud Run)
 * without binding a listening port or reading from the local filesystem.
 */
const app = createApiApp();

export default app;
