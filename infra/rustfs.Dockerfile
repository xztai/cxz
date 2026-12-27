FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY infra/rustfs-healthcheck.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/rustfs-healthcheck rustfs-healthcheck.go

FROM rustfs/rustfs:1.0.6@sha256:ee717072290bec9b11abfc0365f8310b00df1cd9b3639943edae47bdef05044a
USER root
COPY --from=build /out/rustfs-healthcheck /usr/local/bin/rustfs-healthcheck
# Keep HTTPS support for the upstream bootstrap readiness check without curl.
RUN grep -Fq 'curl -fsS "$BOOTSTRAP_HEALTH_URL"' /etc/rustfs/entrypoint.sh \
    && sed -i 's/curl -fsS "\$BOOTSTRAP_HEALTH_URL"/rustfs-healthcheck "$BOOTSTRAP_HEALTH_URL"/' /etc/rustfs/entrypoint.sh \
    && apk upgrade --no-cache busybox busybox-binsh \
    && apk add --no-cache ca-certificates-bundle \
    && apk del --no-network apk-tools ca-certificates coreutils curl
USER rustfs
