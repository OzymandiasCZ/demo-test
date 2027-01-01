// Spustí sestavenou appku proti falešnému Supabase a ověří, že funguje.
// Před testem je potřeba `npm run build`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

const APP_PORT = 4310;
const base = `http://127.0.0.1:${APP_PORT}`;
const notes = [{ id: 1, text: "Ahoj <script>alert(1)</script>", created_at: "2026-01-01T10:00:00Z" }];
let failDb = false;
const requests = [];
let db, app;

before(async () => {
  db = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    res.setHeader("content-type", "application/json");
    if (failDb) {
      res.statusCode = 500;
      return res.end(JSON.stringify({ message: "tajná chyba databáze" }));
    }
    res.end(JSON.stringify(notes));
  });
  await new Promise((done) => db.listen(0, "127.0.0.1", done));
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(APP_PORT)], {
    env: {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${db.address().port}`,
      SUPABASE_URL: `http://127.0.0.1:${db.address().port}`,
      SUPABASE_SERVICE_ROLE_KEY: "testovaci-hodnota",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(base);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error("Appka nenaběhla. Proběhl npm run build?");
});

after(() => {
  app?.kill();
  db?.close();
});

test("stránka ukáže poznámky z databáze a formulář", async () => {
  const res = await fetch(base);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /Ahoj/);
  assert.match(html, /name="text"/);
  assert.ok(requests.some((r) => r.method === "GET" && r.url.startsWith("/rest/v1/notes")));
});

test("text poznámky se nevykoná jako kód", async () => {
  const html = await (await fetch(base)).text();
  assert.ok(!html.includes("<script>alert(1)</script>"));
});

test("klíč k databázi se nedostane do stránky", async () => {
  const html = await (await fetch(base)).text();
  assert.ok(!html.includes("testovaci-hodnota"));
});

test("odpovědi mají bezpečnostní hlavičky", async () => {
  const { headers } = await fetch(base);
  assert.equal(headers.get("x-frame-options"), "DENY");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.match(headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(headers.get("x-powered-by"), null);
});

test("při chybě databáze stránka běží a neprozradí podrobnosti", async () => {
  failDb = true;
  const html = await (await fetch(base)).text();
  failDb = false;
  assert.match(html, /Nepodařilo se načíst poznámky/);
  assert.ok(!html.includes("tajná chyba databáze"));
});
