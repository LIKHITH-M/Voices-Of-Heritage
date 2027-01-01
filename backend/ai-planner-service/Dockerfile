FROM node:20-alpine
WORKDIR /app/ai-planner-service
COPY shared /app/shared
COPY ai-planner-service/package*.json ./
RUN npm install --omit=dev
COPY ai-planner-service/ ./
EXPOSE 5002
CMD ["node", "src/index.js"]
