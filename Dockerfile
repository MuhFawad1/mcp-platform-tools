# syntax=docker/dockerfile:1.7
FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Distroless, non-root, no shell: the image runs node and nothing else.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:a84242e747fbb5aaaa0180c273b6f7130ca34b3300082192ef58eea96089eb3c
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
