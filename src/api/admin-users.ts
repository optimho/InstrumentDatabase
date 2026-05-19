import { Hono } from "hono";
import { getSession } from "../../lib/session";
import { query, get, run } from "../../lib/db";
import { nanoid } from "nanoid";

const adminUsers = new Hono();

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  emailVerified: number;
  createdAt: string;
}

function isAdmin(session: Awaited<ReturnType<typeof getSession>>) {
  return (session?.user as any)?.role === "admin";
}

async function hashPassword(password: string): Promise<string> {
  const { scryptAsync } = await import("@noble/hashes/scrypt.js");
  const config = { N: 16384, r: 16, p: 1, dkLen: 64 };
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = Array.from(saltBytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  const key = await scryptAsync(password.normalize("NFKC"), salt, {
    N: config.N, r: config.r, p: config.p, dkLen: config.dkLen,
    maxmem: 128 * config.N * config.r * 2,
  });
  const keyHex = Array.from(key as Uint8Array).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${salt}:${keyHex}`;
}

// GET /api/admin/users
adminUsers.get("/", async (c) => {
  const session = await getSession(c.req.raw);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  if (!isAdmin(session)) return c.json({ error: "Forbidden" }, 403);

  const users = await query<UserRow>(
    "SELECT id, name, email, role, emailVerified, createdAt FROM user ORDER BY createdAt"
  );
  return c.json(users);
});

// POST /api/admin/users
adminUsers.post("/", async (c) => {
  const session = await getSession(c.req.raw);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  if (!isAdmin(session)) return c.json({ error: "Forbidden" }, 403);

  const body = await c.req.json();
  if (!body.name?.trim()) return c.json({ error: "name is required" }, 400);
  if (!body.email?.trim()) return c.json({ error: "email is required" }, 400);
  if (!body.password || body.password.length < 6) return c.json({ error: "password must be at least 6 characters" }, 400);

  const existing = await get<UserRow>("SELECT id FROM user WHERE email = ?", [body.email.trim()]);
  if (existing) return c.json({ error: "A user with that email already exists" }, 400);

  const id = nanoid();
  const accountId = nanoid();
  const hash = await hashPassword(body.password);
  const role = body.role === "admin" ? "admin" : "user";

  await run(
    "INSERT INTO user (id, name, email, emailVerified, role) VALUES (?, ?, ?, 1, ?)",
    [id, body.name.trim(), body.email.trim(), role]
  );
  await run(
    "INSERT INTO account (id, accountId, providerId, userId, password) VALUES (?, ?, 'credential', ?, ?)",
    [accountId, accountId, id, hash]
  );

  return c.json({ id, name: body.name.trim(), email: body.email.trim(), role }, 201);
});

// PUT /api/admin/users/:uid
adminUsers.put("/:uid", async (c) => {
  const session = await getSession(c.req.raw);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  if (!isAdmin(session)) return c.json({ error: "Forbidden" }, 403);

  const uid = c.req.param("uid");
  const user = await get<{ id: string }>("SELECT id FROM user WHERE id = ?", [uid]);
  if (!user) return c.json({ error: "Not found" }, 404);

  const body = await c.req.json();
  const fields: string[] = [];
  const values: unknown[] = [];

  if (body.name?.trim()) { fields.push("name = ?"); values.push(body.name.trim()); }
  if (body.role === "admin" || body.role === "user") { fields.push("role = ?"); values.push(body.role); }

  if (fields.length === 0) return c.json({ error: "No valid fields to update" }, 400);

  values.push(uid);
  await run(`UPDATE user SET ${fields.join(", ")} WHERE id = ?`, values);
  return c.json({ ok: true });
});

// DELETE /api/admin/users/:uid
adminUsers.delete("/:uid", async (c) => {
  const session = await getSession(c.req.raw);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  if (!isAdmin(session)) return c.json({ error: "Forbidden" }, 403);

  const uid = c.req.param("uid");

  if (uid === session.user.id) return c.json({ error: "You cannot delete your own account" }, 400);

  const user = await get<{ id: string }>("SELECT id FROM user WHERE id = ?", [uid]);
  if (!user) return c.json({ error: "Not found" }, 404);

  await run("DELETE FROM user WHERE id = ?", [uid]);
  return c.json({ ok: true });
});

// POST /api/admin/users/:uid/reset-password
adminUsers.post("/:uid/reset-password", async (c) => {
  const session = await getSession(c.req.raw);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  if (!isAdmin(session)) return c.json({ error: "Forbidden" }, 403);

  const uid = c.req.param("uid");
  const user = await get<{ id: string }>("SELECT id FROM user WHERE id = ?", [uid]);
  if (!user) return c.json({ error: "Not found" }, 404);

  const body = await c.req.json();
  if (!body.password || body.password.length < 6) return c.json({ error: "Password must be at least 6 characters" }, 400);

  const hash = await hashPassword(body.password);
  await run(
    "UPDATE account SET password = ? WHERE userId = ? AND providerId = 'credential'",
    [hash, uid]
  );
  return c.json({ ok: true });
});

export default adminUsers;
