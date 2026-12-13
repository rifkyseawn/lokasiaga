import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { loadEnvConfig } from "@next/env";

async function main() {
  loadEnvConfig(process.cwd());
  const { getValidMagmaToken, feeds, downloadFeed, decodeFeed, UpstreamError } = await import("../src/lib/magma-client");
  const publicOnly = process.argv.includes("--public-only");
  const onlyArg = process.argv.find((arg) => arg.startsWith("--only="));
  const onlySet = onlyArg ? new Set(onlyArg.slice("--only=".length).split(",").filter(Boolean)) : null;
  const token = publicOnly ? "" : await getValidMagmaToken().catch((error: unknown) => {
    if (error instanceof UpstreamError) console.error(error.message);
    throw error;
  });
  const directory = join(process.cwd(), "data", "fixtures");
  await mkdir(directory, { recursive: true });
  let failed = 0;
  for (const feed of Object.keys(feeds) as (keyof typeof feeds)[]) {
    if (publicOnly && feed !== "cap" && feed !== "wms") continue;
    if (onlySet && !onlySet.has(feed)) continue;
    await delay(3_200);
    try {
      const text = await downloadFeed(feed, token, 0);
      decodeFeed(feed, text);
      const extension = feed === "cap" ? "xml" : "json";
      await writeFile(join(directory, feed + "." + extension), text, "utf8");
      console.log("Captured " + feed);
    } catch {
      failed++;
      console.error("Could not capture " + feed);
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch(() => {
  console.error("Fixture capture could not start. Check the official MAGMA credentials and PostgreSQL connection.");
  process.exitCode = 1;
}).finally(async () => {
  const { db } = await import("../src/db");
  await db.$client.end();
});
