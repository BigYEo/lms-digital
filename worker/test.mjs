// Tests locaux du Worker avec une base D1 simulée : node worker/test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./src/index.js", import.meta.url), "utf8")
  .replace('import courriels from "../../data/courriels.json";', "const courriels = " + readFileSync(new URL("../data/courriels.json", import.meta.url), "utf8") + ";");
const mod = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));
const W = mod.default;

const rows = [];
const DB = { prepare(sql) { return { _a: [], bind(...a) { this._a = a; return this; },
  async first() { if (sql.startsWith("SELECT COUNT")) return { n: rows.filter(r => r.ip_hash === this._a[0] && r.recu > this._a[1]).length }; },
  async run() { if (sql.startsWith("INSERT")) { if (rows.some(r => r.id === this._a[0])) return { meta: { changes: 0 } }; rows.push({ id: this._a[0], recu: this._a[1], statut: "nouvelle", entreprise: this._a[2], nom: this._a[3], contact: this._a[4], region: this._a[5], total: this._a[6], mensuel: this._a[7], donnees: this._a[8], ip_hash: this._a[9] }); return { meta: { changes: 1 } }; }
    if (sql.startsWith("UPDATE")) { const r = rows.find(x => x.id === this._a[1]); if (r) r.statut = this._a[0]; return { meta: { changes: r ? 1 : 0 } }; }
    if (sql.startsWith("DELETE")) { return { meta: {} }; } },
  async all() { return { results: [...rows].sort((a, b) => b.recu.localeCompare(a.recu)) }; } }; } };
const sent = [];
globalThis.fetch = async (u, o) => { sent.push(JSON.parse(o.body)); return new Response("{}", { status: 201 }); };
const env = { DB, ALLOWED_ORIGINS: "https://lmsdigital.ca,https://bigyeo.github.io", ADMIN_KEY: "cle-test-123456", SEL_IP: "sel", NOTIFIER: "info@lmsdigital.ca" };
const waits = []; const ctx = { waitUntil: p => waits.push(p) };
const req = (body, o = {}) => new Request("https://api.lmsdigital.ca/demande", { method: "POST", headers: { "Content-Type": "application/json", "Origin": "https://lmsdigital.ca", "CF-Connecting-IP": "1.2.3.4", ...(o.h || {}) }, body: typeof body === "string" ? body : JSON.stringify(body) });
const bonne = { entreprise: "Toitures Gagnon", nom: "Marc Gagnon", contact: "marc@exemple.ca", metier: "Toiture : Site vitrine", message: "Bonjour", options: "Galerie",
  projet: { ref: "LMS-261216-AB12", region: "QC", totaux: { avant_taxes: 128, economie: 200, mensuel: 15 } } };

let r = await W.fetch(req(bonne), env, ctx); let j = await r.json();
assert.equal(r.status, 201); assert.equal(j.ref, "LMS-261216-AB12"); assert.equal(rows.length, 1);
assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://lmsdigital.ca");
await Promise.all(waits); assert.equal(sent.length, 0, "sans ZEPTO_TOKEN, aucun courriel");

r = await W.fetch(req(bonne), env, ctx); j = await r.json(); assert.equal(j.doublon, true);
r = await W.fetch(req(bonne, { h: { Origin: "https://malveillant.example" } }), env, ctx); assert.equal(r.status, 403);
r = await W.fetch(req({ ...bonne, nom: "" }), env, ctx); assert.equal(r.status, 400);
r = await W.fetch(req("{pas du json"), env, ctx); assert.equal(r.status, 400);
r = await W.fetch(req("x".repeat(70000)), env, ctx); assert.equal(r.status, 413);
r = await W.fetch(req({ ...bonne, site_web: "spam", projet: { ref: "LMS-261216-ZZZ9" } }), env, ctx); j = await r.json(); assert.equal(j.ok, true); assert.equal(rows.length, 1, "le piège n'enregistre rien");
for (let i = 0; i < 6; i++) { r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-X00" + i } }), env, ctx); }
assert.equal(r.status, 429, "limite par IP");
r = await W.fetch(new Request("https://api.lmsdigital.ca/demande", { method: "OPTIONS", headers: { Origin: "https://bigyeo.github.io" } }), env, ctx); assert.equal(r.status, 204);

// Courriels avec ZeptoMail
const env2 = { ...env, ZEPTO_TOKEN: "Zoho-enczapikey test" }; waits.length = 0;
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-ZEP1", totaux: { avant_taxes: 79 } } }, { h: { "CF-Connecting-IP": "5.6.7.8" } }), env2, ctx);
await Promise.all(waits); assert.equal(sent.length, 2);
assert.match(sent[0].subject, /LMS-261216-ZEP1/); assert.match(sent[0].textbody, /Bonjour Marc/); assert.match(sent[0].textbody, /13952983 Canada inc\./);
assert.equal(sent[1].to[0].email_address.address, "info@lmsdigital.ca");

// Administration
r = await W.fetch(new Request("https://api.lmsdigital.ca/admin/demandes"), env, ctx); assert.equal(r.status, 401);
r = await W.fetch(new Request("https://api.lmsdigital.ca/admin/demandes", { headers: { Authorization: "Bearer cle-test-123456" } }), env, ctx); j = await r.json();
assert.equal(j.demandes.length, rows.length); assert.equal(typeof j.demandes[0].donnees, "object");
r = await W.fetch(new Request("https://api.lmsdigital.ca/admin/statut", { method: "POST", headers: { Authorization: "Bearer cle-test-123456", "Content-Type": "application/json" }, body: JSON.stringify({ id: "LMS-261216-AB12", statut: "maquette" }) }), env, ctx);
assert.equal(r.status, 200); assert.equal(rows.find(x => x.id === "LMS-261216-AB12").statut, "maquette");
r = await W.fetch(new Request("https://api.lmsdigital.ca/admin"), env, ctx); assert.match(await r.text(), /Demandes reçues/);
assert.ok(!rows.some(x => "ip" in x) && rows.every(x => /^[0-9a-f]{64}$/.test(x.ip_hash)), "jamais d'IP en clair");
console.log("Tous les tests passent :", rows.length, "demandes,", sent.length, "courriels simulés");
