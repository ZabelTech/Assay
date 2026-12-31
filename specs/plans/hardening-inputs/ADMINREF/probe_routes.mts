import { Hono } from "hono";
const app = new Hono();
app.use("*", async (_c, next) => next());
app.use("/admin/api/*", async (_c, next) => next());
app.get("/admin/api/claims", (c) => c.text("x"));
app.get("/admin/api/claims", (c) => c.text("dup"));
app.post("/admin/api/claims/:id", (c) => c.text("x"));
console.log(app.routes.map((r) => `${r.method} ${r.path}`).join(" | "));
