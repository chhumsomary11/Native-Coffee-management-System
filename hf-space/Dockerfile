# Build from the repository root:  docker build -f hf-space/Dockerfile -t coffee-hf .
# (deploy.sh stages the same layout, so the paths below work for both.)
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=7860

WORKDIR /app

# Install dependencies first so code changes don't invalidate this layer.
COPY api-gateway/package.json api-gateway/package-lock.json ./api-gateway/
COPY register/package.json register/package-lock.json ./register/
COPY login/package.json login/package-lock.json ./login/
COPY menu/package.json menu/package-lock.json ./menu/
COPY inventory/package.json inventory/package-lock.json ./inventory/
COPY order/package.json order/package-lock.json ./order/
COPY payment/package.json payment/package-lock.json ./payment/
COPY staff/package.json staff/package-lock.json ./staff/
COPY report/package.json report/package-lock.json ./report/

RUN for s in api-gateway register login menu inventory order payment staff report; do \
      (cd "$s" && npm ci --omit=dev) || exit 1; \
    done

COPY --chown=node:node api-gateway ./api-gateway
COPY --chown=node:node register ./register
COPY --chown=node:node login ./login
COPY --chown=node:node menu ./menu
COPY --chown=node:node inventory ./inventory
COPY --chown=node:node order ./order
COPY --chown=node:node payment ./payment
COPY --chown=node:node staff ./staff
COPY --chown=node:node report ./report
COPY --chown=node:node hf-space/start.js ./start.js

# Hugging Face Spaces run containers as uid 1000, which is the "node" user.
USER node

EXPOSE 7860

CMD ["node", "start.js"]
