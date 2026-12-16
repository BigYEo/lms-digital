/**
 * LMS Digital — réception des demandes du configurateur et paiements (Cloudflare Worker).
 *
 * POST /demande              reçoit la demande du site (JSON), la valide, l'enregistre (D1),
 *                            puis envoie les courriels (ZeptoMail) si ZEPTO_TOKEN est configuré.
 * GET  /admin                page privée : demandes, factures, boutons de facturation (clé ADMIN_KEY).
 * GET  /admin/demandes       même liste en JSON, avec les factures (en-tête Authorization: Bearer <ADMIN_KEY>).
 * POST /admin/statut         change le statut d'une demande (nouvelle, maquette, soumission, client, fermee).
 * POST /admin/stripe/sync    synchronise le catalogue (data/catalogue.json) vers Stripe, par lots.
 * POST /admin/facturer       crée et envoie la facture Stripe d'une demande (depot, solde ou complet).
 * POST /admin/abonner        démarre les forfaits mensuels d'une demande (abonnement Stripe).
 * POST /stripe/webhook       événements Stripe (facture payée, échec…) : met à jour les factures et la demande.
 * GET  /sante                vérification simple.
 * Tâches planifiées          07 h 17 UTC : détruit les demandes non retenues de plus de 12 mois (politique de confidentialité).
 *                            Aux 5 minutes : synchronise le catalogue vers Stripe, un lot à la fois, seulement s'il a changé
 *                            (et passe aux prix réguliers après la fin des prix de lancement).
 *
 * Secrets (jamais dans le code) : ADMIN_KEY, SEL_IP, ZEPTO_TOKEN (optionnel),
 *                                 STRIPE_KEY (clé restreinte), STRIPE_WEBHOOK_SECRET.
 * Variables (non secrètes) : TPS_NO, TVQ_NO (numéros de taxes imprimés sur les factures).
 */
import courriels from "../../data/courriels.json";
import catalogue from "../../data/catalogue.json";
import { synchroniser, facturer, abonner, verifierSignature, lignesProjet, enSolde, ErreurStripe } from "./stripe.js";

const STATUTS = ["nouvelle", "maquette", "soumission", "client", "fermee"];
const MAX_OCTETS = 64 * 1024;
const LIMITE_PAR_IP = 5;          // demandes par tranche de 10 minutes
const RETENTION_JOURS = 365;

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });

function origines(env) {
  return String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
}
function cors(req, env) {
  const o = req.headers.get("Origin") || "";
  if (!origines(env).includes(o)) return null;
  return { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
}

const texte = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const estCourriel = s => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(s);

export function valider(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return { erreur: "Format invalide." };
  const out = {
    entreprise: texte(d.entreprise, 160),
    nom: texte(d.nom, 120),
    contact: texte(d.contact, 160),
    metier: texte(d.metier, 200),
    message: texte(d.message, 2000),
    options: texte(d.options, 1000),
    piege: texte(d.site_web, 200)
  };
  if (!out.entreprise || !out.nom || !out.contact) return { erreur: "Entreprise, nom et coordonnées sont obligatoires." };
  const p = d.projet && typeof d.projet === "object" && !Array.isArray(d.projet) ? d.projet : {};
  const ref = typeof p.ref === "string" && /^LMS-\d{6}-[A-Z0-9]{4}$/.test(p.ref) ? p.ref : null;
  const tot = p.totaux && typeof p.totaux === "object" ? p.totaux : {};
  const n = x => (typeof x === "number" && isFinite(x) && x >= 0 && x < 1e6 ? Math.round(x * 100) / 100 : null);
  out.projet = p;
  out.ref = ref;
  out.region = p.region === "ON" ? "ON" : "QC";
  out.total = n(tot.avant_taxes);
  out.economie = n(tot.economie);
  out.mensuel = n(tot.mensuel);
  return { demande: out };
}

async function hacher(texteBrut, sel) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(sel || "") + "|" + texteBrut));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function nouvelleRef() {
  const d = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const r = crypto.getRandomValues(new Uint8Array(4));
  return "LMS-" + d + "-" + [...r].map(x => a[x % a.length]).join("");
}

const argent = v => (v == null ? "—" : new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(v));
function remplir(modele, vars) {
  return modele.replace(/\{([a-z_]+)\}/g, (m, k) => (k in vars && vars[k] != null && vars[k] !== "" ? String(vars[k]) : m));
}

async function envoyerCourriel(env, { a, nom, objet, corps }) {
  if (!env.ZEPTO_TOKEN) return { saute: true };
  const r = await fetch(env.ZEPTO_API || "https://api.zeptomail.com/v1.1/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json", "Authorization": env.ZEPTO_TOKEN },
    body: JSON.stringify({
      from: { address: courriels.expediteur.adresse, name: courriels.expediteur.nom },
      reply_to: [{ address: courriels.expediteur.repondre_a, name: courriels.expediteur.nom }],
      to: [{ email_address: { address: a, name: nom || a } }],
      subject: objet,
      textbody: corps
    })
  });
  return { ok: r.ok, status: r.status };
}

async function notifier(env, d) {
  const mod = id => courriels.modeles.find(m => m.id === id);
  const vars = {
    prenom: d.nom.split(/\s+/)[0], entreprise: d.entreprise, code: d.ref, depart: d.metier || "—",
    total_avant_taxes: argent(d.total), economie: argent(d.economie)
  };
  const pied = "\n\n" + remplir(courriels.pied, vars);
  const taches = [];
  if (estCourriel(d.contact)) {
    const m = mod("accuse_reception");
    taches.push(envoyerCourriel(env, { a: d.contact, nom: d.nom, objet: remplir(m.objet, vars), corps: remplir(m.texte, vars) + pied }));
  }
  const interne = [
    `Nouvelle demande ${d.ref}`, "",
    `Entreprise : ${d.entreprise}`, `Nom : ${d.nom}`, `Contact : ${d.contact}`, `Région : ${d.region}`,
    `Point de départ : ${d.metier || "—"}`, `Options : ${d.options || "—"}`,
    `Total avant taxes : ${argent(d.total)} · mensuel ${argent(d.mensuel)}`, "",
    `Message : ${d.message || "—"}`
  ].join("\n");
  taches.push(envoyerCourriel(env, { a: env.NOTIFIER || courriels.expediteur.adresse, nom: "LMS Digital", objet: `Nouvelle demande ${d.ref} · ${d.entreprise}`, corps: interne }));
  return Promise.allSettled(taches);
}

async function recevoir(req, env, ctx) {
  const h = cors(req, env);
  if (!h) return json({ ok: false, erreur: "Origine non autorisée." }, 403);
  if (!(req.headers.get("Content-Type") || "").includes("application/json")) return json({ ok: false, erreur: "JSON attendu." }, 415, h);
  const brut = await req.text();
  if (brut.length > MAX_OCTETS) return json({ ok: false, erreur: "Demande trop volumineuse." }, 413, h);
  let d; try { d = JSON.parse(brut); } catch { return json({ ok: false, erreur: "JSON invalide." }, 400, h); }
  const { demande, erreur } = valider(d);
  if (erreur) return json({ ok: false, erreur }, 400, h);
  const ref = demande.ref || nouvelleRef();
  if (demande.piege) return json({ ok: true, ref }, 200, h);       // robot : on fait semblant

  const ip = req.headers.get("CF-Connecting-IP") || "inconnue";
  const ipHash = await hacher(ip, env.SEL_IP);
  const depuis = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM demandes WHERE ip_hash = ?1 AND recu > ?2").bind(ipHash, depuis).first();
  if (n >= LIMITE_PAR_IP) return json({ ok: false, erreur: "Trop de demandes. Réessayez dans quelques minutes." }, 429, h);

  const recu = new Date().toISOString();
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO demandes (id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees, ip_hash) VALUES (?1, ?2, 'nouvelle', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"
  ).bind(ref, recu, demande.entreprise, demande.nom, demande.contact, demande.region, demande.total, demande.mensuel,
    JSON.stringify({ ...demande.projet, metier: demande.metier, message: demande.message, options_texte: demande.options }), ipHash).run();
  if (res.meta && res.meta.changes === 0) return json({ ok: true, ref, doublon: true }, 200, h);

  ctx.waitUntil(notifier(env, { ...demande, ref }).catch(() => {}));
  return json({ ok: true, ref }, 201, h);
}

/* ------------------------------------------------------------------ administration */
async function autorise(req, env) {
  const a = req.headers.get("Authorization") || "";
  const cle = a.startsWith("Bearer ") ? a.slice(7) : "";
  if (!env.ADMIN_KEY || !cle || cle.length !== env.ADMIN_KEY.length) return false;
  const [x, y] = await Promise.all([hacher(cle, "admin"), hacher(env.ADMIN_KEY, "admin")]);
  return x === y;
}
let tablesPretes = false;
async function assurerTables(env) {
  if (tablesPretes) return;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS factures (id TEXT PRIMARY KEY, demande TEXT NOT NULL, type TEXT NOT NULL, statut TEXT NOT NULL, montant REAL, url TEXT, numero TEXT, client TEXT, cree TEXT NOT NULL)").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_factures_demande ON factures (demande)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS etat (cle TEXT PRIMARY KEY, valeur TEXT)").run();
  tablesPretes = true;
}
const SQL_FACTURE = "INSERT INTO factures (id, demande, type, statut, montant, url, numero, client, cree) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) " +
  "ON CONFLICT(id) DO UPDATE SET statut = excluded.statut, montant = COALESCE(excluded.montant, factures.montant), url = COALESCE(excluded.url, factures.url), numero = COALESCE(excluded.numero, factures.numero)";
const enregistrerFacture = (env, f) => env.DB.prepare(SQL_FACTURE)
  .bind(f.id, f.demande, f.type, f.statut, f.montant ?? null, f.url || null, f.numero || null, f.client || null, f.cree || new Date().toISOString()).run();
async function lireDemande(env, id) {
  const r = await env.DB.prepare("SELECT id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees FROM demandes WHERE id = ?1").bind(id).first();
  return r ? { ...r, donnees: JSON.parse(r.donnees || "{}") } : null;
}
async function facturesDe(env, id) {
  const { results } = await env.DB.prepare("SELECT id, demande, type, statut, montant, url, numero, client, cree FROM factures WHERE demande = ?1 ORDER BY cree").bind(id).all();
  return results || [];
}
async function corpsJson(req) { try { const b = await req.json(); return b && typeof b === "object" && !Array.isArray(b) ? b : null; } catch { return null; } }
const refuse = () => json({ ok: false, erreur: "Clé invalide." }, 401);
function erreur(e) {
  const st = e instanceof ErreurStripe && e.status >= 400 && e.status < 600 ? e.status : 500;
  return json({ ok: false, erreur: e && e.message ? e.message : "Erreur inattendue." }, st);
}

async function liste(req, env) {
  if (!(await autorise(req, env))) return json({ ok: false, erreur: "Clé invalide." }, 401);
  await assurerTables(env);
  const { results } = await env.DB.prepare("SELECT id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees FROM demandes ORDER BY recu DESC LIMIT 500").all();
  const { results: fs } = await env.DB.prepare("SELECT id, demande, type, statut, montant, url, numero, cree FROM factures ORDER BY cree").all();
  const parDemande = {};
  for (const f of fs || []) (parDemande[f.demande] = parDemande[f.demande] || []).push(f);
  return json({ ok: true, stripe: !!env.STRIPE_KEY, demandes: results.map(r => {
    const donnees = JSON.parse(r.donnees || "{}");
    let serveur = null;
    try { serveur = lignesProjet(catalogue, donnees, { prixRegulier: !enSolde(catalogue, r.recu) }); } catch (e) { serveur = { erreur: e.message }; }
    return { ...r, donnees, factures: parDemande[r.id] || [], calcul: serveur };
  }) });
}
async function statut(req, env) {
  if (!(await autorise(req, env))) return json({ ok: false, erreur: "Clé invalide." }, 401);
  let b; try { b = await req.json(); } catch { return json({ ok: false, erreur: "JSON invalide." }, 400); }
  if (!b || typeof b.id !== "string" || !STATUTS.includes(b.statut)) return json({ ok: false, erreur: "Statut invalide." }, 400);
  await env.DB.prepare("UPDATE demandes SET statut = ?1 WHERE id = ?2").bind(b.statut, b.id).run();
  return json({ ok: true });
}
async function adminSync(req, env) {
  if (!(await autorise(req, env))) return refuse();
  const b = (await corpsJson(req)) || {};
  const depart = Number.isInteger(b.depart) && b.depart >= 0 ? b.depart : 0;
  try { return json({ ok: true, ...(await synchroniser(env, catalogue, { depart })) }); } catch (e) { return erreur(e); }
}
async function adminFacturer(req, env) {
  if (!(await autorise(req, env))) return refuse();
  const b = await corpsJson(req);
  if (!b || typeof b.id !== "string" || !["depot", "solde", "complet"].includes(b.type)) return json({ ok: false, erreur: "Demande ou type de facture invalide." }, 400);
  await assurerTables(env);
  const d = await lireDemande(env, b.id);
  if (!d) return json({ ok: false, erreur: "Demande introuvable." }, 404);
  const fs = await facturesDe(env, d.id);
  const deja = fs.find(f => f.type === b.type && f.statut !== "void");
  if (deja) return json({ ok: false, erreur: "Cette facture existe déjà.", facture: deja }, 409);
  try {
    const r = await facturer(env, catalogue, d, b.type, { client: (fs.find(f => f.client) || {}).client });
    const f = r.facture;
    await enregistrerFacture(env, { id: f.id, demande: d.id, type: b.type, statut: f.status || "open", montant: (f.total ?? f.amount_due ?? 0) / 100, url: f.hosted_invoice_url, numero: f.number, client: r.client });
    const ecart = d.total != null && Math.abs(d.total - r.total_serveur) > 0.01 ? { site: d.total, serveur: r.total_serveur } : null;
    return json({ ok: true, envoyee: r.envoyee, ecart, facture: { id: f.id, numero: f.number, montant: (f.total ?? 0) / 100, url: f.hosted_invoice_url, statut: f.status } });
  } catch (e) { return erreur(e); }
}
async function adminAbonner(req, env) {
  if (!(await autorise(req, env))) return refuse();
  const b = await corpsJson(req);
  if (!b || typeof b.id !== "string") return json({ ok: false, erreur: "Demande invalide." }, 400);
  await assurerTables(env);
  const d = await lireDemande(env, b.id);
  if (!d) return json({ ok: false, erreur: "Demande introuvable." }, 404);
  const fs = await facturesDe(env, d.id);
  if (fs.some(f => f.type === "abonnement" && !["canceled", "incomplete_expired"].includes(f.statut))) return json({ ok: false, erreur: "Les forfaits mensuels sont déjà démarrés." }, 409);
  try {
    const r = await abonner(env, catalogue, d, { client: (fs.find(f => f.client) || {}).client });
    const s = r.abonnement;
    const mensuel = (s.items && s.items.data || []).reduce((t, i) => t + ((i.price && i.price.unit_amount) || 0) * (i.quantity || 1), 0) / 100;
    await enregistrerFacture(env, { id: s.id, demande: d.id, type: "abonnement", statut: s.status || "active", montant: mensuel, client: r.client });
    return json({ ok: true, abonnement: { id: s.id, statut: s.status, mensuel_avant_taxes: mensuel } });
  } catch (e) { return erreur(e); }
}

/**
 * Synchronisation automatique (tâche planifiée aux 5 minutes) : un lot par passage, seulement si le catalogue
 * a changé (version) ou si la période de prix a changé (lancement → régulier après solde.fin). Sinon, rien.
 */
async function syncAuto(env, maintenant = new Date()) {
  if (!env.STRIPE_KEY) return { saute: "sans_cle" };
  await assurerTables(env);
  const signature = catalogue.version + "|" + (enSolde(catalogue, maintenant.toISOString()) ? "lancement" : "regulier");
  const lire = async k => { const r = await env.DB.prepare("SELECT valeur FROM etat WHERE cle = ?1").bind(k).first(); return r ? r.valeur : null; };
  const ecrire = (k, v) => env.DB.prepare("INSERT INTO etat (cle, valeur) VALUES (?1, ?2) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur").bind(k, v).run();
  if ((await lire("sync_fait")) === signature) return { a_jour: true, signature };
  const depart = Number(await lire("sync_curseur")) || 0;
  const enCours = await lire("sync_signature");
  const r = await synchroniser(env, catalogue, { depart: enCours === signature ? depart : 0, maintenant });
  await ecrire("sync_signature", signature);
  if (r.suivant === null) { await ecrire("sync_fait", signature); await ecrire("sync_curseur", "0"); }
  else await ecrire("sync_curseur", String(r.suivant));
  return { ...r, signature };
}

const STATUT_FACTURE = { "invoice.finalized": "open", "invoice.sent": "open", "invoice.paid": "paid", "invoice.payment_failed": "echec", "invoice.voided": "void", "invoice.marked_uncollectible": "uncollectible" };
async function webhook(req, env, ctx) {
  const corps = await req.text();
  if (!(await verifierSignature(env.STRIPE_WEBHOOK_SECRET, req.headers.get("Stripe-Signature"), corps))) return json({ ok: false, erreur: "Signature invalide." }, 400);
  let ev; try { ev = JSON.parse(corps); } catch { return json({ ok: false, erreur: "JSON invalide." }, 400); }
  const o = (ev.data && ev.data.object) || {};
  await assurerTables(env);
  if (STATUT_FACTURE[ev.type]) {
    // Versions récentes de l'API : les métadonnées d'abonnement sont dans parent.subscription_details.
    const meta = o.metadata || {};
    const sub = (o.subscription_details && o.subscription_details.metadata) || (o.parent && o.parent.subscription_details && o.parent.subscription_details.metadata) || {};
    const demande = meta.demande || sub.demande;
    const type = meta.type || (sub.demande ? "mensuel" : "autre");
    if (demande) {
      const montant = (o.total ?? o.amount_due ?? 0) / 100;
      await enregistrerFacture(env, { id: o.id, demande, type, statut: STATUT_FACTURE[ev.type], montant, url: o.hosted_invoice_url, numero: o.number, client: o.customer, cree: o.created ? new Date(o.created * 1000).toISOString() : undefined });
      if (ev.type === "invoice.paid") {
        if (type === "depot" || type === "complet") await env.DB.prepare("UPDATE demandes SET statut = ?1 WHERE id = ?2").bind("client", demande).run();
        ctx.waitUntil(envoyerCourriel(env, {
          a: env.NOTIFIER || courriels.expediteur.adresse, nom: "LMS Digital",
          objet: `Paiement reçu · ${demande} · ${argent(montant)}`,
          corps: [`Paiement reçu pour la demande ${demande}.`, `Type : ${type}`, `Montant : ${argent(montant)} (taxes incluses)`, o.number ? `Facture : ${o.number}` : ""].filter(Boolean).join("\n")
        }).catch(() => {}));
      }
    }
  } else if (ev.type && ev.type.startsWith("customer.subscription.") && o.metadata && o.metadata.demande) {
    await enregistrerFacture(env, { id: o.id, demande: o.metadata.demande, type: "abonnement", statut: o.status || "active", client: o.customer });
  }
  return json({ ok: true });
}

const PAGE_ADMIN = `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Demandes · LMS Digital</title>
<style>body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#F4F1EA;color:#121417}main{max-width:1100px;margin:0 auto;padding:24px}h1{font-size:26px;margin:0 0 16px}form{display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap}input{flex:1;max-width:360px;height:40px;padding:0 10px;border:1px solid #DAD4C8;border-radius:8px;font-size:16px}button{height:40px;padding:0 14px;border:0;border-radius:8px;background:#121417;color:#fff;font-weight:600;cursor:pointer}button.s{background:#fff;color:#121417;border:1px solid #DAD4C8;height:34px;font-size:14px}button:disabled{opacity:.5;cursor:default}.c{background:#fff;border:1px solid #DAD4C8;border-radius:12px;padding:14px;margin-bottom:10px}.c b{font-size:16px}.m{color:#5A5F67;font-size:13px}select{height:34px;border-radius:8px;border:1px solid #DAD4C8}pre{white-space:pre-wrap;font-size:12px;background:#F4F1EA;padding:8px;border-radius:8px;max-height:220px;overflow:auto}.a{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.f{font-size:13px;margin:4px 0}.p{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;font-weight:600;background:#EEE}.p.paid,.p.active{background:#DCF5E3;color:#14692F}.p.open{background:#FFF1D6;color:#7A4B00}.p.echec,.p.void,.p.uncollectible{background:#FBE0DE;color:#8F1D15}#z{font-size:13px;color:#5A5F67;margin:-8px 0 16px}.w{color:#8F1D15}</style></head>
<body><main><h1>Demandes reçues</h1><form id="f"><input id="k" type="password" placeholder="Clé d'administration" autocomplete="current-password"><button>Afficher</button><button type="button" class="s" id="sy" hidden>Synchroniser le catalogue Stripe</button></form><p id="z"></p><div id="l"></div></main>
<script>
const S=["nouvelle","maquette","soumission","client","fermee"],T={depot:"Dépôt 50 %",solde:"Solde",complet:"Paiement complet",abonnement:"Forfaits mensuels",mensuel:"Mensualité"},e=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])),$=x=>Number(x||0).toLocaleString("fr-CA",{style:"currency",currency:"CAD"});
let K=sessionStorage.getItem("k")||"";k.value=K;
const api=(u,b)=>fetch(u,{method:b?"POST":"GET",headers:{Authorization:"Bearer "+K,...(b?{"Content-Type":"application/json"}:{})},body:b?JSON.stringify(b):undefined}).then(r=>r.json());
function carte(d){const fs=d.factures||[],a=t=>fs.some(f=>f.type===t&&f.statut!=="void"),c=d.calcul||{},site=c.site,m=(c.mensuels||[]).length;
const b=[];if(site){b.push('<button class="s" data-f="depot" '+(a("depot")?"disabled":"")+'>Facturer le dépôt (50 %)</button>');b.push('<button class="s" data-f="solde" '+(a("solde")||!a("depot")?"disabled":"")+'>Facturer le solde</button>')}else if(c.lignes&&c.lignes.length){b.push('<button class="s" data-f="complet" '+(a("complet")?"disabled":"")+'>Facturer la commande</button>')}
if(m)b.push('<button class="s" data-ab '+(a("abonnement")?"disabled":"")+'>Démarrer les forfaits mensuels</button>');
const ecart=c.total!=null&&d.total!=null&&Math.abs(c.total-d.total)>.01?'<p class="f w">Attention : le site a affiché '+$(d.total)+' mais le catalogue donne '+$(c.total)+' avant taxes. La facture utilisera '+$(c.total)+'.</p>':"";
return '<div class="c" data-id="'+e(d.id)+'"><b>'+e(d.entreprise)+'</b> · '+e(d.nom)+' · '+e(d.contact)+'<div class="m">'+e(d.id)+' · '+e(new Date(d.recu).toLocaleString("fr-CA"))+' · '+e(d.region)+' · '+(c.total!=null?e($(c.total))+' avant taxes':'')+(d.mensuel?' · '+e($(d.mensuel))+'/mois':'')+'</div>'+(c.erreur?'<p class="f w">'+e(c.erreur)+'</p>':'')+ecart+
'<p>Statut : <select data-st>'+S.map(s=>'<option'+(s===d.statut?' selected':'')+'>'+s+'</option>').join("")+'</select></p>'+
(fs.length?fs.map(f=>'<p class="f"><span class="p '+e(f.statut)+'">'+e(f.statut)+'</span> '+e(T[f.type]||f.type)+' · '+e($(f.montant))+(f.numero?' · '+e(f.numero):'')+(f.url?' · <a href="'+e(f.url)+'" target="_blank" rel="noopener">page de paiement</a>':'')+'</p>').join(""):"")+
'<div class="a">'+b.join("")+'</div><details><summary>Détails</summary><pre>'+e(JSON.stringify(d.donnees,null,2))+'</pre></details></div>'}
async function charger(){const j=await api("/admin/demandes");if(!j.ok){l.textContent=j.erreur;return}
sy.hidden=!j.stripe;z.textContent=j.stripe?"":"Stripe n'est pas encore branché : ajoutez le secret STRIPE_KEY dans Cloudflare pour activer la facturation.";
l.innerHTML=j.demandes.map(carte).join("")||"Aucune demande pour l'instant.";if(!j.stripe)l.querySelectorAll("[data-f],[data-ab]").forEach(b=>b.disabled=true)}
f.onsubmit=ev=>{ev.preventDefault();K=k.value;sessionStorage.setItem("k",K);charger()};
l.onchange=async ev=>{const s=ev.target.closest("[data-st]");if(!s)return;await api("/admin/statut",{id:s.closest(".c").dataset.id,statut:s.value})};
l.onclick=async ev=>{const bt=ev.target.closest("[data-f],[data-ab]");if(!bt)return;const id=bt.closest(".c").dataset.id;
const q=bt.dataset.ab!==undefined?"Démarrer les forfaits mensuels de "+id+" ? Stripe enverra une facture au client chaque mois.":"Créer et envoyer la facture « "+bt.textContent+" » pour "+id+" ? Stripe l'enverra au client par courriel.";if(!confirm(q))return;
bt.disabled=true;const j=bt.dataset.ab!==undefined?await api("/admin/abonner",{id}):await api("/admin/facturer",{id,type:bt.dataset.f});
if(!j.ok){alert(j.erreur||"Erreur");bt.disabled=false;return}
if(j.facture&&!j.envoyee)alert("Facture créée. Le contact n'est pas un courriel : envoyez ce lien au client par texto :\\n"+j.facture.url);charger()};
sy.onclick=async()=>{sy.disabled=true;let d=0,n=0;try{while(d!==null){z.textContent="Synchronisation… "+n+" articles";const j=await api("/admin/stripe/sync",{depart:d});if(!j.ok)throw new Error(j.erreur);n+=j.traites.length;d=j.suivant}z.textContent="Catalogue synchronisé : "+n+" articles."}catch(x){z.textContent="Erreur : "+x.message}sy.disabled=false};
if(K)charger();
</script></body></html>`;

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS" && url.pathname === "/demande") {
      const h = cors(req, env);
      return h ? new Response(null, { status: 204, headers: h }) : new Response(null, { status: 403 });
    }
    if (req.method === "POST" && url.pathname === "/demande") return recevoir(req, env, ctx);
    if (req.method === "GET" && url.pathname === "/admin") return new Response(PAGE_ADMIN, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" } });
    if (req.method === "GET" && url.pathname === "/admin/demandes") return liste(req, env);
    if (req.method === "POST" && url.pathname === "/admin/statut") return statut(req, env);
    if (req.method === "POST" && url.pathname === "/admin/stripe/sync") return adminSync(req, env);
    if (req.method === "POST" && url.pathname === "/admin/facturer") return adminFacturer(req, env);
    if (req.method === "POST" && url.pathname === "/admin/abonner") return adminAbonner(req, env);
    if (req.method === "POST" && url.pathname === "/stripe/webhook") return webhook(req, env, ctx);
    if (req.method === "GET" && url.pathname === "/sante") return json({ ok: true });
    return json({ ok: false, erreur: "Introuvable." }, 404);
  },
  async scheduled(evt, env) {
    if (evt.cron === "17 7 * * *") {
      const limite = new Date(Date.now() - RETENTION_JOURS * 864e5).toISOString();
      await env.DB.prepare("DELETE FROM demandes WHERE recu < ?1 AND statut IN ('nouvelle', 'maquette', 'soumission', 'fermee')").bind(limite).run();
    }
    try { await syncAuto(env); } catch (e) { console.log("Synchronisation Stripe :", e && e.message); }
  }
};
