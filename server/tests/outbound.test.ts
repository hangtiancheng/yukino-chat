import { Readable } from "node:stream";
import { expect, it, vi } from "vitest";
import { fetchPublic } from "../src/agent/read-only-tools.js";

const { get, lookup } = vi.hoisted(() => ({ get: vi.fn(), lookup: vi.fn() }));
vi.mock("node:dns/promises", async (original) => ({
  ...(await original<typeof import("node:dns/promises")>()),
  lookup,
}));
vi.mock("node:https", async (original) => ({
  ...(await original<typeof import("node:https")>()),
  get,
}));
it("pins approved addresses and checks the next destination before following redirects", async () => {
  lookup.mockResolvedValue([{ address: "93.184.216.34" }]);
  get.mockImplementation((_options, accept) => {
    const response = Object.assign(Readable.from([]), {
      statusCode: 302,
      headers: { location: "https://127.0.0.1/" },
    });
    accept(response);
    return response;
  });
  await expect(fetchPublic("https://example.test/page")).rejects.toThrow("non-public");
  expect(get).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      hostname: "93.184.216.34",
      servername: "example.test",
      agent: false,
    }),
    expect.any(Function),
  );
});
