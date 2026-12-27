/**
 * One body of each event, as a service gets it. Programs of other people were
 * written for these shapes: a field may be added here, and none may change or
 * go. `trigger` isn't sent yet; its shape is fixed all the same.
 */
import type {
  ChannelMessageBody,
  OrderBody,
  TriggerBody,
} from "./outgoing-bodies.js";

/** What 1.18.6 and all before it send, field by field. */
export const OLD_MESSAGE = {
  event: "message",
  delivery: "0b8f7c52-6f0e-4d0a-9a55-1f2f3c4d5e6f",
  text: "fix the login test in our app",
  author: { id: "0x1111111111111111111111111111111111111111", name: "Tom" },
  chat: { id: "chat-1", name: "Our team" },
  channel: { id: "channel-1", name: "general" },
  message: {
    id: "message-2",
    url: "https://chat.example/d/our-team?channel=channel-1&message=message-2",
    sentAt: "2026-12-27T10:00:00.000Z",
  },
  conversation: "message-1",
  isFollowUp: true,
  inReplyTo: { text: "Which test?", author: "Fleet" },
  answerUrl: "https://chat.example/api/%40froid1911/power-chat/answers/token",
};

const bot = { id: "bot-1", name: "Fleet" };
const { chat, channel } = OLD_MESSAGE;
const times = {
  sentAt: "2026-12-27T10:00:00.120Z",
  expiresAt: "2026-12-27T10:15:00.120Z",
};

const message = {
  ...OLD_MESSAGE,
  version: 1,
  event: "message",
  delivery: "5d41402abc4b2a76b9719d911017c592",
  bot,
  reason: "reply",
  ...times,
} satisfies OrderBody;

const test = {
  version: 1,
  event: "test",
  delivery: "7d793037a0760186574b0282f2f435e7",
  bot,
  reason: "mention",
  ...times,
  text: "A test from Power Chat",
  author: message.author,
  chat,
  channel,
  message: {
    id: "7d793037a0760186574b0282f2f435e7",
    url: null,
    sentAt: times.sentAt,
  },
  conversation: "7d793037a0760186574b0282f2f435e7",
  isFollowUp: false,
  inReplyTo: null,
  answerUrl: null,
} satisfies OrderBody;

const trigger = {
  version: 1,
  event: "trigger",
  delivery: "9b74c9897bac770ffc029102a200c5de",
  bot,
  chat,
  channel,
  ...times,
  messages: [
    {
      id: "message-7",
      url: "https://chat.example/d/our-team?channel=channel-1&message=message-7",
      sentAt: "2026-12-27T09:59:58.000Z",
      text: "**[FIRING]** The disk of db-1 is full",
      saidBy: "stranger",
      author: null,
      inReplyTo: null,
    },
  ],
} satisfies TriggerBody;

const channel_message = {
  version: 1,
  event: "channel_message",
  delivery: "e4da3b7fbbce2345d7772b0674a318d5",
  bot,
  chat,
  channel,
  ...times,
  messages: [
    {
      id: "message-8",
      url: "https://chat.example/d/our-team?channel=channel-1&message=message-8",
      sentAt: "2026-12-27T10:00:00.000Z",
      text: "The deploy is done",
      saidBy: "member",
      author: { id: "person-0cc175b9c0f1b6a831c399e269772661", name: "Tom" },
      inReplyTo: null,
    },
  ],
} satisfies ChannelMessageBody;

export const EXAMPLES = { message, test, trigger, channel_message };
