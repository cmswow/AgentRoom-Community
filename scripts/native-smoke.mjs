// Exercise the exact JS, CSS and bridge packaged into both apps. No network requests leave Chromium.
import { chromium } from "playwright-core";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await mkdir("artifacts/v1.7", { recursive: true });
  for (const device of ["Android", "Windows"]) {
    const mobile = device === "Android";
    const page = await browser.newPage({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1260, height: 840 },
      locale: "ko-KR",
    });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text().slice(0, 150));
    });
    const base = "https://appassets.androidplatform.net/";
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (
        !url.startsWith(base) ||
        ![
          "app.js",
          "app.css",
          "font.woff2",
          "font-semibold.woff2",
          "font-bold.woff2",
          "icons/brand.svg",
          "index.html",
          "icons/192.png",
        ].includes(url.slice(base.length))
      )
        return route.abort();
      await route.fulfill({
        body: await readFile("native/web/dist/" + url.slice(base.length)),
        contentType: url.endsWith(".js")
          ? "text/javascript"
          : url.endsWith(".css")
            ? "text/css"
            : url.endsWith("woff2")
              ? "font/woff2"
              : url.endsWith(".svg")
                ? "image/svg+xml"
                : url.endsWith("png")
                  ? "image/png"
                  : "text/html",
      });
    });
    await page.addInitScript((isAndroid) => {
      if (isAndroid) {
        Promise.withResolvers = undefined;
        AbortSignal.any = undefined;
      }
      const keys = {};
      let listener;
      window.packets = [];
      window.count = 0;
      function send(packet) {
        const { id, op, provider, apiKey } = packet;
        const emit = (payload) =>
          queueMicrotask(() =>
            isAndroid
              ? window.agentRoomReceive({ id, ...payload })
              : listener({ data: { id, ...payload } }),
          );
        let result = true;
        if (op === "pair")
          result = { online: false, origin: "" };
        if (op === "load") result = window.state || null;
        if (op === "keys") result = { ...keys };
        if (op === "save") {
          window.state = packet.value;
        }
        if (op === "putKey") {
          keys[provider] = apiKey.slice(-4);
          window.count++;
        }
        if (op === "deleteKey") delete keys[provider];
        if (op === "external") window.externalUrl = packet.url;
        if (op === "stream") {
          if (apiKey === "failed-key") {
            emit({ error: "권한 오류" });
            return;
          }
          if (!apiKey) window.packets.push(packet);
          const text = provider + " 모의 응답";
          const raw =
            provider === "gemini"
              ? {
                  candidates: [
                    { content: { parts: [{ text }] }, finishReason: "STOP" },
                  ],
                }
              : {
                  choices: [
                    {
                      delta: { content: text },
                      finish_reason: window.cutOff ? "length" : "stop",
                    },
                  ],
                };
          const frame = "data: " + JSON.stringify(raw) + "\r\n\r\n";
          emit({ chunk: frame.slice(0, 7) });
          emit({ chunk: frame.slice(7) });
        }
        emit({ result });
      }
      if (isAndroid)
        window.AgentRoom = { postMessage: (raw) => send(JSON.parse(raw)) };
      else {
        window.chrome = window.chrome || {};
        window.chrome.webview = {
          postMessage: send,
          addEventListener: (_, cb) => (listener = cb),
        };
      }
    }, mobile);
    await page.goto(base + "index.html");
    await page.getByRole("button", { name: "기기 전용 대화 · API" }).click();
    const shot = async (file) => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      await page.screenshot({ path: "artifacts/v1.7/" + file + ".png" });
    };
    await page
      .locator(".connectBoard")
      .waitFor()
      .catch((e) => {
        console.log(errors);
        throw e;
      });
    await shot("app-" + device);
    const input = page.locator("#message");
    await input.fill("@전체 연결 안 됨");
    await input.press("Enter");
    await page.getByRole("dialog").waitFor();
    assert.equal(await page.locator(".mine").count(), 0);
    await page.keyboard.press("Escape");
    await input.fill("");
    for (const [idx, key] of ["openai", "gemini", "meta"].entries()) {
      if (idx === 0) await page.locator(".connectCard").first().click();
      else {
        if (mobile) await page.getByLabel("메뉴 열기").click();
        await page.locator(".agentLink").nth(idx).click();
      }
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      assert.equal(await dialog.locator("select").inputValue(), key);
      if (idx === 0) await shot("setup-" + device);
      await dialog.locator("a").click();
      const expected = [
        "https://platform.openai.com/api-keys",
        "https://aistudio.google.com/apikey",
        "https://dev.meta.ai/api-keys",
      ][idx];
      assert.equal(await page.evaluate(() => window.externalUrl), expected);
      const secret = dialog.locator("input[name=apiKey]");
      const submit = dialog.getByRole("button", { name: "확인하고 연결" });
      await secret.fill("failed-key");
      await submit.click();
      await dialog.getByText("권한 오류").waitFor();
      assert.equal(await page.evaluate(() => window.count), idx);
      await secret.fill("synthetic-only-" + key);
      await submit.click();
      await dialog.getByText("대화로 돌아가기").click();
      assert.equal(await page.evaluate(() => window.count), idx + 1);
      if (idx === 0) {
        await input.fill("@전체 첫 질문");
        await input.press("Enter");
        await page.locator("[data-status=done]").first().waitFor();
        assert.equal(await page.locator(".bubble").count(), 1);
      }
    }
    await input.fill("@전체 공식 API 동시 전송 확인");
    await input.press("Enter");
    await page.locator("[data-status=done]").nth(3).waitFor();
    assert.equal(await page.locator("[data-source=demo]").count(), 0);
    const result = await page.evaluate(() => ({
      state: window.state,
      packets: window.packets,
    }));
    assert.equal(result.state.includes("synthetic-only-"), false);
    assert.equal(result.packets.length, 4);
    assert.deepEqual(
      result.packets.map((p) => p.route),
      ["chat", "chat", "gemini", "chat"],
    );
    assert.equal(
      result.packets.some((p) => p.apiKey),
      false,
    );
    assert.ok(!JSON.parse(result.packets[2].body).generationConfig);
    assert.equal(await page.getByText("길이 제한으로 답변이").count(), 0);
    await page.evaluate(() => (window.cutOff = true));
    await input.fill("@닷 긴 답변 확인");
    await input.press("Enter");
    await page.getByText("길이 제한으로 답변이").waitFor();
    await page.evaluate(() => (window.cutOff = false));
    assert.equal(await page.locator("[data-status=done]").count(), 5);
    await shot("truncated-" + device);
    assert.ok(!errors.length, errors.join("\n"));
    console.log(
      "PASS",
      device,
      "setup URLs, no-key guard, failed key rejected, successful test-save, partial and full calls, cut-off notice, secret isolation, no page errors",
    );
    await page.close();
  }
} finally {
  await browser.close();
}
