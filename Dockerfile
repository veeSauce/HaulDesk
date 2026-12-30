# Playwright's image already includes Chromium and the OS libraries HaulDesk uses
# for DAT One and Trucker Tools server login.
FROM mcr.microsoft.com/playwright:v1.66.1-noble

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV HAULDESK_DATA_DIR=/app/.hauldesk-data

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN node scripts/pack-extension.mjs && npx next build

EXPOSE 43123

# DATABASE_URL is provided by docker-compose. Migrations run before the server starts.
CMD ["sh", "-c", "node scripts/migrate.mjs && npm start"]
