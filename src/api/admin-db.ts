import { Hono } from "hono";
import { readdirSync, statSync, existsSync, mkdirSync } from "node:fs";
import { join, relative, dirname } from "path";
import { zipSync, unzipSync, type Zippable } from "fflate";
import { getSession } from "../../lib/session";
import { query, run, closeDb } from "../../lib/db";

const adminDb = new Hono();

function isAdmin(session: Awaited<ReturnType<typeof getSession>>) {
  return (session?.user as any)?.role === "admin";
}

async function collectFiles(dir: string, root: string): Promise<Zippable> {
  const result: Zippable = {};
  if (!existsSync(dir)) return result;

  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const rel = relative(root, full).replace(/\\/g, "/");
    if (statSync(full).isDirectory()) {
      Object.assign(result, await collectFiles(full, root));
    } else {
      result[rel] = await Bun.file(full).bytes();
    }
  }
  return result;
}

const SQLITE_MAGIC = "SQLite format 3\x00";

// No domain tables in the starter — add application tables here as they are created.
// Preserved: user, account, session, verification (auth tables)
const TABLES_TO_CLEAR: string[] = [];

// GET /api/admin/db/backup
adminDb.get("/backup", async (c) => {
  const session = await getSession(c.req.raw);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  if (!isAdmin(session)) return c.json({ error: "Forbidden" }, 403);

  await query("PRAGMA wal_checkpoint(TRUNCATE)");

  const uploadsDir = join(process.cwd(), "public", "uploads");

  const zipContents: Zippable = {
    "app.db": await Bun.file("data/app.db").bytes(),
    ...await collectFiles(uploadsDir, join(process.cwd(), "public")),
  };

  const zipped = zipSync(zipContents);
  const date = new Date().toISOString().slice(0, 10);
  const filename = `app-db-backup-${date}.zip`;

  return new Response(zipped, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(zipped.length),
    },
  });
});

// POST /api/admin/db/restore
adminDb.post("/restore", async (c) => {
  const session = await getSession(c.req.raw);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  if (!isAdmin(session)) return c.json({ error: "Forbidden" }, 403);

  const formData = await c.req.formData();
  const file = formData.get("file") as File | null;
  if (!file) return c.json({ error: "No file provided" }, 400);

  const buffer = Buffer.from(await file.arrayBuffer());

  let entries: ReturnType<typeof unzipSync>;
  try {
    entries = unzipSync(new Uint8Array(buffer));
  } catch {
    return c.json({ error: "File is not a valid zip archive. Upload a backup created by the Download Backup button." }, 400);
  }

  const dbBytes = entries["app.db"];
  if (!dbBytes) {
    return c.json({ error: "Zip does not contain app.db — this does not look like a valid backup." }, 400);
  }

  const magic = Buffer.from(dbBytes.subarray(0, 16)).toString("binary");
  if (magic !== SQLITE_MAGIC) {
    return c.json({ error: "app.db inside the zip is not a valid SQLite database." }, 400);
  }

  closeDb();
  await Bun.write("data/app.db", dbBytes);

  const uploadsRoot = join(process.cwd(), "public");
  for (const [entryPath, bytes] of Object.entries(entries)) {
    if (!entryPath.startsWith("uploads/")) continue;
    const dest = join(uploadsRoot, entryPath);
    mkdirSync(dirname(dest), { recursive: true });
    await Bun.write(dest, bytes);
  }

  return c.json({ ok: true, message: "Backup restored successfully" });
});

// POST /api/admin/db/clear
adminDb.post("/clear", async (c) => {
  const session = await getSession(c.req.raw);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  if (!isAdmin(session)) return c.json({ error: "Forbidden" }, 403);

  const body = await c.req.json();
  if (body.confirm !== "CLEAR") {
    return c.json({ error: "Confirmation required" }, 400);
  }

  await run("PRAGMA foreign_keys=OFF");
  for (const table of TABLES_TO_CLEAR) {
    await run(`DELETE FROM ${table}`);
  }
  await run("PRAGMA foreign_keys=ON");
  await run("VACUUM");

  return c.json({ ok: true, message: "Database cleared successfully" });
});

export default adminDb;
