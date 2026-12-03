/** Local built-Worker regression. See docs/markdown-diagrams.md for fixture setup.
 * Fixture Worker is test-only, denies external fetches, and uses normal app routes.
 * Usage: npx tsx tests/http/check-prose-diagrams.ts 8799
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const port = Number(process.argv[2] ?? 8799);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid local port");
const host = "simplrepos.com",
  origin = `https://${host}`;
const evidence = await mkdtemp("/tmp/simplerepos-prose-evidence-");
const browser = await chromium.launch({
  args: [
    "--no-proxy-server",
    `--host-resolver-rules=MAP ${host} 127.0.0.1:${port}, MAP * ~NOTFOUND`,
  ],
});
try {
  for (const viewport of [
    { width: 976, height: 954 },
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    const context = await browser.newContext({
      viewport,
      ignoreHTTPSErrors: true,
      javaScriptEnabled: false,
    });
    const external: string[] = [];
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin !== origin) {
        external.push(new URL(route.request().url()).hostname);
        return route.abort();
      }
      return route.request().method() === "GET" ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    for (const path of [
      "/about",
      `/docs-fixture/docs?rev=${"a".repeat(40)}`,
      `/docs-fixture/docs/tree/docs/SCHEMA.md?rev=${"a".repeat(40)}`,
    ]) {
      const response = await page.goto(origin + path);
      assert.equal(response?.status(), 200);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
        true,
        path,
      );
      if (path === "/about") {
        const article = page.locator(".about-page"),
          svg = article.locator("svg");
        await expect(svg).toHaveCount(1);
        await expect(svg).toHaveAttribute("role", "img");
        await expect(svg.locator("rect")).toHaveCount(4);
        await expect(svg.locator("path")).toHaveCount(2);
        const h1 = await article.locator("h1").boundingBox(),
          lead = await article.locator(":scope > p").first().boundingBox();
        assert.ok(h1 && lead && lead.y - h1.y - h1.height >= 15);
        await expect(article.locator("h2")).toHaveText([
          "Why",
          "System design",
          "Limits and recovery",
          "Git over HTTPS",
          "Agent guidance",
        ]);
        await expect(article.locator("#system-design")).toHaveText("System design");
        assert.ok(
          await svg
            .locator(".architecture-details text")
            .first()
            .evaluate((el) => {
              const s = el as SVGGraphicsElement;
              return parseFloat(getComputedStyle(s).fontSize) * (s.getScreenCTM()?.a ?? 0) >= 12;
            }),
        );
        await expect(
          article.getByRole("link", { name: "Cloudflare Artifacts", exact: true }),
        ).toHaveAttribute("href", "https://developers.cloudflare.com/artifacts/");
        await page.screenshot({
          path: join(evidence, `${viewport.width}-about.png`),
          fullPage: true,
        });
      } else {
        const diagrams = page.locator(".mermaid-diagram");
        await expect(diagrams).toHaveCount(1);
        await expect(diagrams.first()).toContainText("Schema.toRepresentation");
        await expect(diagrams.first().locator("svg polyline")).toHaveCount(11);
        await expect(
          diagrams
            .first()
            .locator("svg text")
            .filter({ hasText: /^live Document$/ }),
        ).toHaveCount(1);
        await expect(page.locator("pre > code.language-mermaid")).toHaveCount(2);
        await expect(page.locator("pre > code.language-mermaid").first()).toContainText(
          "classDiagram",
        );
        assert.equal(
          await page
            .locator(
              ".mermaid-diagram svg style, .mermaid-diagram svg script, .mermaid-diagram svg foreignObject, .mermaid-diagram svg image",
            )
            .count(),
          0,
        );
        const first = diagrams.first().locator(".diagram-viewport");
        await first.focus();
        assert.equal(await first.evaluate((el) => document.activeElement === el), true);
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        assert.equal(await first.evaluate((el) => document.activeElement === el), true);
        assert.equal(await first.evaluate((el) => getComputedStyle(el).outlineWidth), "2px");
        if (await first.evaluate((el) => el.scrollWidth > el.clientWidth)) {
          await page.keyboard.press("ArrowRight");
          await expect.poll(() => first.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
        }
        await page.screenshot({
          path: join(
            evidence,
            `${viewport.width}-${path.includes("/tree/") ? "file" : "readme"}-diagram.png`,
          ),
        });
        await diagrams.first().getByText("Diagram source", { exact: true }).click();
        await expect(diagrams.first().locator("details")).toHaveAttribute("open", "");
        if (path.includes("/tree/")) {
          await expect(page.getByRole("article", { name: "Markdown preview" })).toBeVisible();
          await page.locator("details.markdown-source > summary").click();
          await expect(page.locator("details.markdown-source code")).toContainText("classDiagram");
          const raw = await page
            .getByRole("link", { name: "Raw", exact: true })
            .getAttribute("href");
          assert.match(raw ?? "", /rev=a{40}&path=docs&path=SCHEMA.md/);
          const downloadEvent = page.waitForEvent("download");
          await page.getByRole("link", { name: "Raw", exact: true }).click();
          const download = await downloadEvent;
          const downloaded = await download.path();
          assert.ok(downloaded);
          const bytes = await readFile(downloaded);
          assert.equal(bytes.length, 238799);
          assert.equal(
            createHash("sha256").update(bytes).digest("hex"),
            "6d8b920e8a142d16f5995188abd9cdc08d9e4ed7d3702fb08a49214862132055",
          );
        }
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
          true,
        );
      }
    }
    assert.deepEqual(external, []);
    await context.close();
    console.log(
      `PASS About and real 238799-byte Markdown README/file, fallback, source/raw, no overflow or external requests at ${viewport.width}`,
    );
  }
  console.log(`Evidence: ${evidence}`);
} finally {
  await browser.close();
}
