FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Migrations are plain .sql, not compiled — ship them next to the compiled runner.
COPY src/db/migrations ./dist/db/migrations
EXPOSE 3000
CMD ["node", "dist/server.js"]
