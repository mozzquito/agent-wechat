import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { ensureFakeDom } from "./fixtures/react-dom-harness.mjs";

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) return { format: "module", shortCircuit: true, source: "export {};" };
    if (url.endsWith(".tsx")) {
      const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: "module", shortCircuit: true, source: outputText };
    }
    return nextLoad(url, context);
  },
});

const { askAyami, ayamiHistory, ayamiReadingClient, canAskAyami, latestReadable, requestAyami } = await import("../src/ayami/ayami-state.ts");
const { ayamiText } = await import("../src/ayami/ayami-text.ts");
const { AyamiPanel } = await import("../src/ayami/ayami-panel.tsx");

const message = (id, direction, body, extra = {}) => ({ id, accountId: "a", threadId: "t", type: 1, direction, body, media: [], ...extra });
const chat = [
  message("1", "incoming", "你好"),
  message("2", "outgoing", "报价？"),
  message("3", "incoming", "一万元"),
  message("4", "incoming", null, { type: 3 }),
];

test("only the other person's text can be read, and history stops before it", () => {
  assert.deepEqual(chat.map(canAskAyami), [true, false, true, false]);
  assert.equal(latestReadable(chat).id, "3");
  assert.deepEqual(ayamiHistory(chat, chat[2]), [
    { own: false, text: "你好" },
    { own: true, text: "报价？" },
  ]);
  assert.equal(ayamiHistory(chat).length, 3);
  assert.deepEqual(ayamiHistory(chat, message("gone", "incoming", "x")), []);
});

test("a failed request shows the plain Thai message", async () => {
  const request = { kind: "draft", name: "", text: "x", history: [] };
  await assert.rejects(
    askAyami(request, new AbortController().signal, async () => new Response("{}", { status: 502 })),
    { message: ayamiText.failed },
  );
});

test("the translate button uses Ayami for text and the hub for the rest", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    calls.push(JSON.parse(init.body));
    return Response.json({ text: "สวัสดี" });
  });
  const hub = { translateMessage: async (_account, id) => ({ provider: "wechat", text: `hub ${id}`, to: "th" }) };
  const client = ayamiReadingClient(hub, () => chat);
  assert.deepEqual(await client.translateMessage("a", "1", "th"), { provider: "Ayami", text: "สวัสดี", to: "th" });
  assert.deepEqual(calls, [{ kind: "translate", text: "你好", to: "th" }]);
  assert.equal((await client.translateMessage("a", "4", "th")).text, "hub 4");
  assert.equal(calls.length, 1);
});

function find(node, match) {
  if (match(node)) return node;
  for (const child of node.childNodes ?? []) {
    const found = find(child, match);
    if (found) return found;
  }
  return null;
}
const props = (node) => node[Object.keys(node).find((key) => key.startsWith("__reactProps$"))];

test("a menu request fills the composer only after a click, and never sends", async (t) => {
  ensureFakeDom();
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return Response.json({ th: "หนึ่งหมื่น", summary_th: "ราคา", reply_zh: "谢谢", reply_th: "ขอบคุณ", note_th: "ราคา" });
  });
  const inserted = [];
  const container = document.createElement("div");
  const root = createRoot(container);
  const panel = (hasDraft) =>
    createElement(AyamiPanel, { account: "a", threadId: "t", name: "Mei", messages: chat, hasDraft, enabled: true, insert: (text) => inserted.push(text) });
  await act(async () => root.render(panel(false)));
  await act(async () => requestAyami({ ...chat[2], threadId: "other" }));
  assert.equal(calls.length, 0);
  await act(async () => requestAyami(chat[2]));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/__dev/ayami");
  assert.equal(calls[0][1].text, "一万元");
  assert.deepEqual(inserted, []);
  const button = () => find(container, (node) => node.nodeType === 1 && props(node)?.className?.includes("ayami-insert"));
  assert.equal(props(button()).children, ayamiText.insert);
  await act(async () => root.render(panel(true)));
  assert.equal(props(button()).children, ayamiText.replace);
  await act(async () => props(button()).onClick());
  assert.deepEqual(inserted, ["谢谢"]);
  assert.equal(calls.length, 1);
  await act(async () => root.unmount());
});
