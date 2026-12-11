FROM node:22-alpine3.23@sha256:6abbcf5dd6b231da109bcde1181db1d92bf78015ae1a9514d9807c1f857869db AS base
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
ARG ATHLETE_PANEL_COMMIT
WORKDIR /app
ENV PATH="/opt/pnpm/bin:${PATH}"
RUN npm install --global --prefix /opt/pnpm pnpm@11.28.8
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/host/package.json packages/host/package.json
COPY packages/plugin-sdk/package.json packages/plugin-sdk/package.json
RUN pnpm install --frozen-lockfile
# Only declared source roots enter the image; local exports are never build inputs.
COPY apps ./apps
COPY packages ./packages
COPY plugins ./plugins
COPY personal-plugins ./personal-plugins
COPY instance ./instance
COPY scripts ./scripts
COPY tests ./tests
COPY docs ./docs
COPY .agents ./.agents
COPY .claude ./.claude
COPY .github ./.github
COPY .impeccable/design.json ./.impeccable/design.json
COPY tsconfig.json tsconfig.strict.json eslint.config.mjs .prettierrc.json .prettierignore vitest.config.ts playwright.config.ts Dockerfile compose.yml compose.local.yml compose.test.yml Caddyfile .dockerignore .gitignore .env.example AGENTS.md README.md PRODUCT.md DESIGN.md LICENSE SECURITY.md CONTRIBUTING.md ./
RUN ATHLETE_PANEL_COMMIT="$ATHLETE_PANEL_COMMIT" pnpm build
# Next rewrites its TypeScript inputs during a production build. Preserve the
# sources that were fingerprinted at build entry for backups and custom images.
COPY apps/web/next-env.d.ts apps/web/tsconfig.json ./apps/web/
RUN node --import tsx scripts/release-metadata.ts

# Operational commands use tsx at runtime; compilers/test runners stay in the build stage.
RUN CI=true pnpm install --prod --frozen-lockfile --offline && \
    find /app ! -type l -exec chmod a+rX,go-w {} +
# Keep the native-addon builder and its tar library out of the runtime pnpm installation.
RUN cd /opt/pnpm/lib/node_modules/pnpm/dist && \
    rm -rf node-gyp-bin node_modules/.bin/node-gyp node_modules/node-gyp node_modules/tar

FROM base AS runtime
ARG ATHLETE_PANEL_COMMIT
LABEL org.opencontainers.image.revision="$ATHLETE_PANEL_COMMIT" org.opencontainers.image.source="https://github.com/bidulelabs/athlete-panel"
LABEL io.athlete-panel.hosted.protocol="1" org.opencontainers.image.title="Athlete Panel" org.opencontainers.image.licenses="MIT"
# Client tools only: no PostgreSQL server or gosu in application processes.
RUN apk upgrade --no-cache && apk add --no-cache postgresql17-client && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=build /opt/pnpm/ /usr/local/
WORKDIR /app
COPY --from=build --chown=node:node /app /app
RUN mkdir -p apps/web/.next/standalone/apps/web/.next && cp -a apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static && if [ -d apps/web/public ]; then cp -a apps/web/public apps/web/.next/standalone/apps/web/public; fi
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
USER node
EXPOSE 3000
ENTRYPOINT []
CMD ["node", "apps/web/.next/standalone/apps/web/server.js"]
