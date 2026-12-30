import mongoose from "mongoose";

// Connects with unlimited retries.
//
// The old version called process.exit(1) on failure — meaning a brief Atlas
// outage (or a free-tier cluster still waking up) put the host into a crash
// loop: boot → fail → restart → fail again. Now the server always starts,
// keeps its health check green, and retries the connection every 5 seconds
// until it succeeds. Mongoose buffers API queries in the meantime, so
// requests made during the outage resolve (or time out cleanly) once the
// database is back instead of erroring instantly.
const connectDB = async (retryDelayMs = 5000) => {
  for (;;) {
    try {
      const conn = await mongoose.connect(process.env.MONGO_URI, {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 5000, // fail fast per attempt, then retry
        socketTimeoutMS: 45000,
      });
      console.log(`MongoDB connected: ${conn.connection.host}`);
      return;
    } catch (error) {
      console.error(
        `MongoDB connection failed (${error.message}) — retrying in ${retryDelayMs / 1000}s`,
      );
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
};

// readyState: 0 = disconnected, 1 = connected, 2 = connecting, 3 = disconnecting
export const isDbConnected = () => mongoose.connection.readyState === 1;

export default connectDB;