FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force && chmod a+r package.json package-lock.json

COPY src ./src
COPY public ./public
COPY scripts ./scripts
RUN chmod -R a+rX src public scripts

EXPOSE 8080

USER node

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "--experimental-loader=@opentelemetry/instrumentation/hook.mjs", "--import", "./src/instrumentation.js", "src/server.js"]
