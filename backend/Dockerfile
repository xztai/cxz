FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/etheyl ./cmd/etheyl

FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf
# The statically linked server needs the CA bundle and zoneinfo at runtime.
RUN apk upgrade --no-cache busybox busybox-binsh \
    && apk add --no-cache ca-certificates-bundle tzdata zlib=1.4-r0 \
    && addgroup -g 10001 app && adduser -D -u 10001 -G app app \
    && apk del --no-network apk-tools
COPY --from=build /out/etheyl /usr/local/bin/etheyl
USER 10001:10001
EXPOSE 8081
ENTRYPOINT ["etheyl"]
CMD ["api"]
