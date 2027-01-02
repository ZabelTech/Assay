# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY server/tsconfig.json ./server/tsconfig.json
COPY tsconfig.json ./tsconfig.json
RUN npm ci
COPY server/src ./server/src
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/data/cairn.db
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/server/dist ./server/dist
COPY schemas ./schemas
COPY web ./web
COPY --chmod=755 docker-entrypoint.sh /app/docker-entrypoint.sh
# `cairn` is the admin command line: `docker exec <container> cairn claim list`.
RUN ln -s /app/docker-entrypoint.sh /usr/local/bin/cairn && mkdir -p /data && chown node:node /data
ENV NODE_OPTIONS=--enable-source-maps
# Makes the allocator return large freed buffers to the system. With 3 assessments and mixed 5 MB
# uploads the server and its PDF parser together peaked at 380 to 415 MB with it and at up to
# 498 MB without it. The bound is 450 MB on a machine with 512 MB.
ENV MALLOC_MMAP_THRESHOLD_=131072
# The commit this image is built from. It stands behind every COPY and RUN, because a new value
# rebuilds all layers below it.
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
	CMD node -e "fetch('http://localhost:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# No USER line: the entry point needs root once, to give /data to the user node, and then becomes
# node. By absolute path, because the base image has a script of the same name.
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "server/dist/index.js"]
