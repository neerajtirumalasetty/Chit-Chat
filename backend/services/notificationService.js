import { Queue, Worker } from "bullmq";
import {
  isRedisEnabled,
  redisConnectionOptions,
} from "../config/redis.js";
import Notification from "../models/Notification.js";
import Conversation from "../models/Conversation.js";
import { getIO } from "../sockets/index.js";

// Background notification pipeline.
//
// With Redis: "notify this user" is a job pushed onto a queue; a background
// worker picks it up and does the actual work, with automatic retries if it
// fails. Sending a message never waits on notification work, and a burst of
// group messages can't slow the request path down.
//
// Without Redis: the exact same work runs inline, inside the request.
//
// The caller (notifyUser) behaves identically in both modes and never
// throws — a notification problem must never fail a message send.

const QUEUE_NAME = "notifications";
const CLEANUP_CRON = "0 4 * * *"; // every day at 04:00
const READ_NOTIFICATION_TTL_DAYS = 30;

let queue = null;
let worker = null;

const emitToUser = (userId, event, payload) => {
  try {
    getIO().to(`user:${userId}`).emit(event, payload);
  } catch {
    // Socket layer isn't up — the notification document is still saved and
    // will appear the next time the user loads their notification list.
  }
};

const isMuted = async (conversationId, recipientId) => {
  if (!conversationId) return false;
  const conversation = await Conversation.findById(conversationId).select("userSettings");
  const settings = conversation?.userSettings.find(
    (s) => String(s.user) === String(recipientId),
  );
  return Boolean(settings?.mutedUntil && new Date(settings.mutedUntil) > new Date());
};

// The actual work for one "notify" job.
const deliverNotification = async ({
  recipientId,
  senderId,
  type,
  conversationId,
  messageId,
  text,
}) => {
  if (await isMuted(conversationId, recipientId)) {
    return { skipped: "muted" };
  }

  const notification = await Notification.create({
    recipient: recipientId,
    sender: senderId,
    type,
    conversation: conversationId || null,
    message: messageId || null,
    text: text || "",
  });

  emitToUser(recipientId, "notification:new", notification);
  return { notificationId: String(notification._id) };
};

// Housekeeping job: read notifications pile up forever otherwise, so the
// worker deletes read ones older than 30 days every night.
const deleteOldReadNotifications = async () => {
  const cutoff = new Date(Date.now() - READ_NOTIFICATION_TTL_DAYS * 24 * 60 * 60 * 1000);
  const { deletedCount } = await Notification.deleteMany({
    isRead: true,
    createdAt: { $lt: cutoff },
  });
  return { deletedCount };
};

const processJob = async (job) => {
  if (job.name === "cleanup") return deleteOldReadNotifications();
  return deliverNotification(job.data);
};

// Fire-and-forget entry point used by controllers.
export const notifyUser = async (data) => {
  if (queue) {
    try {
      await queue.add("notify", data, {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: 1000, // keep recent jobs inspectable, then drop
        removeOnFail: 1000,
      });
      return;
    } catch (err) {
      console.error(`Queue add failed, falling back to inline: ${err.message}`);
    }
  }

  // Inline fallback (no Redis configured, or the queue is down right now)
  try {
    await deliverNotification(data);
  } catch (err) {
    console.error(`Notification failed for recipient ${data.recipientId}: ${err.message}`);
  }
};

export const startNotificationWorker = async () => {
  if (!isRedisEnabled()) {
    console.log("BullMQ disabled — notifications will be processed inline");
    return;
  }

  try {
    const connection = redisConnectionOptions();
    queue = new Queue(QUEUE_NAME, { connection });
    worker = new Worker(QUEUE_NAME, processJob, { connection, concurrency: 5 });

    // Workers/queues emit "error" on connection trouble; without a listener
    // an EventEmitter would throw and crash the process.
    worker.on("error", (err) => console.error(`Notification worker error: ${err.message}`));
    worker.on("failed", (job, err) => {
      console.error(`Notification job ${job?.id} failed: ${err.message}`);
    });

    // Schedule the daily cleanup. BullMQ de-duplicates by repeat key, so
    // re-adding this on every server start is safe.
    await queue.add("cleanup", {}, {
      repeat: { pattern: CLEANUP_CRON },
      removeOnComplete: true,
    });

    console.log("Notification worker started (BullMQ)");
  } catch (err) {
    console.error(`Failed to start notification worker: ${err.message} — falling back to inline mode`);
    queue = null;
    worker = null;
  }
};

export const isQueueEnabled = () => queue !== null;

export const stopNotificationWorker = async () => {
  await worker?.close();
  await queue?.close();
};