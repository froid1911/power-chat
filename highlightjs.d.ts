/** The parts of highlight.js that Power Chat uses; its small build has no types. */
declare module "@highlightjs/cdn-assets/es/core.min.js" {
  type Mode = Record<string, unknown>;
  export type Language = (hljs: {
    C_LINE_COMMENT_MODE: Mode;
    C_BLOCK_COMMENT_MODE: Mode;
    QUOTE_STRING_MODE: Mode;
    APOS_STRING_MODE: Mode;
  }) => Mode;
  type Hljs = {
    newInstance(): Hljs;
    configure(options: { __emitter: new () => object }): void;
    registerLanguage(name: string, language: Language): void;
    highlight(
      code: string,
      options: { language: string; ignoreIllegals: boolean },
    ): { value: string };
  };
  const hljs: Hljs;
  export default hljs;
}
declare module "@highlightjs/cdn-assets/es/languages/*.min.js" {
  import type { Language } from "@highlightjs/cdn-assets/es/core.min.js";
  const language: Language;
  export default language;
}
