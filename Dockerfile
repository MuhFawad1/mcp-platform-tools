# syntax=docker/dockerfile:1.7
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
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
