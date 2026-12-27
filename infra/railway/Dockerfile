FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS backend
WORKDIR /src
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/etheyl ./cmd/etheyl

FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS node
FROM node AS frontend
WORKDIR /app
RUN npm install --global pnpm@12.18.0
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY frontend/ ./
RUN VITE_DEMO_MODE=true node --run build && pnpm prune --prod --ignore-scripts

FROM caddy:2.11.9-alpine@sha256:0bbb055bda6793c999bde78b1b5ce3e89f829fb031af2cf50056ea1246559fee AS proxy
FROM axllent/mailpit:v1.33.1@sha256:aef2aacc11f075ec0fb6874275ee4a421e688e11a96ebb296134d1735c7761ce AS inbox
FROM node AS runtime
WORKDIR /app
RUN apk upgrade --no-cache busybox busybox-binsh \
 && apk add --no-cache age bash ca-certificates-bundle curl tzdata postgresql18-client tini \
 && rm -r /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=backend /out/etheyl /usr/local/bin/etheyl
COPY --from=proxy /usr/bin/caddy /usr/local/bin/caddy
COPY --from=inbox /mailpit /usr/local/bin/mailpit
COPY --from=frontend /app/build ./build
COPY --from=frontend /app/package.json ./package.json
COPY --from=frontend /app/node_modules ./node_modules
COPY infra/db-roles.sh infra/railway/*.sh infra/railway/Caddyfile ./railway/
RUN chmod 755 ./railway/*.sh
ENV DEMO_MODE=true NODE_ENV=production PORT=8080 COOKIE_SECURE=true TRUST_PROXY=true \
    SMTP_INSECURE=true SMTP_HOST=127.0.0.1 SMTP_PORT=1025 PGSSLMODE=require
USER node
EXPOSE 8080
CMD ["/sbin/tini", "--", "/app/railway/start.sh"]
