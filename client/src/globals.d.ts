declare module "*.css";

// The pdf.js worker build is imported as a real module so its
// WorkerMessageHandler can be registered on globalThis (pdf.js's
// main-thread mode) — no blob-URL Worker is ever constructed, which
// desktop browsers refuse inside the sandboxed artifact iframe.
declare module "pdfjs-dist/build/pdf.worker.min.mjs" {
  export const WorkerMessageHandler: unknown;
}
