# Specify the base Docker image (Node.js 22 lightweight Apify image)
FROM apify/actor-node:22

# Copy package manifests first to leverage Docker layer caching
COPY --chown=myuser:myuser package*.json ./

# Install production dependencies only (no dev/optional packages)
RUN npm --quiet set progress=false \
    && npm ci --omit=dev --omit=optional \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && echo "NPM version:" \
    && npm --version

# Copy Actor source code and metadata
COPY --chown=myuser:myuser src ./src
COPY --chown=myuser:myuser .actor ./.actor
COPY --chown=myuser:myuser README.md CHANGELOG.md LICENSE ./

# Run the Actor
CMD npm start --silent
