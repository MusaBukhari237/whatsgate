export const timing = {
  // Connection recovery
  tick: 30_000,
  retry: 5_000,
  maxRetry: 5 * 60_000,
  stuck: 5 * 60_000,
  alertAfter: 3 * 60_000,
  step: 15_000,
  // Business actions
  writeGap: 3_000,
  writeTimeout: 90_000,
  rateWindow: 10 * 60_000,
  rateLimit: 30,
  duplicateWindow: 2 * 60_000,
};
