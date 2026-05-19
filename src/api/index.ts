import { Hono } from "hono";
import adminUsers from "./admin-users";
import adminDb from "./admin-db";

const api = new Hono();
api.route("/admin/users", adminUsers);
api.route("/admin/db", adminDb);

export default api;
