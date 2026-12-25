/**
 * Why switching notifications on failed on this device, and what the person
 * can do about it. A browser only says "Registration failed - push service
 * error"; which setting that is depends on the browser and the system.
 */

export type PushBrowser =
  | "brave"
  | "chrome"
  | "chromium"
  | "edge"
  | "firefox"
  | "opera"
  | "safari"
  | "samsung"
  | "vivaldi"
  | "other";
export type PushSystem =
  | "android"
  | "ios"
  | "linux"
  | "mac"
  | "windows"
  | "other";
export type PushEnv = {
  browser: PushBrowser;
  system: PushSystem;
  /** Runs as an installed app: a window without an address bar. */
  installed?: boolean;
};

/** What a user agent leaves out. */
export type EnvHints = {
  /** `navigator.brave` is there: Brave calls itself Chrome. */
  brave?: boolean;
  /**
   * `navigator.userAgentData.brands`, which tells Chrome from the browsers
   * that only say "Chromium".
   */
  brands?: readonly string[];
  /** `navigator.maxTouchPoints`: an iPad calls itself a Mac. */
  touchPoints?: number;
  /** The page has a window of its own (`display-mode: standalone`). */
  installed?: boolean;
};

export function pushEnvOf(userAgent: string, hints: EnvHints = {}): PushEnv {
  const brands = (hints.brands ?? []).join(" ");
  const system: PushSystem =
    /iPhone|iPad|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && (hints.touchPoints ?? 0) > 1)
      ? "ios"
      : /Android/.test(userAgent)
        ? "android"
        : /Windows/.test(userAgent)
          ? "windows"
          : /Macintosh|Mac OS X/.test(userAgent)
            ? "mac"
            : /Linux|X11|CrOS/.test(userAgent)
              ? "linux"
              : "other";
  const browser: PushBrowser =
    // DuckDuckGo calls itself Safari, Edge or Chrome, and has another menu.
    /Ddg\/|DuckDuckGo\//.test(userAgent)
      ? "other"
      : hints.brave || /Brave/.test(brands)
        ? "brave"
        : /Edg(?:e|A|iOS)?\//.test(userAgent)
          ? "edge"
          : /OPR\/|OPT\//.test(userAgent)
            ? "opera"
            : /Vivaldi\//.test(userAgent) || /Vivaldi/.test(brands)
              ? "vivaldi"
              : /SamsungBrowser\//.test(userAgent)
                ? "samsung"
                : /Firefox\/|FxiOS\//.test(userAgent)
                  ? "firefox"
                  : /Chrom(?:e|ium)\/|CriOS\//.test(userAgent)
                    ? brands && !/Google Chrome/.test(brands)
                      ? "chromium"
                      : "chrome"
                    : /Safari\//.test(userAgent)
                      ? "safari"
                      : "other";
  return { browser, system, installed: hints.installed };
}

const NAMES: Record<PushBrowser, string> = {
  brave: "Brave",
  chrome: "Chrome",
  // Vivaldi and others also say no more than "Chromium".
  chromium: "Your browser",
  edge: "Edge",
  firefox: "Firefox",
  opera: "Opera",
  safari: "Safari",
  samsung: "Samsung Internet",
  vivaldi: "Vivaldi",
  other: "Your browser",
};
/** How to call the browser in a sentence. On an iPhone all of them are Safari inside. */
export const browserName = (env: PushEnv): string =>
  env.system === "ios" && env.browser === "other"
    ? "Safari"
    : NAMES[env.browser];
/** The same in the middle of a sentence. */
const nameWithin = (env: PushEnv): string =>
  browserName(env).replace(/^Your/, "your");

const isPhone = (env: PushEnv): boolean =>
  env.system === "android" || env.system === "ios";

/** Other browsers that can get push notifications on this system. */
function othersFor(env: PushEnv): string | null {
  // On an iPhone every browser goes through the Home Screen and Apple.
  if (env.system === "ios") return null;
  const names = ["Chrome", "Edge", "Firefox"];
  if (env.system === "mac") names.push("Safari");
  if (env.system === "android") names.push("Samsung Internet");
  const others = names.filter((name) => name !== browserName(env));
  return `${others.slice(0, -1).join(", ")} and ${others.at(-1)}`;
}
const orUse = (env: PushEnv): string[] => {
  const others = othersFor(env);
  return others
    ? [`${others} can, if you are able to use another browser.`]
    : [];
};

type Service = { name: string; hosts: string | null };
const APPLE = "Apple's push service";
/** Whose push service the browser uses, and what a network must let through. */
function serviceOf(env: PushEnv): Service {
  if (env.system === "ios" || env.browser === "safari") {
    return {
      name: APPLE,
      hosts: "addresses ending in push.apple.com",
    };
  }
  switch (env.browser) {
    case "firefox":
      return {
        name: "Mozilla's push service",
        hosts: "push.services.mozilla.com (port 443)",
      };
    case "edge":
      // What a device connects to; notify.windows.com is for those who send.
      if (env.system === "android")
        return { name: "its push service", hosts: null };
      return {
        name: "Microsoft's push service",
        hosts: "addresses ending in wns.windows.com (port 443)",
      };
    case "samsung":
    case "other":
      return { name: "its push service", hosts: null };
    default:
      return {
        name: "Google's push service",
        hosts:
          "mtalk.google.com (ports 5228 to 5230, or 443) and android.clients.google.com",
      };
  }
}

/** What the browser, Connect or the server threw. */
export type PushFailure = {
  name: string;
  message: string;
  /** What is behind it: Connect has one sentence for a worker that won't start. */
  cause?: { name: string; message: string };
  /** The device had no connection then. */
  offline?: boolean;
};

export type PushAdvice = {
  kind:
    | "brave-off"
    | "gesture"
    | "network"
    | "no-worker"
    | "permission"
    | "server"
    | "service"
    | "storage"
    | "unknown"
    | "unsupported"
    | "worker";
  title: string;
  text: string;
  steps: string[];
  /** An address to type or paste: a page may not link to a browser's own pages. */
  address: string | null;
  /** Said smaller, below the steps. */
  note: string | null;
  /** Whether trying again can work, once the steps are done. */
  retry: boolean;
};

const advice = (
  kind: PushAdvice["kind"],
  title: string,
  text: string,
  more: Partial<Pick<PushAdvice, "steps" | "address" | "note" | "retry">> = {},
): PushAdvice => ({
  kind,
  title,
  text,
  steps: [],
  address: null,
  note: null,
  retry: true,
  ...more,
});

const PRIVATE =
  "In a private or incognito window browsers never allow notifications: open Power Chat in a normal window.";

/** Where this browser, on this system, keeps what a site may do. */
function blockedSteps(env: PushEnv): string[] {
  const reload = "Reload the page.";
  if (env.system === "ios") {
    return [
      "Open Settings on your iPhone or iPad, then Notifications.",
      "Choose this app in the list and turn on Allow Notifications.",
    ];
  }
  if (env.installed && env.system === "android") {
    return [
      "Press and hold this app's icon, then choose App info.",
      "Open Notifications and allow them.",
      "Close this app and open it again.",
    ];
  }
  if (env.installed && env.browser === "safari") {
    return [
      "Open System Settings on your Mac, then Notifications.",
      "Choose this app in the list and turn on Allow notifications.",
    ];
  }
  if (env.installed) {
    return [
      `Open this page in a normal ${nameWithin(env)} window: this one has no address bar.`,
      ...blockedSteps({ ...env, installed: false }).slice(0, -1),
      "Close this app and open it again.",
    ];
  }
  switch (env.browser) {
    case "safari":
      return [
        "Open Safari's Settings, then Websites, then Notifications.",
        "Set this site to Allow.",
        reload,
      ];
    case "firefox":
      return env.system === "android"
        ? [
            "Tap the icon left of the address.",
            "Allow notifications there.",
            reload,
          ]
        : [
            "Click the icon left of the address.",
            "Next to Send notifications, remove “Blocked”.",
            reload,
          ];
    case "samsung":
      return [
        "Open the browser's menu, then Settings, then Notifications.",
        "Turn on this site.",
        reload,
      ];
    case "chrome":
      if (env.system !== "android") break;
      return [
        "Tap the browser's menu (⋮), then Site controls, then Permissions.",
        "Tap Notifications and allow them.",
        reload,
      ];
    case "edge":
      if (env.system === "android") break;
      return [
        "Click the icon left of the address.",
        "Under Permissions for this site, set Notifications to Allow.",
        reload,
      ];
  }
  return [
    env.system === "android"
      ? "Tap the icon left of the address, then Permissions."
      : "Click the icon left of the address.",
    "Set Notifications to Allow.",
    reload,
  ];
}

/** Android can block a browser's notifications for all sites at once. */
const blockedNote = (env: PushEnv): string =>
  env.system === "android" && !env.installed
    ? `Android itself can block them too: open its Settings, then Apps, ${nameWithin(env)}, Notifications. ${PRIVATE}`
    : PRIVATE;

const isBlocked = (env: PushEnv): PushAdvice =>
  advice(
    "permission",
    "Notifications are blocked for this site",
    `${browserName(env)} doesn't ask again once they are blocked. Allow them, then switch this on again.`,
    { steps: blockedSteps(env), note: blockedNote(env) },
  );

/** What to say before anybody tries: this browser can't, or not any more. */
export function explainSupport(
  support: "denied" | "unsupported",
  env: PushEnv,
): PushAdvice {
  // Reloading comes first, so there is nothing to try again yet.
  if (support === "denied") return { ...isBlocked(env), retry: false };
  return advice(
    "unsupported",
    `${browserName(env)} can't show notifications here`,
    "It offers this page no push notifications. Nothing is wrong with Power Chat or your account.",
    {
      steps: [
        "If this is a private window, open Power Chat in a normal one.",
        ...(env.browser === "firefox" && !isPhone(env)
          ? [
              "If Firefox's advanced settings were changed, by you or by a privacy tool: open about:config and set dom.push.enabled to true.",
            ]
          : [`Update ${nameWithin(env)}, if it is an old version.`]),
        ...orUse(env),
      ],
      retry: false,
    },
  );
}

/** When a push arrives: on a computer a browser has to run, except Safari. */
export function arrivesWhen(env: PushEnv): string {
  const always = isPhone(env) || env.browser === "safari";
  return `They arrive when you aren't using Power Chat, also with Connect closed${
    always ? "" : `, as long as ${nameWithin(env)} is running`
  }.`;
}

/** The words behind an explanation, for whoever looks into it, and whose they are. */
export function wordsBehind(
  { message, cause, offline }: PushFailure,
  kind: PushAdvice["kind"],
): string | null {
  // Offline, Connect blames its worker; an unknown error is quoted already.
  if (offline || kind === "unknown") return null;
  if (kind === "server") return `Power Chat said: ${message}`;
  if (cause) return `The browser said: ${cause.message}`;
  return `${kind === "no-worker" ? "Connect" : "The browser"} said: ${message}`;
}

const has = ({ message, cause }: PushFailure, pattern: RegExp): boolean =>
  pattern.test(message) || pattern.test(cause?.message ?? "");

/** What can be behind a refusal, in this browser on this system. */
function refusedSteps(env: PushEnv, service: Service): string[] {
  const wait =
    "Wait a minute and try again: a browser that was just installed or reset needs a moment.";
  if (env.browser === "opera" && !isPhone(env)) {
    // forums.opera.com: broken from 118 on, works again in 129.
    return [
      "Update Opera, in its menu under Update & Recovery: versions 118 to 128 have a fault that stops this.",
      wait,
    ];
  }
  if (service.name === APPLE) {
    return [
      wait,
      `If you use a firewall, a VPN or a DNS filter, let it allow ${service.hosts}.`,
    ];
  }
  if (isPhone(env)) {
    return [
      wait,
      "If it keeps failing, something on this phone stops the push service: a VPN, an ad blocker, or the rules of a work profile.",
    ];
  }
  return [
    wait,
    "If it keeps failing, the browser's push service is switched off or blocked. A work computer's administrator can do that, and browsers built without their maker's services can't receive push at all.",
  ];
}

/**
 * What to tell the person. The texts it looks for are the ones Chromium,
 * Firefox, Safari, Connect and Power Chat's server use; `permission` is
 * `Notification.permission` after the failure.
 */
export function explainPushFailure(
  failure: PushFailure,
  env: PushEnv,
  permission: NotificationPermission | null,
): PushAdvice {
  const browser = browserName(env);
  const service = serviceOf(env);
  const desktop = !isPhone(env);

  if (has(failure, /user gesture/i)) {
    return advice(
      "gesture",
      `${browser} only asks right after a click`,
      "Switch notifications on again: a page may ask for them only as the answer to a click or a tap.",
    );
  }
  if (
    failure.name === "SecurityError" ||
    has(
      failure,
      /storage (?:error|corrupt)|internal database error|permission to use service worker|operation is insecure/i,
    )
  ) {
    return advice(
      "storage",
      `${browser} doesn't let this site keep data`,
      "Notifications need a small helper that runs in the background, and a browser only allows one where the site may store data.",
      {
        steps: [
          "If cookies or site data are blocked for this site, allow them in the browser's site settings.",
          "Reload the page and try again.",
        ],
        note: "A private window keeps nothing: use a normal one.",
      },
    );
  }
  if (
    has(
      failure,
      /permission (?:denied|to show notifications wasn't given)|denied (?:push )?permission/i,
    )
  ) {
    if (permission === "denied") {
      return isBlocked(env);
    }
    return advice(
      "permission",
      "The browser's question wasn't answered",
      `Notifications need your permission. Switch this on again and choose Allow when ${nameWithin(env)} asks.`,
      {
        note:
          desktop && env.browser !== "firefox" && env.browser !== "safari"
            ? `No question appeared? Look for a bell in the address bar and click it. ${PRIVATE}`
            : PRIVATE,
      },
    );
  }
  if (
    env.browser === "brave" &&
    desktop &&
    has(failure, /push service (?:error|not available)/i)
  ) {
    return advice(
      "brave-off",
      "Brave keeps push notifications switched off",
      "Brave only receives them once you allow its push service. Nothing is wrong with Power Chat or your account.",
      {
        steps: [
          env.installed
            ? "Open a normal Brave window and go to brave://settings/privacy"
            : "Open a new tab and go to brave://settings/privacy",
          "Turn on “Use Google services for push messaging”.",
          "Click Relaunch, which appears next to it: Brave has to restart before this counts.",
          "Come back to Power Chat, click the bell at the top and switch them on again.",
        ],
        address: "brave://settings/privacy",
      },
    );
  }
  if (failure.offline) {
    return advice(
      "network",
      "This device is offline",
      "Switching notifications on takes a connection. Nothing is wrong with Power Chat or your account.",
      { steps: ["Check that you are online, then try again."] },
    );
  }
  if (
    has(
      failure,
      /unknown error occurred when fetching the script|failed to fetch/i,
    )
  ) {
    return advice(
      "network",
      "Connect couldn't be reached",
      "Switching notifications on loads a small helper from this address, and that didn't arrive.",
      { steps: ["Check that you are online, then try again in a moment."] },
    );
  }
  if (
    failure.name === "NetworkError" ||
    has(failure, /could not connect to push server|push service unreachable/i)
  ) {
    return advice(
      "network",
      `${browser} can't reach its push service`,
      `Notifications come through ${service.name}, and this device can't connect to it right now.`,
      {
        steps: [
          "Check that you are online.",
          service.hosts
            ? `If you use a firewall, a VPN, a DNS filter or an ad blocker, let it allow ${service.hosts}.`
            : "If you use a firewall, a VPN, a DNS filter or an ad blocker, switch it off for a moment.",
        ],
      },
    );
  }
  if (has(failure, /runs without its push worker/i)) {
    return advice(
      "no-worker",
      "This Connect can't send notifications",
      "It runs without offline support, which notifications need: that is how a development server runs. Nothing is wrong on your device. Whoever runs this Connect can switch it on.",
      { retry: false },
    );
  }
  if (has(failure, /push worker didn't (?:install|start)/i)) {
    return advice(
      "worker",
      "Connect's helper for notifications didn't start",
      "Reload the page and switch notifications on again. If it keeps happening, the browser doesn't let this site run in the background.",
    );
  }
  if (has(failure, /isn't a browser's push subscription/i)) {
    return advice(
      "server",
      "Power Chat doesn't know this browser's push service",
      "Your browser did its part, but this Power Chat only sends through the push services of Chrome, Edge, Firefox and Safari. Use one of those for notifications, and tell whoever runs this Power Chat which browser you tried.",
      { retry: false },
    );
  }
  if (has(failure, /error retrieving push subscription/i)) {
    return advice(
      "service",
      `${browser} couldn't use its push service`,
      `${browser} signs up for notifications with Mozilla's push service, and that didn't work.`,
      {
        steps: [
          `Check that you are online, and that ${nameWithin(env)} isn't set to work offline.`,
          "If you use a firewall, a VPN or a DNS filter, let it allow push.services.mozilla.com (port 443).",
          ...(desktop
            ? [
                "If its advanced settings were changed, by you or by a privacy tool: open about:config and set dom.push.connection.enabled to true.",
              ]
            : []),
        ],
      },
    );
  }
  if (
    has(
      failure,
      /push service (?:error|not available)|internal service error|registration limit|maximum push subscription/i,
    )
  ) {
    return advice(
      "service",
      `${browser} couldn't sign up with its push service`,
      `A browser signs up for each site's notifications with ${service.name}, and that was refused. Nothing is wrong with Power Chat or your account.`,
      {
        steps: [...refusedSteps(env, service), ...orUse(env)],
      },
    );
  }
  return advice(
    "unknown",
    "Notifications couldn't be switched on",
    failure.message || "The browser didn't say why.",
    {
      steps: [
        "Try again.",
        "Reload the page, then switch them on again.",
        "If it keeps failing, check that the browser may show notifications for this site, and that no firewall, VPN or ad blocker stands between the browser and its push service.",
      ],
    },
  );
}

/** After so long, say that it is still being worked on. */
const WAITING_AFTER_S = 5;
/** Signing up took up to 35 s in tests; a blocked push service never answers. */
const STUCK_AFTER_S = 60;

/** What to say while the browser hasn't answered, which can take forever. */
export function waitingHint(seconds: number, env: PushEnv): string | null {
  if (seconds < WAITING_AFTER_S) return null;
  const it = nameWithin(env);
  const service = serviceOf(env);
  if (seconds < STUCK_AFTER_S) {
    return `Waiting for ${it}. If it asks whether this site may show notifications, choose Allow. Signing up with ${service.name} can take a minute the first time.`;
  }
  return `Still no answer. If no question is waiting for you, ${it} can't reach ${service.name}: a firewall, a VPN, a DNS filter or an ad blocker may be blocking ${service.hosts ?? "it"}. You can leave this open, or close it and try again later.`;
}

export type PushAttempt = {
  /** The browser is being asked right now. */
  pending: boolean;
  /** When it was asked. */
  since: number;
  /** How the last try ended, if badly. */
  failure: PushFailure | null;
};

function failureOf(error: unknown): PushFailure {
  const offline = typeof navigator !== "undefined" &&
    navigator.onLine === false && { offline: true };
  if (!(error instanceof Error)) {
    return { name: "Error", message: String(error), ...offline };
  }
  const { name, message, cause } = error;
  return {
    name,
    message,
    ...offline,
    ...(cause instanceof Error && {
      cause: { name: cause.name, message: cause.message },
    }),
  };
}

/** Remembers how the browser's part of switching on went. */
export function createPushAttempts(now: () => number = Date.now) {
  let state: PushAttempt = { pending: false, since: 0, failure: null };
  const listeners = new Set<() => void>();
  const set = (next: PushAttempt) => {
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    get: (): PushAttempt => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Wraps the browser's part, so that its failure is known as one. */
    watch<A extends unknown[], T>(
      step: (...args: A) => Promise<T>,
    ): (...args: A) => Promise<T> {
      return async (...args) => {
        set({ pending: true, since: now(), failure: null });
        try {
          const result = await step(...args);
          set({ pending: false, since: 0, failure: null });
          return result;
        } catch (error) {
          set({ pending: false, since: 0, failure: failureOf(error) });
          throw error;
        }
      };
    },
  };
}
export const pushAttempts = createPushAttempts();

/**
 * The failure behind an error the settings are about to show, if it came from
 * switching on: the browser's own, or the server's answer to what the browser
 * handed out.
 */
export function pushFailureBehind(
  error: string | null,
  attempt: PushAttempt,
): PushFailure | null {
  if (error === null) return null;
  if (attempt.failure?.message === error) return attempt.failure;
  if (/isn't a browser's push subscription/i.test(error)) {
    return { name: "Error", message: error };
  }
  return null;
}
