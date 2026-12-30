import express from "express";
import {
  sendMessage,
  uploadMessageMedia,
  forwardMessage,
  getMessages,
  searchMessages,
  editMessage,
  deleteMessage,
  reactToMessage,
  togglePinMessage,
  toggleStarMessage,
  markConversationRead,
  getMedia,
} from "../controllers/messageController.js";
import { protect } from "../middleware/authMiddleware.js";

const router = express.Router();

// Registered before protect: browser navigation can't send Bearer headers,
// and message ids are unguessable — the proxied Cloudinary URLs are public.
router.get("/media/:messageId/:index", getMedia);

router.use(protect);

router.post("/", uploadMessageMedia, sendMessage);
router.post("/forward", forwardMessage);
router.get("/:conversationId", getMessages);
router.get("/:conversationId/search", searchMessages);
router.put("/:conversationId/read", markConversationRead);
router.put("/:id", editMessage);
router.delete("/:id", deleteMessage);
router.post("/:id/react", reactToMessage);
router.put("/:id/pin", togglePinMessage);
router.put("/:id/star", toggleStarMessage);

export default router;
