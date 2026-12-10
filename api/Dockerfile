FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /kea-api .
# The uploads folder must exist and belong to the non-root user before a volume is mounted on it.
RUN mkdir -p /out/data/uploads

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /kea-api /kea-api
COPY --from=build --chown=65532:65532 /out/data /data
ENV ADDR=:8080 UPLOAD_DIR=/data/uploads APP_ENV=production
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/kea-api"]
