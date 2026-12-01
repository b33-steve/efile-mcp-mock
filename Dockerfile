# Mock MCP server for IRS e-file (MeF) payroll and extension forms. Does not file with the IRS. Test data only.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY src ./src
RUN npm ci && npm run build && npm prune --omit=dev

FROM node:22-alpine
LABEL io.modelcontextprotocol.server.name="io.github.b33-steve/efile-mcp-mock"
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE README.md ./
USER node
ENTRYPOINT ["node", "dist/index.js"]
