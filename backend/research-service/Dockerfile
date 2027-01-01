FROM node:20-alpine
WORKDIR /app/research-service
COPY shared /app/shared
COPY research-service/package*.json ./
RUN npm ci --omit=dev
COPY research-service/ ./
EXPOSE 5003
CMD ["node", "src/index.js"]

