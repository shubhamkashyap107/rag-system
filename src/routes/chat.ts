import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { ChatService } from "../chat/chatService.js";
import { parseOrThrow } from "./validate.js";

const ChatBody = z.object({
  question: z.string().trim().min(1).max(2000),
  sessionId: z.string().min(1).max(64).optional(),
  docIds: z.array(z.string().min(1).max(64)).max(50).optional(),
});

export function chatRoutes({ chat, chatLimiter }: { chat: ChatService; chatLimiter: RequestHandler }): Router {
  const router = Router();

  router.post("/", chatLimiter, async (req, res) => {
    const body = parseOrThrow(ChatBody, req.body);
    const token = req.get("x-session-token");
    const result = await chat.ask({ ...body, ...(token ? { sessionToken: token } : {}) });
    res.status(result.sessionToken ? 201 : 200).json(result);
  });

  return router;
}

export function sessionRoutes({ chat, chatLimiter }: { chat: ChatService; chatLimiter: RequestHandler }): Router {
  const router = Router();

  router.get("/:id", chatLimiter, async (req, res) => {
    const messages = await chat.history(req.params.id as string, req.get("x-session-token"));
    res.json({ sessionId: req.params.id, messages });
  });

  router.delete("/:id", chatLimiter, async (req, res) => {
    await chat.deleteSession(req.params.id as string, req.get("x-session-token"));
    res.status(204).end();
  });

  return router;
}
