# Resume Tailor API: Node + Tectonic (LaTeX → PDF).
# Build from the repository root:  docker build -t resume-tailor-api .
FROM node:22-bookworm-slim

# Tectonic: the static (musl) build, pinned, so it runs on any base image.
ARG TECTONIC_VERSION=0.17.0
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl fontconfig \
 && rm -rf /var/lib/apt/lists/* \
 && curl --proto '=https' --tlsv1.2 -fsSL \
      "https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/tectonic-${TECTONIC_VERSION}-x86_64-unknown-linux-musl.tar.gz" \
    | tar -xz -C /usr/local/bin tectonic \
 && tectonic --version

WORKDIR /app
RUN chown node:node /app
USER node

# Install the API workspace's dependencies only (not the extension's).
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node apps/api/package.json apps/api/
RUN npm ci --workspace @resume-tailor/api --include-workspace-root=false --include=dev --no-audit --no-fund

COPY --chown=node:node apps/api apps/api
WORKDIR /app/apps/api

# Download Tectonic's LaTeX packages into the image, so the first PDF is fast.
ENV TECTONIC_BIN=/usr/local/bin/tectonic
RUN npm run warm

# A public deployment never runs generations on the operator's account.
ENV NODE_ENV=production \
    PORT=8787 \
    REQUIRE_USER_KEY=true
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "start"]
