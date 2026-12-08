import type { Page } from '@playwright/test';

const rawPort = process.env['PORT']?.trim() ?? '';
const parsedPort = Number(rawPort);
const PORT =
  /^\d+$/.test(rawPort) && Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 4173;
const LOCAL_PREFIX = `http://127.0.0.1:${String(PORT)}`;

export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  const isLocal = (url: string) => url === LOCAL_PREFIX || url.startsWith(`${LOCAL_PREFIX}/`);
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('requestfailed', (req) => {
    if (isLocal(req.url())) {
      errors.push(`requestfailed: ${req.url()} (${req.failure()?.errorText ?? 'unknown'})`);
    }
  });
  page.on('response', (res) => {
    if (isLocal(res.url()) && res.status() >= 400) errors.push(`http ${String(res.status())}: ${res.url()}`);
  });
  return errors;
}
