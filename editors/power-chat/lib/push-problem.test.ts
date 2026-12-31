import { createPushAttempts } from "./push-attempts.js";
import { describe, expect, it, vi } from "vitest";
import {
  arrivesWhen,
  explainPushFailure,
  explainSupport,
  type PushEnv,
  pushEnvOf,
  pushFailureBehind,
  waitingHint,
  wordsBehind,
} from "./push-problem.js";

/** User agents as real browsers send them; the Linux ones were seen in tests. */
const UA = {
  chromeLinux:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
  chromeWindows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
  chromeMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  chromeIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  edgeWindows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0",
  edgeLinux:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0",
  firefoxLinux:
    "Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0",
  firefoxMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0",
  safariMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  safariIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  samsung:
    "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36",
  opera:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0",
};
const CHROME_BRANDS = ["Google Chrome", "Chromium", "Not?A_Brand"];

describe("which browser on which system", () => {
  it.each<[string, string, Parameters<typeof pushEnvOf>[1], PushEnv]>([
    // Brave says Chrome; only `navigator.brave` or its brands tell.
    [
      "Brave on Linux",
      UA.chromeLinux,
      { brave: true },
      { browser: "brave", system: "linux" },
    ],
    [
      "Brave by its brands",
      UA.chromeMac,
      { brands: ["Brave", "Chromium", "Not?A_Brand"] },
      { browser: "brave", system: "mac" },
    ],
    [
      "Chrome on Windows",
      UA.chromeWindows,
      { brands: CHROME_BRANDS },
      { browser: "chrome", system: "windows" },
    ],
    [
      "Chromium on Linux",
      UA.chromeLinux,
      { brands: ["Chromium", "Not?A_Brand"] },
      { browser: "chromium", system: "linux" },
    ],
    [
      "Chrome without brands",
      UA.chromeMac,
      {},
      { browser: "chrome", system: "mac" },
    ],
    [
      "Chrome on Android",
      UA.chromeAndroid,
      { brands: CHROME_BRANDS },
      { browser: "chrome", system: "android" },
    ],
    [
      "Chrome on an iPhone",
      UA.chromeIphone,
      {},
      { browser: "chrome", system: "ios" },
    ],
    [
      "Edge on Windows",
      UA.edgeWindows,
      { brands: ["Microsoft Edge", "Chromium", "Not?A_Brand"] },
      { browser: "edge", system: "windows" },
    ],
    ["Edge on Linux", UA.edgeLinux, {}, { browser: "edge", system: "linux" }],
    [
      "Firefox on Linux",
      UA.firefoxLinux,
      {},
      { browser: "firefox", system: "linux" },
    ],
    [
      "Firefox on a Mac",
      UA.firefoxMac,
      { touchPoints: 0 },
      { browser: "firefox", system: "mac" },
    ],
    [
      "Safari on a Mac",
      UA.safariMac,
      { touchPoints: 0 },
      { browser: "safari", system: "mac" },
    ],
    // An iPad calls itself a Mac; a Mac has no touch screen.
    [
      "Safari on an iPad",
      UA.safariMac,
      { touchPoints: 5 },
      { browser: "safari", system: "ios" },
    ],
    [
      "Safari on an iPhone",
      UA.safariIphone,
      { touchPoints: 5 },
      { browser: "safari", system: "ios" },
    ],
    [
      "Samsung Internet",
      UA.samsung,
      {},
      { browser: "samsung", system: "android" },
    ],
    ["Opera", UA.opera, {}, { browser: "opera", system: "windows" }],
    // Vivaldi says "Chromium" and no more, unless its owner lets it.
    [
      "Vivaldi that gives its name",
      UA.chromeLinux,
      { brands: ["Chromium", "Vivaldi"] },
      { browser: "vivaldi", system: "linux" },
    ],
    [
      "Edge as an installed app",
      UA.edgeWindows,
      { installed: true },
      { browser: "edge", system: "windows", installed: true },
    ],
    // It has another menu than the browsers it says it is.
    [
      "DuckDuckGo on a Mac",
      `${UA.safariMac} Ddg/18.2`,
      { touchPoints: 0 },
      { browser: "other", system: "mac" },
    ],
    ["something else", "curl/8.0", {}, { browser: "other", system: "other" }],
  ])("%s", (_name, userAgent, hints, env) => {
    expect(pushEnvOf(userAgent, hints)).toEqual(env);
  });
});

const BRAVE: PushEnv = { browser: "brave", system: "linux" };
const CHROME: PushEnv = { browser: "chrome", system: "windows" };
const FIREFOX: PushEnv = { browser: "firefox", system: "linux" };
const SAFARI: PushEnv = { browser: "safari", system: "mac" };
const abort = (message: string) => ({ name: "AbortError", message });

describe("what a failed switching on means", () => {
  it("names Brave's setting, where it is, and that Brave must restart", () => {
    // What a new Brave 1.101 answers, on Linux as on a Mac or Windows.
    const advice = explainPushFailure(
      abort("Registration failed - push service error"),
      BRAVE,
      "granted",
    );
    expect(advice.kind).toBe("brave-off");
    expect(advice.address).toBe("brave://settings/privacy");
    expect(advice.steps.join(" ")).toContain(
      "“Use Google services for push messaging”",
    );
    expect(advice.steps.join(" ")).toContain("Relaunch");
    expect(advice.retry).toBe(true);
    for (const system of ["mac", "windows"] as const) {
      expect(
        explainPushFailure(
          abort("Registration failed - push service error"),
          { browser: "brave", system },
          "granted",
        ).kind,
      ).toBe("brave-off");
    }
  });

  it("doesn't send people on a phone to a setting that isn't there", () => {
    const advice = explainPushFailure(
      abort("Registration failed - push service error"),
      { browser: "brave", system: "android" },
      "granted",
    );
    expect(advice.kind).toBe("service");
    expect(advice.address).toBeNull();
  });

  it("tells the same error in another browser apart", () => {
    const advice = explainPushFailure(
      abort("Registration failed - push service error"),
      CHROME,
      "granted",
    );
    expect(advice.kind).toBe("service");
    expect(advice.title).toBe("Chrome couldn't sign up with its push service");
    expect(advice.text).toContain("Google's push service");
    expect(
      explainPushFailure(
        abort("Registration failed - push service not available"),
        { browser: "edge", system: "windows" },
        "granted",
      ).text,
    ).toContain("Microsoft's push service");
  });

  it.each([
    [
      "Chromium",
      "Registration failed - could not connect to push server",
      CHROME,
      "mtalk.google.com",
    ],
    [
      "Firefox",
      "Push service unreachable.",
      FIREFOX,
      "push.services.mozilla.com",
    ],
    ["Safari", "Push service unreachable.", SAFARI, "push.apple.com"],
  ])(
    "says what a network must let through for %s",
    (_name, message, env, host) => {
      const advice = explainPushFailure(
        { name: "NetworkError", message },
        env,
        "granted",
      );
      expect(advice.kind).toBe("network");
      expect(advice.steps.join(" ")).toContain(host);
    },
  );

  it("knows Firefox's one sentence for a push service it can't use", () => {
    // Seen with dom.push.connection.enabled off, and with its server out of reach.
    const advice = explainPushFailure(
      abort("Error retrieving push subscription."),
      FIREFOX,
      "granted",
    );
    expect(advice.kind).toBe("service");
    expect(advice.steps.join(" ")).toContain("dom.push.connection.enabled");
    expect(advice.steps.join(" ")).toContain("push.services.mozilla.com");
  });

  it.each([
    // Connect asks first, and says this when the answer isn't yes.
    [
      "Connect",
      "Error",
      "Permission to show notifications wasn't given.",
      CHROME,
    ],
    [
      "Chromium",
      "NotAllowedError",
      "Registration failed - permission denied",
      CHROME,
    ],
    // A private window: denied without a question, and an AbortError.
    [
      "a private window",
      "AbortError",
      "Registration failed - permission denied",
      BRAVE,
    ],
    [
      "Firefox",
      "NotAllowedError",
      "User denied permission to use the Push API.",
      FIREFOX,
    ],
    ["Safari", "NotAllowedError", "User denied push permission", SAFARI],
  ])(
    "says how to unblock a blocked site, for %s",
    (_name, name, message, env) => {
      const advice = explainPushFailure({ name, message }, env, "denied");
      expect(advice.kind).toBe("permission");
      expect(advice.title).toBe("Notifications are blocked for this site");
      expect(advice.steps.length).toBeGreaterThan(1);
      expect(advice.note).toContain("private or incognito window");
    },
  );

  it("gives each browser its own way to unblock", () => {
    const blocked = (env: PushEnv) =>
      explainPushFailure(
        {
          name: "Error",
          message: "Permission to show notifications wasn't given.",
        },
        env,
        "denied",
      ).steps.join(" ");
    expect(blocked(CHROME)).toContain("Set Notifications to Allow");
    expect(blocked(FIREFOX)).toContain("Send notifications");
    expect(blocked(SAFARI)).toContain("Websites, then Notifications");
    expect(blocked({ browser: "safari", system: "ios" })).toContain(
      "Allow Notifications",
    );
    expect(blocked({ browser: "chrome", system: "android" })).toContain("Tap");
  });

  it("asks to answer the question when it was only closed", () => {
    const advice = explainPushFailure(
      {
        name: "Error",
        message: "Permission to show notifications wasn't given.",
      },
      CHROME,
      "default",
    );
    expect(advice.kind).toBe("permission");
    expect(advice.title).toBe("The browser's question wasn't answered");
    expect(advice.steps).toEqual([]);
    expect(advice.note).toContain("bell");
  });

  it("takes a refused service worker for what it is, not for a permission", () => {
    // Chromium, with cookies blocked for the site.
    const advice = explainPushFailure(
      {
        name: "SecurityError",
        message:
          "Failed to register a ServiceWorker for scope ('https://x/push/ab/') with script ('https://x/push-worker.js'): The user denied permission to use Service Worker.",
      },
      CHROME,
      "granted",
    );
    expect(advice.kind).toBe("storage");
    expect(
      explainPushFailure(
        abort("Registration failed - storage error"),
        CHROME,
        "granted",
      ).kind,
    ).toBe("storage");
  });

  it("says where nothing on the device is wrong", () => {
    const dev = explainPushFailure(
      {
        name: "Error",
        message:
          "This Connect can't show push notifications: it runs without its push worker.",
      },
      CHROME,
      "granted",
    );
    expect(dev.kind).toBe("no-worker");
    expect(dev.retry).toBe(false);
    const server = explainPushFailure(
      { name: "Error", message: "This isn't a browser's push subscription." },
      CHROME,
      "granted",
    );
    expect(server.kind).toBe("server");
    expect(server.retry).toBe(false);
  });

  it("knows Safari's own sentences", () => {
    expect(
      explainPushFailure(
        {
          name: "NotAllowedError",
          message:
            "Push notification prompting can only be done from a user gesture.",
        },
        SAFARI,
        "default",
      ).kind,
    ).toBe("gesture");
    const service = explainPushFailure(
      abort("Failed due to internal service error"),
      SAFARI,
      "granted",
    );
    expect(service.kind).toBe("service");
    expect(service.text).toContain("Apple's push service");
  });

  it("gives a general hint for an error it doesn't know", () => {
    const advice = explainPushFailure(
      { name: "TypeError", message: "Something nobody has seen yet" },
      CHROME,
      "granted",
    );
    expect(advice.kind).toBe("unknown");
    expect(advice.text).toBe("The browser gave a reason that we don't know.");
    expect(advice.steps[0]).toBe("Try again.");
    expect(advice.retry).toBe(true);
  });
});

describe("while the browser doesn't answer", () => {
  it("says nothing at first, then that it waits, then what may block it", () => {
    expect(waitingHint(2, BRAVE)).toBeNull();
    expect(waitingHint(10, BRAVE)).toContain("Waiting for Brave");
    expect(waitingHint(10, BRAVE)).toContain("choose Allow");
    expect(waitingHint(90, CHROME)).toContain("mtalk.google.com");
    expect(waitingHint(90, FIREFOX)).toContain("push.services.mozilla.com");
    expect(waitingHint(90, { browser: "other", system: "other" })).toContain(
      "your browser can't reach its push service",
    );
  });
});

describe("how the browser's part went", () => {
  it("is pending while the browser is asked, and keeps how it failed", async () => {
    let time = 1000;
    const attempts = createPushAttempts(() => time);
    let fail: (error: Error) => void = () => {};
    const seen: boolean[] = [];
    attempts.subscribe(() => seen.push(attempts.get().pending));
    const step = attempts.watch(
      (_key: string) => new Promise<string>((_ok, no) => (fail = no)),
    );
    const done = step("key");
    expect(attempts.get()).toEqual({
      pending: true,
      since: 1000,
      failure: null,
    });
    const error = new DOMException(
      "Registration failed - push service error",
      "AbortError",
    );
    fail(error);
    await expect(done).rejects.toBe(error);
    expect(attempts.get()).toEqual({
      pending: false,
      since: 0,
      failure: {
        name: "AbortError",
        message: "Registration failed - push service error",
      },
    });
    expect(seen).toEqual([true, false]);

    // The next one that works leaves nothing behind.
    time = 2000;
    await attempts.watch(() => Promise.resolve("subscription"))();
    expect(attempts.get().failure).toBeNull();
  });

  it("takes an error for the explanation only when it came from switching on", () => {
    const failure = {
      name: "AbortError",
      message: "Registration failed - push service error",
    };
    const attempt = { pending: false, since: 0, failure };
    expect(pushFailureBehind(failure.message, attempt)).toBe(failure);
    // The server's answer to what the browser handed out.
    expect(
      pushFailureBehind("This isn't a browser's push subscription.", attempt)
        ?.message,
    ).toBe("This isn't a browser's push subscription.");
    // Muting failed, say: that stays where errors always were.
    expect(pushFailureBehind("Network request failed", attempt)).toBeNull();
    expect(pushFailureBehind(null, attempt)).toBeNull();
    expect(
      pushFailureBehind(failure.message, {
        pending: false,
        since: 0,
        failure: null,
      }),
    ).toBeNull();
  });
});

const TABS: PushEnv[] = [
  ...(
    [
      "brave",
      "chrome",
      "chromium",
      "edge",
      "firefox",
      "opera",
      "vivaldi",
    ] as const
  ).flatMap((browser) =>
    (["linux", "mac", "windows", "android", "ios"] as const).map((system) => ({
      browser,
      system,
    })),
  ),
  { browser: "safari", system: "mac" },
  { browser: "safari", system: "ios" },
  { browser: "samsung", system: "android" },
  { browser: "other", system: "other" },
];
const ALL = TABS.flatMap((env) => [env, { ...env, installed: true }]);
/** Every way switching on can fail, as this browser would say it. */
const FAILURES = (env: PushEnv) =>
  [
    [abort("Registration failed - push service error"), "granted"],
    [abort("Failed due to internal service error"), "granted"],
    ...(env.browser === "firefox"
      ? [[abort("Error retrieving push subscription."), "granted"] as const]
      : []),
    [{ name: "NetworkError", message: "x" }, "granted"],
    [abort("Registration failed - permission denied"), "denied"],
    [abort("Registration failed - permission denied"), "default"],
    [{ name: "SecurityError", message: "x" }, "granted"],
    [abort("Something new"), "granted"],
  ] as const;
const everythingSaid = (env: PushEnv) => [
  ...FAILURES(env).map(([failure, permission]) =>
    explainPushFailure(failure, env, permission),
  ),
  explainSupport("denied", env),
  explainSupport("unsupported", env),
];

describe("what is behind Connect's one sentence for its push worker", () => {
  const SENTENCE =
    "This Connect can't show push notifications: it runs without its push worker.";
  /** As `subscribeToPush` throws it. */
  const said = async (cause: Error | undefined, env = CHROME) => {
    const attempts = createPushAttempts();
    await attempts
      .watch(() => Promise.reject(new Error(SENTENCE, { cause })))()
      .catch(() => undefined);
    const { failure } = attempts.get();
    if (!failure) throw new Error("It didn't fail.");
    return explainPushFailure(failure, env, "granted");
  };
  const named = (name: string, message: string) =>
    Object.assign(new Error(message), { name });
  const REGISTER =
    "Failed to register a ServiceWorker for scope ('https://x/push/ab/') with script ('https://x/push-worker.js'): ";

  it("is a Connect without the worker, where nothing is or something else", async () => {
    for (const cause of [
      undefined,
      named(
        "TypeError",
        `${REGISTER}A bad HTTP response code (404) was received when fetching the script.`,
      ),
      named(
        "SecurityError",
        `${REGISTER}The script has an unsupported MIME type ('text/html').`,
      ),
    ]) {
      expect((await said(cause)).kind).toBe("no-worker");
    }
  });

  it("quotes whoever said it, and not Connect where that would mislead", () => {
    const cause = { name: "SecurityError", message: "The user denied it." };
    const failure = { name: "Error", message: SENTENCE };
    expect(wordsBehind(failure, "no-worker")).toBe(`Connect said: ${SENTENCE}`);
    expect(wordsBehind({ ...failure, cause }, "storage")).toBe(
      "The browser said: The user denied it.",
    );
    expect(wordsBehind({ ...failure, offline: true }, "network")).toBeNull();
    expect(wordsBehind({ name: "Error", message: "Odd" }, "unknown")).toBe(
      "The browser said: Odd",
    );
    expect(wordsBehind({ name: "Error", message: "" }, "unknown")).toBeNull();
  });

  it("credits Connect with all of its own sentences", () => {
    const own = [
      ["permission", "Permission to show notifications wasn't given."],
      ["worker", "The push worker didn't install."],
      ["worker", "The push worker didn't start."],
    ] as const;
    for (const [kind, message] of own) {
      const failure = { name: "Error", message };
      expect(explainPushFailure(failure, CHROME, "default").kind).toBe(kind);
      expect(wordsBehind(failure, kind)).toBe(`Connect said: ${message}`);
    }
    const refused = abort("Registration failed - permission denied");
    expect(wordsBehind(refused, "permission")).toBe(
      "The browser said: Registration failed - permission denied",
    );
  });

  it("is a site that may not keep data", async () => {
    const cause = named(
      "SecurityError",
      `${REGISTER}The user denied permission to use Service Worker.`,
    );
    expect((await said(cause)).kind).toBe("storage");
    const firefox = named("SecurityError", "The operation is insecure.");
    expect((await said(firefox, FIREFOX)).kind).toBe("storage");
  });

  it("is a connection that is gone", async () => {
    const cause = named(
      "TypeError",
      `${REGISTER}An unknown error occurred when fetching the script.`,
    );
    const advice = await said(cause);
    expect(advice.kind).toBe("network");
    expect(advice.retry).toBe(true);
    vi.stubGlobal("navigator", { onLine: false });
    try {
      expect((await said(undefined)).title).toBe("This device is offline");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the browser somebody really uses", () => {
  it("names the addresses a device connects to, not those for senders", () => {
    const hosts = (env: PushEnv) =>
      explainPushFailure(
        { name: "NetworkError", message: "x" },
        env,
        "granted",
      ).steps.join(" ");
    expect(hosts({ browser: "edge", system: "windows" })).toContain(
      "wns.windows.com",
    );
    expect(hosts({ browser: "edge", system: "android" })).not.toContain(
      "windows.com",
    );
  });

  it("leaves a computer's steps out on a phone", () => {
    for (const system of ["android", "ios"] as const) {
      const { steps } = explainPushFailure(
        abort("Registration failed - push service error"),
        { browser: "opera", system },
        "granted",
      );
      expect(steps.join(" ")).not.toMatch(/Update & Recovery|118/);
    }
    expect(
      explainSupport("denied", {
        browser: "chrome",
        system: "android",
      }).steps[0],
    ).toContain("Site controls");
  });

  const NAMES: Partial<Record<PushEnv["browser"], RegExp>> = {
    brave: /Brave/i,
    chrome: /\bChrome\b/i,
    chromium: /Chromium/i,
    edge: /\bEdge\b/i,
    firefox: /Firefox/i,
    opera: /Opera/i,
    safari: /Safari/i,
    samsung: /Samsung/i,
    vivaldi: /Vivaldi/i,
  };
  it.each(ALL)(
    "$browser on $system (app: $installed) is told about no other",
    (env) => {
      for (const advice of everythingSaid(env)) {
        // The one sentence that is about other browsers, and never this one.
        const others = advice.steps.filter((s) =>
          s.includes("another browser"),
        );
        const rest = [
          advice.title,
          advice.text,
          ...advice.steps.filter((s) => !others.includes(s)),
          advice.address ?? "",
          advice.note ?? "",
        ].join(" ");
        const own = NAMES[env.browser];
        if (own) expect(others.join(" ")).not.toMatch(own);
        for (const [browser, name] of Object.entries(NAMES)) {
          if (browser !== env.browser) expect(rest).not.toMatch(name);
        }
      }
    },
  );

  it("sends only Brave on a computer to Brave's setting", () => {
    const sent = ALL.filter((env) =>
      everythingSaid(env).some((advice) => advice.address !== null),
    );
    expect(sent.map((env) => `${env.browser} ${env.system}`)).toEqual(
      ["linux", "mac", "windows"].flatMap((s) => [`brave ${s}`, `brave ${s}`]),
    );
  });

  it("knows Opera's own fault, and how to get rid of it", () => {
    const advice = explainPushFailure(
      abort("Registration failed - push service error"),
      { browser: "opera", system: "windows" },
      "granted",
    );
    expect(advice.steps[0]).toContain("Update Opera");
    expect(advice.steps[0]).toContain("versions 118 to 128");
  });

  it("says where a phone's app, a Mac's app and a tab are unblocked", () => {
    const steps = (env: PushEnv) =>
      explainSupport("denied", env).steps.join(" ");
    expect(
      steps({ browser: "chrome", system: "android", installed: true }),
    ).toContain("App info");
    expect(
      steps({ browser: "safari", system: "mac", installed: true }),
    ).toContain("System Settings");
    // An app window on a computer has no address bar to click in.
    expect(
      steps({ browser: "edge", system: "windows", installed: true }),
    ).toContain("Open this page in a normal Edge window");
    expect(steps({ browser: "samsung", system: "android" })).toContain(
      "then Settings, then Notifications",
    );
    expect(steps({ browser: "firefox", system: "android" })).not.toContain(
      "Click",
    );
  });

  it("offers no second try while the page has to be reloaded first", () => {
    expect(explainSupport("denied", CHROME).retry).toBe(false);
    expect(explainSupport("unsupported", CHROME).retry).toBe(false);
  });

  it("promises notifications only while the browser runs, where that counts", () => {
    expect(arrivesWhen(BRAVE)).toContain("as long as Brave is running");
    expect(arrivesWhen({ browser: "chromium", system: "linux" })).toContain(
      "as long as your browser is running",
    );
    expect(arrivesWhen(SAFARI)).not.toContain("as long as");
    expect(arrivesWhen({ browser: "chrome", system: "android" })).not.toContain(
      "as long as",
    );
  });
});
