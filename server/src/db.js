import mongoose from "mongoose";
import { config } from "./config.js";

let memoryServer = null;

export async function connectDb(uri = config.mongoUri) {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  let target = uri;
  if (!target) {
    const { MongoMemoryServer } = await import("mongodb-memory-server");
    memoryServer = await MongoMemoryServer.create();
    target = memoryServer.getUri("krikbuzz");
    console.log("MONGODB_URI not set, using in-memory MongoDB for local development");
  }
  await mongoose.connect(target, { serverSelectionTimeoutMS: 10000 });
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
