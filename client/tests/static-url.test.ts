import assert from "node:assert/strict";
import test from "node:test";
import { resolveStaticUrl } from "../src/utils/static-url.ts";

test("uploaded files and old messages resolve through the proxy once", () => {
  for (const path of ["/static/files/a.png", "/static/files/b.zip", "/static/avatars/c.jpg"]) {
    const url = "/api" + path;
    assert.equal(resolveStaticUrl("/api", path), url);
    assert.equal(resolveStaticUrl("/api", url), url);
    assert.equal(resolveStaticUrl("http://localhost:8000", url), "http://localhost:8000" + path);
    assert.equal(resolveStaticUrl("/chat/api", "/chat/api" + path), "/chat/api" + path);
  }
});

test("preserves absolute URLs and empty values", () => {
  for (const url of [
    "",
    "https://cdn.example/image.png",
    "blob:abc",
    "data:image/png;base64,AA==",
  ]) {
    assert.equal(resolveStaticUrl("/api", url), url);
  }
});
