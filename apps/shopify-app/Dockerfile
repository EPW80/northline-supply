# Monorepo-aware production image for the embedded app.
# Build from the repository root (Railway / docker):
#   docker build -f apps/shopify-app/Dockerfile -t northline-app .
FROM node:22-alpine

RUN apk add --no-cache openssl
RUN corepack enable

WORKDIR /app
EXPOSE 3000

ENV NODE_ENV=production

# Install workspace dependencies first for layer caching.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/shopify-app/package.json apps/shopify-app/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile

# Copy sources and build.
COPY . .
RUN pnpm --filter @northline/shopify-app build

# Apply migrations (needs DATABASE_URL at runtime) then serve.
CMD ["pnpm", "--filter", "@northline/shopify-app", "docker-start"]
