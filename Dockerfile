# Single-image deploy for any Render-like platform (Railway, Fly.io,
# Coolify, Google Cloud Run, a VPS with Docker, ...):
#   docker build -t apirate-manager .
#   docker run -p 5000:5000 -e PORT=5000 apirate-manager
# Express serves the API and the built frontend on one origin.

FROM node:22-alpine AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY backend/package.json backend/package-lock.json ./backend/
RUN cd backend && npm ci --omit=dev
COPY backend/src ./backend/src
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

EXPOSE 5000
CMD ["node", "backend/src/server.js"]
