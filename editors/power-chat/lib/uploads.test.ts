import { afterEach, expect, it, vi } from "vitest";
import type { ChatFeatures } from "./api.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
const client = {
  preprocess: (file: File) =>
    Promise.resolve({ ref: `ref-${file.name}`, sizeBytes: file.size }),
  upload: (): Promise<void> => Promise.resolve(),
};
const HERE = "https://chat.example";
const own = vi.fn((_origin: string) => Promise.resolve(client));
vi.mock("@powerhousedao/reactor-browser", () => ({
  useAttachments: () => client,
}));
vi.mock("./own-client.js", () => ({
  ownClient: (origin: string) => own(origin),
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

it("refuses a blocked type, also as the whole name", () => {
  const features = {
    ...{ files: true, maxFiles: 10, maxFileBytes: 1_000 },
    blockedFileTypes: ["exe"],
  } as ChatFeatures;
  const said: string[] = [];
  let uploads!: ReturnType<typeof useUploads>;
  draw(() => {
    uploads = useUploads(
      "server",
      features,
      (why) => void said.push(why),
      HERE,
    );
    return null;
  }, {});
  uploads.add([new File(["x"], "setup.exe"), new File(["x"], ".exe")]);
  const no = ".exe files can't be sent here.";
  expect(said).toEqual([no, no]);
  expect(uploads.items).toEqual([]);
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
    uploads = useUploads("server", features, () => {}, HERE);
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

it("sends a file with the chat's own sign-in once Connect's was refused", async () => {
  const features = {
    ...{ files: true, maxFiles: 10, maxFileBytes: 1_000 },
    blockedFileTypes: [] as string[],
  } as ChatFeatures;
  let uploads!: ReturnType<typeof useUploads>;
  draw(() => {
    uploads = useUploads("server", features, () => {}, HERE);
    return null;
  }, {});
  const refusal = (status: number) =>
    new Error(`Reservation create failed: ${status} Refused`);
  const upload = vi.spyOn(client, "upload");
  upload.mockRejectedValueOnce(refusal(401));
  uploads.add([new File(["x"], "a.txt", { type: "text/plain" })]);
  await vi.waitFor(() => expect(uploads.items[0]?.status).toBe("done"));
  expect(own).toHaveBeenCalledExactlyOnceWith(HERE);
  // Anything else stays a failure that one can try again.
  upload.mockRejectedValueOnce(refusal(403));
  uploads.add([new File(["y"], "b.txt", { type: "text/plain" })]);
  await vi.waitFor(() => expect(uploads.items[1]?.status).toBe("error"));
  expect(own).toHaveBeenCalledOnce();
});
