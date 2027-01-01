FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY db.js server.js security.js admob-ssv.js schema.sql ./
COPY data/catalog.js data/campaign-levels.json ./data/
EXPOSE 41980
ENV PORT=41980
CMD ["node", "server.js"]
