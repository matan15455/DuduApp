// Import Worker auth and input handling, with Supabase and Gemini mocked.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../server/import-worker/index.mjs";

const APP_TOKEN = "a".repeat(64);
const JWT = "eyJhbGciOiJI.eyJzdWIiOiIx.c2ln";
const env = (over = {}) => ({
  GEMINI_API_KEY: "test",
  APP_IMPORT_TOKEN: APP_TOKEN,
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
  IMPORT_LIMIT: { limit: async () => ({ success: true }) },
  ...over,
});
const entries = [{ day: "2026-12-07", base: "ב", change: "", red: false }];

function mockFetch({ manager = true } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("/rpc/is_manager")) return Response.json(manager);
    const sent = JSON.parse(JSON.parse(init.body).contents[0].parts[0].text);
    return Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              {
                text: JSON.stringify({
                  entries: sent.entries.map((e) => ({
                    day: e.day,
                    type: "morning",
                    start: "",
                    end: "",
                    needsReview: false,
                  })),
                }),
              },
            ],
          },
        },
      ],
    });
  };
  return calls;
}
const post = (body, auth) =>
  new Request("https://w.dev/import", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: auth },
    body: JSON.stringify(body),
  });
const geminiInput = (calls) =>
  JSON.parse(
    JSON.parse(
      calls.find((c) => c.url.includes("generativelanguage")).init.body,
    ).contents[0].parts[0].text,
  );

test("a manager's Supabase session is accepted and names the employee", async () => {
  const calls = mockFetch();
  const res = await worker.fetch(
    post({ employee: "בני", entries }, `Bearer ${JWT}`),
    env(),
  );
  assert.equal(res.status, 200);
  const check = calls.find((c) => c.url.includes("is_manager"));
  assert.equal(check.init.headers.Authorization, `Bearer ${JWT}`);
  assert.equal(geminiInput(calls).employee, "בני");
});

test("a non-manager session is rejected before reaching Gemini", async () => {
  const calls = mockFetch({ manager: false });
  const res = await worker.fetch(
    post({ employee: "בני", entries }, `Bearer ${JWT}`),
    env(),
  );
  assert.equal(res.status, 401);
  assert.equal(
    calls.some((c) => c.url.includes("generativelanguage")),
    false,
  );
});

test("the personal app token still works and defaults to Dudu", async () => {
  const calls = mockFetch();
  const res = await worker.fetch(
    post({ entries }, `Bearer ${APP_TOKEN}`),
    env(),
  );
  assert.equal(res.status, 200);
  assert.equal(geminiInput(calls).employee, "דודו");
  assert.equal(
    calls.some((c) => c.url.includes("is_manager")),
    false,
  );
});

test("bad employee names and missing auth are refused", async () => {
  mockFetch();
  const bad = await worker.fetch(
    post({ employee: "x".repeat(41), entries }, `Bearer ${APP_TOKEN}`),
    env(),
  );
  assert.equal(bad.status, 400);
  const none = await worker.fetch(post({ entries }, "Bearer nope"), env());
  assert.equal(none.status, 401);
  const team = await worker.fetch(
    post({ entries }, `Bearer ${JWT}`),
    env({ SUPABASE_URL: "", APP_IMPORT_TOKEN: "" }),
  );
  assert.equal(team.status, 503);
});
