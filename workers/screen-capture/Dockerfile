# Build from repository root with -f workers/screen-capture/Dockerfile.
# The browser image and npm package must stay at the same reviewed version.
FROM mcr.microsoft.com/playwright:v1.56.1-noble
WORKDIR /app/workers/screen-capture
COPY workers/screen-capture/package.json workers/screen-capture/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY workers/screen-capture/start.mjs ./
COPY server/agents/creative/capture-worker.mjs /app/server/agents/creative/capture-worker.mjs
ENV NODE_ENV=production
ENV SCREEN_WORKER_BIND=0.0.0.0
# Do not disable the Chromium sandbox. Deploy on an isolated network with
# a runtime that supports unprivileged user namespaces and sandbox syscalls.
USER pwuser
EXPOSE 8091
CMD ["node","start.mjs"]
