# BugRadar scan worker.
# Build from the repository root:
#   docker build -f packages/scanner/Dockerfile -t bugradar-scanner .
#
# The Playwright base image version MUST match the "playwright" version in
# packages/scanner/package.json; it ships the matching Chromium and system libraries.

FROM mcr.microsoft.com/playwright:v1.61.0-noble AS build
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /app
COPY package.json package-lock.json* ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/scanner/package.json packages/scanner/
# npm ci when a lockfile is committed; otherwise npm install with the pinned ranges.
RUN if [ -f package-lock.json ]; then npm ci --workspace @bugradar/scanner --include-workspace-root; \
    else npm install --no-audit --no-fund --workspace @bugradar/scanner --include-workspace-root; fi
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/scanner packages/scanner
RUN npm run build --workspace @bugradar/scanner

FROM mcr.microsoft.com/playwright:v1.61.0-noble
ENV NODE_ENV=production \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    HOME=/tmp \
    # Chromium's own sandbox needs user namespaces, which Docker's default seccomp
    # profile blocks. The container (non-root, no capabilities, read-only, egress
    # firewall) is the isolation boundary. To use Chromium's sandbox as well, run
    # with a seccomp profile that allows user namespaces and set this to "true".
    SCANNER_CHROMIUM_SANDBOX=false
WORKDIR /app
COPY package.json package-lock.json* ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/scanner/package.json packages/scanner/
COPY --from=build /app/package.json /app/package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --workspace @bugradar/scanner; \
    else npm install --omit=dev --no-audit --no-fund --workspace @bugradar/scanner; fi \
    && npm cache clean --force
COPY --from=build /app/packages/scanner/dist packages/scanner/dist
USER pwuser
CMD ["node", "packages/scanner/dist/main.js"]
