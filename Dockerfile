# Web app (TanStack Start, Nitro `bun` preset). Build from the repo root:
#   docker build \
#     --build-arg VITE_CONVEX_URL=https://<prod>.convex.cloud \
#     --build-arg VITE_CONVEX_SITE_URL=https://<prod>.convex.site \
#     --build-arg VITE_SITE_URL=https://handoff.<company-domain> \
#     -t handoff-web .
# The VITE_* values are public and inlined at build time.

FROM oven/bun:1.4.5 AS build
WORKDIR /app

COPY . .
RUN bun install --frozen-lockfile

ARG VITE_CONVEX_URL
ARG VITE_CONVEX_SITE_URL
ARG VITE_SITE_URL
ENV VITE_CONVEX_URL=$VITE_CONVEX_URL \
    VITE_CONVEX_SITE_URL=$VITE_CONVEX_SITE_URL \
    VITE_SITE_URL=$VITE_SITE_URL

RUN bun run --filter @handoff/web build

FROM oven/bun:1.4.5 AS run
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0

COPY --from=build /app/apps/web/.output ./.output

USER bun
EXPOSE 3000
CMD ["bun", ".output/server/index.mjs"]
