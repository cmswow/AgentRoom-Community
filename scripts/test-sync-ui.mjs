// Run with node scripts/test-sync.mjs --ui. The caller supplies an isolated,
// in-memory relay and synthetic accounts. No device or external server is used.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdir, readFile } from "node:fs/promises";

const origin = "https://appassets.androidplatform.net/";
const wake = (page) =>
  page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

export async function verifyApps({
  manage,
  state,
  pair,
  post,
  owner,
  exchange,
}) {
  await manage("clear");
  const muse = await pair("muse");
  const phoneKey = await pair("phone");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const errors = [],
    reads = [],
    copies = [];
  try {
    await mkdir("artifacts/v1.7", { recursive: true });
    async function open(mobile) {
      const key = mobile ? phoneKey : owner;
      const page = await browser.newPage({
        viewport: mobile
          ? { width: 360, height: 800 }
          : { width: 1220, height: 810 },
        locale: "ko-KR",
        hasTouch: mobile,
        isMobile: mobile,
        colorScheme: mobile ? "dark" : "light",
        serviceWorkers: "block",
        offline: true,
      });
      page.setDefaultTimeout(6000);
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text().slice(0, 72));
      });
      await page.route("**/*", async (route) => {
        const url = route.request().url();
        const file = url.slice(origin.length);
        const types = {
          html: "text/html",
          css: "text/css",
          js: "text/javascript",
          woff2: "font/woff2",
          svg: "image/svg+xml",
          png: "image/png",
        };
        if (
          !url.startsWith(origin) ||
          !/^(?:app\.(js|css)|index\.html|font(?:-bold|-semibold)?\.woff2|icons\/(?:brand\.svg|192\.png|512\.png))$/.test(
            file,
          )
        ) {
          errors.push("unexpected network request");
          return route.abort();
        }
        return route.fulfill({
          body: await readFile("native/web/dist/" + file),
          contentType: types[file.split(".").at(-1)],
        });
      });
      await page.exposeFunction("simulateBridge", async (p) => {
        try {
          if (p.op === "copy") {
            copies.push(p.value);
            return { result: true };
          }
          assert.equal(p.op, "pair");
          if (p.action === "status") return {result:{origin:"https://agentroom.invalid",online:true}};
          if (p.action === "sync") {
            const room = await state(p.after, key);
            reads.push({ mobile, after: p.after, count: room.messages.length });
            return {
              result: {
                online: true,
                origin: "https://agentroom.invalid",
                room,
              },
            };
          }
          assert.equal(p.action, "send");
          const { text, clientId, targets } = p;
          return {
            result: await post("/owner", key, {
              action: "send",
              text,
              clientId,
              targets,
            }),
          };
        } catch (e) {
          errors.push(e.message);
          return { error: "테스트 오류" };
        }
      });
      await page.addInitScript((isPhone) => {
        let receive;
        async function send(p) {
          const response = { id: p.id, ...(await window.simulateBridge(p)) };
          if (isPhone) window.agentRoomReceive(response);
          else receive({ data: response });
        }
        if (isPhone)
          window.AgentRoom = { postMessage: (raw) => send(JSON.parse(raw)) };
        else {
          window.chrome ??= {};
          window.chrome.webview = {
            addEventListener: (_, fn) => (receive = fn),
            postMessage: send,
          };
        }
      }, mobile);
      await page.goto(origin + "index.html");
      await page.getByLabel("단톡방 메시지").waitFor();
      return page;
    }

    const [pc, phone] = await Promise.all([open(false), open(true)]);
    const pcField = pc.getByLabel("단톡방 메시지");
    const phoneField = phone.getByLabel("단톡방 메시지");
    const q = "@뮤즈 오늘 할 일은 어떻게 정리할까? 🌱";
    const a = "오전에 할 일을 두 개만 골라 보세요. 테스트 답장입니다.";
    await pcField.fill(q);
    await pcField.press("Enter");
    await pc.getByText("뮤즈 답장 대기").waitFor();
    await wake(phone);
    await phone.getByText("뮤즈 답장 대기").waitFor();
    assert.ok(reads.some((r) => r.mobile && r.after > 0 && r.count === 1));
    const { pending } = await post("/poll", muse, {});
    assert.equal(pending.length, 1);
    assert.equal(pending[0].text, q);
    await phoneField.fill("작성 중인 초안 123");
    await post("/reply", muse, { replyTo: pending[0].id, text: a });
    for (const page of [pc, phone]) {
      await wake(page);
      const answer = page.locator(".pr-bubble").filter({ hasText: a });
      await answer.waitFor();
      assert.equal(await page.locator(".pr-quote").innerText(), q);
      assert.equal(await page.getByText("뮤즈 답장 대기").count(), 0);
      assert.equal(await answer.count(), 1);
      assert.equal(await answer.textContent(), q + a);
      assert.equal(
        await page.evaluate(async () => {
          await document.fonts.ready;
          return (
            [...document.fonts].every((f) => f.status !== "error") &&
            [...document.fonts].some((f) => f.status === "loaded") &&
            document.body.scrollWidth <= innerWidth
          );
        }),
        true,
      );
    }
    assert.equal(await phoneField.inputValue(), "작성 중인 초안 123");
    await phone.getByLabel("내용 복사").last().tap();
    await phone.getByText("복사했어요.", { exact: true }).waitFor();
    assert.equal(copies.at(-1), a);
    await phoneField.fill("@뮤즈 휴대폰에서 보낸 글");
    await phone.getByRole("button", { name: "전송", exact: true }).tap();
    await phone.getByText("뮤즈 답장 대기").waitFor();
    await wake(pc);
    await pc.getByText("뮤즈 답장 대기").waitFor();
    const before = (await state(0)).messages;
    for (const [device, page] of [
      ["Windows", pc],
      ["Android", phone],
    ]) {
      await page.screenshot({ path: "artifacts/v1.7/sync-" + device + ".png" });
      await page.reload();
      await page.getByText("뮤즈 답장 대기").waitFor();
      assert.equal(await page.locator(".pr-entry").count(), before.length);
    }
    // Queue-only change, then a remote reset before the next read.
    await manage("revoke", { agent: "muse" });
    for (const page of [pc, phone]) {
      await wake(page);
      await page.getByText("뮤즈 답장 대기").waitFor({ state: "hidden" });
      assert.equal(await page.locator(".pr-entry").count(), before.length);
    }
    assert.ok(reads.some((r) => r.after > 0 && r.count === 0));
    await manage("clear");
    for (const page of [pc, phone]) {
      await wake(page);
      await page.locator(".pr-cards").waitFor();
      assert.equal(await page.locator(".pr-entry").count(), 0);
    }
    // Both devices catch up from an old cursor, then advance by two rows.
    const fresh = await pair("muse");
    for (const page of [pc, phone]) {
      await wake(page);
      await page.locator(".pr-bubble", { hasText: "ready" }).first().waitFor();
    }
    for (let i = 0; i < 76; i++)
      await exchange(fresh, "질문 " + i, "답변 " + i);
    async function compareWithFullState(page) {
      const expected = (await state()).messages.map((m) => m.text);
      assert.equal(expected.length, 150);
      await wake(page);
      await page.waitForFunction(
        (text) =>
          document.querySelector(".pr-entry:last-child .pr-bubble")?.lastChild
            ?.textContent === text,
        expected.at(-1),
      );
      const actual = await page
        .locator(".pr-bubble")
        .evaluateAll((nodes) => nodes.map((n) => n.lastChild.textContent));
      assert.deepEqual(actual, expected);
    }
    const keep = [];
    for (const page of [pc, phone]) {
      await compareWithFullState(page);
      keep.push(await page.locator(".pr-entry").nth(20).elementHandle());
      await page.locator(".pr-scroll").evaluate((el) => {
        el.scrollTop = Math.round(el.scrollHeight / 3);
        el.dispatchEvent(new Event("scroll"));
      });
    }
    await exchange(fresh, "새 질문", "마지막 답변");
    for (const [index, page] of [pc, phone].entries()) {
      await compareWithFullState(page);
      assert.equal(await keep[index].evaluate((el) => el.isConnected), true);
      assert.equal(
        await page
          .locator(".pr-scroll")
          .evaluate(
            (el) => el.scrollTop + el.clientHeight < el.scrollHeight - 120,
          ),
        true,
      );
    }
    // A recipient disappearing must never redirect an existing private draft.
    await pair("gemini");
    for (const page of [pc, phone]) {
      await wake(page);
      await page.locator(".pr-picks button").filter({hasText:"@뮤즈"}).click();
      await page.getByLabel("단톡방 메시지").fill("수신자 비공개 예제");
    }
    await manage("revoke",{agent:"muse"});
    const beforeLoss = (await state()).messages;
    for (const page of [pc, phone]) {
      await wake(page);
      await page.getByRole("alert").filter({hasText:"받는 대상을 다시 선택"}).waitFor();
      const input=page.getByLabel("단톡방 메시지");
      if(page===pc) await input.press("Enter");
      assert.equal(await page.locator(".pr-send").isDisabled(),true);
      assert.equal(await input.inputValue(),"수신자 비공개 예제");
      assert.equal(await page.locator('.pr-picks [aria-pressed="true"]').count(),0);
      assert.deepEqual((await state()).messages,beforeLoss);
    }
    await pc.locator(".pr-picks button").filter({hasText:"@제미니"}).click();
    await pcField.press("Enter");
    await pc.getByText("제미니 답장 대기").waitFor();
    const sentOnce = (await state()).messages.filter(m=>m.text==="수신자 비공개 예제");
    assert.equal(sentOnce.length,1);
    assert.deepEqual(sentOnce[0].targets,["gemini"]);
    console.log("PASS lost recipient blocks delivery until explicit re-selection");
    console.log(
      "PASS Windows and Android clients match all 150 visible rows after 152 new messages then 2 more, keeping reading position",
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS real bundle + memory relay: Windows keyboard, Android touch, reply/quote, draft, duplicate prevention, reconnect, revoke and reset",
    );
  } catch (error) {
    console.error({ errors, recentReads: reads.slice(-8) });
    throw error;
  } finally {
    await browser.close();
  }
}
