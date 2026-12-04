# Test image only. It is not a production image.
FROM node:26.13.0-trixie-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    binutils chromium chromium-headless-shell chromium-sandbox \
    fonts-dejavu-core fonts-freefont-ttf fonts-liberation poppler-utils \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY --chown=node:node . .
CMD ["sh", "ci/test.sh"]
