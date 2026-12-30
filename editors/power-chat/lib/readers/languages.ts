/** Which language highlight.ts knows a file or a block of code by. */
const NAMES: Record<string, string> = {
  bash: "sh bash zsh fish ksh shell console env",
  c: "c h",
  clojure: "clj cljs cljc edn",
  cmake: "cmake",
  cpp: "cc cpp cxx hh hpp hxx ino c++",
  csharp: "cs c# csharp",
  css: "css scss sass less",
  dart: "dart",
  diff: "diff patch",
  dockerfile: "dockerfile containerfile docker",
  elixir: "ex exs elixir",
  go: "go golang",
  graphql: "graphql gql",
  haskell: "hs lhs haskell",
  http: "http rest",
  ini: "ini cfg conf config toml properties editorconfig tf tfvars hcl service timer reg url",
  java: "java groovy gradle",
  javascript: "js mjs cjs jsx javascript astro",
  json: "json jsonc json5 jsonl ndjson geojson webmanifest har ipynb map",
  kotlin: "kt kts kotlin",
  latex: "tex sty cls bib latex",
  lua: "lua",
  makefile: "mk mak makefile make",
  markdown: "md markdown mdown mkd mdx mdc",
  nginx: "nginx",
  nix: "nix",
  perl: "pl pm perl",
  php: "php",
  powershell: "ps1 psm1 psd1 powershell",
  protobuf: "proto protobuf thrift",
  python: "py pyi python python3",
  r: "r",
  ruby: "rb ruby gemfile rakefile",
  rust: "rs rust",
  scala: "scala sc",
  solidity: "sol solidity",
  sql: "sql pgsql postgres postgresql mysql sqlite",
  swift: "swift",
  typescript: "ts mts cts tsx typescript",
  xml: "xml xsd xsl xslt rss atom plist gpx kml svg html htm xhtml vue svelte",
  yaml: "yaml yml lock",
};
const BY_NAME = new Map(
  Object.entries(NAMES).flatMap(([language, names]) =>
    names.split(" ").map((name) => [name, language] as const),
  ),
);

/** The language of a block of code, by the name that people give it. */
export const languageOf = (name: string): string | null =>
  BY_NAME.get(name.toLowerCase()) ?? null;

/** The language of a file by its name: main.ts, Dockerfile, .env.local. */
export function languageOfFile(name: string): string | null {
  const base = name.slice(name.search(/[^/\\]*$/)).toLowerCase();
  if (/^(docker|container)file/.test(base)) return "dockerfile";
  if (/^makefile/.test(base)) return "makefile";
  if (/^(gem|rake)file$/.test(base)) return "ruby";
  if (/^\.(env|bash|zsh|profile)/.test(base)) return "bash";
  if (/^\.(npmrc|editorconfig|gitconfig|gitmodules)$/.test(base)) return "ini";
  if (/^\.[\w-]*rc$/.test(base)) return "json";
  if (base === "nginx.conf") return "nginx";
  return languageOf(/\.([^.]+)$/.exec(base)?.[1] ?? "");
}
