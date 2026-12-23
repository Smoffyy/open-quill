FROM --platform=$BUILDPLATFORM node:26-trixie-slim AS client
WORKDIR /src/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client ./
RUN npm run build

FROM node:26-trixie AS server
WORKDIR /src/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

FROM node:26-trixie-slim AS app
LABEL org.opencontainers.image.source=https://github.com/Smoffyy/open-quill \
      org.opencontainers.image.licenses=MIT
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    HOME=/tmp \
    LOCALHOST_ADDRESS=host.docker.internal \
    OPEN_QUILL_ENV_FILE=/app/server/data/.env \
    OPEN_QUILL_INSTALL=docker \
    OPEN_QUILL_BACKUP_DIR=/backups \
    CODE_WORKSPACES=/workspaces \
    CODE_RUNNER_DIR=/run/open-quill
WORKDIR /app
COPY package.json CHANGELOG.md CREDITS.md LICENSE .env.example ./
COPY docs/privacy-security.md docs/
COPY release release
COPY server server
COPY --from=server /src/server/node_modules server/node_modules
COPY --from=client /src/client/dist client/dist
RUN mkdir -p server/data /backups /workspaces /run/open-quill \
 && chown node:node server/data /backups /workspaces \
 && chmod 700 server/data /backups \
 && chmod 711 /workspaces \
 && chown root:node /run/open-quill \
 && chmod 750 /run/open-quill
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3001/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/index.js"]

FROM node:26-trixie-slim AS code
LABEL org.opencontainers.image.source=https://github.com/Smoffyy/open-quill \
      org.opencontainers.image.licenses=MIT
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      acl build-essential ca-certificates curl git jq nftables patch procps python-is-python3 \
      python3 python3-pip python3-venv ripgrep rsync unzip util-linux wget zip \
 && rm -rf /var/lib/apt/lists/* \
 && for i in $(seq 1 64); do \
      id=$((20000 + i)); \
      echo "quill$i:x:$id:$id::/nonexistent:/bin/bash" >> /etc/passwd; \
      echo "quill$i:x:$id:" >> /etc/group; \
    done \
 && mkdir -p /runner /workspaces /run/open-quill \
 && echo '{ "type": "module" }' > /runner/package.json \
 && chown node:node /workspaces \
 && chmod 711 /workspaces \
 && chown root:node /run/open-quill \
 && chmod 750 /run/open-quill \
 && find / -xdev -type f -perm /6000 -exec chmod a-s {} +
COPY server/sandbox/runner.js server/sandbox/capture.js server/sandbox/hostenv.js /runner/
USER 0:1000
WORKDIR /
CMD ["node", "/runner/runner.js"]