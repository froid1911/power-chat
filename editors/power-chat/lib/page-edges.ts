/**
 * How a page in a message meets its edges. The message is its frame, so a page
 * without a background of its own stands right on the chat, as wide as the
 * text above it: what it keeps free around itself, a limit to its width and a
 * card around everything go. One with a background keeps its padding, or its
 * words would stick to the edge, and only grows to the whole width.
 */

/**
 * It runs in the page's frame, so it uses nothing from outside of itself. It
 * asks for the styles as the browser worked them out, wherever they stand.
 */
export function fitEdges(): void {
  document.currentScript?.remove();
  /** None, or the chat's own: --background and --card of page-theme.ts. */
  const NONE = ["rgba(0, 0, 0, 0)", "rgb(40, 34, 58)", "rgb(33, 28, 46)"];
  /** What people put around things, unlike a table or a paragraph. */
  const BOXES =
    /^(?:div|main|section|article|header|footer|figure|form|center)$/;
  /** Closer than this to the edge, words stick to it. */
  const CLOSE = 12;

  type Styles = Record<string, string>;
  const set = (el: HTMLElement, styles: Styles) => {
    for (const [name, value] of Object.entries(styles))
      el.style.setProperty(name, value, "important");
  };
  const hasGround = ({
    backgroundColor,
    backgroundImage,
  }: CSSStyleDeclaration) =>
    backgroundImage !== "none" || !NONE.includes(backgroundColor);
  const linesOf = (style: CSSStyleDeclaration) =>
    [
      style.borderLeftWidth,
      style.borderRightWidth,
      style.borderTopWidth,
      style.borderBottomWidth,
    ].map((width) => parseFloat(width) > 0);
  /** Light words are made for a dark chat, dark ones for white paper. */
  const isLight = (colour: string) => {
    // "rgb(1, 2, 3)", "oklch(0.9 0.02 300)" or "color(srgb 0.9 0.9 0.9)".
    const [kind, ...said] = colour.split(/[\s(),/]+/);
    const [r, g, b] = (kind === "color" ? said.slice(1) : said).map(
      (part) => Number(part) || 0,
    );
    // These begin with how light they are. All go by the same middle grey.
    if (kind.startsWith("ok")) return r > 0.64;
    if (kind.startsWith("l")) return r > 58;
    const grey = r * 0.299 + g * 0.587 + b * 0.114;
    return grey > (kind === "color" ? 140 / 255 : 140);
  };
  /** What shows in a box: other boxes, and words of its own. */
  const shownIn = (box: Element) =>
    [...box.childNodes].filter((node) =>
      node.nodeType === 1
        ? getComputedStyle(node as Element).display !== "none"
        : node.nodeType === 3 && !!node.textContent?.trim(),
    );
  const isBox = (node: Node): node is HTMLElement =>
    node.nodeType === 1 && BOXES.test((node as Element).localName);
  const isPlaced = (node: Node, how = /^(?:absolute|fixed)$/) =>
    node.nodeType === 1 && how.test(getComputedStyle(node as Element).position);
  /** One that its parts are placed in by hand keeps the size it was drawn for. */
  const isDrawing = (box: Element) =>
    [...box.children].some((el) => isPlaced(el));
  const widen = (box: HTMLElement) =>
    set(box, {
      "max-width": "none",
      ...(!isDrawing(box) && { width: "auto" }),
    });
  const isEven = (a: string, b: string) =>
    Math.abs(parseFloat(a) - parseFloat(b)) < 1;

  const fit = () => {
    const root = document.documentElement;
    const { body } = document;
    const look = getComputedStyle(body);
    const hasOwn = hasGround(getComputedStyle(root)) || hasGround(look);
    const onChat = !hasOwn && isLight(look.color);
    if (onChat) {
      set(root, { background: "transparent", margin: "0", padding: "0" });
      // As in any browser.
    } else if (!hasOwn) set(root, { background: "#fff" });

    /** Whether what is in the last box was kept from the edge by its width. */
    let wasInset = false;
    let box: HTMLElement = body;
    let painted = false;
    let inside = shownIn(box);
    for (;;) {
      const style = getComputedStyle(box);
      const lines = linesOf(style);
      const isGround = box !== body && hasGround(style);
      // A line on one side means something, one on all sides is a frame.
      painted = isGround || (lines.includes(true) && lines.includes(false));
      inside = shownIn(box);
      const only = inside.length === 1 && isBox(inside[0]);
      const placesIt = only && /flex|grid/.test(style.display);
      wasInset ||= style.maxWidth !== "none" || placesIt;
      // Its parts go by its size, and none holds it open. In a box without a
      // position they go by the page instead, and need nothing of it.
      const isStage =
        style.position !== "static" &&
        inside.length > 0 &&
        inside.every((node) => isPlaced(node, /^absolute$/));
      widen(box);
      // Centred in a window that a message doesn't have.
      set(box, {
        ...(!isStage && { "min-height": "0" }),
        ...(placesIt && { display: "block" }),
      });
      if (onChat) {
        set(box, { margin: "0" });
        if (!painted)
          set(box, {
            ...(!isStage && { padding: "0" }),
            ...{ border: "0", background: "transparent" },
            ...{ "border-radius": "0", "box-shadow": "none" },
          });
      }
      if (painted || !only) break;
      box = inside[0] as HTMLElement;
    }

    if (!onChat) {
      const { left, top } = box.getBoundingClientRect();
      const { paddingLeft, paddingTop } = getComputedStyle(box);
      const isBare = !painted;
      if (wasInset && left + (isBare ? parseFloat(paddingLeft) : 0) < CLOSE)
        set(body, { "padding-left": "16px", "padding-right": "16px" });
      if (wasInset && top + (isBare ? parseFloat(paddingTop) : 0) < CLOSE)
        set(body, { "padding-top": "16px", "padding-bottom": "16px" });
      return;
    }
    if (painted) return;
    // What can't fill the width stands in the middle of it.
    const [first] = inside;
    if (
      inside.length === 1 &&
      /^(?:table|svg|img|video|canvas)$/.test((first as Element).localName)
    )
      return set(first as HTMLElement, {
        display: (first as Element).localName === "table" ? "table" : "block",
        ...{ "margin-left": "auto", "margin-right": "auto" },
      });
    const { display, flexDirection } = getComputedStyle(box);
    const isColumn =
      /^(?:block|flow-root)$/.test(display) ||
      (/flex/.test(display) && flexDirection.startsWith("column"));
    if (!isColumn) return;
    // Parts one below the other, each with a width and a padding of its own.
    for (const part of inside) {
      if (!isBox(part)) continue;
      const style = getComputedStyle(part);
      // A bar says something by how long it is.
      const isBar =
        shownIn(part).length === 0 ||
        (/^\d{1,2}(?:\.\d+)?%$/.test(part.style.width) && hasGround(style));
      if (isBar) continue;
      if (
        style.float !== "none" ||
        !/^(?:block|flex|grid|flow-root)$/.test(style.display)
      )
        continue;
      widen(part);
      // Only what is the same on both sides: else it shows what belongs to what.
      if (isEven(style.marginLeft, style.marginRight))
        set(part, { "margin-left": "0", "margin-right": "0" });
      const [left, right] = linesOf(style);
      if (
        !(left || right || hasGround(style) || style.boxShadow !== "none") &&
        isEven(style.paddingLeft, style.paddingRight)
      )
        set(part, { "padding-left": "0", "padding-right": "0" });
    }
    for (const [part, side] of [
      [first, "margin-top"],
      [inside.at(-1), "margin-bottom"],
    ] as const)
      if (part?.nodeType === 1) set(part as HTMLElement, { [side]: "0" });
  };
  document.addEventListener("DOMContentLoaded", fit);
}
