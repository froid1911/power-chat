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
      vapidDetails: { subject: string; publicKey: string; privateKey: string };
      TTL?: number;
      topic?: string;
      urgency?: "very-low" | "low" | "normal" | "high";
      timeout?: number;
    },
  ): Promise<{ statusCode: number }>;
}
