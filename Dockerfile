# The website's production image. It holds no secrets: only NEXT_PUBLIC values,
# which every browser already receives, are built in. Everything else is read
# when it starts (.env.example lists the settings). Runs on any container host.
# The crawl worker's image is Dockerfile.worker.
FROM node:24.22.2-bookworm-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@11.25.0 --no-audit --no-fund
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY scripts/copy-ocr-assets.mjs scripts/
RUN pnpm install --frozen-lockfile
COPY . .
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_TRUST_DISPLAY
ARG NEXT_PUBLIC_VERIFIED_RANKING
ARG NEXT_PUBLIC_LISTING_PICTURES
ARG CAMPFIT_RELEASE_SHA
RUN test -n "$NEXT_PUBLIC_APP_URL" && test -n "$NEXT_PUBLIC_SUPABASE_URL" && test -n "$NEXT_PUBLIC_SUPABASE_ANON_KEY"
RUN pnpm build

FROM node:24.22.2-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 8080
CMD ["node", "server.js"]
