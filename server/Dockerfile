# Build from the repo root: docker build -f server/Dockerfile -t arena-server:dev .
FROM golang:1.26-bookworm AS build
WORKDIR /src/server
# Dependencies first, so editing code does not download them again.
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server

# No shell and no package manager; runs as uid 65532.
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/server /app/server
COPY levels/*.json /app/levels/
WORKDIR /app
EXPOSE 8080
ENTRYPOINT ["/app/server"]
