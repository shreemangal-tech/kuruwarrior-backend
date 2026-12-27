FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY db.js server.js schema.sql ./
COPY data ./data
EXPOSE 41980
ENV PORT=41980
CMD ["node", "server.js"]
