import assert from "node:assert/strict";
import { test } from "node:test";

import { triageReply, type TriageInput } from "./reply-triage.ts";

function fakeApi(reply: { text?: string; stop_reason?: string; throws?: boolean }) {
  const calls: { messages: { content: string }[] }[] = [];
  const create = async (body: { messages: { content: string }[] }) => {
    calls.push(body);
    if (reply.throws) throw new Error("network");
    return {
      stop_reason: reply.stop_reason ?? "end_turn",
      content: reply.text === undefined ? [] : [{ type: "text", text: reply.text }],
      usage: { input_tokens: 1, output_tokens: 1 },
    };
  };
  return { api: { messages: { create } } as unknown as Parameters<typeof triageReply>[1], calls };
}
const input = (text: string | null): TriageInput => ({ stage: "open quote", earlier: [{ from: "us", text: "Did the quote come through okay?" }], text });

test("each verdict comes back as given", async () => {
  for (const verdict of ["reply", "no", "none"]) {
    assert.equal(await triageReply(input("Hi"), fakeApi({ text: JSON.stringify({ verdict }) }).api), verdict);
  }
});

test("a photo with no words needs a look, without a call", async () => {
  const { api, calls } = fakeApi({ text: '{"verdict":"none"}' });
  assert.equal(await triageReply(input(null), api), "reply");
  assert.equal(await triageReply(input("  "), api), "reply");
  assert.equal(calls.length, 0);
});

test("anything short of a clear answer counts as needing a reply", async () => {
  for (const bad of [
    { throws: true },
    { stop_reason: "refusal" },
    { stop_reason: "max_tokens", text: '{"verdict":"none"}' },
    { text: "not json" },
    { text: '{"verdict":"maybe"}' },
  ]) {
    assert.equal(await triageReply(input("Ok"), fakeApi(bad).api), "reply");
  }
});

test("a bare yes or no needs a reply when there's no question to read it against", async () => {
  const { api, calls } = fakeApi({ text: '{"verdict":"no"}' });
  for (const text of ["No", "nope.", "Yes!", "It didn\u2019t", "Not yet"]) {
    for (const earlier of [null, []]) assert.equal(await triageReply({ stage: "open quote", earlier, text }, api), "reply", text);
  }
  assert.equal(calls.length, 0);
  // Anything fuller, or with the question in hand, is sorted, and the model is told what's missing.
  assert.equal(await triageReply({ stage: "open quote", earlier: null, text: "No thank you" }, api), "no");
  assert.equal(JSON.parse(calls[0].messages[0].content).earlier, null);
  assert.equal(await triageReply(input("No"), api), "no");
});

test("without a key it counts as needing a reply", async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(await triageReply(input("Ok")), "reply");
  if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
});

test("only the stage and the words are sent", async () => {
  const { api, calls } = fakeApi({ text: '{"verdict":"none"}' });
  await triageReply(input("Yes got it"), api);
  assert.deepEqual(JSON.parse(calls[0].messages[0].content), input("Yes got it"));
});
