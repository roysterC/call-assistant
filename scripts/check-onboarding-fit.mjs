/**
 * Does every set-up step fit one phone screen? Walks onboarding as a salon
 * still setting up and fails if a step scrolls at 390×664: a recent iPhone
 * in Safari, or inside Instagram's browser, after their bars. The services
 * list, once it has rows, is the one place allowed to scroll. The iPhone SE
 * (375×548) is reported, not failed.
 *
 *   EMAIL=owner@example.test PASSWORD=… node scripts/check-onboarding-fit.mjs
 *
 * Needs Playwright with Chromium (not a dependency of the app; `npx playwright
 * install chromium` where it is missing) and the app running (BASE_URL,
 * default http://localhost:3000). The account must be an owner whose salon
 * has not finished setting up. It saves the steps as it goes, as Next does,
 * so the second size sees services already listed (the ways in are measured
 * at the first). A step whose Next is refused fails the run.
 */

import { createRequire } from "node:module";

// Through require, so a Playwright installed globally (NODE_PATH) is found too.
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const { EMAIL, PASSWORD } = process.env;
if (!EMAIL || !PASSWORD) {
  console.error("Set EMAIL and PASSWORD for an owner still setting up.");
  process.exit(2);
}

const SIZES = [
  { name: "iPhone in Safari or Instagram", width: 390, height: 664, must: true },
  { name: "iPhone SE in Safari", width: 375, height: 548, must: false },
];

/** How far the step's page scrolls past the screen, in px (0 when it fits). */
const overflow = (page) =>
  page.evaluate(() => {
    const scroller = document.querySelector("main")?.parentElement;
    return scroller ? Math.max(0, scroller.scrollHeight - scroller.clientHeight) : 0;
  });

const browser = await chromium.launch();
let failed = false;
const results = [];
// Every step but the services list is measured; the walk saves as it goes,
// so the first size walks and the second looks at the same steps again.
for (const size of SIZES) {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/onboarding/, { timeout: 20000 });
  await page.waitForSelector("h1");
  // Back to the first step, however far a previous run got.
  for (let i = 0; i < 8 && (await page.getByRole("button", { name: /^(Back|Quay lại)$/ }).count()); i++) {
    await page.getByRole("button", { name: /^(Back|Quay lại)$/ }).first().click();
    await page.waitForTimeout(300);
  }
  for (let i = 0; i < 8; i++) {
    const title = (await page.textContent("h1"))?.trim() ?? "?";
    const rows = await page.locator("input[id^=price-]").count();
    const over = await overflow(page);
    // The services list may scroll once it has rows; the ways in may not.
    const allowed = rows > 0;
    results.push({ size: size.name, step: title, over, allowed });
    if (over > 0 && size.must && !allowed) failed = true;
    if (await page.getByTestId("services-ways").count()) {
      await page.getByRole("button", { name: /Start from a list|Chọn từ danh sách/ }).click();
      await page.getByTestId("starter-kind-nails").click();
      await page.getByTestId("starter-item").first().click();
      await page.getByTestId("starter-add").click();
      await page.waitForTimeout(300);
      continue;
    }
    // A team: "Just me" when nobody is on it yet (it keeps anyone already added).
    const justMe = page.getByRole("button", { name: /^(Just me|Chỉ mình tôi)/ });
    if ((await justMe.count()) && !(await page.locator("main ul li").count())) await justMe.click();
    if (await page.locator("#salon-name").count()) break; // the summary: measured, not finished
    await page.click("#onboarding-next");
    await page.waitForTimeout(700);
    // Next refused: the steps after it would go unmeasured, so that is a failure.
    if (((await page.textContent("h1"))?.trim() ?? "?") === title) {
      results.push({ size: size.name, step: `${title} (Next refused: stopped here)`, over: 1, allowed: false });
      failed = true;
      break;
    }
  }
  await context.close();
}
await browser.close();

for (const r of results) {
  const verdict = r.over === 0 ? "fits" : r.allowed ? `scrolls ${r.over}px (allowed: the list)` : `scrolls ${r.over}px`;
  console.log(`${r.size.padEnd(30)} ${r.step.padEnd(28)} ${verdict}`);
}
if (failed) {
  console.error("\nA step scrolls on a recent iPhone: it should fit one screen.");
  process.exit(1);
}
