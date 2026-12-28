/**
 * The HTTP addresses of the chat, beside GraphQL. Each is opened with a try of
 * its own: without one of them, the rest of the chat still works.
 */
import type { ScopedRouteHandle, Subgraph } from "@powerhousedao/reactor-api";
import type { Callers } from "./access/callers.js";
import { computerRoutes } from "./computers/routes.js";
import {
  activeWindows,
  chimingDevices,
  online,
  openWindows,
} from "./core/cache.js";
import type { Files } from "./files/files.js";
import { passFor, viewingOf } from "./files/passes.js";
import type { BotHost } from "./hosting/bot-host.js";
import type { HookHost } from "./hosting/hook-host.js";
import type { LinkPreviews } from "./links/link-previews.js";
import {
  bannedResponse,
  type Lockouts,
  routesBehindTheDoor,
} from "./lockout.js";
import type { Recordings } from "./meetings/recordings.js";
import type { Ringing } from "./rooms/ringing.js";
import { runPage } from "./run-page.js";
import { SERVICE_BOTS_PATH, serviceBotRoutes } from "./service-bots/routes.js";
import { MAX_TAKEN_IN } from "./webhook-intake.js";

/** What {@link Routes} needs of the rest of the chat. */
export type RoutesDeps = {
  readonly http: Subgraph["http"];
  readonly callers: Pick<Callers, "actorFor">;
  readonly ringing: Pick<Ringing, "calls">;
  readonly links: Pick<LinkPreviews, "serveLinkPicture">;
  readonly files: Pick<Files, "serveFile" | "mayWatch">;
  readonly meetings: Pick<Recordings, "serveLine">;
  readonly botHost: Pick<BotHost, "bots">;
  readonly hookHost: Pick<HookHost, "outgoing" | "takeAnswer">;
  readonly lockouts: Pick<Lockouts, "shutOut">;
};

/** Opens the chat's addresses, and closes them. */
export class Routes {
  constructor(private readonly deps: RoutesDeps) {}

  /** What browsers fetch: recordings, files, the pictures of links, pages. */
  openForPeople(): void {
    const http = this.behindTheDoor();
    try {
      const route = http.get(
        "recordings/:recordingId/:line",
        { auth: "renown-optional", body: "none" },
        (request, ctx) =>
          this.deps.meetings.serveLine(
            ctx.params.recordingId,
            ctx.params.line,
            ctx.user?.address,
            new URL(request.url).searchParams.get("viewer") ?? "",
          ),
      );
      this.routes.push(route);
      this.recordingsPath = `${new URL(this.deps.http.baseUrl).pathname.replace(/\/$/, "")}/recordings`;
    } catch (error) {
      console.warn(
        `[power-chat] recordings can't be played: ${(error as Error).message}`,
      );
    }
    try {
      const route = http.get(
        "files/:messageId/:fileId",
        { auth: "renown-optional", body: "none" },
        (request, ctx) =>
          this.deps.files.serveFile(
            ctx.params.messageId,
            ctx.params.fileId,
            ctx.user?.address,
            new URL(request.url).searchParams.get("viewer") ?? "",
            request.headers.get("range"),
          ),
      );
      this.routes.push(route);
      this.filesPath = `${new URL(this.deps.http.baseUrl).pathname.replace(/\/$/, "")}/files`;
    } catch (error) {
      console.warn(
        `[power-chat] message files are unavailable: ${(error as Error).message}`,
      );
    }
    try {
      this.routes.push(
        http.post(
          "files/:messageId/:fileId/pass",
          { auth: "renown-optional", body: "none" },
          async (request, ctx) => {
            const viewing = {
              messageId: ctx.params.messageId,
              fileId: ctx.params.fileId,
              address: ctx.user?.address,
              claimed: new URL(request.url).searchParams.get("viewer") ?? "",
            };
            const { messageId, fileId, address, claimed } = viewing;
            return (await this.deps.files.mayWatch(
              messageId,
              fileId,
              address,
              claimed,
            ))
              ? Response.json(
                  {
                    path: `${new URL(this.deps.http.baseUrl).pathname.replace(/\/$/, "")}/watch?pass=${passFor(viewing)}`,
                  },
                  { headers: { "cache-control": "no-store" } },
                )
              : Response.json({ error: "No such film." }, { status: 404 });
          },
        ),
        // Public: a player can't sign in. The pass says who watches, and what
        // they may see is looked up again for every piece.
        http.get("watch", { auth: "public", body: "none" }, (request) =>
          this.serveFilm(request),
        ),
      );
    } catch (error) {
      console.warn(
        `[power-chat] films play only once they are loaded: ${(error as Error).message}`,
      );
    }
    try {
      const route = http.get(
        "previews/:messageId/:picture",
        { auth: "renown-optional", body: "none" },
        (request, ctx) =>
          this.deps.links.serveLinkPicture(
            ctx.params.messageId,
            ctx.params.picture,
            ctx.user?.address,
            new URL(request.url).searchParams.get("viewer") ?? "",
          ),
      );
      this.routes.push(route);
      this.picturesPath = `${new URL(this.deps.http.baseUrl).pathname.replace(/\/$/, "")}/previews`;
    } catch (error) {
      console.warn(
        `[power-chat] links are shown without pictures: ${(error as Error).message}`,
      );
    }
    try {
      // Public: a beacon carries no token. All it can do is end the activity
      // of the window whose random id it knows, never start one.
      const route = http.post(
        "leave/:windowId",
        { auth: "public", body: "none" },
        (_request, ctx) => {
          activeWindows().end(ctx.params.windowId);
          openWindows().end(ctx.params.windowId);
          chimingDevices().end(ctx.params.windowId);
          online().end(ctx.params.windowId);
          this.deps.ringing.calls.closed(ctx.params.windowId);
          return new Response(null, { status: 204 });
        },
      );
      this.routes.push(route);
      this.leavePath = `${new URL(this.deps.http.baseUrl).pathname.replace(/\/$/, "")}/leave`;
    } catch (error) {
      console.warn(
        `[power-chat] windows can't say they close: ${(error as Error).message}`,
      );
    }
    try {
      // Public: a frame carries no token. It is the same page for everyone,
      // and nothing of the chat is in it.
      const route = http.get("run", { auth: "public", body: "none" }, runPage);
      this.routes.push(route);
      this.runPath = `${new URL(this.deps.http.baseUrl).pathname.replace(/\/$/, "")}/run`;
    } catch (error) {
      console.warn(
        `[power-chat] web pages can't run: ${(error as Error).message}`,
      );
    }
  }

  /** Where services send their answers to messages. */
  openForAnswers(): void {
    const http = this.behindTheDoor();
    try {
      // Public: a service has no token here. The address is all it needs.
      const route = http.post(
        "answers/:token",
        { auth: "public", body: "raw", maxBodyBytes: MAX_TAKEN_IN },
        (request, ctx) => this.deps.hookHost.takeAnswer(request, ctx),
      );
      this.routes.push(route);
      this.answersPath = "/answers";
    } catch (error) {
      console.warn(
        `[power-chat] services can't answer messages: ${(error as Error).message}`,
      );
    }
  }

  /** What the program of a service calls with its key. */
  openForServiceBots(): void {
    const http = this.behindTheDoor();
    try {
      for (const { method, path, options, handler } of serviceBotRoutes(
        () => this.deps.hookHost.outgoing.byKey,
      )) {
        this.routes.push(http[method](path, options, handler));
      }
      this.serviceBotsPath = `/${SERVICE_BOTS_PATH}`;
    } catch (error) {
      console.warn(
        `[power-chat] bots can't be reached with a key: ${(error as Error).message}`,
      );
    }
  }

  /** What an owner's computer calls to be linked and to get its work. */
  openForComputers(): void {
    const http = this.behindTheDoor();
    try {
      for (const { method, path, options, handler } of computerRoutes(
        () => this.deps.botHost.bots.computers,
      )) {
        this.routes.push(http[method](path, options, handler));
      }
    } catch (error) {
      console.warn(
        `[power-chat] nobody can link a computer: ${(error as Error).message}`,
      );
    }
  }

  /** A piece of a film, for whoever has a pass and may still see it. */
  private async serveFilm(request: Request): Promise<Response> {
    const viewing = viewingOf(
      new URL(request.url).searchParams.get("pass") ?? "",
    );
    if (!viewing)
      return Response.json({ error: "No such film." }, { status: 404 });
    const { messageId, fileId, address, claimed } = viewing;
    const { callers, files, lockouts } = this.deps;
    if (await lockouts.shutOut(callers.actorFor(address, claimed)))
      return bannedResponse();
    return files.serveFile(
      messageId,
      fileId,
      address,
      claimed,
      request.headers.get("range"),
    );
  }

  /** Takes every route away again. */
  close(): void {
    for (const route of this.routes.splice(0)) route.dispose();
  }

  /** Every route asks first whether a ban keeps its caller out. */
  private behindTheDoor() {
    return routesBehindTheDoor(this.deps.http, (address, claimed) =>
      this.deps.lockouts.shutOut(this.deps.callers.actorFor(address, claimed)),
    );
  }

  private routes: ScopedRouteHandle[] = [];

  filesPath: string | null = null;

  picturesPath: string | null = null;

  leavePath: string | null = null;

  runPath: string | null = null;

  answersPath: string | null = null;

  serviceBotsPath: string | null = null;

  recordingsPath: string | null = null;
}
