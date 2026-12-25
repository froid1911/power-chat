/** The parts of web-push that Power Chat uses; the package has no types. */
declare module "web-push" {
  export function generateVAPIDKeys(): {
    publicKey: string;
    privateKey: string;
  };
  export function sendNotification(
    subscription: {
      endpoint: string;
      keys: { p256dh: string; auth: string };
    },
    payload: string,
    options: {
      headers?: Record<string, string>;
      TTL?: number;
      topic?: string;
      urgency?: "very-low" | "low" | "normal" | "high";
      timeout?: number;
    },
  ): Promise<{ statusCode: number }>;
  /** Signs who sends, for one push service: its origin is the audience. */
  export function getVapidHeaders(
    audience: string,
    subject: string,
    publicKey: string,
    privateKey: string,
    contentEncoding: "aes128gcm",
  ): { Authorization: string };
  /** What a push service that refused is reported as. */
  export class WebPushError extends Error {
    statusCode: number;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }
}
