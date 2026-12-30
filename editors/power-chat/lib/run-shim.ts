/**
 * What a page finds at its start when it runs in the chat (run-page.ts). It is
 * sent to the page as text, so it uses nothing from outside of it.
 *
 * None of this keeps the page in: that is up to its frame. It only gives an
 * honest page what the frame takes away: a storage and cookies that last as
 * long as it runs, a history of its own, and links that work.
 */
export function standIns(): void {
  document.currentScript?.remove();
  const say = window.parent;

  // Without this, whoever only looks at one of them dies of a SecurityError.
  const makeStorage = (): Storage => {
    const kept = new Map<string, string>();
    const calls: Record<string, unknown> = {
      getItem: (name: unknown) => kept.get(String(name)) ?? null,
      setItem: (name: unknown, value: unknown) =>
        void kept.set(String(name), String(value)),
      removeItem: (name: unknown) => void kept.delete(String(name)),
      clear: () => kept.clear(),
      key: (at: number) => [...kept.keys()][at] ?? null,
    };
    return new Proxy(Object.create(Storage.prototype) as Storage, {
      get: (_, name) =>
        name === "length"
          ? kept.size
          : typeof name === "symbol"
            ? undefined
            : (calls[name] ?? kept.get(name)),
      set: (_, name, value) => {
        kept.set(String(name), String(value));
        return true;
      },
      has: (_, name) => String(name) in calls || kept.has(String(name)),
      deleteProperty: (_, name) => {
        kept.delete(String(name));
        return true;
      },
      ownKeys: () => [...kept.keys()],
      getOwnPropertyDescriptor: (_, name) =>
        kept.has(String(name))
          ? {
              value: kept.get(String(name)),
              ...{ writable: true, enumerable: true, configurable: true },
            }
          : undefined,
    });
  };
  for (const name of ["localStorage", "sessionStorage"])
    Object.defineProperty(window, name, {
      value: makeStorage(),
      configurable: true,
    });
  const cookies = new Map<string, string>();
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () =>
      [...cookies]
        .map(([name, value]) => (name ? `${name}=${value}` : value))
        .join("; "),
    set: (line: unknown) => {
      const [pair, ...rest] = String(line).split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, Math.max(at, 0)).trim();
      const about = rest.join(";");
      const until = /expires\s*=([^;]*)/i.exec(about);
      const over = until && Date.parse(until[1]) <= Date.now();
      if (/max-age\s*=\s*(?:0|-)/i.test(about) || over) cookies.delete(name);
      else cookies.set(name, pair.slice(at + 1).trim());
    },
  });
  // Nothing can be registered here, and in Chrome it fails at a look.
  delete (Navigator.prototype as { serviceWorker?: unknown }).serviceWorker;

  /**
   * The browser has one history for the chat and this page. A step of the
   * page would stand between "back" and the chat, and a step back of the page
   * could close it. So the page's steps are kept in here.
   */
  const HERE = "about:srcdoc";
  const own = Object.getOwnPropertyDescriptor(History.prototype, "length");
  const native = {
    go: history.go.bind(history),
    replace: history.replaceState.bind(history),
    length: () => own?.get?.call(history) as number,
  };
  const steps: Array<{ state: unknown; hash: string }> = [
    { state: null, hash: location.hash },
  ];
  let at = 0;
  const step = (state: unknown, hash: string) => {
    steps.length = ++at;
    steps.push({ state, hash });
  };
  /** Of an address in this page; the rest of it can't be changed in here. */
  const hashIn = (url: string | URL | null | undefined) =>
    url === null || url === undefined
      ? location.hash
      : (/#.+$/s.exec(String(url))?.[0] ?? "");
  const go = (by = 0) => {
    if (!by) return location.reload();
    if (!steps[at + by]) return;
    setTimeout(() => {
      if (!steps[at + by]) return;
      const oldURL = location.href;
      at += by;
      const { state, hash } = steps[at];
      native.replace(null, "", HERE + hash);
      window.dispatchEvent(new PopStateEvent("popstate", { state }));
      if (location.href !== oldURL)
        window.dispatchEvent(
          new HashChangeEvent("hashchange", { oldURL, newURL: location.href }),
        );
    });
  };
  const copy = (state: unknown) => (state ? structuredClone(state) : state);
  Object.defineProperties(History.prototype, {
    length: { get: () => steps.length },
    state: { get: () => steps[at].state },
    // As a browser reads it: "-1" is a number too.
    go: { value: (by?: unknown) => go(Math.trunc(Number(by)) || 0) },
    back: { value: () => go(-1) },
    forward: { value: () => go(1) },
    pushState: {
      value: (state: unknown, _: unknown, url?: string | URL | null) => {
        step(copy(state), hashIn(url));
        native.replace(null, "", HERE + steps[at].hash);
      },
    },
    replaceState: {
      value: (state: unknown, _: unknown, url?: string | URL | null) => {
        steps[at] = { state: copy(state), hash: hashIn(url) };
        native.replace(null, "", HERE + steps[at].hash);
      },
    },
  });

  // `location.hash = …` can't be caught, only taken back: a step back, and
  // the same place again without a new entry. The page hears of none of that.
  const before = native.length();
  let tookBack = false;
  let takingBack: { to: string } | null = null;
  const onMove = (e: Event) => {
    if (!e.isTrusted) return;
    const { hash } = location;
    if (takingBack) {
      e.stopImmediatePropagation();
      if (e.type === "popstate") return;
      if (hash === takingBack.to) takingBack = null;
      else location.replace(HERE + takingBack.to);
      return;
    }
    if (e.type === "popstate" || hash === steps[at].hash) return;
    // Once one was taken back, the next one takes its place, and they are as
    // many as before.
    const isNew = tookBack || native.length() !== before;
    if (!isNew) {
      steps[at] = { state: null, hash };
      return;
    }
    step(null, hash);
    setTimeout(() => {
      if (takingBack || location.hash !== hash) return;
      const mine = (takingBack = { to: hash });
      tookBack = true;
      native.go(-1);
      // Where the browser doesn't do it, the page goes on as it is.
      setTimeout(() => {
        if (takingBack === mine) takingBack = null;
      }, 1000);
    });
  };
  window.addEventListener("popstate", onMove);
  window.addEventListener("hashchange", onMove);

  // Its frame may go nowhere, and may open nothing: a window it opened could
  // send the chat away in Firefox. A place in here is found here; for all
  // other links the chat opens a tab, which knows nothing of the page.
  const open = (to: string) => {
    let link = "";
    try {
      link = new URL(to, document.baseURI).href;
    } catch {
      // A path to another file, which isn't here.
    }
    if (/^(?:https?|mailto):/.test(link))
      say.postMessage({ powerChatLink: link }, "*");
  };
  window.open = (url) => {
    open(String(url ?? ""));
    return null;
  };
  const onClick = (e: MouseEvent) => {
    const [first] = e.composedPath();
    if (e.defaultPrevented || e.button > 1 || !(first instanceof Element))
      return;
    const link = first.closest("a, area");
    const to = (
      link?.getAttribute("href") ?? link?.getAttribute("xlink:href")
    )?.trim();
    if (to === undefined || /^javascript:/i.test(to)) return;
    e.preventDefault();
    if (!to.startsWith("#")) return open(to);
    const { hash } = new URL(HERE + to);
    if (hash !== location.hash) step(null, hash);
    location.replace(HERE + to);
  };
  window.addEventListener("click", onClick);
  window.addEventListener("auxclick", onClick);

  // Whether the page is still here, or the browser's word that it left.
  window.addEventListener("message", (e) => {
    if (e.source !== say || e.data !== "power-chat: there?") return;
    e.stopImmediatePropagation();
    say.postMessage("power-chat: here", "*");
  });
}
