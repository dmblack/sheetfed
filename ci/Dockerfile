# Test image only. It is not a production image.
FROM node:26.13.0-trixie-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    binutils chromium chromium-headless-shell chromium-sandbox \
    fonts-dejavu-core fonts-dejavu-extra fonts-freefont-ttf fonts-liberation poppler-utils \
    default-jre-headless docbook-xsl-ns docbook5-xml fop jing libsaxonhe-java \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY --chown=node:node . .
CMD ["sh", "ci/test.sh"]
