# syntax=docker/dockerfile:1.7
FROM node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Distroless, non-root, no shell: the image runs node and nothing else.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:856db4bb580bcae43603aeba041fb63ed778add6d65a48a09dcdf6005a271b2c
LABEL org.opencontainers.image.source="https://github.com/MuhFawad1/mcp-platform-tools" \
      org.opencontainers.image.description="Governed, read-only MCP server for platform status" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
ENV NODE_ENV=production MCP_CONFIG=/etc/mcp/config.json
EXPOSE 8080
CMD ["dist/main.js"]
