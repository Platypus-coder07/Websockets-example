import Redis from "ioredis";

export const redisPublish = new Redis(process.env.REDIS_URL || "redis://localhost:6379");
export const redisSubscribe = new Redis(process.env.REDIS_URL || "redis://localhost:6379");