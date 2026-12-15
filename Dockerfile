FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production ASSAY_CONTAINER=1 ASSAY_DATA_DIR=/app/data PORT=4317
RUN mkdir /app/data && chown node:node /app/data && chmod 700 /app/data
COPY --chown=node:node package*.json LICENSE ./
COPY --chown=node:node src/ ./src/
COPY --chown=node:node public/ ./public/
COPY --chown=node:node scripts/demo.mjs ./scripts/
USER node
EXPOSE 4317
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.ts"]
