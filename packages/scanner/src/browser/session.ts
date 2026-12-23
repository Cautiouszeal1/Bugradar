import { type Browser, type BrowserContext, chromium } from "playwright";

import { CRAWLER_TOKEN, CRAWLER_VERSION, type Viewport } from "@bugradar/shared";

export interface BrowserSession {
  browser: Browser;
  context: BrowserContext;
  label: string;
  userAgent: string;
}

/**
 * Launches a hardened Chromium whose only way out is the egress proxy:
 * - every request is proxied (Playwright also proxies loopback),
 * - host-resolver-rules make local DNS resolution fail, so nothing can bypass
 *   the proxy by resolving names itself,
 * - WebRTC may not use non-proxied UDP,
 * - background services, extensions and GPU are off to save memory.
 */
export async function openBrowserSession(options: {
  proxyServer: string;
  executablePath?: string;
  sandbox: boolean;
  viewport: Viewport;
  infoUrl: string;
}): Promise<BrowserSession> {
  const proxyHost = new URL(options.proxyServer).hostname;
  const browser = await chromium.launch({
    headless: true,
    executablePath: options.executablePath || undefined,
    chromiumSandbox: options.sandbox,
    proxy: { server: options.proxyServer, bypass: "" },
    args: [
      `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE ${proxyHost}`,
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--force-webrtc-ip-handling-policy",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-default-apps",
      "--disable-sync",
      "--mute-audio",
      "--no-first-run",
      "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication",
    ],
  });
  const version = browser.version();
  const major = version.split(".")[0] ?? "0";
  const userAgent = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 ${CRAWLER_TOKEN}/${CRAWLER_VERSION} (+${options.infoUrl})`;
  const context = await browser.newContext({
    viewport: { width: options.viewport.width, height: options.viewport.height },
    userAgent,
    acceptDownloads: false,
    serviceWorkers: "block",
    ignoreHTTPSErrors: false,
    bypassCSP: false,
    javaScriptEnabled: true,
    locale: "en-US",
    timezoneId: "UTC",
    permissions: [],
  });
  return { browser, context, label: `Chromium ${major}`, userAgent };
}

export async function closeBrowserSession(session: BrowserSession | null): Promise<void> {
  if (!session) return;
  await session.context.close().catch(() => undefined);
  await session.browser.close().catch(() => undefined);
}
