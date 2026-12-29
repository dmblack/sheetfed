# Test image only. It is not a production image.
FROM node:26.13.0-trixie-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium chromium-headless-shell chromium-sandbox \
    fonts-dejavu-core fonts-dejavu-extra fonts-freefont-ttf fonts-liberation poppler-utils \
    default-jre-headless docbook-xsl-ns docbook5-xml fop jing libsaxonhe-java curl unzip \
  && rm -rf /var/lib/apt/lists/*
COPY ci/verapdf-install.xml /tmp/verapdf-install.xml
# Pin the independently validated veraPDF release used for PDF/A integration tests.
RUN curl -fsSL -o /tmp/verapdf.zip https://software.verapdf.org/rel/1.28/verapdf-greenfield-1.28.2-installer.zip \
  && echo 'd1693a5f0bf0997180f6d97e8a5568b0cf39e27eee338d439c8adb58435c1e89  /tmp/verapdf.zip' | sha256sum -c - \
  && unzip -q /tmp/verapdf.zip -d /tmp/verapdf-setup \
  && java -Djava.awt.headless=true -jar /tmp/verapdf-setup/verapdf-greenfield-1.28.2/verapdf-izpack-installer-1.28.2.jar /tmp/verapdf-install.xml \
  && rm -rf /tmp/verapdf.zip /tmp/verapdf-setup /tmp/verapdf-install.xml
ENV VERAPDF_JAR=/opt/verapdf/bin/greenfield-apps-1.28.2.jar
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY --chown=node:node . .
CMD ["sh", "ci/test.sh"]
