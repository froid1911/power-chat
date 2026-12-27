# Power Chat

A Discord-style chat app on Powerhouse whose history scales to millions of messages. See [docs/power-chat.md](docs/power-chat.md) for how to run and demo it, and how it's built.

## Powerhouse project

This project is a Powerhouse package: document models, and the editors, drive apps, subgraphs and processors around them. `ph init` created it.

## Docs

The Powerhouse docs that match this project's version are installed with it. Start with `node_modules/@powerhousedao/ph-cli/dist/docs/README.md`. `AGENTS.md` points coding agents at the same docs.

## Run the project

This project uses [Bun](https://bun.com) 1.4.5 or later to install its dependencies and start its scripts. The scripts themselves run on Node.js 24 or later.

```bash
bun install
bun run vetra
```

`vetra` runs `ph run vetra`: Vetra Studio and a Switchboard. The applications this project can run are its hosts, defined under `hosts/` and started with `ph run <host>` (for example `ph run vetra` or `ph run switchboard`). See `hosts/README.md`.

## Add a module

`ph generate` writes a module's files once. After that, they are yours. It also adds the module to the generated lists in its folder and to `powerhouse.manifest.json`.

| Module                          | Command                                                   |
| ------------------------------- | --------------------------------------------------------- |
| Document model, with its editor | `ph generate document-model --name <name>`                |
| Editor                          | `ph generate editor --name <name> --document-type <type>` |
| Drive app                       | `ph generate app --name <name>`                           |
| Processor                       | `ph generate processor --name <name>`                     |
| Subgraph                        | `ph generate subgraph --name <name>`                      |

Without a global install of `ph`, run the project's copy: `bunx ph-cli`.

A document model with a `<name>.json` file or a `gen/` folder, and a subgraph class that extends `BaseSubgraph` but not `Subgraph`, are legacy code. 6.4 removes support for them. See `13-legacy-and-migration/01-legacy-code.md` in the docs.

## Scripts

- `vetra`: runs the `vetra` host (`ph run vetra`): Vetra Studio and a Switchboard.
- `connect`: runs the `connect` host (`ph run connect`).
- `build`: builds the package with `ph build`.
- `generate`: runs `ph generate`.
- `test`, `test:watch`: run the tests with Vitest.
- `test:coverage`: runs the tests and fails when reducer coverage is below 95%.
- `tsc`, `tsc:watch`: type-check the project.
- `lint`, `lint:fix`: check the code with oxlint, with type information. `lint:fix` fixes what it can.
- `format`, `format:check`: format the code with oxfmt, or report files that need it.
- `check-circular-imports`: lists the circular imports reachable from `index.ts`, with dpdm. It exits 0 even when it finds some.
- `mcp`: runs the `reactor-mcp` server for coding agents. Its first tool call starts Vetra when it isn't running.

## Check your work

After a change, run these from the project root:

```bash
bun run tsc
bun run lint:fix
bun run test
```

After a change to a document model, also run `bun run test:coverage` and `ph model check`. See `01-get-started/07-check-your-work.md` in the docs.

## Build and publish

See `01-get-started/08-build-and-publish.md` in the docs.
