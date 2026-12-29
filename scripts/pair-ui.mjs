// Render the packaged pairing UI against an isolated, synthetic host.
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

    await page.addInitScript((mobile) => {
      let cb,
        linked = false;
      const agents = ["dot", "gemini", "muse"].map((agent) => ({
        agent,
        status: "idle",
        lastSeen: null,
      }));
      const state = { agents, messages: [], phone: false, phoneStatus: "idle" };
      window.joinCount = 0;
      window.invites = [];
      window.copies = [];
      window.preview = () => {
        const base = new Date(2026, 4, 1, 10, 15).getTime();
        for (const agent of agents)
          Object.assign(agent, {
            status: "connected",
            lastSeen: new Date().toISOString(),
            expiresAt: null,
          });
        const prompts = [
          ["me", "주말에 친구들이랑 한강에 갈 거야. 세 명이 준비를 나눈다면?"],
          [
            "dot",
            "한 명은 장소와 이동 경로, 한 명은 먹거리, 한 명은 돗자리와 놀이를 맡으면 고르게 나눌 수 있어요.",
          ],
          [
            "gemini",
            "준비물은 각자 가져올 물건과 함께 쓸 물건으로 나눠 적어 보세요. 물과 여벌 옷은 각자 챙기면 돼요.",
          ],
          [
            "muse",
            "피크닉이 끝난 뒤 정리할 봉투도 하나 챙겨요. 다 같이 찍을 사진을 위해 작은 삼각대도 좋아요.",
          ],
          ["me", "@닷 비가 오면 어떻게 할까?"],
          [
            "dot",
            "출발 두 시간 전에 날씨를 확인하고, 비가 오면 가까운 실내 보드게임 카페로 옮기는 건 어때요?",
          ],
        ];
        state.messages = prompts.map(([from, text], i) => ({
          id: "example-" + i,
          text,
          from,
          at: new Date(base + i * 60000).toISOString(),
          targets:
            from !== "me" ? [] : i === 0 ? agents.map((a) => a.agent) : ["dot"],
          pending: [],
          replyTo: i === 5 ? "example-4" : null,
        }));
        document.dispatchEvent(new Event("visibilitychange"));
      };
      window.claimDot = () => {
        agents[0].status = "claimed";
        document.dispatchEvent(new Event("visibilitychange"));
      };
      window.complete = () => {
        agents[0].status = "connected";
        agents[0].lastSeen = new Date().toISOString();
        state.messages.push({
          id: "intro",
          from: "dot",
          text: "테스트 연결",
          at: agents[0].lastSeen,
          targets: [],
          pending: [],
        });
        document.dispatchEvent(new Event("visibilitychange"));
      };
      function post(p) {
        const { id, action } = p;
        const emit = (payload) =>
          queueMicrotask(() =>
            mobile
              ? window.agentRoomReceive({ id, ...payload })
              : cb({ data: { id, ...payload } }),
          );
        let result = true;
        if (p.op === "copy") window.copies.push(p.value);
        if (action === "join") {
          window.joinCount++;
          if (
            p.url !== "https://example.invalid" ||
            p.code.replaceAll("-", "") !==
              (mobile ? "ABCD2345EFGH" : "a".repeat(64))
          )
            return emit({ error: "잘못된 테스트 코드" + p.code });
          linked = true;
          result = { origin: p.url, online: true };
        }
        if (action === "leave") linked = false;
        if (action === "status" || action === "leave")
          result = {
            origin: linked ? "https://example.invalid" : "",
            online: linked,
          };
        if (action === "state") result = structuredClone(state);
        if (action === "sync")
          result = {
            origin: linked ? "https://example.invalid" : "",
            online: linked,
            room: linked ? structuredClone(state) : undefined,
          };
        if (action === "invite") {
          const prefix = {
            phone: "ABCD",
            dot: "DDDD",
            gemini: "GGGG",
            muse: "MMMM",
          }[p.agent];
          const renewals = window.invites.filter(
            (entry) => entry.agent === p.agent,
          ).length;
          result = {
            code: prefix + "-" + (2345 + renewals) + "-EFGH",
            expiresAt: new Date(Date.now() + 600000).toISOString(),
          };
          window.invites.push({ agent: p.agent, code: result.code });
          if (p.agent === "phone") state.phoneStatus = "invited";
          else
            Object.assign(
              agents.find((a) => a.agent === p.agent),
              {
                status: "invited",
                expiresAt: result.expiresAt,
              },
            );
        }
        if (action === "send" && window.refuse)
          return emit({ error: window.refuse });
        if (action === "send") {
          window.sent = p.targets;
          state.messages.push({
            id: p.clientId,
            text: p.text,
            from: "me",
            targets: p.targets,
            pending: p.targets,
            at: new Date().toISOString(),
          });
        }
        emit({ result });
      }
      if (mobile)
        window.AgentRoom = { postMessage: (raw) => post(JSON.parse(raw)) };
      else {
        window.chrome = window.chrome || {};
        window.chrome.webview = {
          postMessage: post,
          addEventListener: (_, f) => (cb = f),
        };
      }
    }, mobile);
    await page.goto(base + "index.html");
    const shot = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(320);
      await page.screenshot({
        animations: "disabled",
        path: "artifacts/v1.7/pair-" + device + "-" + name + ".png",
      });
      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      );
    };
    const domain = page.getByLabel("서버 주소", { exact: true });
    const code = page.getByLabel(mobile ? "휴대폰 연결 코드" : "소유자 키", {
      exact: true,
    });
    await domain.waitFor();
    await shot("join");
    const about = page.getByRole("button", {
      name: "데이터 처리 및 이용 조건",
    });
    const info = page.locator("dialog.pr-legal[open]");
    await about.click();
    await info.getByText(/종단간 암호화를 제공하지/).waitFor();
    await shot("privacy");
    await info.getByRole("button", { name: "이용 조건" }).click();
    assert.match(
      await info.locator("section").innerText(),
      /개인 사용 및 자체 서버 운영/,
    );
    await info.getByRole("button", { name: "제3자 고지" }).click();
    const notices = await info.locator("section").textContent();
    assert.equal(notices, await readFile("THIRD-PARTY-NOTICES.txt", "utf8"));
    assert.ok(
      notices.includes("SIL OPEN FONT LICENSE") &&
        notices.includes("Lucide Icons"),
    );
    if (mobile)
      assert.equal(await page.evaluate(() => window.agentRoomBack()), true);
    else await page.keyboard.press("Escape");
    await info.waitFor({ state: "hidden" });
    // No activation without a canonical HTTPS URL, and no secret rendered on failure.
    const connect = page.getByRole("button", {
      name: "단톡방 연결",
      exact: true,
    });
    const sample = mobile ? "ABCD-2345-EFGH" : "a".repeat(64);
    await code.fill(sample);
    for (const url of [
      "http://example.invalid",
      "https://a@b.invalid",
      "https://host.invalid/path",
      "https://a.invalid?key=1",
      "https://127.1",
      "https://foo.invalid:70000",
    ]) {
      await domain.fill(url);
      await connect.click();
      await page.locator("#setupError").waitFor();
    }
    assert.equal(await page.evaluate(() => window.joinCount), 0);
    await domain.fill("https://example.invalid/");
    await code.fill(mobile ? "BBBB-4444-CCCC" : "b".repeat(64));
    await connect.click();
    await page.locator("#setupError").waitFor();
    assert.equal(await page.evaluate(() => window.joinCount), 1);
    assert.equal(
      (await page.locator("body").innerText()).includes("b".repeat(64)),
      false,
    );
    if (!mobile) {
      assert.equal(await code.inputValue(), "");
      assert.equal(await code.getAttribute("type"), "password");
    } else {
      await domain.evaluate((el) => {
        const dt = new DataTransfer();
        dt.setData(
          "text/plain",
          "https://EXAMPLE.invalid:443/\nABCD-2345-EFGH",
        );
        el.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: dt,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await page.locator(".pr-pasteNotice").waitFor();
      assert.equal(await code.inputValue(), "ABCD-2345-EFGH");
      assert.equal(await domain.inputValue(), "https://example.invalid");
      assert.equal(await page.evaluate(() => window.joinCount), 1);
    }
    if (!mobile) await code.fill(sample);
    await connect.click();
    assert.equal(await page.evaluate(() => window.joinCount), 2);
    await page.locator(".pr-cards").waitFor();
    await shot("home");
    if (!mobile) {
      await page.locator(".pr-head .pr-phone").click();
      await page.locator(".pr-code").waitFor();
      assert.equal(
        await page.locator(".pr-code").innerText(),
        "ABCD-2345-EFGH",
      );
      await page.keyboard.press("Escape");
    }
    const close = page.getByRole("button", { name: "닫기", exact: true });
    const phrase = page.locator("dialog[open] .pr-phrase");
    const codePattern = /[A-Z2-9]{4}(?:-[A-Z2-9]{4}){2}/g;
    function verifyDotTools(text) {
      assert.ok(text.includes("agentroom_check_dot"));
      assert.ok(text.includes("agentroom_reply_dot"));
      assert.ok(text.includes("https://example.invalid/mcp"));
      assert.ok(text.includes("https://example.invalid/install.md"));
      assert.doesNotMatch(text, /\b[a-f0-9]{64}\b/i);
    }
    let copyCount = 0,
      inviteCount = mobile ? 0 : 1;
    async function verifyPhrase(agent, reusing = false) {
      await phrase.waitFor();
      await page.waitForFunction((n) => window.copies.length >= n, ++copyCount);
      const { copies, invites } = await page.evaluate(() => ({
        copies: window.copies,
        invites: window.invites,
      }));
      if (!reusing) inviteCount++;
      assert.equal(copies.length, copyCount);
      assert.equal(invites.length, inviteCount);
      const { agent: issuedFor, code } = invites.at(-1);
      assert.equal(issuedFor, agent);
      const clipboard = copies.at(-1);
      await page.waitForFunction(
        (text) =>
          document.querySelector("dialog[open] .pr-phrase")?.textContent ===
          text,
        clipboard,
      );
      assert.equal(await phrase.textContent(), clipboard);
      assert.ok(clipboard.includes("agent=" + agent));
      assert.deepEqual(clipboard.match(codePattern), [code]);
      if (agent === "dot") {
        verifyDotTools(clipboard);
        for (const part of [
          "MCP",
          "https://example.invalid/mcp",
          "agentroom_link_dot",
          "replyTo",
          "자동 확인",
        ])
          assert.ok(clipboard.includes(part), "Missing Dot guidance: " + part);
      }
      if (agent === "gemini" || agent === "muse") {
        assert.ok(clipboard.includes("승인"));
        assert.ok(!clipboard.includes("gemini.google.com"));
      }
      if (agent === "gemini") {
        for (const part of [
          "https://example.invalid/install.md",
          "두 서비스가 이 용도로 허용",
          "허용 여부",
          "제한 우회",
          "뮤즈",
          "기존",
          "muse",
          "별도",
          "실제",
          "자동 확인",
        ])
          assert.ok(
            clipboard.includes(part),
            "Missing Gemini guidance: " + part,
          );
      }
      return { clipboard, code };
    }
    for (const [i, agent] of ["dot", "gemini", "muse"].entries()) {
      const card = page.locator(".pr-cards .pr-person").nth(i);
      await card.click();
      const initial = await verifyPhrase(agent);
      if (i === 0) await shot("invitation");
      if (agent === "dot" || agent === "gemini") {
        await shot(agent);
        await close.click();
        await card.click();
        assert.deepEqual(await verifyPhrase(agent, true), initial);
        page.once("dialog", (dialog) => dialog.accept());
        await page
          .getByRole("button", { name: "새 코드 발급", exact: true })
          .click();
        const renewed = await verifyPhrase(agent);
        assert.notEqual(renewed.code, initial.code);
        assert.ok(!renewed.clipboard.includes(initial.code));
      }
      await close.click();
    }
    // A previous web pairing may have used its code before the reply failed.
    await page.evaluate(() => window.claimDot());
    const previousDot = page.locator(".pr-cards .pr-person").first();
    await previousDot.getByText("테스트 답장 대기").waitFor();
    await previousDot.click();
    await page.getByText(/403 오류/).waitFor();
    const issueAgain = page.getByRole("button", {
      name: "새 코드 발급",
      exact: true,
    });
    page.once("dialog", (dialog) => dialog.dismiss());
    await issueAgain.click();
    assert.equal(await page.evaluate(() => window.invites.length), inviteCount);
    assert.equal(await page.evaluate(() => window.copies.length), copyCount);
    page.once("dialog", (dialog) => dialog.accept());
    await issueAgain.click();
    const replacement = await verifyPhrase("dot");
    await page.getByRole("button", { name: "MCP 문구 다시 복사" }).click();
    assert.deepEqual(await verifyPhrase("dot", true), replacement);
    await close.click();
    await page.evaluate(() => window.complete());
    await page.getByText("테스트 연결").waitFor();
    await page.getByRole("button", { name: "연결 관리", exact: true }).click();
    const dialog = page.locator(".pr-dialog[open]");
    await dialog.locator(".pr-person").first().click();
    await dialog
      .getByRole("button", { name: "새 글 확인 요청 문구 복사", exact: true })
      .click();
    await page.waitForFunction((n) => window.copies.length >= n, ++copyCount);
    const followUp = await page.evaluate(() => window.copies.at(-1));
    verifyDotTools(followUp);
    assert.equal(followUp.match(codePattern), null);
    assert.doesNotMatch(followUp, /token=|bearer /i);
    assert.equal(await page.evaluate(() => window.copies.length), copyCount);
    assert.equal(await page.evaluate(() => window.invites.length), inviteCount);
    await close.click();
    // A refusal by a reachable relay must not be reported as a network failure.
    const message = page.locator(".pr-input textarea");
    await page.evaluate((mobile) => {
      window.refuse = mobile
        ? "요청을 처리할 수 없어요. AI 연결 상태와 입력한 내용을 확인해 주세요."
        : "연결 또는 대기 중인 메시지를 확인해 주세요.";
    }, mobile);
    await message.fill("@닷 가득 찬 대기열");
    await page.locator(".pr-send").click();
    await page.getByText(/AI마다 20개까지/).waitFor();
    assert.equal(await message.inputValue(), "@닷 가득 찬 대기열");
    await page.evaluate(() => (window.refuse = ""));
    // An annotation inside a code block is not a mention.
    await message.fill("@닷아 이 코드 봐줘\n```java\n @Override\n```");
    await page.locator(".pr-send").click();
    await page.getByText("닷 답장 대기").first().waitFor();
    assert.deepEqual(await page.evaluate(() => window.sent), ["dot"]);
    await page.waitForFunction(
      () => !document.querySelector(".pr-input textarea").value,
    );
    await page.locator(".pr-input textarea").fill("@닷 새 글 확인");
    await page.locator(".pr-send").click();
    await page.getByText("닷 답장 대기").nth(1).waitFor();
    assert.deepEqual(await page.evaluate(() => window.sent), ["dot"]);
    await shot("chat");
    await page.evaluate(() => window.preview());
    await page.getByText(/출발 두 시간 전에/).waitFor();
    await shot("example");
    await page.getByRole("button", { name: "연결 관리", exact: true }).click();
    await about.click();
    await info.getByText(/종단간 암호화를 제공하지/).waitFor();
    await info.getByRole("button", { name: "고지 닫기" }).click();
    const disconnect = page.getByRole("button", {
      name: "서버 연결 해제",
      exact: true,
    });
    page.once("dialog", (d) => d.dismiss());
    await disconnect.click();
    await page.locator(".pr-dialog[open]").waitFor();
    page.once("dialog", (d) => d.accept());
    await disconnect.click();
    await domain.waitFor();
    assert.equal(await code.inputValue(), "");
    assert.equal(await domain.inputValue(), "");
    assert.equal(await page.locator(".pr-entry").count(), 0);
    assert.equal(await page.locator(".pr-code").count(), 0);
    console.log(
      "PASS",
      device,
      "HTTPS validation, private inputs, invitation paste, cancel and local disconnect",
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      device,
      "join, Dot MCP and Gemini via Muse copy/reuse/renew, 403 recovery and cancellation, Dot follow-up, reply gating, targeted send and pending feedback",
    );
    await page.close();
  }
} finally {
  await browser.close();
}
