import { countUnread, listChatContacts, listMessages, sendMessage } from "../repositories/chat.js";

export async function getUnread(req, res) { res.json({ count: await countUnread(req.auth) }); }
export async function getContacts(req, res) { res.json({ items: await listChatContacts(req.auth) }); }
export async function getMessages(req, res) { res.json(await listMessages(req.auth, req.params.userId)); }
export async function postMessage(req, res) { res.status(201).json({ item: await sendMessage(req.auth, req.params.userId, req.body.body) }); }
