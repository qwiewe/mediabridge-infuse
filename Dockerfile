# syntax=docker/dockerfile:1
FROM node:22-alpine
RUN apk add --no-cache ffmpeg coreutils && mkdir -p /data && chown node:node /data
WORKDIR /app
ADD https://github.com/dlushu/MediaBridge.git#14ae641bbcc95cb27b45e74423c3a45ece4fd4ae /app/
RUN node -e "require('node:assert').equal(require('./package.json').version,'1.9.9')"
COPY overlay/ /app/
COPY tests/ /app/tests/
COPY LICENSE README.md /app/overlay-info/
RUN chmod -R a+rX /app && chown node:node /app
ENV DATA_DIR=/data WEB_PORT=8088 PANEL_NOTICE_URL=off
USER node
RUN sh tests/run.sh
EXPOSE 8088 18086 18088
CMD ["node","server.js"]
