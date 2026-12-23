// The pieces this package ships: what each is called and where the node build
// emits its module. A piece's version is this package's.
import type { PackagePiece } from "@powerhousedao/pieces-framework";

export const pieces: PackagePiece[] = [
  {
    name: "@froid1911/piece-power-chat",
    entry: "dist/node/pieces/meetings/index.mjs",
  },
];

export default pieces;
