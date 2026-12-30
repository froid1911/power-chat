import { afterEach, expect, it, vi } from "vitest";
import type { ChatFeatures } from "./api.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
const client = {
  preprocess: (file: File) =>
    Promise.resolve({ ref: `ref-${file.name}`, sizeBytes: file.size }),
  upload: () => Promise.resolve(),
};
vi.mock("@powerhousedao/reactor-browser", () => ({
  useAttachments: () => client,
}));
vi.mock("./smaller/client.js", () => ({
  makeSmaller: () => Promise.resolve({ as: "other" }),
}));

const { draw } = await import("./test-draw.js");
const { useUploads } = await import("./uploads.js");
const { fileUrl } = await import("./files.js");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps one copy of a picture that is sent twice", async () => {
  vi.stubGlobal(
    "Image",
    class {
      onload = () => {};
      set src(_: string) {
        queueMicrotask(() => this.onload());
      }
    },
  );
  const live = new Set<string>();
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const url = `blob:${Math.random()}`;
    live.add(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(
    (url) => void live.delete(url),
  );
  const features = {
    ...{ files: true, maxFiles: 10, maxFileBytes: 1_000 },
    blockedFileTypes: [] as string[],
  } as ChatFeatures;
  let uploads!: ReturnType<typeof useUploads>;
  const view = draw(() => {
    uploads = useUploads("server", features, () => {});
    return null;
  }, {});
  const send = async () => {
    uploads.add([new File(["x"], "a.png", { type: "image/png" })]);
    await vi.waitFor(() => expect(uploads.items[0]?.status).toBe("done"));
    expect(uploads.take()).toHaveLength(1);
    view.now();
    return fileUrl("ref-a.png", () => Promise.reject(new Error("not here")));
  };
  const first = await send();
  // It may still be on show in the message before.
  expect(await send()).toBe(first);
  expect([...live]).toEqual([first]);
});
