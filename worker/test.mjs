// Tests locaux du Worker avec une base D1 et un Stripe simulés : node worker/test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assembler } from "./assembler.mjs";

const W = (await import("data:text/javascript;base64," + Buffer.from(assembler()).toString("base64"))).default;
const S = await import(new URL("./src/stripe.js", import.meta.url).href);
const SO = await import(new URL("./src/soumission.js", import.meta.url).href);
const CAT = JSON.parse(readFileSync(new URL("../data/catalogue.json", import.meta.url), "utf8"));

/* ------------------------------------------------------------------ D1 simulée */
const rows = [], factures = [], etat = new Map(), soums = [], ajusts = new Map(), sitesT = new Map(), msgs = [], departsT = new Map(), fichiersT = [], sortieT = [], gh = new Map();
/* D1 simulée : rendez-vous en ligne (rdv.js) — tables rdv_reglages, rdv, rdv_envois */
const rvReg = new Map(), rvRows = [], rvEnvois = new Map();
const rvJoint = r => { const s = sitesT.get(r.site_id) || {}, g = rvReg.get(r.site_id) || {}; return { ...r, site_nom: s.nom, site_courriel: s.courriel, site_domaines: s.domaines, adresse: g.adresse ?? null, fuseau: g.fuseau ?? null }; };
const rvParDebut = (a, b) => a.debut.localeCompare(b.debut);
function rvSim(sql, a, mode) {
  if (!/\brdv/.test(sql) || sql.startsWith("CREATE")) return undefined;
  if (mode === "run") {
    if (sql.startsWith("INSERT OR IGNORE INTO rdv_reglages")) { if (!rvReg.has(a[0])) rvReg.set(a[0], { site_id: a[0], actif: 1, services: a[1], horaires: a[2], conges: "[]", pas_min: a[3], delai_h: a[4], horizon_j: a[5], fuseau: "America/Toronto", adresse: null, maj: a[6] }); return { meta: { changes: 1 } }; }
    if (sql.startsWith("INSERT INTO rdv_reglages")) { const [site_id, actif, services, horaires, conges, pas_min, delai_h, horizon_j, fuseau, adresse, maj] = a; rvReg.set(site_id, { site_id, actif, services, horaires, conges, pas_min, delai_h, horizon_j, fuseau, adresse, maj }); return { meta: { changes: 1 } }; }
    if (sql.startsWith("INSERT INTO rdv (")) {
      assert.match(sql, /WHERE NOT EXISTS \(SELECT 1 FROM rdv WHERE site_id = \?2 AND statut = 'confirme' AND debut < \?5 AND fin > \?4\)/, "chevauchement vérifié dans l'insertion");
      const [id, site_id, service, debut, fin, nom, courriel, telephone, note, jeton_hash, rappel_envoye, ip_hash, cree] = a;
      if (rvRows.some(r => r.site_id === site_id && r.statut === "confirme" && r.debut < fin && r.fin > debut)) return { meta: { changes: 0 } };
      rvRows.push({ id, site_id, service, debut, fin, nom, courriel, telephone, note, statut: "confirme", jeton_hash, rappel_envoye, ip_hash, cree }); return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE rdv SET statut = 'annule'")) { const r = rvRows.find(x => x.id === a[0] && x.statut === "confirme"); if (r) r.statut = "annule"; return { meta: { changes: r ? 1 : 0 } }; }
    if (sql.startsWith("UPDATE rdv SET rappel_envoye = 1")) { const r = rvRows.find(x => x.id === a[0] && x.rappel_envoye === 0); if (r) r.rappel_envoye = 1; return { meta: { changes: r ? 1 : 0 } }; }
    if (sql.startsWith("INSERT INTO rdv_envois")) { const n = rvEnvois.get(a[0]); if (n !== undefined && n >= a[1]) return { meta: { changes: 0 } }; rvEnvois.set(a[0], (n || 0) + 1); return { meta: { changes: 1 } }; }
    if (sql.startsWith("DELETE FROM rdv WHERE")) { for (let i = rvRows.length - 1; i >= 0; i--) if (rvRows[i].debut < a[0] || (rvRows[i].statut === "annule" && rvRows[i].debut < a[1])) rvRows.splice(i, 1); return { meta: {} }; }
    if (sql.startsWith("DELETE FROM rdv_envois")) { for (const k of [...rvEnvois.keys()]) if (k < a[0]) rvEnvois.delete(k); return { meta: {} }; }
  }
  if (mode === "first") {
    if (/FROM sites s JOIN rdv_reglages g/.test(sql)) { const s = sitesT.get(a[0]), g = rvReg.get(a[0]); return s && g ? { ...g, id: s.id, nom: s.nom, domaines: s.domaines, courriel: s.courriel, site_actif: s.actif, rv_actif: g.actif } : null; }
    if (/^SELECT \(SELECT COUNT\(\*\) FROM rdv/.test(sql)) return { par_courriel: rvRows.filter(r => r.site_id === a[0] && r.courriel === a[1] && r.statut === "confirme" && r.debut > a[2]).length, par_ip: rvRows.filter(r => r.ip_hash === a[3] && r.cree > a[4]).length };
    if (/WHERE r\.site_id = \?1 AND r\.jeton_hash = \?2$/.test(sql)) { const r = rvRows.find(x => x.site_id === a[0] && x.jeton_hash === a[1]); return r ? rvJoint(r) : null; }
    if (/WHERE r\.id = \?1$/.test(sql)) { const r = rvRows.find(x => x.id === a[0]); return r ? rvJoint(r) : null; }
    if (/FROM rdv_envois WHERE jour = \?1/.test(sql)) return rvEnvois.has(a[0]) ? { n: rvEnvois.get(a[0]) } : null;
  }
  if (mode === "all") {
    if (/FROM rdv_reglages ORDER BY site_id/.test(sql)) return { results: [...rvReg.values()] };
    if (/^SELECT debut, fin FROM rdv WHERE site_id = \?1/.test(sql)) return { results: rvRows.filter(r => r.site_id === a[0] && r.statut === "confirme" && r.fin > a[1] && r.debut < a[2]).map(r => ({ debut: r.debut, fin: r.fin })) };
    if (/r\.rappel_envoye = 0 AND r\.debut > \?1 AND r\.debut <= \?2 ORDER BY r\.debut LIMIT \?3/.test(sql)) return { results: rvRows.filter(r => r.statut === "confirme" && r.rappel_envoye === 0 && r.debut > a[0] && r.debut <= a[1]).sort(rvParDebut).slice(0, a[2]).map(rvJoint) };
    if (/FROM rdv WHERE statut = 'confirme' AND fin > \?1 ORDER BY debut/.test(sql)) return { results: rvRows.filter(r => r.statut === "confirme" && r.fin > a[0]).sort(rvParDebut) };
  }
  throw new Error("SQL des rendez-vous non simulé (" + mode + ") : " + sql);
}
const DB = { prepare(sql) { return { _a: [], bind(...a) { this._a = a; return this; },
  async first() {
    { const x = rvSim(sql, this._a, "first"); if (x !== undefined) return x; }
    if (/FROM departs WHERE demande/.test(sql)) return departsT.get(this._a[0]) || null;
    if (/COUNT\(\*\) AS n FROM messages/.test(sql)) return { n: msgs.filter(m => m.site === this._a[0] && m.ip_hash === this._a[1] && m.recu > this._a[2]).length };
    if (/FROM sites WHERE id = \?1 AND actif = 1/.test(sql)) { const x = sitesT.get(this._a[0]); return x && x.actif ? x : null; }
    if (/FROM sites WHERE id = \?1/.test(sql)) return sitesT.get(this._a[0]) || null;
    if (sql.startsWith("SELECT COUNT")) return { n: rows.filter(r => r.ip_hash === this._a[0] && r.recu > this._a[1]).length };
    if (/FROM demandes WHERE id = \?1/.test(sql)) return rows.find(r => r.id === this._a[0]) || null;
    if (/FROM etat WHERE cle/.test(sql)) return etat.has(this._a[0]) ? { valeur: etat.get(this._a[0]) } : null;
    if (/FROM ajustements WHERE demande/.test(sql)) return ajusts.has(this._a[0]) ? { lignes: ajusts.get(this._a[0]) } : null;
    if (/FROM soumissions WHERE demande = \?1 AND statut = 'acceptee'/.test(sql)) return soums.find(x => x.demande === this._a[0] && x.statut === "acceptee") || null;
    if (/FROM soumissions WHERE demande/.test(sql)) return [...soums].filter(x => x.demande === this._a[0]).sort((a, b) => b.cree.localeCompare(a.cree))[0] || null;
    if (/FROM soumissions WHERE jeton/.test(sql)) return soums.find(x => x.jeton === this._a[0]) || null;
    throw new Error("SQL non simulé (first) : " + sql);
  },
  async run() {
    { const x = rvSim(sql, this._a, "run"); if (x !== undefined) return x; }
    if (sql.startsWith("CREATE")) return { meta: {} };
    if (sql.startsWith("INSERT OR IGNORE INTO demandes")) { if (rows.some(r => r.id === this._a[0])) return { meta: { changes: 0 } }; rows.push({ id: this._a[0], recu: this._a[1], statut: "nouvelle", entreprise: this._a[2], nom: this._a[3], contact: this._a[4], region: this._a[5], total: this._a[6], mensuel: this._a[7], donnees: this._a[8], ip_hash: this._a[9] }); return { meta: { changes: 1 } }; }
    if (sql.startsWith("INSERT INTO factures")) {
      const [id, demande, type, statut, montant, url, numero, client, cree] = this._a;
      const f = factures.find(x => x.id === id);
      if (f) Object.assign(f, { statut, montant: montant ?? f.montant, url: url ?? f.url, numero: numero ?? f.numero });
      else factures.push({ id, demande, type, statut, montant, url, numero, client, cree });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("INSERT INTO ajustements")) { ajusts.set(this._a[0], this._a[1]); return { meta: { changes: 1 } }; }
    if (sql.startsWith("INSERT INTO soumissions")) { soums.push({ jeton: this._a[0], demande: this._a[1], cree: this._a[2], expire: this._a[3], statut: "envoyee", accepte_le: null }); return { meta: { changes: 1 } }; }
    if (sql.startsWith("UPDATE soumissions")) { const x = soums.find(y => y.jeton === this._a[2] && y.statut !== "acceptee"); if (x) Object.assign(x, { statut: "acceptee", accepte_le: this._a[0], accepte_ip: this._a[1] }); return { meta: { changes: x ? 1 : 0 } }; }
    if (sql.startsWith("INSERT INTO etat")) { etat.set(this._a[0], this._a[1]); return { meta: { changes: 1 } }; }
    if (sql.startsWith("UPDATE demandes")) { const r = rows.find(x => x.id === this._a[1]); if (r) r.statut = this._a[0]; return { meta: { changes: r ? 1 : 0 } }; }
    if (sql.startsWith("INSERT INTO departs")) { const [demande, donnees, quand, soumis] = this._a; const x = departsT.get(demande); departsT.set(demande, { demande, donnees, cree: x ? x.cree : quand, maj: quand, soumis: soumis || (x && x.soumis) || null }); return { meta: { changes: 1 } }; }
    if (sql.startsWith("INSERT INTO fichiers")) { const [id, demande, role, nom, type, taille, chemin, cree] = this._a; fichiersT.push({ id, demande, role, nom, type, taille, chemin, cree }); return { meta: { changes: 1 } }; }
    if (sql.startsWith("DELETE FROM fichiers WHERE id")) { const i = fichiersT.findIndex(f => f.id === this._a[0]); if (i >= 0) fichiersT.splice(i, 1); return { meta: {} }; }
    if (sql.startsWith("UPDATE fichiers SET role = 'retire'")) { const f = fichiersT.find(x => x.id === this._a[0]); if (f) f.role = "retire"; return { meta: {} }; }
    if (sql.startsWith("INSERT INTO sortie")) { sortieT.push({ id: (sortieT.idSuivant = (sortieT.idSuivant || 0) + 1), chemin: this._a[0], contenu: this._a[1], message: this._a[2], cree: this._a[3], pousse: 0, essais: 0, erreur: null }); return { meta: { changes: 1, last_row_id: sortieT.idSuivant } }; }
    if (sql.startsWith("DELETE FROM sortie WHERE chemin")) { for (let i = sortieT.length - 1; i >= 0; i--) if (sortieT[i].chemin === this._a[0] && !sortieT[i].pousse) sortieT.splice(i, 1); return { meta: {} }; }
    if (sql.startsWith("UPDATE sortie SET pousse = 1")) { const x = sortieT.find(y => y.id === this._a[0]); Object.assign(x, { pousse: 1, contenu: null, erreur: null }); return { meta: {} }; }
    if (sql.startsWith("UPDATE sortie SET essais")) { const x = sortieT.find(y => y.id === this._a[1]); x.essais++; x.erreur = this._a[0]; return { meta: {} }; }
    if (sql.startsWith("INSERT OR IGNORE INTO sites")) { const [id, nom, domaines, courriel, cree] = this._a; if (!sitesT.has(id)) sitesT.set(id, { id, nom, domaines, courriel, actif: 1, cree }); return { meta: { changes: 1 } }; }
    if (sql.startsWith("INSERT INTO sites")) { const [id, nom, domaines, courriel, actif, cree] = this._a; sitesT.set(id, { id, nom, domaines, courriel, actif, cree: (sitesT.get(id) || {}).cree || cree }); return { meta: { changes: 1 } }; }
    if (sql.startsWith("INSERT INTO messages")) { msgs.push({ id: msgs.length + 1, site: this._a[0], recu: this._a[1], donnees: this._a[2], ip_hash: this._a[3], envoye: 0 }); return { meta: { changes: 1, last_row_id: msgs.length } }; }
    if (sql.startsWith("UPDATE messages SET envoye")) { const m = msgs.find(x => x.id === this._a[0]); if (m) m.envoye = 1; return { meta: { changes: m ? 1 : 0 } }; }
    if (sql.startsWith("DELETE FROM messages")) { for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].recu < this._a[0]) msgs.splice(i, 1); return { meta: {} }; }
    if (sql.startsWith("DELETE")) return { meta: {} };
    throw new Error("SQL non simulé (run) : " + sql);
  },
  async all() {
    { const x = rvSim(sql, this._a, "all"); if (x !== undefined) return x; }
    if (/FROM fichiers WHERE demande = \?1/.test(sql)) return { results: fichiersT.filter(f => f.demande === this._a[0]) };
    if (/FROM fichiers WHERE role = 'photo' GROUP BY/.test(sql)) { const g = {}; for (const f of fichiersT) if (f.role === "photo") g[f.demande] = (g[f.demande] || 0) + 1; return { results: Object.entries(g).map(([demande, n]) => ({ demande, n })) }; }
    if (/FROM departs$/.test(sql)) return { results: [...departsT.values()] };
    if (/COUNT\(\*\) AS n, SUM\(pousse\) AS p FROM sortie/.test(sql)) return { results: [{ n: sortieT.length, p: sortieT.filter(x => x.pousse).length }] };
    if (/FROM sortie WHERE pousse = 0/.test(sql)) return { results: sortieT.filter(x => !x.pousse && x.essais < 10).slice(0, this._a[0]) };
    if (/FROM sites ORDER BY/.test(sql)) return { results: [...sitesT.values()] };
    if (/FROM messages WHERE recu > \?1 GROUP BY site/.test(sql)) { const g = {}; for (const m of msgs) if (m.recu > this._a[0]) { g[m.site] = g[m.site] || { site: m.site, n: 0, envoyes: 0 }; g[m.site].n++; g[m.site].envoyes += m.envoye; } return { results: Object.values(g) }; }
    if (/FROM factures WHERE demande/.test(sql)) return { results: factures.filter(f => f.demande === this._a[0]) };
    if (/FROM factures/.test(sql)) return { results: [...factures] };
    if (/FROM etat/.test(sql)) return { results: [...etat].map(([cle, valeur]) => ({ cle, valeur })) };
    if (/FROM soumissions/.test(sql)) return { results: [...soums] };
    if (/FROM ajustements/.test(sql)) return { results: [...ajusts].map(([demande, lignes]) => ({ demande, lignes })) };
    return { results: [...rows].sort((a, b) => b.recu.localeCompare(a.recu)) };
  } }; } };

/* ------------------------------------------------------------------ D1 simulée : surveillance des sites (src/surveillance.js) */
const svT = new Map(), svJours = new Map(), svPannes = [], svEnvois = new Map();
const SV_MOCK = /surveillance|FROM messages WHERE recu >= \?1 AND recu < \?2/;
const prepareD1 = DB.prepare;
DB.prepare = sql => SV_MOCK.test(sql) ? svRequete(sql) : prepareD1.call(DB, sql);
DB.batch = async qs => { const out = []; for (const q of qs) out.push(await q.run()); return out; };
const svSiteSupprime = id => !sitesT.has(id);
function svRequete(sql) { return { _a: [], bind(...a) { this._a = a; return this; },
  async first() { throw new Error("SQL non simulé (surveillance, first) : " + sql); },
  async run() {
    const a = this._a;
    if (sql.startsWith("CREATE")) return { meta: {} };
    if (sql.startsWith("INSERT INTO surveillance (site_id, url")) {
      const [site_id, url, etat, depuis, echecs, premier_echec, derniere_verif, ms, code, detail, methode, alerte, en_ligne] = a;
      const x = svT.get(site_id) || { surveiller: 1, rapport: 1, domaine_expire: null };
      svT.set(site_id, { ...x, site_id, url, etat, depuis, echecs, premier_echec, derniere_verif, ms, code, detail, methode, alerte, en_ligne, maj: derniere_verif }); return { meta: { changes: 1 } };
    }
    if (sql.startsWith("INSERT INTO surveillance (site_id, surveiller")) {
      const [site_id, surveiller, rapport, domaine_expire, maj] = a;
      svT.set(site_id, { etat: "attente", echecs: 0, alerte: 0, ...(svT.get(site_id) || {}), site_id, surveiller, rapport, domaine_expire, maj }); return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE surveillance SET etat = 'attente'")) { const x = svT.get(a[0]); if (x) Object.assign(x, { etat: "attente", depuis: a[1], echecs: 0, premier_echec: null, alerte: 0 }); return { meta: {} }; }
    if (sql.startsWith("INSERT INTO surveillance_jours")) {
      const k = a[0] + "|" + a[1], x = svJours.get(k) || { site_id: a[0], jour: a[1], verifs: 0, reussites: 0 };
      x.verifs++; x.reussites += a[2]; svJours.set(k, x); return { meta: { changes: 1 } };
    }
    if (sql.startsWith("INSERT OR IGNORE INTO surveillance_pannes")) { if (!svPannes.some(p => p.site_id === a[0] && p.debut === a[1])) svPannes.push({ site_id: a[0], debut: a[1], fin: null }); return { meta: {} }; }
    if (sql.startsWith("UPDATE surveillance_pannes SET fin")) { for (const p of svPannes) if (p.site_id === a[0] && !p.fin) p.fin = a[1]; return { meta: {} }; }
    if (sql.startsWith("INSERT OR IGNORE INTO surveillance_envois")) { if (!svEnvois.has(a[0])) svEnvois.set(a[0], { cle: a[0], site_id: a[1], type: a[2], periode: a[3], quand: a[4] }); return { meta: {} }; }
    if (sql.startsWith("DELETE FROM surveillance_jours")) { for (const [k, x] of svJours) if (x.jour < a[0] || svSiteSupprime(x.site_id)) svJours.delete(k); return { meta: {} }; }
    if (sql.startsWith("DELETE FROM surveillance_pannes")) { for (let i = svPannes.length - 1; i >= 0; i--) if (svPannes[i].debut < a[0] || svSiteSupprime(svPannes[i].site_id)) svPannes.splice(i, 1); return { meta: {} }; }
    if (sql.startsWith("DELETE FROM surveillance_envois")) { for (const [k, x] of svEnvois) if (x.quand < a[0]) svEnvois.delete(k); return { meta: {} }; }
    if (sql.startsWith("DELETE FROM surveillance WHERE")) { for (const k of [...svT.keys()]) if (svSiteSupprime(k)) svT.delete(k); return { meta: {} }; }
    throw new Error("SQL non simulé (surveillance, run) : " + sql);
  },
  async all() {
    const a = this._a;
    if (/FROM sites s LEFT JOIN surveillance v/.test(sql)) return { results: [...sitesT.values()].filter(x => !/^demo-/i.test(x.id)).sort((x, y) => x.id.localeCompare(y.id)).map(x => {
      const v = svT.get(x.id) || {}; return { id: x.id, nom: x.nom, domaines: x.domaines, courriel: x.courriel, actif: x.actif, url: v.url ?? null, etat: v.etat ?? null, depuis: v.depuis ?? null, echecs: v.echecs ?? null, premier_echec: v.premier_echec ?? null, derniere_verif: v.derniere_verif ?? null, ms: v.ms ?? null, code: v.code ?? null, detail: v.detail ?? null, methode: v.methode ?? null, alerte: v.alerte ?? null, en_ligne: v.en_ligne ?? null, surveiller: v.surveiller ?? null, rapport: v.rapport ?? null, domaine_expire: v.domaine_expire ?? null }; }) };
    if (/FROM surveillance_jours WHERE jour >= \?1 AND jour < \?2 GROUP BY site_id/.test(sql)) { const g = {}; for (const x of svJours.values()) if (x.jour >= a[0] && x.jour < a[1]) { g[x.site_id] = g[x.site_id] || { site_id: x.site_id, verifs: 0, reussites: 0 }; g[x.site_id].verifs += x.verifs; g[x.site_id].reussites += x.reussites; } return { results: Object.values(g) }; }
    if (/FROM surveillance_pannes WHERE debut < \?2 AND \(fin IS NULL OR fin >= \?1\)/.test(sql)) return { results: svPannes.filter(p => p.debut < a[1] && (!p.fin || p.fin >= a[0])).sort((x, y) => x.debut.localeCompare(y.debut)) };
    if (/FROM surveillance_envois WHERE \(type = 'rapport' AND periode = \?1\) OR type = 'domaine'/.test(sql)) return { results: [...svEnvois.values()].filter(x => (x.type === "rapport" && x.periode === a[0]) || x.type === "domaine") };
    if (/FROM messages WHERE recu >= \?1 AND recu < \?2 GROUP BY site/.test(sql)) { const g = {}; for (const m of msgs) if (m.recu >= a[0] && m.recu < a[1]) g[m.site] = (g[m.site] || 0) + 1; return { results: Object.entries(g).map(([site, n]) => ({ site, n })) }; }
    throw new Error("SQL non simulé (surveillance, all) : " + sql);
  } }; }

/* ------------------------------------------------------------------ D1 simulée : portail client (src/portail.js) */
const pcReg = new Map(), pcCli = [], pcLiens = [], pcSess = [], pcDem = [], pcDocs = [], pcMorc = [], pcFact = [], pcMsg = [], pcEnv = new Map();
const PC_MOCK = /portail_|FROM rdv_reglages g LEFT JOIN rdv r/;
{ const avant = DB.prepare; DB.prepare = sql => PC_MOCK.test(sql) ? pcRequete(sql) : avant.call(DB, sql); }
const pcEnlever = (t, f) => { let n = 0; for (let i = t.length - 1; i >= 0; i--) if (f(t[i])) { t.splice(i, 1); n++; } return n; };
function pcRequete(sql) { return { _a: [], bind(...a) { this._a = a; return this; },
  async first() { const r = pcSim(sql, this._a); return Array.isArray(r) ? r[0] || null : r; },
  async all() { return { results: pcSim(sql, this._a) }; },
  async run() { const r = pcSim(sql, this._a); return Array.isArray(r) ? { results: r, meta: {} } : r; } }; }
/** Rangées (tableau) pour un SELECT, { meta } pour une écriture. */
function pcSim(sql, a) {
  const S = x => sql.startsWith(x), ok = (n = 1) => ({ meta: { changes: n } });
  const vieux = id => pcCli.some(c => c.id === id && c.retire && c.retire < a[0]);
  const parSite = (t, site, client) => t.filter(x => x.site_id === site && x.client_id === client);
  if (S("CREATE")) return { meta: {} };
  if (S("INSERT OR IGNORE INTO portail_reglages")) { if (!pcReg.has(a[0])) pcReg.set(a[0], { site_id: a[0], actif: 1, nom_affiche: null, couleur: null, maj: a[1] }); return ok(); }
  if (S("INSERT INTO portail_reglages")) {
    assert.match(sql, /nom_affiche = CASE WHEN \?6 = 1 THEN excluded\.nom_affiche ELSE portail_reglages\.nom_affiche END/);
    const [site_id, actif, nom_affiche, couleur, maj, nc, cc] = a, x = pcReg.get(site_id);
    pcReg.set(site_id, x ? { ...x, actif, nom_affiche: nc ? nom_affiche : x.nom_affiche, couleur: cc ? couleur : x.couleur, maj } : { site_id, actif, nom_affiche, couleur, maj }); return ok();
  }
  if (/FROM sites s LEFT JOIN portail_reglages g/.test(sql)) return [...sitesT.values()].sort((x, y) => x.nom.localeCompare(y.nom)).map(s => { const g = pcReg.get(s.id) || {};
    return { id: s.id, nom: s.nom, courriel: s.courriel, site_actif: s.actif, actif: g.actif ?? null, nom_affiche: g.nom_affiche ?? null, couleur: g.couleur ?? null, maj: g.maj ?? null,
      clients: pcCli.filter(c => c.site_id === s.id && !c.retire).length, octets: pcDocs.filter(d => d.site_id === s.id).reduce((t, d) => t + d.taille, 0) }; });
  if (/FROM sites s JOIN portail_reglages g ON g\.site_id = s\.id WHERE s\.id = \?1$/.test(sql)) { const s = sitesT.get(a[0]), g = pcReg.get(a[0]); return s && g ? [{ id: s.id, nom: s.nom, courriel: s.courriel, site_actif: s.actif, pc_actif: g.actif, nom_affiche: g.nom_affiche, couleur: g.couleur }] : []; }
  if (S("SELECT (SELECT COUNT(*) FROM portail_demandes WHERE ip_hash = ?1")) return [{ par_ip: pcDem.filter(d => d.ip_hash === a[0] && d.quand > a[1]).length, par_cle: pcDem.filter(d => d.cle === a[2] && d.quand > a[3]).length }];
  if (S("SELECT COUNT(*) AS n FROM portail_demandes WHERE cle = 'admin-cle'")) return [{ n: pcDem.filter(d => d.cle === "admin-cle" && d.ip_hash === a[0] && d.quand > a[1]).length }];
  if (S("INSERT INTO portail_demandes")) { pcDem.push({ site_id: a[0], cle: a[1], ip_hash: a[2], quand: a[3] }); return ok(); }
  if (S("INSERT INTO portail_liens")) { pcLiens.push({ jeton_hash: a[0], site_id: a[1], client_id: a[2], admin: a[3], expire: a[4], utilise: null }); return ok(); }
  if (S("SELECT client_id, expire, utilise FROM portail_liens")) return pcLiens.filter(l => l.jeton_hash === a[0] && l.site_id === a[1] && l.admin === a[2]);
  if (S("UPDATE portail_liens SET utilise")) { assert.match(sql, /WHERE jeton_hash = \?2 AND site_id = \?3 AND admin = \?4 AND utilise IS NULL AND expire > \?1$/, "lien : une seule fois, avant l'expiration"); const l = pcLiens.find(x => x.jeton_hash === a[1] && x.site_id === a[2] && x.admin === a[3] && !x.utilise && x.expire > a[0]); if (l) l.utilise = a[0]; return ok(l ? 1 : 0); }
  if (S("INSERT INTO portail_sessions")) { pcSess.push({ id_hash: a[0], site_id: a[1], client_id: a[2], admin: a[3], expire: a[4], cree: a[5] }); return ok(); }
  if (/FROM portail_sessions s JOIN portail_clients c ON c\.id = s\.client_id AND c\.site_id = s\.site_id/.test(sql)) {
    assert.match(sql, /WHERE s\.id_hash = \?1 AND s\.site_id = \?2 AND s\.admin = 0 AND s\.expire > \?3 AND c\.retire IS NULL$/, "session : bon site, bon client, non expirée");
    const s = pcSess.find(x => x.id_hash === a[0] && x.site_id === a[1] && x.admin === 0 && x.expire > a[2]), c = s && pcCli.find(y => y.id === s.client_id && y.site_id === s.site_id && !y.retire);
    return c ? [{ client_id: c.id, nom: c.nom, courriel: c.courriel }] : [];
  }
  if (S("SELECT site_id FROM portail_sessions")) assert.match(sql, /WHERE id_hash = \?1 AND site_id = \?2 AND admin = 1 AND expire > \?3$/);
  if (S("SELECT site_id FROM portail_sessions")) return pcSess.filter(x => x.id_hash === a[0] && x.site_id === a[1] && x.admin === 1 && x.expire > a[2]).map(x => ({ site_id: x.site_id }));
  if (S("DELETE FROM portail_sessions WHERE id_hash")) return ok(pcEnlever(pcSess, x => x.id_hash === a[0] && x.site_id === a[1]));
  if (S("DELETE FROM portail_sessions WHERE client_id")) return ok(pcEnlever(pcSess, x => x.client_id === a[0] && x.site_id === a[1]));
  if (S("DELETE FROM portail_liens WHERE client_id")) return ok(pcEnlever(pcLiens, x => x.client_id === a[0] && x.site_id === a[1]));
  if (S("SELECT id, nom, courriel, retire FROM portail_clients WHERE site_id = ?1 AND courriel = ?2")) return pcCli.filter(c => c.site_id === a[0] && c.courriel === a[1]);
  if (S("SELECT id, nom, courriel, cree, retire FROM portail_clients WHERE id = ?1 AND site_id = ?2")) return pcCli.filter(c => c.id === a[0] && c.site_id === a[1]);
  if (S("SELECT c.id, c.nom, c.courriel, c.cree, c.retire, (SELECT COUNT(*) FROM portail_documents d")) return pcCli.filter(c => c.site_id === a[0]).sort((x, y) => x.nom.localeCompare(y.nom)).map(c => ({
    id: c.id, nom: c.nom, courriel: c.courriel, cree: c.cree, retire: c.retire, documents: parSite(pcDocs, c.site_id, c.id).length,
    a_payer: parSite(pcFact, c.site_id, c.id).filter(f => f.statut === "a_payer").length, messages: parSite(pcMsg, c.site_id, c.id).length }));
  if (S("SELECT COUNT(*) AS n FROM portail_clients")) return [{ n: pcCli.filter(c => c.site_id === a[0]).length }];
  if (S("INSERT INTO portail_clients")) { if (pcCli.some(c => c.site_id === a[1] && c.courriel === a[3])) throw new Error("UNIQUE constraint failed: portail_clients.site_id, portail_clients.courriel");
    pcCli.push({ id: a[0], site_id: a[1], nom: a[2], courriel: a[3], cree: a[4], retire: null, avise_le: null }); return ok(); }
  if (S("UPDATE portail_clients SET nom = ?1, retire = NULL")) { const c = pcCli.find(x => x.id === a[1] && x.site_id === a[2]); if (c) Object.assign(c, { nom: a[0], retire: null }); return ok(c ? 1 : 0); }
  if (S("UPDATE portail_clients SET retire")) { const c = pcCli.find(x => x.id === a[1] && x.site_id === a[2] && !x.retire); if (c) c.retire = a[0]; return ok(c ? 1 : 0); }
  if (S("UPDATE portail_clients SET avise_le")) { const c = pcCli.find(x => x.id === a[1] && x.site_id === a[2] && !x.retire && (!x.avise_le || x.avise_le < a[3])); if (c) c.avise_le = a[0]; return ok(c ? 1 : 0); }
  if (S("SELECT id, nom, type, taille, cree FROM portail_documents WHERE site_id = ?1 AND client_id = ?2")) return parSite(pcDocs, a[0], a[1]).sort((x, y) => y.cree.localeCompare(x.cree)).map(({ id, nom, type, taille, cree }) => ({ id, nom, type, taille, cree }));
  if (S("SELECT id, nom, type, taille FROM portail_documents WHERE id = ?1 AND site_id = ?2 AND client_id = ?3")) return pcDocs.filter(d => d.id === a[0] && d.site_id === a[1] && d.client_id === a[2]);
  if (S("SELECT id, nom, type, taille, client_id FROM portail_documents WHERE id = ?1 AND site_id = ?2")) return pcDocs.filter(d => d.id === a[0] && d.site_id === a[1]);
  if (S("SELECT contenu FROM portail_morceaux WHERE document_id = ?1 ORDER BY n")) return pcMorc.filter(m => m.document_id === a[0]).sort((x, y) => x.n - y.n).map(m => ({ contenu: m.contenu }));
  if (S("SELECT (SELECT COUNT(*) FROM portail_documents WHERE site_id = ?1 AND client_id = ?2) AS n")) { const l = parSite(pcDocs, a[0], a[1]); return [{ n: l.length, client: l.reduce((t, d) => t + d.taille, 0), total: pcDocs.reduce((t, d) => t + d.taille, 0) }]; }
  if (S("INSERT INTO portail_documents")) { const [id, site_id, client_id, nom, type, taille, morceaux, cree] = a; pcDocs.push({ id, site_id, client_id, nom, type, taille, morceaux, cree }); return ok(); }
  if (S("INSERT INTO portail_morceaux")) { assert.ok(a[2].length <= 1_500_000 && a[2].length > 0, "chaque morceau reste sous la limite de D1 (2 Mo par valeur)"); pcMorc.push({ document_id: a[0], n: a[1], contenu: a[2] }); return ok(); }
  if (S("DELETE FROM portail_morceaux WHERE document_id = ?1")) return ok(pcEnlever(pcMorc, m => m.document_id === a[0]));
  if (S("DELETE FROM portail_documents WHERE id = ?1 AND site_id = ?2")) return ok(pcEnlever(pcDocs, d => d.id === a[0] && d.site_id === a[1]));
  if (S("SELECT id, titre, date, montant, statut, lien, cree FROM portail_factures")) return parSite(pcFact, a[0], a[1]).sort((x, y) => y.date.localeCompare(x.date) || y.cree.localeCompare(x.cree));
  if (S("SELECT COUNT(*) AS n FROM portail_factures")) return [{ n: parSite(pcFact, a[0], a[1]).length }];
  if (S("INSERT INTO portail_factures")) { const [id, site_id, client_id, titre, date, montant, statut, lien, cree] = a; pcFact.push({ id, site_id, client_id, titre, date, montant, statut, lien, cree, maj: cree }); return ok(); }
  if (S("UPDATE portail_factures SET")) { const f = pcFact.find(x => x.id === a[6] && x.site_id === a[7] && x.client_id === a[8]); if (f) Object.assign(f, { titre: a[0], date: a[1], montant: a[2], statut: a[3], lien: a[4], maj: a[5] }); return ok(f ? 1 : 0); }
  if (S("DELETE FROM portail_factures WHERE id = ?1")) return ok(pcEnlever(pcFact, f => f.id === a[0] && f.site_id === a[1] && f.client_id === a[2]));
  if (S("SELECT id, corps, cree FROM portail_messages")) return parSite(pcMsg, a[0], a[1]).sort((x, y) => y.cree.localeCompare(x.cree)).slice(0, 100).map(({ id, corps, cree }) => ({ id, corps, cree }));
  if (S("SELECT (SELECT COUNT(*) FROM portail_messages")) { const l = parSite(pcMsg, a[0], a[1]); return [{ heure: l.filter(m => m.cree > a[2]).length, jour: l.filter(m => m.cree > a[3]).length }]; }
  if (S("INSERT INTO portail_messages")) { pcMsg.push({ id: a[0], site_id: a[1], client_id: a[2], corps: a[3], cree: a[4], envoye: 0 }); return ok(); }
  if (S("UPDATE portail_messages SET envoye = 1")) { const m = pcMsg.find(x => x.id === a[0]); if (m) m.envoye = 1; return ok(m ? 1 : 0); }
  if (/FROM rdv_reglages g LEFT JOIN rdv r ON r\.site_id = g\.site_id AND r\.courriel = \?2 WHERE g\.site_id = \?1/.test(sql)) {
    const g = rvReg.get(a[0]); if (!g) return [];
    const rs = rvRows.filter(r => r.site_id === a[0] && r.courriel === a[1]).sort((x, y) => y.debut.localeCompare(x.debut)).slice(0, 60);
    return rs.length ? rs.map(r => ({ actif: g.actif, fuseau: g.fuseau, service: r.service, debut: r.debut, fin: r.fin, statut: r.statut })) : [{ actif: g.actif, fuseau: g.fuseau, service: null, debut: null, fin: null, statut: null }];
  }
  if (S("INSERT INTO portail_envois")) { const n = pcEnv.get(a[0]); if (n !== undefined && n >= a[1]) return ok(0); pcEnv.set(a[0], (n || 0) + 1); return ok(); }
  if (S("SELECT n FROM portail_envois")) return pcEnv.has(a[0]) ? [{ n: pcEnv.get(a[0]) }] : [];
  // purge quotidienne
  if (S("DELETE FROM portail_liens WHERE expire < ?1")) return ok(pcEnlever(pcLiens, l => l.expire < a[0]));
  if (S("DELETE FROM portail_sessions WHERE expire < ?1")) return ok(pcEnlever(pcSess, x => x.expire < a[0]));
  if (S("DELETE FROM portail_demandes WHERE quand < ?1")) return ok(pcEnlever(pcDem, d => d.quand < a[0]));
  if (S("DELETE FROM portail_morceaux WHERE document_id IN (SELECT id FROM portail_documents WHERE client_id IN (SELECT id FROM portail_clients WHERE retire IS NOT NULL AND retire < ?1))"))
    return ok(pcEnlever(pcMorc, m => pcDocs.some(d => d.id === m.document_id && vieux(d.client_id))));
  if (S("DELETE FROM portail_documents WHERE client_id IN (SELECT id FROM portail_clients WHERE retire IS NOT NULL AND retire < ?1)")) return ok(pcEnlever(pcDocs, d => vieux(d.client_id)));
  if (S("DELETE FROM portail_factures WHERE client_id IN (SELECT id FROM portail_clients WHERE retire IS NOT NULL AND retire < ?1)")) return ok(pcEnlever(pcFact, f => vieux(f.client_id)));
  if (S("DELETE FROM portail_messages WHERE client_id IN (SELECT id FROM portail_clients WHERE retire IS NOT NULL AND retire < ?1) OR cree < ?2")) return ok(pcEnlever(pcMsg, m => vieux(m.client_id) || m.cree < a[1]));
  if (S("DELETE FROM portail_clients WHERE retire IS NOT NULL AND retire < ?1")) return ok(pcEnlever(pcCli, c => c.retire && c.retire < a[0]));
  if (S("DELETE FROM portail_envois WHERE jour < ?1")) return ok(pcEnlever([...pcEnv.keys()], k => k < a[0] && pcEnv.delete(k)));
  throw new Error("SQL du portail client non simulé : " + sql);
}

/* ------------------------------------------------------------------ Stripe simulé */
const st = { products: new Map(), prices: [], customers: [], invoices: new Map(), items: [], subs: [], appels: 0,
  taxes: [{ id: "txr_tps", display_name: "TPS", percentage: 5, inclusive: false, active: true },
          { id: "txr_tvq", display_name: "TVQ", percentage: 9.975, inclusive: false, active: true },
          { id: "txr_tvh", display_name: "TVH", percentage: 13, inclusive: false, active: true }] };
let n = 0; const nid = p => `${p}_${++n}`;
const liste = (p, pre) => [...p.entries()].filter(([k]) => k.startsWith(pre + "[")).map(([, v]) => v);
const erreurStripe = (m, s = 400) => new Response(JSON.stringify({ error: { message: m } }), { status: s });
function totalFacture(f) {
  const lignes = st.items.filter(i => i.invoice === f.id), sous = lignes.reduce((t, i) => t + i.amount, 0);
  const taxes = f.default_tax_rates.map(id => st.taxes.find(t => t.id === id));
  return { sous, taxe: taxes.reduce((t, x) => t + lignes.reduce((u, i) => u + Math.round(i.amount * x.percentage / 100), 0), 0) };
}
async function stripe(url, o) {
  st.appels++;
  const u = new URL(url), chemin = u.pathname.replace("/v1/", ""), m = o.method;
  assert.match(o.headers.Authorization, /^Bearer sk_test_/); assert.equal(o.headers["Stripe-Version"], S.STRIPE_VERSION);
  const p = m === "GET" ? u.searchParams : new URLSearchParams(o.body);
  const [res, id, action] = chemin.split("/");
  if (res === "products" && m === "GET") { const ids = liste(p, "ids"); return Response.json({ data: ids.map(i => st.products.get(i)).filter(Boolean) }); }
  if (res === "products" && !id) {
    if (st.products.has(p.get("id"))) return erreurStripe("resource_already_exists");
    const pr = { id: p.get("id"), name: p.get("name"), description: p.get("description"), active: true, default_price: null, metadata: { catalogue: p.get("metadata[catalogue]") } };
    st.products.set(pr.id, pr); return Response.json(pr);
  }
  if (res === "products" && id) {
    const pr = st.products.get(id); if (!pr) return erreurStripe("no such product", 404);
    for (const k of ["name", "description", "default_price"]) if (p.has(k)) pr[k] = p.get(k);
    if (p.has("active")) pr.active = p.get("active") === "true";
    return Response.json(pr);
  }
  if (res === "prices" && m === "GET") {
    const cles = liste(p, "lookup_keys"); assert.ok(cles.length <= 10, "10 clés au maximum par requête");
    return Response.json({ data: st.prices.filter(x => cles.includes(x.lookup_key) && (p.get("active") !== "true" || x.active)) });
  }
  if (res === "prices" && !id) {
    const cle = p.get("lookup_key"), autre = st.prices.find(x => x.lookup_key === cle);
    if (autre && p.get("transfer_lookup_key") !== "true") return erreurStripe("lookup_key déjà utilisée");
    if (autre) autre.lookup_key = null;
    const pr = { id: nid("price"), product: p.get("product"), currency: p.get("currency"), unit_amount: Number(p.get("unit_amount")), lookup_key: cle, active: true,
      recurring: p.get("recurring[interval]") ? { interval: p.get("recurring[interval]") } : null, tax_behavior: p.get("tax_behavior") };
    st.prices.push(pr); return Response.json(pr);
  }
  if (res === "prices" && id) { const pr = st.prices.find(x => x.id === id); pr.active = p.get("active") !== "false"; return Response.json(pr); }
  if (res === "tax_rates") return Response.json({ data: st.taxes });
  if (res === "customers") { const c = { id: nid("cus"), name: p.get("name"), email: p.get("email"), phone: p.get("phone"), state: p.get("address[state]") }; st.customers.push(c); return Response.json(c); }
  if (res === "invoices" && !id) {
    const f = { id: nid("in"), status: "draft", customer: p.get("customer"), default_tax_rates: liste(p, "default_tax_rates"), metadata: { demande: p.get("metadata[demande]"), type: p.get("metadata[type]") },
      collection_method: p.get("collection_method"), footer: p.get("footer"), description: p.get("description"), envoyee: false };
    assert.equal(p.get("pending_invoice_items_behavior"), "exclude");
    st.invoices.set(f.id, f); return Response.json(f);
  }
  if (res === "invoiceitems") { const i = { invoice: p.get("invoice"), amount: Number(p.get("amount")), description: p.get("description"), currency: p.get("currency") }; st.items.push(i); return Response.json({ id: nid("ii"), ...i }); }
  if (res === "invoices" && id && (action === "send" || action === "finalize")) {
    const f = st.invoices.get(id); const t = totalFacture(f);
    Object.assign(f, { status: "open", number: "LMS-" + String(st.invoices.size).padStart(4, "0"), total: t.sous + t.taxe, sous_total: t.sous, hosted_invoice_url: "https://invoice.stripe.com/i/" + id, envoyee: action === "send" });
    return Response.json(f);
  }
  if (res === "subscriptions") {
    const items = [0, 1, 2, 3].map(i => p.get(`items[${i}][price]`)).filter(Boolean).map(pid => ({ price: st.prices.find(x => x.id === pid), quantity: 1 }));
    const s = { id: nid("sub"), status: "active", customer: p.get("customer"), items: { data: items }, default_tax_rates: liste(p, "default_tax_rates"), metadata: { demande: p.get("metadata[demande]") } };
    st.subs.push(s); return Response.json(s);
  }
  throw new Error("Route Stripe non simulée : " + m + " " + chemin);
}

const sent = [];
globalThis.fetch = async (u, o) => {
  if (String(u).startsWith("https://api.stripe.com/")) return stripe(String(u), o);
  if (String(u).startsWith("https://api.github.com/")) {
    const chemin = decodeURIComponent(String(u).split("/contents/")[1]); assert.match(o.headers.Authorization, /^Bearer gh_test$/);
    if (!o.method || o.method === "GET") return gh.has(chemin) ? Response.json({ sha: gh.get(chemin).sha }) : new Response("{}", { status: 404 });
    const b = JSON.parse(o.body);
    if (gh.has(chemin) && b.sha !== gh.get(chemin).sha) return new Response("{}", { status: 422 });
    gh.set(chemin, { contenu: b.content, sha: "sha" + Math.random().toString(16).slice(2), message: b.message }); return Response.json({ ok: true }, { status: gh.size ? 201 : 200 });
  }
  sent.push(JSON.parse(o.body)); return new Response("{}", { status: 201 });
};
/* Sites web des clients simulés (surveillance) : hôte → { statut, erreur, headRefuse } ; par défaut, le site répond 200. */
const svWeb = new Map(), svVus = [];
{ const fetchBase = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    if (/^https:\/\/api\.(stripe|github)\.com\//.test(String(u)) || (o.method !== "HEAD" && o.method !== "GET")) return fetchBase(u, o);
    const host = new URL(String(u)).hostname, b = svWeb.get(host) || {};
    assert.equal(o.redirect, "manual", "la vérification ne suit pas les redirections"); assert.ok(o.signal, "délai court");
    svVus.push({ host, methode: o.method });
    if (b.erreur) throw new TypeError(b.erreur);
    if (b.headRefuse && o.method === "HEAD") return new Response(null, { status: 405 });
    return new Response(o.method === "HEAD" ? null : "<!doctype html><title>ok</title>", { status: b.statut || 200, headers: b.ancien ? {} : { "X-LMS-Site": "site" } });
  }; }
const env = { DB, ALLOWED_ORIGINS: "https://lmsdigital.ca,https://bigyeo.github.io", ADMIN_KEY: "cle-test-123456", SEL_IP: "sel", NOTIFIER: "info@lmsdigital.ca" };
const waits = []; const ctx = { waitUntil: p => waits.push(p) };
const req = (body, o = {}) => new Request("https://api.lmsdigital.ca/demande", { method: "POST", headers: { "Content-Type": "application/json", "Origin": "https://lmsdigital.ca", "CF-Connecting-IP": "1.2.3.4", ...(o.h || {}) }, body: typeof body === "string" ? body : JSON.stringify(body) });
const admin = (chemin, corps, e = env) => W.fetch(new Request("https://api.lmsdigital.ca" + chemin, { method: corps ? "POST" : "GET", headers: { Authorization: "Bearer cle-test-123456", "Content-Type": "application/json" }, body: corps ? JSON.stringify(corps) : undefined }), e, ctx);
const bonne = { entreprise: "Toitures Gagnon", nom: "Marc Gagnon", contact: "marc@exemple.ca", metier: "Toiture : Site vitrine", message: "Bonjour", options: "Galerie",
  projet: { ref: "LMS-261216-AB12", region: "QC", totaux: { avant_taxes: 128, economie: 200, mensuel: 15 } } };

/* ------------------------------------------------------------------ réception des demandes (inchangé) */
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

const env2 = { ...env, ZEPTO_TOKEN: "Zoho-enczapikey test" }; waits.length = 0;
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-ZEP1", totaux: { avant_taxes: 79 } } }, { h: { "CF-Connecting-IP": "5.6.7.8" } }), env2, ctx);
await Promise.all(waits); assert.equal(sent.length, 2);
assert.match(sent[0].subject, /LMS-261216-ZEP1/); assert.match(sent[0].textbody, /Bonjour Marc/); assert.match(sent[0].textbody, /13952983 Canada inc\./);
assert.equal(sent[1].to[0].email_address.address, "info@lmsdigital.ca");

r = await W.fetch(new Request("https://api.lmsdigital.ca/admin/demandes"), env, ctx); assert.equal(r.status, 401);
r = await admin("/admin/demandes"); j = await r.json();
assert.equal(j.demandes.length, rows.length); assert.equal(typeof j.demandes[0].donnees, "object"); assert.equal(j.stripe, false);
r = await admin("/admin/statut", { id: "LMS-261216-AB12", statut: "maquette" });
assert.equal(r.status, 200); assert.equal(rows.find(x => x.id === "LMS-261216-AB12").statut, "maquette");
r = await W.fetch(new Request("https://api.lmsdigital.ca/admin"), env, ctx); const page = await r.text(); assert.match(page, /Demandes du site/); assert.match(page, /href="https:\/\/claude\.ai\/artifact\//); assert.ok(!page.includes("__URL_CENTRE__"));
for (const s of page.match(/<script>([\s\S]*?)<\/script>/g)) new Function(s.replace(/<\/?script>/g, ""));   // le script de la page se lit sans erreur
r = await W.fetch(new Request("https://api.lmsdigital.ca/robots.txt"), env, ctx); assert.match(await r.text(), /Disallow: \//);
assert.equal(r.headers.get("X-Robots-Tag"), "noindex, nofollow");
assert.ok(!rows.some(x => "ip" in x) && rows.every(x => /^[0-9a-f]{64}$/.test(x.ip_hash)), "jamais d'IP en clair");

/* ------------------------------------------------------------------ catalogue → Stripe */
const arts = S.articles(CAT);
assert.equal(new Set(arts.map(a => a.cle)).size, arts.length, "clés uniques");
assert.ok(arts.every(a => /^lms_[a-z0-9_-]+$/.test(S.idProduit(a.cle))));
const nbPrix = arts.reduce((t, a) => t + S.prixVoulus(a).length, 0);

r = await admin("/admin/stripe/sync", { depart: 0 }); j = await r.json();
assert.equal(r.status, 503, "sans STRIPE_KEY : refus clair"); assert.match(j.erreur, /STRIPE_KEY/);

const envS = { ...env, STRIPE_KEY: "sk_test_simule", STRIPE_WEBHOOK_SECRET: "whsec_test", TPS_NO: "123456789 RT0001", TVQ_NO: "1234567890 TQ0001" };
let depart = 0, tours = 0;
while (depart !== null) {
  const avant = st.appels;
  r = await admin("/admin/stripe/sync", { depart }, envS); j = await r.json();
  assert.equal(j.ok, true, j.erreur); assert.ok(st.appels - avant <= 45, "sous la limite de 50 sous-requêtes : " + (st.appels - avant));
  depart = j.suivant; tours++;
}
assert.equal(st.products.size, arts.length); assert.equal(st.prices.length, nbPrix);
const pEss = st.products.get("lms_gamme_essentiel");
assert.equal(st.prices.find(x => x.id === pEss.default_price).unit_amount, 7900, "prix par défaut = lancement avant le 31 mars 2027");
assert.equal(st.prices.find(x => x.lookup_key === "lms_gamme_essentiel_regulier").unit_amount, 19900);
assert.deepEqual(st.prices.find(x => x.lookup_key === "lms_forfait_hebergement_lancement").recurring, { interval: "month" });
assert.equal(st.prices.find(x => x.lookup_key === "lms_opt_chat_mensuel_lancement").unit_amount, 1500);
assert.equal(st.prices.find(x => x.lookup_key === "lms_opt_chat_lancement").recurring, null);

// Deuxième passage : rien à créer
let crees = 0; depart = 0;
while (depart !== null) { j = await (await admin("/admin/stripe/sync", { depart }, envS)).json(); crees += j.prix_crees + j.produits_crees; depart = j.suivant; }
assert.equal(crees, 0, "synchronisation idempotente");

// Prix modifié dans le catalogue : nouveau prix, clé transférée, ancien retiré
const cat2 = structuredClone(CAT); cat2.gammes[0].prix = 89; cat2.version = "test-2";
j = await S.synchroniser(envS, cat2, { depart: 0 });
assert.equal(j.prix_crees, 1); assert.equal(j.prix_retires, 1);
const neuf = st.prices.find(x => x.lookup_key === "lms_gamme_essentiel_lancement");
assert.equal(neuf.unit_amount, 8900); assert.equal(st.products.get("lms_gamme_essentiel").default_price, neuf.id);
await S.synchroniser(envS, CAT, { depart: 0 });                                  // on revient au vrai catalogue
// Après le 31 mars 2027, le prix par défaut devient le prix régulier
await S.synchroniser(envS, CAT, { depart: 0, maintenant: new Date("2027-04-01T12:00:00Z") });
assert.equal(st.prices.find(x => x.id === st.products.get("lms_gamme_essentiel").default_price).unit_amount, 19900);
await S.synchroniser(envS, CAT, { depart: 0 });

/* ------------------------------------------------------------------ lignes et parts */
const projet = { depart: "toiture-soumission", gamme: "essentiel", options: ["page", "chat"], mise_en_ligne: "legale", forfaits_mensuels: ["hebergement"], marque: null, region: "QC" };
const calc = S.lignesProjet(CAT, projet);
assert.deepEqual(calc.lignes.map(l => l.montant), [79, 39, 99, 149]); assert.equal(calc.total, 366);
assert.deepEqual(calc.mensuels.map(m => m.cle), ["lms_opt_chat_mensuel_lancement", "lms_forfait_hebergement_lancement"]);
assert.equal(S.lignesProjet(CAT, projet, { prixRegulier: true }).total, 199 + 79 + 199 + 349);
for (const v of [79, 39.99, 0.01, 149, 1299]) assert.equal(S.part(v, "depot") + S.part(v, "solde"), Math.round(v * 100), "dépôt + solde = total au cent près");
assert.throws(() => S.lignesProjet(CAT, { ...projet, options: ["inexistante"] }), /Article inconnu/);
const marqueSeule = S.lignesProjet(CAT, { depart: "marque", marque: { forfait: "kit" } });
assert.equal(marqueSeule.site, false); assert.equal(marqueSeule.total, 35);

/* ------------------------------------------------------------------ facturation */
waits.length = 0;
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-FAC1", ...projet, totaux: { avant_taxes: 366, mensuel: 30 } } }, { h: { "CF-Connecting-IP": "9.9.9.9" } }), envS, ctx);
assert.equal(r.status, 201);
r = await admin("/admin/facturer", { id: "LMS-261216-FAC1", type: "depot" }, envS); j = await r.json();
assert.equal(j.ok, true, j.erreur); assert.equal(j.envoyee, true); assert.equal(j.ecart, null);
const fDepot = st.invoices.get(j.facture.id);
assert.deepEqual(fDepot.default_tax_rates, ["txr_tps", "txr_tvq"]); assert.equal(fDepot.collection_method, "send_invoice"); assert.equal(fDepot.envoyee, true);
assert.match(fDepot.footer, /NEQ 1177624757/); assert.match(fDepot.footer, /TPS : 123456789 RT0001/); assert.match(fDepot.footer, /TVQ : 1234567890 TQ0001/);
assert.equal(fDepot.sous_total, 18300, "dépôt = 50 % de 366 $");
assert.equal(fDepot.total, 18300 + 917 + 1826, "TPS 5 % + TVQ 9,975 %, arrondies ligne par ligne");
assert.equal(st.customers.at(-1).email, "marc@exemple.ca");
r = await admin("/admin/facturer", { id: "LMS-261216-FAC1", type: "depot" }, envS); assert.equal(r.status, 409, "pas de double facture");
r = await admin("/admin/facturer", { id: "LMS-261216-FAC1", type: "solde" }, envS); j = await r.json(); assert.equal(j.ok, true, j.erreur);
const fSolde = st.invoices.get(j.facture.id);
assert.equal(fSolde.customer, fDepot.customer, "même client Stripe pour le solde");
assert.equal(fSolde.sous_total + fDepot.sous_total, 36600, "dépôt + solde = total");
r = await admin("/admin/facturer", { id: "LMS-261216-FAC1", type: "pirate" }, envS); assert.equal(r.status, 400);
r = await admin("/admin/facturer", { id: "LMS-000000-NOPE", type: "depot" }, envS); assert.equal(r.status, 404);
r = await W.fetch(new Request("https://api.lmsdigital.ca/admin/facturer", { method: "POST", body: "{}" }), envS, ctx); assert.equal(r.status, 401);

// Ontario : TVH ; contact par téléphone : facture finalisée, lien à envoyer par texto ; écart signalé
r = await W.fetch(req({ ...bonne, contact: "819 555-1234", projet: { ref: "LMS-261216-ONT1", ...projet, region: "ON", totaux: { avant_taxes: 300 } } }, { h: { "CF-Connecting-IP": "9.9.9.8" } }), envS, ctx);
r = await admin("/admin/facturer", { id: "LMS-261216-ONT1", type: "depot" }, envS); j = await r.json();
assert.equal(j.ok, true, j.erreur); assert.equal(j.envoyee, false); assert.match(j.facture.url, /^https:\/\/invoice\.stripe\.com\//);
assert.deepEqual(st.invoices.get(j.facture.id).default_tax_rates, ["txr_tvh"]); assert.deepEqual(j.ecart, { site: 300, serveur: 366 });
assert.equal(st.customers.at(-1).phone, "819 555-1234");

// Marque seule : un seul paiement
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-MRQ1", depart: "marque", marque: { forfait: "logo" }, region: "QC", totaux: { avant_taxes: 79 } } }, { h: { "CF-Connecting-IP": "9.9.9.7" } }), envS, ctx);
r = await admin("/admin/facturer", { id: "LMS-261216-MRQ1", type: "depot" }, envS); assert.equal(r.status, 400);
r = await admin("/admin/facturer", { id: "LMS-261216-MRQ1", type: "complet" }, envS); j = await r.json(); assert.equal(j.ok, true, j.erreur);
assert.equal(st.invoices.get(j.facture.id).sous_total, 7900);

// Forfaits mensuels
r = await admin("/admin/abonner", { id: "LMS-261216-FAC1" }, envS); j = await r.json();
assert.equal(j.ok, true, j.erreur); assert.equal(j.abonnement.mensuel_avant_taxes, 30);
assert.deepEqual(st.subs.at(-1).default_tax_rates, ["txr_tps", "txr_tvq"]); assert.equal(st.subs.at(-1).customer, fDepot.customer);
r = await admin("/admin/abonner", { id: "LMS-261216-FAC1" }, envS); assert.equal(r.status, 409);

// La liste montre les factures et le calcul du serveur
j = await (await admin("/admin/demandes", null, envS)).json();
const dFac = j.demandes.find(d => d.id === "LMS-261216-FAC1");
assert.equal(j.stripe, true); assert.equal(dFac.factures.length, 3); assert.equal(dFac.calcul.total, 366);

/* ------------------------------------------------------------------ soumission en ligne */
waits.length = 0; sent.length = 0;
const envSZ = { ...envS, ZEPTO_TOKEN: "Zoho-enczapikey test" };
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-SOU1", ...projet, domaine: "toituresgagnon.ca", totaux: { avant_taxes: 366 } } }, { h: { "CF-Connecting-IP": "9.9.9.6" } }), envS, ctx);
r = await admin("/admin/soumission", { id: "LMS-261216-SOU1" }, envS); j = await r.json();
assert.equal(j.ok, true, j.erreur); assert.match(j.url, /^https:\/\/api\.lmsdigital\.ca\/s\/[0-9a-f]{40}$/);
assert.equal(rows.find(x => x.id === "LMS-261216-SOU1").statut, "soumission", "la demande passe à « soumission »");
const lienSo = j.url, jeton = lienSo.split("/s/")[1];
j = await (await admin("/admin/soumission", { id: "LMS-261216-SOU1" }, envS)).json(); assert.equal(j.url, lienSo, "même lien tant qu'il est valide");
const pub = (m, corps, e = envSZ, jt = jeton) => W.fetch(new Request("https://api.lmsdigital.ca/s/" + jt, m === "POST" ? { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "7.7.7.7" }, body: corps } : {}), e, ctx);
r = await pub("GET"); let html = await r.text();
assert.equal(r.status, 200); assert.match(html, /Soumission S-261216-SOU1/); assert.match(html, /Toitures Gagnon/); assert.match(html, /NEQ 1177624757/);
assert.match(html, /TPS 732314604 RT0001|TPS 123456789 RT0001/); assert.match(html, /name="accepte"/); assert.match(html, /noindex/);
const dSou = { ...rows.find(x => x.id === "LMS-261216-SOU1") }; dSou.donnees = JSON.parse(dSou.donnees);
const ch = SO.chiffrer(CAT, dSou);
assert.equal(ch.sous, 36600); assert.equal(ch.type, "depot"); assert.equal(ch.premier + ch.reste, ch.total, "dépôt + solde = total");
const fmtC = c => new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(c / 100);
assert.ok(html.includes(fmtC(ch.total)) && html.includes(fmtC(ch.premier)), "total et dépôt affichés");
assert.ok(!/<script/i.test(html.replace(/onclick="print\(\)"/, "")), "aucun script dans la page client");
r = await pub("POST", ""); assert.equal(r.status, 400); assert.match(await r.text(), /Cochez la case/);
const nbFact = st.invoices.size;
r = await pub("POST", "accepte=1"); assert.equal(r.status, 303);
const fSou = [...st.invoices.values()].at(-1); assert.equal(st.invoices.size, nbFact + 1);
assert.equal(r.headers.get("Location"), fSou.hosted_invoice_url, "redirigé vers la page de paiement Stripe");
assert.equal(fSou.metadata.type, "depot"); assert.equal(fSou.total, ch.premier, "la facture = le dépôt affiché sur la soumission");
assert.equal(soums.find(x => x.jeton === jeton).statut, "acceptee"); assert.match(soums.find(x => x.jeton === jeton).accepte_ip, /^[0-9a-f]{64}$/);
await Promise.all(waits); assert.ok(sent.some(m => /Soumission acceptée · LMS-261216-SOU1/.test(m.subject)), "avis à info@");
r = await pub("POST", "accepte=1"); assert.equal(r.status, 303); assert.equal(st.invoices.size, nbFact + 1, "pas de deuxième facture");
r = await pub("GET"); html = await r.text(); assert.match(html, /Soumission acceptée le/); assert.ok(!/name="accepte"/.test(html));
j = await (await admin("/admin/demandes", null, envS)).json();
assert.equal(j.demandes.find(d => d.id === "LMS-261216-SOU1").soumission.statut, "acceptee");
// lien invalide, soumission expirée, marque seule
r = await pub("GET", null, envSZ, "pas-un-jeton"); assert.equal(r.status, 404);
r = await pub("GET", null, envSZ, "0".repeat(40)); assert.equal(r.status, 404);
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-EXP1", ...projet, totaux: { avant_taxes: 366 } } }, { h: { "CF-Connecting-IP": "9.9.9.5" } }), envS, ctx);
j = await (await admin("/admin/soumission", { id: "LMS-261216-EXP1" }, envS)).json();
const jExp = j.url.split("/s/")[1]; soums.find(x => x.jeton === jExp).expire = "2026-01-01T00:00:00Z";
r = await pub("GET", null, envSZ, jExp); assert.match(await r.text(), /a expiré/);
r = await pub("POST", "accepte=1", envSZ, jExp); assert.equal(r.status, 200); assert.equal(soums.find(x => x.jeton === jExp).statut, "envoyee", "expirée : pas d'acceptation");
j = await (await admin("/admin/soumission", { id: "LMS-261216-EXP1" }, envS)).json(); assert.notEqual(j.url.split("/s/")[1], jExp, "nouveau lien après expiration");
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-MRQ2", depart: "marque", marque: { forfait: "kit" }, region: "QC", totaux: { avant_taxes: 35 } } }, { h: { "CF-Connecting-IP": "9.9.9.4" } }), envS, ctx);
j = await (await admin("/admin/soumission", { id: "LMS-261216-MRQ2" }, envS)).json();
r = await pub("POST", "accepte=1", envSZ, j.url.split("/s/")[1]); assert.equal(r.status, 303);
assert.equal([...st.invoices.values()].at(-1).metadata.type, "complet"); assert.equal([...st.invoices.values()].at(-1).sous_total, 3500);
// sans Stripe : l'acceptation est quand même enregistrée
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-NOS1", ...projet, totaux: { avant_taxes: 366 } } }, { h: { "CF-Connecting-IP": "9.9.9.3" } }), env, ctx);
j = await (await admin("/admin/soumission", { id: "LMS-261216-NOS1" }, env)).json();
r = await pub("POST", "accepte=1", { ...env }, j.url.split("/s/")[1]); assert.equal(r.status, 200); assert.match(await r.text(), /Votre facture vous sera envoyée/);

/* ------------------------------------------------------------------ ajustements (options « dès », rabais) */
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-AJU1", ...projet, options: ["page", "modele3d"], totaux: { avant_taxes: 516 } } }, { h: { "CF-Connecting-IP": "9.9.9.2" } }), envS, ctx);
r = await admin("/admin/ajustements", { id: "LMS-261216-AJU1", lignes: [{ nom: "Modèle 3D : deuxième objet", montant: 150 }, { nom: "Rabais de voisinage", montant: -16 }] }, envS); j = await r.json();
assert.equal(j.ok, true, j.erreur); assert.equal(j.total, 79 + 39 + 249 + 149 + 150 - 16);
r = await admin("/admin/ajustements", { id: "LMS-261216-AJU1", lignes: [{ nom: "", montant: 10 }] }, envS); assert.equal(r.status, 400);
r = await admin("/admin/ajustements", { id: "LMS-261216-AJU1", lignes: [{ nom: "Rabais énorme", montant: -5000 }] }, envS); assert.equal(r.status, 400, "total négatif refusé");
r = await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-AJU2", ...projet, ajustements: [{ nom: "Rabais pirate", montant: -300 }], totaux: { avant_taxes: 66 } } }, { h: { "CF-Connecting-IP": "9.9.9.1" } }), envS, ctx);
j = await (await admin("/admin/demandes", null, envS)).json();
assert.equal(j.demandes.find(d => d.id === "LMS-261216-AJU2").calcul.total, 366, "un ajustement envoyé par le navigateur est ignoré");
const dAj = j.demandes.find(d => d.id === "LMS-261216-AJU1");
assert.equal(dAj.calcul.total, 650); assert.equal(dAj.ajustements.length, 2); assert.ok(dAj.calcul.lignes.some(l => l.nom === "Rabais de voisinage" && l.montant === -16));
j = await (await admin("/admin/soumission", { id: "LMS-261216-AJU1" }, envS)).json();
const jAj = j.url.split("/s/")[1];
html = await (await pub("GET", null, envSZ, jAj)).text(); assert.match(html, /Modèle 3D : deuxième objet/); assert.match(html, /Rabais de voisinage/);
r = await pub("POST", "accepte=1", envSZ, jAj); assert.equal(r.status, 303);
const fAj = [...st.invoices.values()].at(-1); const dAj2 = { ...rows.find(x => x.id === "LMS-261216-AJU1") }; dAj2.donnees = JSON.parse(dAj2.donnees); dAj2.ajustements = JSON.parse(ajusts.get("LMS-261216-AJU1"));
assert.equal(fAj.sous_total, 32500, "dépôt = 50 % de 650 $"); assert.equal(fAj.total, SO.chiffrer(CAT, dAj2).premier, "facture = soumission, ajustements compris");
assert.ok(st.items.some(i => i.invoice === fAj.id && i.amount === -800), "rabais facturé en ligne négative");
r = await admin("/admin/ajustements", { id: "LMS-261216-AJU1", lignes: [] }, envS); assert.equal(r.status, 409, "prix verrouillé après acceptation");

/* ------------------------------------------------------------------ webhook Stripe */
const signer = async (corps, t = Math.floor(Date.now() / 1000), secret = "whsec_test") => {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${t}.${corps}`)))].map(b => b.toString(16).padStart(2, "0")).join("");
  return `t=${t},v1=${s}`;
};
const hook = async (ev, sig) => { const corps = JSON.stringify(ev); return W.fetch(new Request("https://api.lmsdigital.ca/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": sig ?? await signer(corps) }, body: corps }), { ...envS, ZEPTO_TOKEN: "Zoho-enczapikey test" }, ctx); };
const payee = { id: "evt_1", type: "invoice.paid", data: { object: { id: fDepot.id, total: fDepot.total, number: fDepot.number, customer: fDepot.customer, hosted_invoice_url: fDepot.hosted_invoice_url, metadata: { demande: "LMS-261216-FAC1", type: "depot" } } } };
r = await hook(payee, "t=1,v1=faux"); assert.equal(r.status, 400, "signature refusée");
r = await hook(payee, await signer(JSON.stringify(payee), Math.floor(Date.now() / 1000) - 3600)); assert.equal(r.status, 400, "signature trop vieille");
r = await hook(payee, await signer(JSON.stringify(payee), undefined, "whsec_autre")); assert.equal(r.status, 400, "mauvais secret");
waits.length = 0; sent.length = 0;
r = await hook(payee); assert.equal(r.status, 200);
await Promise.all(waits);
assert.equal(factures.find(f => f.id === fDepot.id).statut, "paid");
assert.equal(rows.find(x => x.id === "LMS-261216-FAC1").statut, "client", "dépôt payé : la demande devient client");
assert.equal(sent.length, 1); assert.match(sent[0].subject, /Paiement reçu · LMS-261216-FAC1/);
r = await hook({ id: "evt_2", type: "invoice.payment_failed", data: { object: { id: fSolde.id, total: fSolde.total, metadata: { demande: "LMS-261216-FAC1", type: "solde" } } } });
assert.equal(factures.find(f => f.id === fSolde.id).statut, "echec");
r = await hook({ id: "evt_3", type: "invoice.paid", data: { object: { id: "in_mensuel_1", total: 3449, subscription_details: { metadata: { demande: "LMS-261216-FAC1" } }, metadata: {} } } });
assert.equal(factures.find(f => f.id === "in_mensuel_1").type, "mensuel");
r = await hook({ id: "evt_3b", type: "invoice.paid", data: { object: { id: "in_mensuel_2", total: 3449, parent: { type: "subscription_details", subscription_details: { metadata: { demande: "LMS-261216-FAC1" } } }, metadata: {} } } });
assert.equal(factures.find(f => f.id === "in_mensuel_2").type, "mensuel", "format des versions récentes (parent.subscription_details)");
r = await hook({ id: "evt_4", type: "charge.refunded", data: { object: {} } }); assert.equal(r.status, 200, "événement ignoré sans erreur");
{ const corps = JSON.stringify({ id: "evt_5", type: "charge.refunded", data: { object: {} } });
  r = await W.fetch(new Request("https://api.lmsdigital.ca/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": await signer(corps) }, body: corps }), { ...envS, STRIPE_WEBHOOK_SECRET: " whsec_test\n" }, ctx);
  assert.equal(r.status, 200, "secret copié avec un espace et un saut de ligne : accepté"); }

/* ------------------------------------------------------------------ Kit de marque */
r = await W.fetch(new Request("https://api.lmsdigital.ca/kit/exemple"), env, ctx); html = await r.text();
assert.equal(r.status, 200); assert.match(html, /Exemple de Kit de marque/); assert.match(html, /assets\/js\/kit\.js/); assert.match(html, /id="design"/);
assert.ok(!/<\/script><script>alert/.test(html)); assert.equal(r.headers.get("X-Robots-Tag"), "noindex, nofollow");
const design = { nom: "Bistro </script> Roy", slogan: "", perso: "artisan", sym: "mono", ico: "tasse", pal: 3, ac: "", lay: "v" };
const commandeKit = { ...bonne, projet: { ref: "LMS-261216-KIT1", depart: "marque", marque: { forfait: "kit", design }, region: "QC", totaux: { avant_taxes: 35 } } };
r = await W.fetch(req(commandeKit, { h: { "CF-Connecting-IP": "9.9.8.1" } }), envS, ctx); j = await r.json();
assert.equal(r.status, 201); assert.match(j.soumission || "", /^https:\/\/api\.lmsdigital\.ca\/s\/[a-f0-9]{40}$/, "kit seul : soumission créée tout de suite");
const jKit = j.soumission.split("/s/")[1];
j = await (await admin("/admin/soumission", { id: "LMS-261216-KIT1" }, envS)).json(); assert.equal(j.url.split("/s/")[1], jKit, "l'admin retrouve la même soumission");
j = await (await W.fetch(req(commandeKit, { h: { "CF-Connecting-IP": "6.6.6.6" } }), envS, ctx)).json();
assert.ok(j.doublon && !j.soumission, "une référence devinée depuis un autre appareil ne donne pas le lien");
j = await (await W.fetch(req(commandeKit, { h: { "CF-Connecting-IP": "9.9.8.1" } }), envS, ctx)).json();
assert.equal(j.soumission && j.soumission.split("/s/")[1], jKit, "renvoi depuis le même appareil : même lien");
j = await (await W.fetch(req({ ...bonne, projet: { ref: "LMS-261216-LOG1", depart: "marque", marque: { forfait: "logo", design }, region: "QC" } }, { h: { "CF-Connecting-IP": "9.9.8.2" } }), envS, ctx)).json();
assert.ok(j.ok && !j.soumission, "logo sur mesure : pas de soumission automatique");
j = await (await W.fetch(req({ ...commandeKit, projet: { ...commandeKit.projet, ref: "LMS-261216-KIT2" } }, { h: { "CF-Connecting-IP": "9.9.8.3" } }), env, ctx)).json();
assert.ok(j.ok && !j.soumission, "sans Stripe : pas de soumission automatique");
r = await W.fetch(new Request("https://api.lmsdigital.ca/s/" + jKit + "/kit"), envS, ctx); html = await r.text();
assert.match(html, /disponible ici dès que nous aurons reçu votre paiement/, "avant paiement : en attente"); assert.ok(!/kit\.js/.test(html));
r = await pub("POST", "accepte=1", envSZ, jKit); const fKit = [...st.invoices.values()].at(-1);
assert.ok(String(fKit.description || "").includes("/s/" + jKit + "/kit"), "la facture Stripe donne le lien du kit");
r = await hook({ id: "evt_k", type: "invoice.paid", data: { object: { id: fKit.id, total: fKit.total, metadata: { demande: "LMS-261216-KIT1", type: "complet" } } } });
r = await W.fetch(new Request("https://api.lmsdigital.ca/s/" + jKit + "/kit"), envS, ctx); html = await r.text();
assert.match(html, /Votre Kit de marque/); assert.match(html, /kit\.js/); assert.ok(!html.includes("Bistro </script>"), "le nom est échappé dans le JSON du design");
html = await (await pub("GET", null, envSZ, jKit)).text(); assert.match(html, /Télécharger votre Kit de marque/);
r = await W.fetch(new Request("https://api.lmsdigital.ca/s/" + jeton + "/kit"), envS, ctx); assert.equal(r.status, 404, "pas de kit pour une demande sans kit");

/* ------------------------------------------------------------------ synchronisation automatique (tâche planifiée) */
const purges = [];
const DBp = { prepare(sql) { const q = DB.prepare(sql); if (sql.startsWith("DELETE")) purges.push(sql); return q; } };
await W.scheduled({ cron: "*/5 * * * *" }, { ...env, DB: DBp });
assert.equal(etat.size, 0, "sans STRIPE_KEY : rien"); assert.equal(purges.length, 0, "pas de purge aux 5 minutes");
await W.scheduled({ cron: "17 7 * * *" }, { ...env, DB: DBp }); assert.ok(purges.some(q => q.includes("FROM demandes")) && purges.some(q => q.includes("FROM messages")), "purge quotidienne : demandes et messages des formulaires"); assert.ok(purges.some(q => q.includes("FROM rdv ")), "purge quotidienne : rendez-vous");
assert.equal(purges.filter(q => /surveillance/.test(q)).length, 4, "purge quotidienne : données de la surveillance (compteurs, pannes, envois, états)");
st.products.clear(); st.prices.length = 0;                                       // Stripe vide : premier passage complet
let passages = 0;
while (etat.get("sync_fait") == null && passages < 20) { await W.scheduled({ cron: "*/5 * * * *" }, { ...envS, DB: DBp }); passages++; }
assert.equal(passages, tours, "un lot par passage"); assert.equal(st.products.size, arts.length); assert.equal(st.prices.length, nbPrix);
assert.match(etat.get("sync_fait"), /\|lancement$/);
j = await (await admin("/admin/demandes", null, envS)).json(); assert.equal(j.sync.a_jour, true, "la page /admin voit le catalogue à jour");
const appelsAvant = st.appels;
await W.scheduled({ cron: "*/5 * * * *" }, { ...envS, DB: DBp });
assert.equal(st.appels, appelsAvant, "à jour : aucun appel à Stripe");
assert.equal(S.enSolde(CAT, "2027-04-01T03:59:00Z"), true, "31 mars, 23 h 59 au Québec : encore les prix de lancement");
assert.equal(S.enSolde(CAT, "2027-04-01T04:01:00Z"), false, "1er avril, 0 h 01 au Québec : prix réguliers");

/* ------------------------------------------------------------------ questionnaire de démarrage et file de production */
const projetSiteT = { ...bonne, projet: { ref: "LMS-261216-DEP1", depart: "toiture-soumission", gamme: "essentiel", options: ["redaction"], mise_en_ligne: "legale", domaine: "toituresdemo.ca", forfaits_mensuels: ["hebergement"], region: "QC", totaux: { avant_taxes: 1 } } };
r = await W.fetch(req(projetSiteT, { h: { "CF-Connecting-IP": "4.4.4.1" } }), envS, ctx); j = await r.json(); assert.ok(!j.soumission, "site : pas de soumission automatique");
j = await (await admin("/admin/soumission", { id: "LMS-261216-DEP1" }, envS)).json(); const jDep = j.url.split("/s/")[1];
const dep = (m = "GET", corps, act = "", h = {}) => W.fetch(new Request("https://api.lmsdigital.ca/s/" + jDep + "/depart" + act, { method: m, headers: { "CF-Connecting-IP": "4.4.4.1", ...h }, body: corps }), envSZ, ctx);
html = await (await dep()).text(); assert.match(html, /disponible ici dès que votre dépôt est payé/, "avant le dépôt : fermé");
assert.equal((await dep("POST", JSON.stringify({ donnees: {} }), "", { "Content-Type": "application/json" })).status, 403);
r = await pub("POST", "accepte=1", envSZ, jDep); const fDep = [...st.invoices.values()].at(-1);
assert.ok(String(fDep.description).includes("/s/" + jDep + "/depart"), "la facture du dépôt donne le lien du questionnaire");
sent.length = 0; waits.length = 0;
r = await hook({ id: "evt_dep", type: "invoice.paid", data: { object: { id: fDep.id, total: fDep.total, metadata: { demande: "LMS-261216-DEP1", type: "depot" } } } }); await Promise.all(waits);
assert.ok(sortieT.some(x => x.chemin === "clients/LMS-261216-DEP1/commande.json"), "commande payée envoyée en production");
const cmd = JSON.parse(Buffer.from(sortieT.find(x => x.chemin === "clients/LMS-261216-DEP1/commande.json").contenu, "base64").toString()); assert.equal(cmd.projet.domaine, "toituresdemo.ca"); assert.ok(cmd.calcul.lignes.length);
const auClient = sent.find(m => m.to[0].email_address.address === "marc@exemple.ca"); assert.ok(auClient && auClient.textbody.includes("/s/" + jDep + "/depart"), "courriel au client avec le lien du questionnaire");
html = await (await pub("GET", null, envSZ, jDep)).text(); assert.match(html, /Remplir le questionnaire de démarrage/);
html = await (await dep()).text(); assert.match(html, /Questionnaire de démarrage/); assert.match(html, /toituresdemo\.ca/); assert.match(html, /la rédaction est incluse/);
const jpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, ...new Array(300).fill(7)]);
const envoiF = (oct, type, q) => dep("POST", oct, "/fichier?" + q, { "Content-Type": type });
assert.equal((await envoiF(new Uint8Array([1, 2, 3, 4]), "image/jpeg", "role=photo&nom=x.jpg")).status, 415, "faux JPEG refusé");
assert.equal((await envoiF(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), "image/svg+xml", "role=photo")).status, 415, "SVG seulement pour le logo");
j = await (await envoiF(jpeg, "image/jpeg", "role=photo&nom=" + encodeURIComponent("Toiture Été.JPG"))).json(); assert.ok(j.ok); assert.equal(j.nom, "01-toiture-ete.jpg"); const idP1 = j.id;
j = await (await envoiF(jpeg, "image/jpeg", "role=photo&nom=camion.jpg")).json(); assert.equal(j.nom, "02-camion.jpg");
j = await (await envoiF(new TextEncoder().encode("<?xml version='1.0'?><svg xmlns='http://www.w3.org/2000/svg'></svg>"), "image/svg+xml", "role=logo&nom=logo.svg")).json(); assert.ok(j.ok); assert.equal(j.nom, "logo.svg");
j = await (await dep("POST", JSON.stringify({ id: idP1 }), "/retirer", { "Content-Type": "application/json" })).json(); assert.ok(j.ok);
assert.ok(!sortieT.some(x => x.chemin.endsWith("01-toiture-ete.jpg")), "photo retirée : pas envoyée en production");
j = await (await envoiF(jpeg, "image/jpeg", "role=photo&nom=equipe.jpg")).json(); assert.equal(j.nom, "03-equipe.jpg", "numéros jamais réutilisés");
r = await dep("POST", JSON.stringify({ donnees: { nom_affiche: "Toitures Démo" }, final: true }), "", { "Content-Type": "application/json" }); j = await r.json();
assert.equal(r.status, 400); assert.match(j.erreur, /Il manque/); assert.ok(j.manquants.length >= 2);
const reponses = { nom_affiche: "Toitures Démo", description: "Toitures en bardeaux depuis 1998.", telephone: "819 555-0100", courriel_formulaire: "marc@exemple.ca", services: [{ nom: "Réfection de toiture", texte: "Bardeaux et membrane" }, { nom: "" }], reseaux: "facebook.com/toituresdemo javascript:alert(1)", redaction: "nous" };
j = await (await dep("POST", JSON.stringify({ donnees: reponses }), "", { "Content-Type": "application/json" })).json(); assert.ok(j.ok && !j.final, "brouillon");
sent.length = 0; waits.length = 0;
j = await (await dep("POST", JSON.stringify({ donnees: reponses, final: true }), "", { "Content-Type": "application/json" })).json(); await Promise.all(waits); assert.ok(j.ok && j.final);
const q = JSON.parse(Buffer.from(sortieT.find(x => x.chemin === "clients/LMS-261216-DEP1/questionnaire.json").contenu, "base64").toString());
assert.equal(q.questionnaire.services.length, 1, "service vide ignoré"); assert.deepEqual(q.questionnaire.reseaux, ["https://facebook.com/toituresdemo"], "lien dangereux retiré");
assert.deepEqual(q.fichiers.map(f => f.nom), ["02-camion.jpg", "logo.svg", "03-equipe.jpg"]);
assert.equal(q.site.id, "lms-261216-dep1"); assert.equal(q.site.formulaire, "https://api.lmsdigital.ca/f/lms-261216-dep1");
assert.deepEqual(JSON.parse(sitesT.get("lms-261216-dep1").domaines), ["toituresdemo.ca"], "fiche du formulaire créée toute seule");
r = await W.fetch(new Request("https://api.lmsdigital.ca/f/lms-261216-dep1", { method: "OPTIONS", headers: { Origin: "https://apercu.lmsdigital.ca" } }), envSZ, ctx); assert.equal(r.status, 204, "le formulaire marche aussi dans l'aperçu");
assert.ok(sent.some(m => /Questionnaire reçu/.test(m.subject)), "LMS est avisée");
j = await (await admin("/admin/demandes", null, envSZ)).json(); const dDep = j.demandes.find(x => x.id === "LMS-261216-DEP1");
assert.ok(dDep.depart.soumis); assert.equal(dDep.depart.photos, 2); assert.equal(j.production.branche, false); assert.ok(j.production.en_attente >= 5);
// poussée vers GitHub (tâche planifiée)
const envGH = { ...envSZ, GITHUB_TOKEN: "gh_test", GITHUB_DEPOT: "BigYEo/lms-production" };
await W.scheduled({ cron: "*/5 * * * *" }, envGH);
assert.ok(gh.has("clients/LMS-261216-DEP1/commande.json") && gh.has("clients/LMS-261216-DEP1/photos/02-camion.jpg"), "fichiers poussés dans le dépôt de production");
assert.ok(sortieT.filter(x => x.pousse).every(x => x.contenu === null), "contenu effacé du serveur une fois poussé");
for (let i = 0; i < 12 && sortieT.some(x => !x.pousse); i++) await W.scheduled({ cron: "*/5 * * * *" }, envGH);
const restants = sortieT.filter(x => !x.pousse); assert.equal(restants.length, 0, "file vidée : " + JSON.stringify(restants.map(x => [x.chemin, x.essais, x.erreur])));
j = await (await dep("POST", JSON.stringify({ donnees: { ...reponses, slogan: "Solides depuis 1998" }, final: true }), "", { "Content-Type": "application/json" })).json(); assert.ok(j.ok);
await W.scheduled({ cron: "*/5 * * * *" }, envGH);
assert.match(Buffer.from(gh.get("clients/LMS-261216-DEP1/questionnaire.json").contenu, "base64").toString(), /Solides depuis 1998/, "questionnaire mis à jour (sha)");
r = await W.fetch(new Request("https://api.lmsdigital.ca/s/" + jKit + "/depart"), envS, ctx); assert.equal(r.status, 404, "pas de questionnaire pour un kit seul");

/* ------------------------------------------------------------------ formulaires des sites clients */
const envF = { ...env, ZEPTO_TOKEN: "Zoho-enczapikey test" };
r = await W.fetch(new Request("https://api.lmsdigital.ca/admin/sites", { method: "POST", headers: { Authorization: "Bearer cle-test-123456", "Content-Type": "application/json" }, body: JSON.stringify({ id: "Toitures Gagnon", nom: "x", domaines: "x.ca", courriel: "a@b.ca" }) }), envF, ctx);
assert.equal(r.status, 400, "identifiant invalide refusé");
r = await W.fetch(new Request("https://api.lmsdigital.ca/admin/sites", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), envF, ctx);
assert.equal(r.status, 401, "fiches des sites : clé requise");
j = await (await W.fetch(new Request("https://api.lmsdigital.ca/admin/sites", { method: "POST", headers: { Authorization: "Bearer cle-test-123456", "Content-Type": "application/json" }, body: JSON.stringify({ id: "toitures-gagnon", nom: "Toitures Gagnon", domaines: ["https://www.ToituresGagnon.ca/", "gagnon.com"], courriel: "marc@toituresgagnon.ca" }) }), envF, ctx)).json();
assert.deepEqual(j.site.domaines, ["toituresgagnon.ca", "gagnon.com"]); assert.equal(j.formulaire, "https://api.lmsdigital.ca/f/toitures-gagnon");
const formu = (corps, o = {}) => W.fetch(new Request("https://api.lmsdigital.ca/f/" + (o.id || "toitures-gagnon"), { method: o.m || "POST", headers: { "Origin": o.origin ?? "https://www.toituresgagnon.ca", "CF-Connecting-IP": o.ip || "8.8.8.8", "Content-Type": o.json ? "application/json" : "application/x-www-form-urlencoded", ...(o.json ? { Accept: "application/json" } : {}), ...(o.ref ? { Referer: o.ref } : {}) }, body: o.m === "OPTIONS" ? undefined : (o.json ? JSON.stringify(corps) : new URLSearchParams(corps).toString()) }), envF, ctx);
r = await formu(null, { m: "OPTIONS" }); assert.equal(r.status, 204); assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://www.toituresgagnon.ca");
r = await formu(null, { m: "OPTIONS", origin: "https://pirate.ca" }); assert.equal(r.status, 403, "préflight d'une autre origine refusé");
r = await formu({ nom: "A", courriel: "a@b.ca", message: "Salut" }, { origin: "https://pirate.ca", json: true }); assert.equal(r.status, 403, "autre origine refusée");
r = await formu({ nom: "A", courriel: "a@b.ca", message: "Salut" }, { origin: "" }); assert.equal(r.status, 403, "sans origine : refusé");
r = await formu({ nom: "A", courriel: "a@b.ca", message: "x" }, { id: "inconnu", json: true }); assert.equal(r.status, 404);
r = await formu({ nom: "A", message: "Rappelez-moi" }, { json: true }); assert.equal(r.status, 400, "sans moyen de répondre : refusé");
sent.length = 0; waits.length = 0;
r = await formu({ nom: "Julie Roy", courriel: "julie@exemple.ca", telephone: "819 555-0142", message: "Bonjour, soumission pour ma toiture ?", "Type de toit": "Bardeaux" }, { json: true });
j = await r.json(); assert.equal(r.status, 200); assert.ok(j.ok); await Promise.all(waits);
assert.equal(sent.length, 1); assert.equal(sent[0].to[0].email_address.address, "marc@toituresgagnon.ca", "transmis au client");
assert.equal(sent[0].reply_to[0].address, "julie@exemple.ca", "le client répond directement au visiteur");
assert.match(sent[0].textbody, /Type de toit : Bardeaux/); assert.match(sent[0].subject, /Julie Roy/);
assert.equal(msgs.at(-1).envoye, 1, "envoi confirmé en base");
r = await formu({ nom: "Robot", courriel: "r@b.ca", message: "promo", site_web: "http://spam" }, { json: true }); await Promise.all(waits);
assert.equal(r.status, 200); assert.equal(sent.length, 1, "robot : faux succès, rien envoyé");
// sans JavaScript : redirection vers la page du site, jamais ailleurs
r = await formu({ nom: "Marc", telephone: "819 555 0199", message: "Allo" }, { ref: "https://toituresgagnon.ca/contact.html" });
assert.equal(r.status, 303); assert.equal(r.headers.get("Location"), "https://toituresgagnon.ca/contact.html?envoye=1#contact");
r = await formu({ nom: "Marc", telephone: "819 555 0199", message: "Allo", _retour: "https://pirate.ca/" }, { ref: "https://pirate.ca/x" });
assert.equal(r.headers.get("Location"), "https://api.lmsdigital.ca/f/toitures-gagnon/merci", "retour hors du site : page de remerciement neutre");
r = await formu({ nom: "Marc", message: "Allo" }); assert.equal(r.status, 400); assert.match(await r.text(), /Message non envoyé/);
html = await (await W.fetch(new Request("https://api.lmsdigital.ca/f/toitures-gagnon/merci"), envF, ctx)).text(); assert.match(html, /Toitures Gagnon vous répondra/);
for (let i = 0; i < 6; i++) r = await formu({ nom: "Flood", courriel: "f@b.ca", message: "x" + i }, { json: true, ip: "9.9.9.9" });
assert.equal(r.status, 429, "plus de 5 messages en 10 minutes : bloqué");
j = await (await admin("/admin/sites", null, envF)).json(); assert.equal(j.sites.find(x => x.id === "toitures-gagnon").messages_30j >= 7, true);
msgs[0].recu = "2026-01-01T00:00:00Z"; const avantPurge = msgs.length;
await W.scheduled({ cron: "17 7 * * *" }, { ...envF, STRIPE_KEY: "" });
assert.equal(msgs.length, avantPurge - 1, "messages de plus de 90 jours effacés");

/* ------------------------------------------------------------------ courriel test (page des demandes) */
r = await admin("/admin/courriel-test", {}, env); assert.equal(r.status, 400, "sans jeton : message clair");
sent.length = 0; j = await (await admin("/admin/courriel-test", {}, envF)).json();
assert.ok(j.ok); assert.equal(sent.at(-1).to[0].email_address.address, "info@lmsdigital.ca"); assert.match(sent.at(-1).subject, /Courriel test/);
j = await (await admin("/admin/demandes", null, envF)).json(); assert.equal(j.courriel, true);

/* ------------------------------------------------------------------ formulaires des sites de démonstration */
sent.length = 0; waits.length = 0;
r = await W.fetch(new Request("https://api.lmsdigital.ca/f/demo-toiture", { method: "POST", headers: { Origin: "https://apercu.lmsdigital.ca", "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "3.3.3.3", Referer: "https://apercu.lmsdigital.ca/demo-toiture/soumission/" }, body: "nom=Prospect&courriel=p%40exemple.ca&message=Essai" }), envF, ctx);
await Promise.all(waits);
assert.equal(r.status, 303); assert.equal(r.headers.get("Location"), "https://apercu.lmsdigital.ca/demo-toiture/soumission/?envoye=1#contact");
assert.equal(sent.at(-1).to[0].email_address.address, "info@lmsdigital.ca", "les messages des démos arrivent à LMS");

/* ------------------------------------------------------------------ vérification automatique des branchements */
sent.length = 0; etat.delete("courriel_verif"); etat.delete("battement_production");
const envV = { ...envSZ, GITHUB_TOKEN: "gh_test", GITHUB_DEPOT: "BigYEo/lms-production" };
await W.scheduled({ cron: "*/5 * * * *" }, envV);
assert.equal(sent.filter(m => /Courriels automatiques activés/.test(m.subject)).length, 1, "courriel de confirmation envoyé une fois");
assert.ok(gh.has("etat/serveur.json"), "état quotidien poussé dans le dépôt de production");
assert.equal(JSON.parse(etat.get("courriel_verif")).ok, true);
await W.scheduled({ cron: "*/5 * * * *" }, envV);
assert.equal(sent.filter(m => /Courriels automatiques activés/.test(m.subject)).length, 1, "pas de deuxième courriel");
j = await (await admin("/admin/demandes", null, envV)).json(); assert.equal(j.courriel_verif.ok, true);

/* ------------------------------------------------------------------ surveillance des sites clients et rapport mensuel */
{
  const envZ = { ...env, ZEPTO_TOKEN: "Zoho-enczapikey test" };
  const sansCle = (m, corps, h = {}) => W.fetch(new Request("https://api.lmsdigital.ca/admin/surveillance", { method: m, headers: { "Content-Type": "application/json", ...h }, body: corps ? JSON.stringify(corps) : undefined }), env, ctx);
  r = await sansCle("GET"); assert.equal(r.status, 401, "GET /admin/surveillance : clé requise");
  r = await sansCle("POST", { id: "toitures-gagnon", surveiller: false }); assert.equal(r.status, 401, "POST /admin/surveillance : clé requise");
  r = await sansCle("GET", null, { Authorization: "Bearer mauvaise-cle-1234" }); assert.equal(r.status, 401, "mauvaise clé refusée");
  // Les sites des tests précédents : surveillance coupée par la route d'administration.
  for (const id of [...sitesT.keys()].filter(x => !x.startsWith("demo-"))) { j = await (await admin("/admin/surveillance", { id, surveiller: false })).json(); assert.ok(j.ok, j.erreur); assert.equal(j.site.surveille, false); }
  const creer = async (id, nom, dom) => { const x = await (await admin("/admin/sites", { id, nom, domaines: [dom], courriel: "client@" + dom })).json(); assert.ok(x.ok, x.erreur); };
  await creer("plomberie-roy", "Plomberie Roy", "plomberieroy.ca");
  await creer("electricite-b", "Électricité B", "electriciteb.ca");
  await creer("demo-essai", "Démo (essai)", "demo-essai.ca");
  // Le scénario se passe le mois dernier : le rapport part le 1er du mois courant.
  const auj = new Date(), y0 = auj.getUTCFullYear(), m0 = auj.getUTCMonth();
  const premier = Date.UTC(y0, m0, 1, 7, 17), base = Date.UTC(y0, m0 - 1, 10, 15, 0), t = min => base + min * 60000;
  const nomMois = new Intl.DateTimeFormat("fr-CA", { month: "long", year: "numeric", timeZone: "UTC" }).format(base);
  const cinq = (quand, e = envZ) => W.scheduled({ cron: "*/5 * * * *", scheduledTime: quand }, e);
  const jour = (quand, e = envZ) => W.scheduled({ cron: "17 7 * * *", scheduledTime: quand }, e);
  const sv = id => svT.get(id);
  svVus.length = 0; sent.length = 0;
  await cinq(t(0));
  assert.deepEqual(svVus.map(v => v.host).sort(), ["electriciteb.ca", "plomberieroy.ca"], "seuls les vrais sites clients sont vérifiés (ni démos, ni sites coupés)");
  assert.ok(svVus.every(v => v.methode === "HEAD"), "requête HEAD");
  assert.equal(sv("plomberie-roy").etat, "ok"); assert.equal(sv("plomberie-roy").en_ligne, new Date(t(0)).toISOString()); assert.equal(typeof sv("plomberie-roy").ms, "number");
  assert.equal(sent.length, 0, "site ok : aucun courriel");
  assert.ok(![...svT.keys()].some(k => k.startsWith("demo-")), "démos jamais surveillées");
  // 1 échec : pas d'alerte ; 2 échecs : une seule alerte à LMS
  svWeb.set("plomberieroy.ca", { statut: 503 });
  await cinq(t(5)); assert.equal(sv("plomberie-roy").echecs, 1); assert.equal(sv("plomberie-roy").etat, "ok"); assert.equal(sent.length, 0, "un seul échec : pas d'alerte");
  await cinq(t(10)); assert.equal(sv("plomberie-roy").etat, "panne");
  assert.equal(sent.length, 1, "deux échecs de suite : une alerte"); assert.equal(sent[0].subject, "Site en panne · Plomberie Roy");
  assert.equal(sent[0].to[0].email_address.address, "info@lmsdigital.ca"); assert.match(sent[0].textbody, /HTTP 503/); assert.match(sent[0].textbody, /https:\/\/plomberieroy\.ca\//);
  await cinq(t(15)); assert.equal(sent.length, 1, "toujours en panne : aucun autre courriel");
  // Limite de sous-requêtes du Worker : ni réussite ni échec
  svWeb.set("plomberieroy.ca", { erreur: "Too many subrequests." }); const avantLimite = { ...sv("plomberie-roy") };
  await cinq(t(17)); assert.deepEqual(sv("plomberie-roy"), avantLimite, "limite atteinte : rien d'enregistré");
  // Retour : « Site rétabli » avec la durée
  svWeb.delete("plomberieroy.ca");
  await cinq(t(20));
  assert.equal(sent.length, 2); assert.equal(sent[1].subject, "Site rétabli · Plomberie Roy"); assert.match(sent[1].textbody, /Durée de la panne : 15 min/);
  assert.equal(sv("plomberie-roy").etat, "ok"); assert.equal(sv("plomberie-roy").echecs, 0);
  assert.ok(!sent.some(m => /^client@/.test(m.to[0].email_address.address)), "le client n'est jamais avisé d'une panne");
  assert.deepEqual(svPannes.filter(p => p.site_id === "plomberie-roy").map(p => [p.debut, p.fin]), [[new Date(t(5)).toISOString(), new Date(t(20)).toISOString()]]);
  // HEAD refusé : GET, puis GET directement
  svWeb.set("electriciteb.ca", { headRefuse: true }); svVus.length = 0;
  await cinq(t(25)); assert.deepEqual(svVus.filter(v => v.host === "electriciteb.ca").map(v => v.methode), ["HEAD", "GET"]); assert.equal(sv("electricite-b").etat, "ok");
  svVus.length = 0; await cinq(t(30)); assert.deepEqual(svVus.filter(v => v.host === "electriciteb.ca").map(v => v.methode), ["GET"]);
  await cinq(t(35)); assert.equal(sent.length, 2, "aucun courriel de plus");
  // Compteurs du mois : 8 vérifications, 5 réussites pour Plomberie Roy (62,5 %, le passage à la limite ne compte pas), 9 sur 9 pour Électricité B
  const cpt = id => [...svJours.values()].filter(x => x.site_id === id).reduce((a, x) => [a[0] + x.verifs, a[1] + x.reussites], [0, 0]);
  assert.deepEqual(cpt("plomberie-roy"), [8, 5]); assert.deepEqual(cpt("electricite-b"), [9, 9]);
  // Messages des formulaires : seul le nombre du mois compte
  const msg = (site, quand) => msgs.push({ id: 9000 + msgs.length, site, recu: new Date(quand).toISOString(), donnees: JSON.stringify({ nom: "Visiteur Secret", message: "CONTENU-CONFIDENTIEL" }), ip_hash: "x", envoye: 1 });
  msg("plomberie-roy", t(60)); msg("plomberie-roy", t(2000)); msg("plomberie-roy", t(9000)); msg("plomberie-roy", premier + 864e5); msg("plomberie-roy", base - 20 * 864e5);
  // Réglages : validation, puis date d'expiration du domaine
  r = await admin("/admin/surveillance", { id: "plomberie-roy", domaine_expire: "2027-02-30" }); assert.equal(r.status, 400, "date invalide refusée");
  r = await admin("/admin/surveillance", { id: "plomberie-roy", surveiller: "oui" }); assert.equal(r.status, 400);
  r = await admin("/admin/surveillance", { id: "inconnu-xyz", surveiller: true }); assert.equal(r.status, 404);
  r = await admin("/admin/surveillance", { id: "demo-toiture", surveiller: true }); assert.equal(r.status, 400, "démos : refus");
  const jourDe = ms => new Date(ms).toISOString().slice(0, 10);
  const expRoy = jourDe(premier + 200 * 864e5);
  j = await (await admin("/admin/surveillance", { id: "plomberie-roy", domaine_expire: expRoy })).json(); assert.ok(j.ok, j.erreur); assert.equal(j.site.domaine_expire, expRoy); assert.equal(j.site.surveiller, true);
  // Rapport mensuel le 1er, au plus 1 par jour ici : étalé sur deux jours, jamais deux fois
  const envR = { ...envZ, SURVEILLANCE_RAPPORTS_JOUR: "1" }, rapports = () => sent.filter(m => /^Rapport mensuel/.test(m.subject));
  sent.length = 0; await jour(premier, envR);
  assert.equal(rapports().length, 1, "plafond du jour respecté"); assert.equal(rapports()[0].to[0].email_address.address, "client@electriciteb.ca");
  const copie = sent.find(m => /^Rapports mensuels envoyés/.test(m.subject));
  assert.ok(copie && copie.to[0].email_address.address === "info@lmsdigital.ca", "copie à LMS"); assert.match(copie.textbody, /1 autre partira les jours suivants/); assert.ok(copie.textbody.includes(rapports()[0].textbody), "copie conforme");
  const rB = rapports()[0].textbody;
  assert.match(rapports()[0].subject, new RegExp(nomMois)); assert.match(rB, /Disponibilité : 100\s%/); assert.match(rB, /Aucune interruption/); assert.match(rB, /aucun message reçu/); assert.match(rB, /819 921-2085/);
  await jour(premier + 3600e3, envR); assert.equal(rapports().length, 1, "même jour : plafond déjà atteint");
  await jour(premier + 864e5, envR);
  assert.equal(rapports().length, 2, "le lendemain : la suite"); const rR = rapports()[1];
  assert.equal(rR.to[0].email_address.address, "client@plomberieroy.ca"); assert.match(rR.subject, new RegExp(nomMois + " · plomberieroy\\.ca"));
  assert.match(rR.textbody, /Disponibilité : 62,5\s%/, "le bon pourcentage"); assert.match(rR.textbody, /Interruption \(1\)/); assert.match(rR.textbody, /: 15 min/);
  assert.match(rR.textbody, /3 messages reçus ce mois-ci/, "seulement les messages du mois");
  assert.ok(!rR.textbody.includes("CONTENU-CONFIDENTIEL") && !rR.textbody.includes("Secret"), "aucun contenu de message dans le rapport");
  assert.match(rR.textbody, /Nom de domaine : plomberieroy\.ca, actif\. Date de renouvellement : /);
  assert.match(sent.filter(m => /^Rapports mensuels envoyés/.test(m.subject)).at(-1).textbody, /Tous les rapports du mois sont envoyés/);
  await jour(premier + 2 * 864e5, envR); await jour(premier + 3 * 864e5, envZ);
  assert.equal(rapports().length, 2, "jamais deux fois le même rapport"); assert.equal([...svEnvois.values()].filter(x => x.type === "rapport").length, 2);
  // Rappels de renouvellement du domaine : 30 jours puis 7 jours avant, une fois chacun
  const T = premier + 10 * 864e5, rappels = () => sent.filter(m => /^Renouvellement du domaine/.test(m.subject));
  j = await (await admin("/admin/surveillance", { id: "electricite-b", domaine_expire: jourDe(T + 20 * 864e5) })).json(); assert.ok(j.ok, j.erreur);
  sent.length = 0; await jour(T);
  assert.equal(rappels().length, 1); assert.equal(rappels()[0].subject, "Renouvellement du domaine · electriciteb.ca · dans 20 jours"); assert.equal(rappels()[0].to[0].email_address.address, "info@lmsdigital.ca");
  assert.match(rappels()[0].textbody, /Cloudflare Registrar/);
  await jour(T + 864e5); assert.equal(rappels().length, 1, "rappel des 30 jours : une seule fois");
  await jour(T + 14 * 864e5); assert.equal(rappels().length, 2); assert.match(rappels()[1].subject, /dans 6 jours$/);
  await jour(T + 15 * 864e5); assert.equal(rappels().length, 2, "rappel des 7 jours : une seule fois");
  assert.equal(rapports().length, 0, "aucun rapport en double pendant ce temps");
  // Rotation : au plus 8 sites par passage, tous vus en deux passages, un site qui échoue est revérifié en premier
  for (let i = 1; i <= 10; i++) await creer("rotation-" + String(i).padStart(2, "0"), "Rotation " + i, "rotation" + i + ".ca");
  const R = premier + 20 * 864e5, vus = [];
  for (let k = 0; k < 2; k++) { svVus.length = 0; await cinq(R + k * 300e3); vus.push(new Set(svVus.map(v => v.host))); }
  assert.equal(vus[0].size, 8, "8 sites au premier passage"); assert.equal(vus[1].size, 8, "8 sites au deuxième");
  assert.equal(new Set([...vus[0], ...vus[1]]).size, 12, "les 12 sites vus en deux passages");
  svVus.length = 0; await cinq(R + 600e3); const p3 = [...new Set(svVus.map(v => v.host))].filter(h => h.startsWith("rotation")).sort().at(0);
  svWeb.set(p3, { erreur: "connect ECONNREFUSED" }); sent.length = 0;
  for (let k = 3; k < 5; k++) { svVus.length = 0; await cinq(R + k * 300e3); }
  assert.ok(svVus.some(v => v.host === p3), "le site qui vient d'échouer est revérifié au passage suivant");
  assert.equal(sent.length, 1); assert.match(sent[0].subject, /^Site en panne · Rotation/); assert.match(sent[0].textbody, /aucune réponse/);
  svWeb.delete(p3);
  // Page d'administration (JSON)
  j = await (await admin("/admin/surveillance")).json();
  assert.ok(j.ok); assert.ok(!j.sites.some(x => x.id.startsWith("demo-")), "démos absentes"); assert.equal(j.surveilles, 12); assert.equal(j.intervalle_min, 10);
  const jR = j.sites.find(x => x.id === "plomberie-roy"); assert.equal(jR.etat, "ok"); assert.equal(jR.domaine_expire, expRoy); assert.ok(jR.dispo_30j === null || typeof jR.dispo_30j === "number");
  assert.equal(j.sites.find(x => x.id === "toitures-gagnon").surveille, false);
  // Couper la surveillance d'un site en panne : panne fermée, plus vérifié
  svWeb.set("rotation10.ca", { statut: 500 }); const id10 = "rotation-10";
  svT.get(id10).echecs = 1; svT.get(id10).premier_echec = new Date(R).toISOString();
  j = await (await admin("/admin/surveillance", { id: id10, surveiller: false })).json(); assert.ok(j.ok); assert.equal(sv(id10).etat, "attente"); assert.equal(sv(id10).surveiller, 0);
  for (let k = 5; k < 8; k++) { svVus.length = 0; await cinq(R + k * 300e3); assert.ok(!svVus.some(v => v.host === "rotation10.ca"), "site coupé : plus vérifié"); }
  svWeb.delete("rotation10.ca");
  // Domaine qui répond encore avec l'ancien site du client (sans l'en-tête de l'hébergeur LMS) : pas « en ligne », aucune alerte
  await creer("ancien-site", "Ancien Site", "anciensite.ca"); svWeb.set("anciensite.ca", { ancien: true }); sent.length = 0;
  await cinq(R + 8 * 300e3);
  assert.equal(sv("ancien-site").etat, "attente"); assert.ok(!sv("ancien-site").en_ligne, "ancien site : pas compté en ligne");
  assert.match(sv("ancien-site").detail, /pas avec le site hébergé par LMS/); assert.ok(!sent.some(m => /Ancien Site/.test(m.subject)), "aucune alerte");
  svWeb.delete("anciensite.ca");                                    // bascule faite : l'hébergeur LMS répond
  for (let k = 0; k < 4 && sv("ancien-site").etat !== "ok"; k++) await cinq(R + 8 * 300e3 + 3700e3 + k * 300e3);   // rotation : 8 sites par passage
  assert.equal(sv("ancien-site").etat, "ok"); assert.ok(sv("ancien-site").en_ligne, "servi par LMS : en ligne");
  // Purge quotidienne : compteurs de plus de 400 jours, états des sites supprimés
  svJours.set("plomberie-roy|2020-01-01", { site_id: "plomberie-roy", jour: "2020-01-01", verifs: 1, reussites: 1 });
  sitesT.delete("rotation-09"); assert.ok(svT.has("rotation-09"));
  await jour(Date.now());
  assert.ok(!svJours.has("plomberie-roy|2020-01-01"), "compteurs de plus de 400 jours effacés");
  assert.ok(!svT.has("rotation-09") && ![...svJours.values()].some(x => x.site_id === "rotation-09"), "état d'un site supprimé effacé");
  assert.ok(svT.has("plomberie-roy") && svPannes.length >= 1, "le reste est gardé");
  // La page /admin montre la section
  html = await (await W.fetch(new Request("https://api.lmsdigital.ca/admin"), env, ctx)).text(); assert.match(html, /Sites surveillés/); assert.match(html, /\/admin\/surveillance/);
}
/* ------------------------------------------------------------------ rendez-vous en ligne (rdv.js) */
const RV = await import(new URL("./src/rdv.js", import.meta.url).href);
{ // créneaux (fonction pure) : heure avancée par Intl, délai, horizon, congés, chevauchements
  const insp = { id: "insp", nom: "Inspection", duree_min: 60 }, court = { id: "court", nom: "Court", duree_min: 30 };
  const ouvre = { lun: ["08:00-16:00"], mar: ["08:00-16:00"], mer: ["08:00-16:00"], jeu: ["08:00-16:00"], ven: ["08:00-16:00"] };
  const reg = { services: [insp], horaires: ouvre, conges: [], pas_min: 60, delai_h: 0, horizon_j: 400, fuseau: "America/Toronto" };
  const t0 = Date.parse("2026-03-01T05:00:00Z");                          // 1er mars 2026, minuit à Gatineau
  const cr = (d, r = reg, s = insp, m = t0, occ = []) => RV.rvCreneaux(r, s, d, m, occ);
  let c = cr("2026-03-06");                                                // vendredi, heure normale (UTC−5)
  assert.equal(c.length, 8); assert.equal(c[0].debut, "2026-03-06T13:00:00.000Z"); assert.equal(c[0].heure, "8 h");
  assert.equal(c.at(-1).debut, "2026-03-06T20:00:00.000Z"); assert.equal(c.at(-1).fin, "2026-03-06T21:00:00.000Z", "dernier créneau : 15 h à 16 h");
  c = cr("2026-03-09"); assert.equal(c.length, 8); assert.equal(c[0].debut, "2026-03-09T12:00:00.000Z", "lundi 9 mars : heure avancée (UTC−4)");
  assert.equal(cr("2026-10-30")[0].debut, "2026-10-30T12:00:00.000Z", "vendredi 30 octobre : encore l'heure avancée");
  assert.equal(cr("2026-11-02")[0].debut, "2026-11-02T13:00:00.000Z", "lundi 2 novembre : retour à l'heure normale");
  const nuit = { ...reg, horaires: { dim: ["01:00-04:00"] }, pas_min: 30 };
  c = cr("2026-03-08", nuit, court);
  assert.deepEqual(c.map(x => x.heure), ["1 h", "1 h 30", "3 h", "3 h 30"], "8 mars : 2 h n'existe pas");
  assert.deepEqual(c.map(x => x.debut), ["2026-03-08T06:00:00.000Z", "2026-03-08T06:30:00.000Z", "2026-03-08T07:00:00.000Z", "2026-03-08T07:30:00.000Z"]);
  assert.equal(RV.rvVersUtc("2026-03-08", 150, "America/Toronto"), null, "2 h 30 le 8 mars : heure sautée");
  c = cr("2026-11-01", nuit, court);
  assert.deepEqual(c.map(x => x.debut), ["2026-11-01T05:00:00.000Z", "2026-11-01T05:30:00.000Z", "2026-11-01T07:00:00.000Z", "2026-11-01T07:30:00.000Z", "2026-11-01T08:00:00.000Z", "2026-11-01T08:30:00.000Z"], "1er novembre : 1 h en double, la première est gardée");
  assert.equal(RV.rvVersUtc("2027-03-15", 480, "America/Toronto"), Date.parse("2027-03-15T12:00:00Z"), "2027 : heure avancée dès le 14 mars");
  assert.equal(RV.rvVersUtc("2027-03-12", 480, "America/Toronto"), Date.parse("2027-03-12T13:00:00Z"));
  assert.equal(cr("2026-03-07").length, 0, "samedi : fermé");
  assert.equal(cr("2026-03-09", { ...reg, conges: ["2026-03-09"] }).length, 0, "congé");
  assert.equal(cr("2026-02-27").length, 0, "date passée");
  c = cr("2026-03-09", { ...reg, delai_h: 2 }, insp, Date.parse("2026-03-09T13:30:00Z"));
  assert.equal(c[0].debut, "2026-03-09T16:00:00.000Z", "il est 9 h 30, délai de 2 h : premier créneau à midi");
  assert.equal(cr("2026-03-11", { ...reg, horizon_j: 10 }).length, 8); assert.equal(cr("2026-03-12", { ...reg, horizon_j: 10 }).length, 0, "au-delà de l'horizon");
  c = cr("2026-03-09", { ...reg, pas_min: 30 }, insp, t0, [{ debut: "2026-03-09T13:00:00.000Z", fin: "2026-03-09T14:00:00.000Z" }]);
  assert.deepEqual(c.slice(0, 3).map(x => x.heure), ["8 h", "10 h", "10 h 30"], "aucun créneau ne chevauche un rendez-vous pris");
  assert.deepEqual(cr("2026-03-09", { ...reg, horaires: { lun: ["08:00-10:00", "09:00-11:00"] } }).map(x => x.heure), ["8 h", "9 h", "10 h"], "plages qui se recoupent : pas de doublon");
  // réglages
  const base = { site_id: "salon-x", services: [{ nom: "Coupe homme", duree_min: 30 }], horaires: { lun: ["13:00-17:00", "09:00-12:00"] } };
  assert.deepEqual(RV.rvValiderReglages(base).reglages, { site_id: "salon-x", actif: 1, services: [{ id: "coupe-homme", nom: "Coupe homme", duree_min: 30 }], horaires: { lun: ["09:00-12:00", "13:00-17:00"] }, conges: [], pas_min: 30, delai_h: 12, horizon_j: 60, fuseau: "America/Toronto", adresse: null });
  assert.match(RV.rvValiderReglages({ ...base, pas_min: 20 }).erreur, /15, 30 ou 60/);
  assert.match(RV.rvValiderReglages({ ...base, horaires: { lun: ["9h-12h"] } }).erreur, /Plage invalide/);
  assert.match(RV.rvValiderReglages({ ...base, horaires: { lundi: ["09:00-12:00"] } }).erreur, /Jour inconnu/);
  assert.match(RV.rvValiderReglages({ ...base, conges: ["2026-02-30"] }).erreur, /Congés invalides/);
  assert.match(RV.rvValiderReglages({ ...base, fuseau: "Europe/Paris" }).erreur, /Fuseau/);
  assert.match(RV.rvValiderReglages({ ...base, services: [{ nom: "A", duree_min: 7 }] }).erreur, /Durée invalide/);
  // tables : un seul aller-retour quand D1 offre batch
  const lots = []; await RV.rvTables({ DB: { prepare: q => ({ q, bind() { return this; } }), batch: async l => lots.push(l) } });
  assert.equal(lots.length, 1); assert.ok(lots[0].some(x => x.q.startsWith("INSERT OR IGNORE INTO rdv_reglages")), "démo créée sans écraser ses réglages");
}
{ // bout en bout : démo, réservation, courriels, anti-abus, annulation, administration, rappel, purge
  const API = "https://api.lmsdigital.ca", envR = { ...env, ZEPTO_TOKEN: "Zoho-enczapikey test" };
  const get = (chemin, o = {}) => W.fetch(new Request(API + chemin, { headers: o.origin ? { Origin: o.origin } : {} }), o.env || envR, ctx);
  const post = (chemin, champs, o = {}) => W.fetch(new Request(API + chemin, { method: "POST",
    headers: { Origin: o.origin ?? API, "CF-Connecting-IP": o.ip || "2.2.2.2", "Content-Type": o.json ? "application/json" : "application/x-www-form-urlencoded", ...(o.json ? { Accept: "application/json" } : {}) },
    body: o.json ? JSON.stringify(champs) : new URLSearchParams(champs).toString() }), o.env || envR, ctx);
  const jourOuvrable = d => { while ([0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay())) d = RV.rvPlusJours(d, 1); return d; };
  const D = jourOuvrable(RV.rvPlusJours(RV.rvLocal(Date.now(), "America/Toronto").date, 3)), D2 = jourOuvrable(RV.rvPlusJours(D, 1));
  const libresDe = async d => (await (await get(`/r/demo-toiture/creneaux?service=inspection&date=${d}`)).json()).creneaux;

  let r = await get("/r/demo-toiture"), html = await r.text(), j;
  assert.equal(r.status, 200); assert.match(html, /Toitures Boréal \(démo\)/); assert.match(html, /Inspection de toiture gratuite \(1 h\)/);
  assert.match(html, /name="debut"/, "le premier jour libre est déjà choisi"); assert.match(html, /name="site_web"/); assert.match(html, /heure de l'Est/);
  assert.match(r.headers.get("Content-Security-Policy"), /frame-ancestors 'self' https:\/\/lmsdigital\.ca https:\/\/www\.lmsdigital\.ca https:\/\/apercu\.lmsdigital\.ca/, "intégrable seulement sur les domaines du site");
  assert.equal(r.headers.get("X-Frame-Options"), null); assert.equal(r.headers.get("X-Robots-Tag"), "noindex, nofollow"); assert.ok(!/<script>/.test(html), "aucun script en ligne : la page marche sans JavaScript");
  r = await get("/r/rdv.js"); assert.match(r.headers.get("Content-Type"), /javascript/); new Function(await r.text());
  assert.equal((await get("/r/demo-resto")).status, 404, "site sans réglages : pas de page"); assert.equal((await get("/r/Pas_Valide")).status, 404);

  // heures libres en JSON : CORS limité aux domaines du site
  r = await get(`/r/demo-toiture/creneaux?service=inspection&date=${D}`, { origin: "https://apercu.lmsdigital.ca" }); j = await r.json();
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://apercu.lmsdigital.ca"); assert.equal(j.creneaux.length, 8); assert.equal(j.creneaux[0].heure, "8 h");
  const libres = j.creneaux;
  r = await get(`/r/demo-toiture/creneaux?service=inspection&date=${D}`, { origin: "https://pirate.ca" }); assert.equal(r.headers.get("Access-Control-Allow-Origin"), null, "autre origine : pas d'accès CORS");
  assert.equal((await W.fetch(new Request(API + "/r/demo-toiture", { method: "OPTIONS", headers: { Origin: "https://www.lmsdigital.ca" } }), envR, ctx)).status, 204);
  assert.equal((await W.fetch(new Request(API + "/r/demo-toiture/creneaux", { method: "OPTIONS", headers: { Origin: "https://pirate.ca" } }), envR, ctx)).status, 403);
  assert.equal((await get(`/r/demo-toiture/creneaux?service=inconnu&date=${D}`)).status, 400);
  html = await (await get(`/r/demo-toiture?service=inspection&date=${D}`)).text(); assert.equal((html.match(/name="debut"/g) || []).length, 8, "8 heures en boutons radio");

  // réservation sans JavaScript : confirmation au client, avis au commerce
  sent.length = 0; waits.length = 0;
  const client = { service: "inspection", debut: libres[0].debut, nom: "Julie Tremblay", courriel: "Julie@Exemple.ca", telephone: "819 555-0101", note: "Bungalow, rue des Érables" };
  r = await post("/r/demo-toiture", client); html = await r.text(); await Promise.all(waits);
  assert.equal(r.status, 200, html.slice(0, 200)); assert.match(html, /Rendez-vous confirmé/); assert.match(html, /8 h à 9 h \(heure de l'Est\)/);
  const jetonRv = html.match(/\/r\/demo-toiture\/annuler\/([0-9a-f]{40})/)[1], rv1 = rvRows[0];
  assert.equal(rvRows.length, 1); assert.equal(rv1.courriel, "julie@exemple.ca"); assert.equal(rv1.rappel_envoye, 0);
  assert.match(rv1.jeton_hash, /^[0-9a-f]{64}$/); assert.ok(!JSON.stringify(rvRows).includes(jetonRv), "jeton d'annulation gardé haché seulement");
  assert.match(rv1.ip_hash, /^[0-9a-f]{64}$/); assert.ok(!JSON.stringify(rvRows).includes("2.2.2.2"), "jamais l'IP en clair");
  const dateLongue = new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(Date.parse(libres[0].debut));
  assert.equal(sent.length, 2);
  const conf = sent.find(m => m.to[0].email_address.address === "julie@exemple.ca"), avis = sent.find(m => m.to[0].email_address.address === "info@lmsdigital.ca");
  assert.match(conf.subject, /^Rendez-vous confirmé · Toitures Boréal \(démo\) · .+ à 8 h$/); assert.ok(conf.textbody.includes("Date : " + dateLongue));
  assert.match(conf.textbody, /Heure : 8 h à 9 h \(heure de l'Est\)/); assert.ok(conf.textbody.includes(API + "/r/demo-toiture/annuler/" + jetonRv), "lien d'annulation");
  assert.equal(conf.reply_to[0].address, "info@lmsdigital.ca", "le client répond au commerce"); assert.match(conf.textbody, /un rappel la veille/, "pris plus de 30 h d'avance : rappel annoncé");
  assert.match(avis.subject, /^Nouveau rendez-vous · .+ à 8 h · Julie Tremblay$/); assert.match(avis.textbody, /819 555-0101/); assert.match(avis.textbody, /Bungalow/);
  assert.equal(avis.reply_to[0].address, "julie@exemple.ca", "le commerce répond au client");

  // jamais de double réservation
  r = await post("/r/demo-toiture", { ...client, courriel: "autre@exemple.ca" }, { ip: "2.2.2.3" }); assert.equal(r.status, 409); assert.match(await r.text(), /vient d&#39;être réservée/);
  assert.equal(rvRows.length, 1); assert.equal((await libresDe(D)).length, 7, "l'heure prise n'est plus offerte");
  r = await post("/r/demo-toiture", { ...client, debut: new Date(Date.parse(libres[0].debut) + 30 * 60000).toISOString() }, { ip: "2.2.2.4" }); assert.equal(r.status, 409, "heure hors de la grille refusée");
  // champ piège, origine, champs invalides
  r = await post("/r/demo-toiture", { ...client, debut: libres[1].debut, site_web: "http://spam" }, { ip: "2.2.2.5" }); assert.equal(r.status, 200); assert.equal(rvRows.length, 1, "robot : faux succès, rien d'enregistré");
  assert.equal((await post("/r/demo-toiture", { ...client, debut: libres[1].debut }, { origin: "https://pirate.ca" })).status, 403, "autre origine refusée");
  assert.equal((await post("/r/demo-toiture", { ...client, debut: libres[1].debut }, { origin: "" })).status, 403, "sans origine : refusé");
  r = await post("/r/demo-toiture", { ...client, debut: libres[1].debut, telephone: "123" }); assert.equal(r.status, 400); html = await r.text();
  assert.match(html, /10 chiffres/); assert.match(html, /value="Julie Tremblay"/, "les champs restent remplis"); assert.equal(rvRows.length, 1);
  // JSON depuis le site du client, et retour sur le site sans JavaScript (_retour)
  r = await post("/r/demo-toiture", { ...client, debut: libres[1].debut }, { json: true, origin: "https://apercu.lmsdigital.ca", ip: "2.2.2.6" }); j = await r.json();
  assert.equal(r.status, 201); assert.ok(j.ok); assert.match(j.annuler, /^https:\/\/api\.lmsdigital\.ca\/r\/demo-toiture\/annuler\/[0-9a-f]{40}$/); assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://apercu.lmsdigital.ca");
  r = await post("/r/demo-toiture", { ...client, debut: libres[2].debut, _retour: "https://apercu.lmsdigital.ca/demo-toiture/" }, { origin: "https://apercu.lmsdigital.ca", ip: "2.2.2.7" });
  assert.equal(r.status, 303); assert.equal(r.headers.get("Location"), "https://apercu.lmsdigital.ca/demo-toiture/?rdv=confirme#rendez-vous");
  // anti-abus : 3 rendez-vous à venir par courriel et par site ; 5 réservations par heure et par IP
  r = await post("/r/demo-toiture", { ...client, debut: libres[3].debut }, { ip: "2.2.2.8" }); assert.equal(r.status, 429); assert.match(await r.text(), /déjà 3 rendez-vous à venir/);
  const libres2 = await libresDe(D2);
  for (let i = 0; i < 5; i++) assert.equal((await post("/r/demo-toiture", { ...client, courriel: `ip${i}@exemple.ca`, debut: libres2[i].debut }, { ip: "2.2.9.9" })).status, 200, "réservation " + i);
  r = await post("/r/demo-toiture", { ...client, courriel: "ip5@exemple.ca", debut: libres2[5].debut }, { ip: "2.2.9.9" }); assert.equal(r.status, 429); assert.match(await r.text(), /Trop de réservations/);
  // plafond quotidien de courriels : la réservation passe, les courriels attendent
  const jour = new Date().toISOString().slice(0, 10), deja = rvEnvois.get(jour);
  rvEnvois.set(jour, 60); sent.length = 0; waits.length = 0;
  r = await post("/r/demo-toiture", { ...client, courriel: "plafond@exemple.ca", debut: libres2[5].debut }, { ip: "2.2.3.1" }); await Promise.all(waits);
  assert.equal(r.status, 200); assert.equal(sent.length, 0, "plafond atteint : aucun courriel");
  r = await post("/r/demo-toiture", { ...client, courriel: "plafond2@exemple.ca", debut: libres2[6].debut }, { ip: "2.2.3.2", env: { ...envR, RDV_COURRIELS_JOUR: "70" } }); await Promise.all(waits);
  assert.equal(sent.length, 2); assert.equal(rvEnvois.get(jour), 62, "chaque courriel compte"); rvEnvois.set(jour, deja);

  // annulation par jeton : GET montre, POST annule ; mauvais jeton refusé
  assert.equal((await get("/r/demo-toiture/annuler/" + "0".repeat(40))).status, 404, "mauvais jeton refusé");
  assert.equal((await get("/r/demo-toiture/annuler/pas-un-jeton")).status, 404);
  assert.equal((await get("/r/demo-resto/annuler/" + jetonRv)).status, 404, "jeton d'un autre site refusé");
  r = await get("/r/demo-toiture/annuler/" + jetonRv); html = await r.text();
  assert.equal(r.status, 200); assert.match(html, /Annuler votre rendez-vous/); assert.match(html, /method="post"/); assert.equal(rv1.statut, "confirme", "ouvrir le lien n'annule rien");
  sent.length = 0; waits.length = 0;
  html = await (await W.fetch(new Request(API + "/r/demo-toiture/annuler/" + jetonRv, { method: "POST", headers: { Origin: API } }), envR, ctx)).text(); await Promise.all(waits);
  assert.match(html, /Votre rendez-vous est annulé/); assert.equal(rv1.statut, "annule");
  assert.equal(sent.length, 1); assert.equal(sent[0].to[0].email_address.address, "info@lmsdigital.ca"); assert.match(sent[0].subject, /^Rendez-vous annulé/); assert.equal(sent[0].reply_to[0].address, "julie@exemple.ca");
  html = await (await W.fetch(new Request(API + "/r/demo-toiture/annuler/" + jetonRv, { method: "POST" }), envR, ctx)).text(); await Promise.all(waits);
  assert.match(html, /déjà annulé/); assert.equal(sent.length, 1, "pas de deuxième avis");
  assert.ok((await libresDe(D)).some(x => x.debut === libres[0].debut), "créneau libéré");

  // administration : clé obligatoire, liste, annulation par LMS, réglages
  for (const [m, chemin] of [["GET", "/admin/rdv"], ["POST", "/admin/rdv/annuler"], ["GET", "/admin/rdv-reglages"], ["POST", "/admin/rdv-reglages"]])
    assert.equal((await W.fetch(new Request(API + chemin, { method: m, headers: { "Content-Type": "application/json", Authorization: "Bearer mauvaise" }, body: m === "POST" ? "{}" : undefined }), envR, ctx)).status, 401, chemin + " sans la clé");
  j = await (await admin("/admin/rdv", null, envR)).json();
  const demo = j.sites.find(s => s.id === "demo-toiture");
  assert.equal(demo.reglages.services[0].nom, "Inspection de toiture gratuite"); assert.equal(demo.lien, API + "/r/demo-toiture"); assert.equal(j.sites.find(s => s.id === "demo-resto").reglages, null);
  assert.equal(demo.rdv.length, rvRows.filter(x => x.statut === "confirme").length); assert.match(demo.rdv[0].quand, /, 8 h à 9 h$|, \d+ h à \d+ h$/);
  sent.length = 0; waits.length = 0;
  const cible = rvRows.find(x => x.statut === "confirme");
  j = await (await admin("/admin/rdv/annuler", { id: cible.id }, envR)).json(); await Promise.all(waits);
  assert.ok(j.ok, j.erreur); assert.equal(cible.statut, "annule"); assert.equal(sent.length, 2);
  assert.ok(sent.some(m => m.to[0].email_address.address === cible.courriel && /^Rendez-vous annulé/.test(m.subject) && m.textbody.includes(API + "/r/demo-toiture")), "le client est avisé");
  assert.ok(sent.some(m => m.to[0].email_address.address === "info@lmsdigital.ca"), "le commerce est avisé");
  assert.equal((await admin("/admin/rdv/annuler", { id: cible.id }, envR)).status, 409);
  assert.equal((await admin("/admin/rdv-reglages", { site_id: "site-fantome", services: [{ nom: "A", duree_min: 30 }], horaires: { lun: ["09:00-12:00"] } }, envR)).status, 404, "le site doit exister");
  assert.equal((await admin("/admin/rdv-reglages", { site_id: "toitures-gagnon", services: [], horaires: {} }, envR)).status, 400);
  j = await (await admin("/admin/rdv-reglages", { site_id: "toitures-gagnon", services: [{ nom: "Estimation", duree_min: 45 }], horaires: { mar: ["09:00-12:00", "13:00-16:30"] }, pas_min: 15, adresse: "12, rue Principale, Gatineau" }, envR)).json();
  assert.ok(j.ok, j.erreur); assert.equal(j.lien, API + "/r/toitures-gagnon");
  j = await (await admin("/admin/rdv-reglages?site=toitures-gagnon", null, envR)).json(); assert.equal(j.reglages.length, 1); assert.deepEqual(j.reglages[0].horaires, { mar: ["09:00-12:00", "13:00-16:30"] });
  html = await (await get("/r/toitures-gagnon")).text(); assert.match(html, /12, rue Principale/); assert.match(html, /Estimation \(45 min\)/);
  html = await (await W.fetch(new Request(API + "/admin"), envR, ctx)).text(); assert.match(html, /id="rv-l"/);
  for (const s of html.match(/<script>([\s\S]*?)<\/script>/g)) new Function(s.replace(/<\/?script>/g, ""));

  // rappel environ 24 h avant, une seule fois
  const prochain = rvRows.find(x => x.statut === "confirme");
  Object.assign(prochain, { debut: new Date(Date.now() + 20 * 3600e3).toISOString(), fin: new Date(Date.now() + 21 * 3600e3).toISOString(), cree: new Date(Date.now() - 3 * 864e5).toISOString() });
  const rappels = () => sent.filter(m => /^Rappel : rendez-vous/.test(m.subject));
  sent.length = 0;
  await W.scheduled({ cron: "*/5 * * * *" }, env); assert.equal(rappels().length, 0, "sans ZeptoMail : rien");
  await W.scheduled({ cron: "*/5 * * * *" }, envR);
  assert.equal(rappels().length, 1); assert.equal(rappels()[0].to[0].email_address.address, prochain.courriel); assert.equal(prochain.rappel_envoye, 1);
  assert.match(rappels()[0].textbody, /lien d'annulation de votre courriel de confirmation/);
  await W.scheduled({ cron: "*/5 * * * *" }, envR); assert.equal(rappels().length, 1, "rappel envoyé une seule fois");

  // purge : 90 jours après la date ; annulations dès que la date est passée
  const vieux = rvRows.find(x => x.statut === "confirme" && x !== prochain);
  vieux.debut = new Date(Date.now() - 91 * 864e5).toISOString(); vieux.fin = new Date(Date.now() - 91 * 864e5 + 3600e3).toISOString();
  const recent = rvRows.find(x => x.statut === "confirme" && x !== prochain && x !== vieux); recent.debut = new Date(Date.now() - 30 * 864e5).toISOString();
  rv1.debut = new Date(Date.now() - 864e5).toISOString(); rvEnvois.set("2020-01-01", 3);
  await W.scheduled({ cron: "17 7 * * *" }, envR);
  assert.ok(!rvRows.includes(vieux), "rendez-vous de plus de 90 jours effacé"); assert.ok(!rvRows.includes(rv1), "annulation passée effacée");
  assert.ok(rvRows.includes(recent) && rvRows.includes(prochain) && rvRows.includes(cible), "les autres restent"); assert.ok(!rvEnvois.has("2020-01-01"), "vieux compteurs effacés");
}

/* ------------------------------------------------------------------ portail client (portail.js) */
const PC = await import(new URL("./src/portail.js", import.meta.url).href);
{ // fonctions pures : montants, liens de paiement, types réels, noms de fichiers, base64, couleurs, réglages
  assert.equal(PC.pcMontant("1 234,56"), 123456); assert.equal(PC.pcMontant("12.5"), 1250); assert.equal(PC.pcMontant(80), 8000);
  for (const x of ["-3", "abc", "1,2,3", "", "2000000", 2e6, NaN]) assert.equal(PC.pcMontant(x), null, "montant refusé : " + x);
  assert.deepEqual(PC.pcLienPaiement("https://buy.stripe.com/test_123"), { lien: "https://buy.stripe.com/test_123" }); assert.deepEqual(PC.pcLienPaiement(""), { lien: null });
  for (const x of ["http://buy.stripe.com/x", "javascript:alert(1)", "https://a:b@stripe.com/", "https://localhost/", "pas un lien"]) assert.ok(PC.pcLienPaiement(x).erreur, "lien refusé : " + x);
  const oct = (...b) => new Uint8Array([...b, ...new Array(20).fill(0)]);
  assert.equal(PC.pcTypeReel(oct(0x25, 0x50, 0x44, 0x46, 0x2D)), "application/pdf"); assert.equal(PC.pcTypeReel(oct(0xFF, 0xD8, 0xFF, 0xE0)), "image/jpeg");
  assert.equal(PC.pcTypeReel(oct(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)), "image/png"); assert.equal(PC.pcTypeReel(oct(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50)), "image/webp");
  assert.equal(PC.pcTypeReel(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")), null, "SVG refusé (scripts possibles)"); assert.equal(PC.pcTypeReel(new Uint8Array(0)), null);
  assert.equal(PC.pcNomFichier("../../Facture Été.PDF", "application/pdf"), "Facture Été.pdf"); assert.equal(PC.pcNomFichier("", "image/png"), "document.png"); assert.equal(PC.pcNomFichier("a<b>\"c.jpeg", "image/jpeg"), "a b c.jpg");
  for (const n of [0, 1, 2, 3, 4, 5, 1000, 70001]) { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = (i * 31 + 7) & 255;
    assert.equal(PC.pcVersBase64(u), Buffer.from(u).toString("base64"), "base64 de " + n + " octets"); assert.deepEqual(Buffer.from(PC.pcDeBase64(Buffer.from(u).toString("base64"))), Buffer.from(u)); }
  assert.equal(PC.pcDeBase64("pas du base64 !"), null);
  assert.deepEqual(PC.pcTeintes("#0B5FFF"), { ac: "#0B5FFF", sur: "#FFFFFF", lien: "#0B5FFF" }); assert.deepEqual(PC.pcTeintes("#FFE14D"), { ac: "#FFE14D", sur: "#18181B", lien: "#18181B" }, "couleur pâle : texte foncé");
  assert.deepEqual(PC.pcTeintes("rouge"), { ac: "#18181B", sur: "#FFFFFF", lien: "#18181B" }, "couleur invalide : couleurs sobres par défaut");
  assert.deepEqual(PC.pcValiderReglages({ site_id: "Salon-X", actif: true }).reglages, { site_id: "salon-x", actif: 1, nom_change: 0, couleur_change: 0, nom_affiche: null, couleur: null });
  assert.match(PC.pcValiderReglages({ site_id: "salon-x", actif: "oui" }).erreur, /actif/); assert.match(PC.pcValiderReglages({ site_id: "salon-x", actif: true, couleur: "#12345" }).erreur, /Couleur/);
  assert.match(PC.pcValiderReglages({ site_id: "x", actif: true }).erreur, /Identifiant/);
  assert.equal(PC.pcChampsFacture({ titre: "A", montant: "10", statut: "rembourse" }).code, "facture-statut"); assert.equal(PC.pcChampsFacture({ titre: "A", montant: "10" }).facture.statut, "a_payer");
  const lots = []; await PC.pcTables({ DB: { prepare: q => ({ q, bind() { return this; } }), batch: async l => lots.push(l) } });
  assert.equal(lots.length, 1, "tables : un seul aller-retour"); assert.ok(lots[0].some(x => x.q.startsWith("INSERT OR IGNORE INTO portail_reglages")), "démo créée sans écraser ses réglages");
  assert.ok(!lots[0].some(x => /INSERT[^]*portail_clients/.test(x.q)), "aucun client créé automatiquement");
}
{ // bout en bout : activation, connexion par lien magique, espace, documents, factures, messages, isolement, CSRF, limites, purge
  const API = "https://api.lmsdigital.ca", CLE = "cle-test-123456", envP = { ...env, ZEPTO_TOKEN: "Zoho-enczapikey test" };
  const go = (m, chemin, o = {}) => {
    const h = { "CF-Connecting-IP": o.ip || "6.6.6.6", ...(o.cookie ? { Cookie: o.cookie } : {}), ...(o.cle ? { Authorization: "Bearer " + o.cle } : {}) };
    let body;
    if (m === "POST") {
      if (o.origin !== null) h.Origin = o.origin ?? API;
      if (o.form) body = o.form;
      else if (o.json) { h["Content-Type"] = "application/json"; body = JSON.stringify(o.json); }
      else { h["Content-Type"] = "application/x-www-form-urlencoded"; body = new URLSearchParams(o.champs || {}).toString(); }
    }
    return W.fetch(new Request(chemin.startsWith("http") ? chemin : API + chemin, { method: m, headers: h, body }), o.env || envP, ctx);
  };
  const get = (c, o) => go("GET", c, o), post = (c, o) => go("POST", c, o);
  const temoin = r => (r.headers.getSetCookie().find(x => x.startsWith("__Secure-lms-portail")) || "").split(";")[0];
  const csrfDe = html => (html.match(/name="_csrf" value="([0-9a-f]{64})"/) || [])[1];
  const lienDe = (m, admin) => ((m && m.textbody.match(new RegExp("https://api\\.lmsdigital\\.ca/p/[a-z0-9-]+" + (admin ? "/admin" : "") + "/connexion/[0-9a-f]{64}"))) || [])[0];
  const attendre = async () => { await Promise.all(waits); waits.length = 0; };
  const sansNonce = h => h.replace(/nonce="[0-9a-f]+"/g, "");
  const fd = (champs, fichier, nom, type) => { const f = new FormData(); for (const [k, v] of Object.entries(champs)) f.append(k, v); if (fichier) f.append("fichier", new Blob([fichier], { type }), nom); return f; };
  const pdf = new Uint8Array([...new TextEncoder().encode("%PDF-1.7\n"), ...new Array(5000).fill(65)]);

  // démo : seul le portail de demo-toiture est actif, sans aucun client
  assert.deepEqual([...pcReg.keys()], ["demo-toiture"]); assert.equal(pcReg.get("demo-toiture").actif, 1); assert.equal(pcCli.length, 0, "aucun client créé automatiquement");
  let r = await get("/p/demo-toiture"), html = await r.text(), j;
  assert.equal(r.status, 200); assert.match(html, /Connexion à votre espace client/); assert.match(html, /Toitures Boréal \(démo\)/); assert.match(html, /name="courriel"/);
  const csp = r.headers.get("Content-Security-Policy");
  assert.match(csp, /^default-src 'none'; style-src 'nonce-[0-9a-f]{32}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'$/, "CSP stricte");
  assert.ok(html.includes('<style nonce="' + csp.match(/nonce-([0-9a-f]+)/)[1] + '">'), "style autorisé par nonce"); assert.ok(!/<script|<link|<img|https:\/\/fonts/i.test(html), "aucun script ni ressource externe");
  assert.equal(r.headers.get("X-Frame-Options"), "DENY"); assert.equal(r.headers.get("Cache-Control"), "no-store"); assert.equal(r.headers.get("X-Robots-Tag"), "noindex, nofollow");
  assert.match(html, /name="viewport" content="width=device-width,initial-scale=1"/); assert.match(html, /<html lang="fr-CA">/); assert.match(html, /<label for="pc-courriel">/);
  r = await get("/p/demo-resto"); assert.equal(r.status, 404, "portail non activé : pas de connexion"); assert.match(await r.text(), /pas activé/);
  assert.equal((await get("/p/Pas_Valide")).status, 404); assert.equal((await get("/p/site-inconnu")).status, 404);
  assert.equal((await post("/p/demo-resto/connexion", { champs: { courriel: "a@b.ca" } })).status, 404, "connexion impossible si le portail n'est pas activé");

  // routes d'administration refusées sans clé
  for (const [m, c] of [["GET", "/admin/portail"], ["POST", "/admin/portail"]]) {
    assert.equal((await go(m, c, { json: { site_id: "demo-resto", actif: true } })).status, 401, c + " sans clé");
    assert.equal((await go(m, c, { cle: "mauvaise-cle-xyz1", json: { site_id: "demo-resto", actif: true } })).status, 401, c + " avec une mauvaise clé");
  }
  assert.equal(pcReg.has("demo-resto"), false);
  assert.equal((await get("/p/demo-toiture/admin", { cle: "mauvaise-cle-xyz1" })).status, 401, "API du commerce : mauvaise clé refusée");
  r = await post("/p/demo-toiture/admin/client", { json: { nom: "X", courriel: "x@exemple.ca" } }); assert.equal(r.status, 401, "action sans session ni clé : refusée");
  r = await get("/p/demo-toiture/admin/document/d_" + "0".repeat(20)); assert.equal(r.status, 303, "téléchargement du commerce sans session : vers la connexion");
  assert.equal(pcCli.length, 0);

  // activation par LMS (POST /admin/portail) et apparence aux couleurs du site
  j = await (await post("/admin/portail", { cle: CLE, json: { site_id: "toitures-gagnon", actif: true, nom_affiche: "Toitures Gagnon inc.", couleur: "#0b5fff" } })).json();
  assert.ok(j.ok, j.erreur); assert.equal(j.lien, API + "/p/toitures-gagnon"); assert.equal(j.admin, API + "/p/toitures-gagnon/admin"); assert.equal(pcReg.get("toitures-gagnon").couleur, "#0B5FFF");
  assert.equal((await post("/admin/portail", { cle: CLE, json: { site_id: "toitures-gagnon", actif: true, couleur: "bleu" } })).status, 400, "couleur invalide");
  assert.equal((await post("/admin/portail", { cle: CLE, json: { site_id: "site-fantome", actif: true } })).status, 404, "le site doit exister");
  assert.equal((await post("/admin/portail", { cle: CLE, json: { site_id: "toitures-gagnon" } })).status, 400, "actif obligatoire");
  html = await (await get("/p/toitures-gagnon")).text(); assert.match(html, /--ac:#0B5FFF;--sur:#FFFFFF;--lien:#0B5FFF/); assert.match(html, /Toitures Gagnon inc\./);
  j = await (await post("/admin/portail", { cle: CLE, json: { site_id: "toitures-gagnon", actif: true, couleur: "#FFE14D" } })).json(); assert.ok(j.ok);
  html = await (await get("/p/toitures-gagnon")).text(); assert.match(html, /--ac:#FFE14D;--sur:#18181B;--lien:#18181B/, "couleur pâle : texte foncé (contraste)"); assert.match(html, /Toitures Gagnon inc\./, "nom affiché gardé s'il n'est pas envoyé");
  j = await (await get("/admin/portail", { cle: CLE })).json();
  assert.equal(j.sites.find(s => s.id === "demo-toiture").portail.actif, true); assert.equal(j.sites.find(s => s.id === "demo-resto").portail, null); assert.equal(j.courriels.plafond, 30);
  html = await (await W.fetch(new Request(API + "/admin"), envP, ctx)).text(); assert.match(html, /id="pc-l"/); assert.match(html, /Portail client/);
  for (const sc of html.match(/<script>([\s\S]*?)<\/script>/g)) new Function(sc.replace(/<\/?script>/g, ""));     // les scripts de /admin se lisent sans erreur

  // administration par lien magique (courriel du commerce : sites.courriel) ; aucune énumération
  sent.length = 0; waits.length = 0;
  r = await post("/p/demo-toiture/admin/connexion", { champs: { courriel: "Info@LMSdigital.ca" }, ip: "6.6.1.1" }); const rep1 = await r.text(); await attendre();
  assert.equal(r.status, 200); assert.match(rep1, /Vérifiez vos courriels/); assert.equal(sent.length, 1); assert.equal(sent[0].to[0].email_address.address, "info@lmsdigital.ca");
  assert.equal(sent[0].subject, "Lien de connexion · Administration de l'espace client"); assert.match(sent[0].textbody, /valide 20 minutes/);
  const lienA = lienDe(sent[0], true); assert.ok(lienA, "lien magique de l'administration");
  r = await post("/p/demo-toiture/admin/connexion", { champs: { courriel: "pirate@exemple.ca" }, ip: "6.6.1.2" }); const rep2 = await r.text(); await attendre();
  assert.equal(r.status, 200); assert.equal(sansNonce(rep2), sansNonce(rep1), "même réponse, courriel connu ou non"); assert.equal(sent.length, 1, "aucun lien pour un autre courriel");
  assert.ok(!JSON.stringify(pcLiens).includes(lienA.split("/").pop()) && pcLiens.every(l => /^[0-9a-f]{64}$/.test(l.jeton_hash)), "jeton du lien gardé haché seulement");
  r = await get(lienA); html = await r.text();
  assert.equal(r.status, 200); assert.match(html, /Me connecter/); assert.match(html, /method="post"/); assert.equal(temoin(r), "", "ouvrir le lien ne connecte pas (antivirus de courriel)");
  assert.equal(r.headers.get("Referrer-Policy"), "same-origin", "jeton jamais envoyé ailleurs ; « no-referrer » ferait envoyer Origin: null aux formulaires");
  assert.equal((await post(lienA, { origin: "https://pirate.ca" })).status, 403, "consommation depuis une autre origine refusée");
  assert.equal((await post(lienA.replace("/admin/connexion/", "/connexion/"))).status, 400, "lien de l'administration refusé côté client");
  r = await post(lienA);
  assert.equal(r.status, 303); assert.equal(r.headers.get("Location"), "/p/demo-toiture/admin");
  assert.match(r.headers.getSetCookie()[0], /^__Secure-lms-portail-admin=[0-9a-f]{64}; Path=\/p\/demo-toiture\/admin; Max-Age=604800; HttpOnly; Secure; SameSite=Lax$/);
  const tA = temoin(r);
  r = await post(lienA); assert.equal(r.status, 400, "lien déjà utilisé refusé"); assert.match(await r.text(), /Lien expiré/); assert.equal(temoin(r), "");
  assert.ok(!JSON.stringify(pcSess).includes(tA.split("=")[1]), "session gardée hachée seulement");
  r = await get("/p/demo-toiture/admin", { cookie: tA }); html = await r.text();
  assert.equal(r.status, 200); assert.match(html, /Ajouter un client/); assert.match(html, /Aucun client/); assert.ok(!/<script/i.test(html));
  const csrfA = csrfDe(html); assert.ok(csrfA, "jeton de formulaire lié à la session");

  // CSRF : même origine ET jeton de formulaire lié à la session
  const julieF = { nom: "Julie Tremblay", courriel: "Julie@Exemple.ca" };
  assert.equal((await post("/p/demo-toiture/admin/client", { cookie: tA, champs: julieF })).status, 403, "sans jeton de formulaire");
  assert.equal((await post("/p/demo-toiture/admin/client", { cookie: tA, champs: { ...julieF, _csrf: "0".repeat(64) } })).status, 403, "mauvais jeton");
  assert.equal((await post("/p/demo-toiture/admin/client", { cookie: tA, origin: "https://pirate.ca", champs: { ...julieF, _csrf: csrfA } })).status, 403, "autre origine");
  assert.equal((await post("/p/demo-toiture/admin/client", { cookie: tA, origin: null, champs: { ...julieF, _csrf: csrfA } })).status, 403, "sans Origin");
  assert.equal(pcCli.length, 0, "rien n'est créé");
  // clients
  r = await post("/p/demo-toiture/admin/client", { cookie: tA, champs: { ...julieF, _csrf: csrfA } });
  assert.equal(r.status, 303); assert.match(r.headers.get("Location"), /^\/p\/demo-toiture\/admin\?client=c_[0-9a-f]{20}&ok=client-ajoute$/);
  const julie = pcCli.find(c => c.courriel === "julie@exemple.ca"); assert.equal(julie.site_id, "demo-toiture"); assert.equal(julie.nom, "Julie Tremblay");
  assert.match((await post("/p/demo-toiture/admin/client", { cookie: tA, champs: { ...julieF, _csrf: csrfA } })).headers.get("Location"), /erreur=client-existe/);
  assert.match((await post("/p/demo-toiture/admin/client", { cookie: tA, champs: { nom: "X", courriel: "pas-un-courriel", _csrf: csrfA } })).headers.get("Location"), /erreur=client-courriel/);
  await post("/p/demo-toiture/admin/client", { cookie: tA, champs: { nom: "Marc Roy", courriel: "marc@exemple.ca", _csrf: csrfA } });
  const marc = pcCli.find(c => c.courriel === "marc@exemple.ca");
  // même courriel sur un autre site : client distinct (API avec la clé LMS, sans navigateur)
  j = await (await post("/p/toitures-gagnon/admin/client", { cle: CLE, json: { nom: "Julie Tremblay", courriel: "julie@exemple.ca" } })).json();
  assert.ok(j.ok, j.erreur); assert.equal(j.message, "Client ajouté. Il se connecte avec son courriel au lien de l'espace client.");
  const julieTG = pcCli.find(c => c.site_id === "toitures-gagnon"); assert.notEqual(julieTG.id, julie.id);

  // documents : dépôt (formulaire), avis au client, contrôles de type et de taille
  sent.length = 0;
  r = await post("/p/demo-toiture/admin/document", { cookie: tA, form: fd({ _csrf: csrfA, client: julie.id }, pdf, "Soumission Été 2026.pdf", "application/pdf") }); await attendre();
  assert.equal(r.status, 303); assert.match(r.headers.get("Location"), /\?client=c_[0-9a-f]{20}&ok=document-ajoute#documents$/);
  const docJ = pcDocs.find(d => d.client_id === julie.id);
  assert.equal(docJ.nom, "Soumission Été 2026.pdf"); assert.equal(docJ.type, "application/pdf"); assert.equal(docJ.taille, pdf.length); assert.equal(pcMorc.filter(m => m.document_id === docJ.id).length, 1);
  assert.equal(sent.length, 1, "le client est avisé"); assert.equal(sent[0].to[0].email_address.address, "julie@exemple.ca");
  assert.equal(sent[0].subject, "Nouveau document dans votre espace client · Toitures Boréal (démo)"); assert.equal(sent[0].reply_to[0].address, "info@lmsdigital.ca", "le client répond au commerce");
  assert.ok(sent[0].textbody.includes(API + "/p/demo-toiture") && sent[0].textbody.includes("« Soumission Été 2026.pdf »")); assert.ok(!sent[0].textbody.includes("%PDF"), "le document n'est pas dans le courriel");
  const essai = async (fichier, nom, type) => (await post("/p/demo-toiture/admin/document", { cookie: tA, form: fd({ _csrf: csrfA, client: julie.id }, fichier, nom, type) })).headers.get("Location");
  assert.match(await essai(new TextEncoder().encode("<html>pas un pdf</html>"), "x.pdf", "application/pdf"), /erreur=fichier-type/, "faux PDF refusé");
  assert.match(await essai(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), "x.svg", "image/svg+xml"), /erreur=fichier-type/, "SVG refusé");
  const gros = new Uint8Array(PC.PC_MAX_FICHIER + 1); gros.set(pdf.subarray(0, 9));
  assert.match(await essai(gros, "gros.pdf", "application/pdf"), /erreur=fichier-taille/, "plus de 2 Mo refusé");
  assert.match(await essai(null), /erreur=fichier-vide/);
  { const flot = new ReadableStream({ start(c) { for (let i = 0; i < 4; i++) c.enqueue(new Uint8Array(1024 * 1024)); c.close(); } });     // sans Content-Length
    r = await W.fetch(new Request(API + "/p/demo-toiture/admin/document", { method: "POST", body: flot, duplex: "half", headers: { Origin: API, Cookie: tA, "Content-Type": "multipart/form-data; boundary=x" } }), envP, ctx);
    assert.match(r.headers.get("Location"), /erreur=fichier-taille/, "corps trop gros refusé même sans Content-Length"); }
  assert.equal(pcDocs.length, 1);
  // par l'API (Claude) : base64 ; un fichier de 1,6 Mo est gardé en 2 morceaux (D1 : 2 Mo au plus par valeur) et rendu intact
  const png = new Uint8Array(1_600_000); png.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]); for (let i = 8; i < png.length; i++) png[i] = (i * 7) & 255;
  j = await (await post("/p/demo-toiture/admin/document", { cle: CLE, json: { client: julie.id, nom: "plan.png", contenu: Buffer.from(png).toString("base64") } })).json();
  assert.ok(j.ok, j.erreur); assert.equal(j.document.type, "image/png"); assert.equal(j.document.nom, "plan.png");
  const docPng = j.document; assert.equal(pcMorc.filter(m => m.document_id === docPng.id).length, 2, "2 morceaux");
  j = await (await post("/p/demo-toiture/admin/document", { cle: CLE, json: { client: julie.id, contenu: "%%% pas du base64" } })).json(); assert.equal(j.code, "fichier-type");
  // plafonds : 20 Mo par client, stockage total des portails
  const faux = { id: "d_" + "f".repeat(20), site_id: "demo-toiture", client_id: julie.id, nom: "gros.pdf", type: "application/pdf", taille: PC.PC_MAX_CLIENT - 1024 * 1024 - png.length - pdf.length, morceaux: 0, cree: new Date().toISOString() };
  pcDocs.push(faux);
  r = await post("/p/demo-toiture/admin/document", { cle: CLE, json: { client: julie.id, nom: "c.pdf", contenu: Buffer.from(gros.subarray(0, 1024 * 1024 + 10)).toString("base64") } });
  assert.equal(r.status, 413); assert.equal((await r.json()).code, "client-plein", "20 Mo au plus par client");
  pcDocs.splice(pcDocs.indexOf(faux), 1);
  r = await post("/p/demo-toiture/admin/document", { cle: CLE, env: { ...envP, PORTAIL_MAX_MO: "1" }, json: { client: julie.id, nom: "c.pdf", contenu: Buffer.from(pdf).toString("base64") } });
  assert.equal(r.status, 507); assert.equal((await r.json()).code, "stockage-plein", "plafond total des portails (PORTAIL_MAX_MO)");
  // le commerce ne peut toucher qu'aux clients de son site
  j = await (await post("/p/toitures-gagnon/admin/document", { cle: CLE, json: { client: julieTG.id, nom: "tg.pdf", contenu: Buffer.from(pdf).toString("base64") } })).json(); assert.ok(j.ok);
  const docTG = j.document;
  assert.match((await post("/p/demo-toiture/admin/document", { cookie: tA, form: fd({ _csrf: csrfA, client: julieTG.id }, pdf, "x.pdf", "application/pdf") })).headers.get("Location"), /erreur=client-introuvable/, "client d'un autre site");
  assert.match((await post("/p/demo-toiture/admin/document/retirer", { cookie: tA, champs: { _csrf: csrfA, document: docTG.id } })).headers.get("Location"), /erreur=document-introuvable/, "document d'un autre site");
  assert.equal((await get("/p/demo-toiture/admin/document/" + docTG.id, { cookie: tA })).status, 404, "téléchargement d'un document d'un autre site refusé");
  assert.ok(pcDocs.some(d => d.id === docTG.id));

  // factures : ajout, avis groupé (au plus un aux 10 minutes), validation, modification, isolement
  sent.length = 0;
  const factJ = { _csrf: csrfA, client: julie.id, titre: "Réfection de toiture", date: "2026-12-10", montant: "1 234,56", statut: "a_payer", lien: "https://buy.stripe.com/test_123" };
  r = await post("/p/demo-toiture/admin/facture", { cookie: tA, champs: factJ }); await attendre();
  assert.match(r.headers.get("Location"), /ok=facture-ajoutee#factures$/); const facJ = pcFact.find(f => f.client_id === julie.id);
  assert.equal(facJ.montant, 123456); assert.equal(facJ.lien, "https://buy.stripe.com/test_123"); assert.equal(facJ.statut, "a_payer");
  assert.equal(sent.length, 0, "document annoncé il y a moins de 10 minutes : pas de deuxième courriel");
  julie.avise_le = new Date(Date.now() - 11 * 60e3).toISOString();
  r = await post("/p/demo-toiture/admin/facture", { cookie: tA, champs: { ...factJ, titre: "Inspection annuelle", montant: "150", statut: "payee", lien: "" } }); await attendre();
  assert.equal(sent.length, 1); assert.equal(sent[0].subject, "Nouvelle facture dans votre espace client · Toitures Boréal (démo)"); assert.match(sent[0].textbody, /« Inspection annuelle · 150,00\s\$ · payée »/);
  const facI = pcFact.find(f => f.titre === "Inspection annuelle"); assert.equal(facI.lien, null);
  for (const [champ, val, code] of [["lien", "http://buy.stripe.com/x", "facture-lien"], ["lien", "javascript:alert(1)", "facture-lien"], ["montant", "douze", "facture-montant"],
    ["montant", "-5", "facture-montant"], ["date", "2026-02-30", "facture-date"], ["statut", "rembourse", "facture-statut"], ["titre", "  ", "facture-titre"]])
    assert.match((await post("/p/demo-toiture/admin/facture", { cookie: tA, champs: { ...factJ, [champ]: val } })).headers.get("Location"), new RegExp("erreur=" + code), champ + " = " + val);
  assert.equal(pcFact.length, 2);
  r = await post("/p/demo-toiture/admin/facture", { cookie: tA, champs: { ...factJ, facture: facI.id, titre: "Inspection annuelle 2026", montant: "175,00", statut: "a_payer", lien: "https://buy.stripe.com/test_456" } });
  assert.match(r.headers.get("Location"), /ok=facture-modifiee/); assert.equal(facI.titre, "Inspection annuelle 2026"); assert.equal(facI.montant, 17500); assert.equal(facI.statut, "a_payer");
  assert.match((await post("/p/demo-toiture/admin/facture", { cookie: tA, champs: { ...factJ, client: marc.id, facture: facJ.id, titre: "Piratée" } })).headers.get("Location"), /erreur=facture-introuvable/, "facture d'un autre client");
  assert.equal(facJ.titre, "Réfection de toiture");
  j = await (await post("/p/demo-toiture/admin/facture", { cle: CLE, json: { client: julie.id, facture: facI.id, titre: "Inspection annuelle 2026", date: "2026-12-12", montant: 175, statut: "payee", lien: null } })).json();
  assert.ok(j.ok, j.erreur); assert.equal(facI.statut, "payee"); assert.equal(facI.lien, null);

  // connexion du client final : réponse identique, lien de 20 minutes à usage unique, lien expiré ou réutilisé refusé
  sent.length = 0;
  r = await post("/p/demo-toiture/connexion", { champs: { courriel: "JULIE@exemple.ca" }, ip: "6.6.2.1" }); const c1 = await r.text(); await attendre();
  const r2 = await post("/p/demo-toiture/connexion", { champs: { courriel: "inconnu@exemple.ca" }, ip: "6.6.2.2" }); const c2 = await r2.text(); await attendre();
  assert.equal(r.status, 200); assert.equal(r2.status, 200); assert.equal(sansNonce(c1), sansNonce(c2), "pas d'énumération des comptes"); assert.match(c1, /Si cette adresse est inscrite/);
  assert.equal(sent.length, 1); assert.equal(sent[0].to[0].email_address.address, "julie@exemple.ca");
  assert.equal(sent[0].subject, "Votre lien de connexion · Espace client de Toitures Boréal (démo)"); assert.match(sent[0].textbody, /^Bonjour Julie,/); assert.match(sent[0].textbody, /valide 20 minutes et ne sert qu'une fois/);
  assert.equal(sent[0].reply_to[0].address, "info@lmsdigital.ca");
  const lienJ = lienDe(sent[0]); assert.ok(lienJ);
  assert.ok(Math.abs(Date.parse(pcLiens.at(-1).expire) - Date.now() - 20 * 60e3) < 5000, "lien valide 20 minutes");
  r = await post("/p/demo-toiture/connexion", { champs: { courriel: "pas-un-courriel" } }); assert.equal(r.status, 400); assert.match(await r.text(), /pas valide/);
  assert.equal((await post("/p/demo-toiture/connexion", { champs: { courriel: "julie@exemple.ca" }, origin: "https://pirate.ca" })).status, 403, "autre origine refusée");
  assert.equal((await post(lienJ.replace("demo-toiture", "toitures-gagnon"))).status, 400, "lien d'un autre site refusé");
  assert.equal((await post(lienJ.replace("/connexion/", "/admin/connexion/"))).status, 400, "lien client refusé pour l'administration");
  r = await post("/p/demo-toiture/connexion", { champs: { courriel: "julie@exemple.ca" }, ip: "6.6.2.3" }); await attendre(); const lienExp = lienDe(sent.at(-1));
  pcLiens.at(-1).expire = new Date(Date.now() - 1000).toISOString();
  r = await post(lienExp); assert.equal(r.status, 400); assert.match(await r.text(), /Lien expiré/); assert.equal(temoin(r), "", "lien expiré : aucune session");
  assert.equal((await get(lienExp)).status, 400, "lien expiré : refusé dès l'ouverture");
  r = await post(lienJ);
  assert.equal(r.status, 303); assert.equal(r.headers.get("Location"), "/p/demo-toiture/espace");
  assert.match(r.headers.getSetCookie()[0], /^__Secure-lms-portail=[0-9a-f]{64}; Path=\/p\/demo-toiture; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/, "témoin de 30 jours limité à /p/<site>");
  const tJ = temoin(r);
  r = await post(lienJ); assert.equal(r.status, 400, "lien réutilisé refusé"); assert.equal(temoin(r), "");
  assert.equal((await get("/p/demo-toiture", { cookie: tJ })).headers.get("Location"), "/p/demo-toiture/espace", "déjà connecté");

  // espace du client : documents, factures (lien de paiement du commerce), historique des rendez-vous (rdv.js, lecture seule), messages
  const dans = j => new Date(Date.now() + j * 864e5).toISOString();
  const rvBase = { site_id: "demo-toiture", service: "Inspection de toiture gratuite", nom: "Julie Tremblay", courriel: "julie@exemple.ca", telephone: "819 555-0101", note: null, statut: "confirme", jeton_hash: "x", rappel_envoye: 2, ip_hash: "x", cree: dans(-30) };
  const rvPortail = [{ ...rvBase, id: "rv_pc1", debut: dans(5), fin: dans(5.04) }, { ...rvBase, id: "rv_pc2", debut: dans(-20), fin: dans(-19.96), service: "Réparation de solin" },
    { ...rvBase, id: "rv_pc3", courriel: "marc@exemple.ca", service: "Rendez-vous de Marc", debut: dans(6), fin: dans(6.04) },
    { ...rvBase, id: "rv_pc4", service: "Visite annulée", statut: "annule", debut: dans(9), fin: dans(9.04) }];
  rvRows.push(...rvPortail);
  r = await get("/p/demo-toiture/espace", { cookie: tJ }); html = await r.text();
  assert.equal(r.status, 200); assert.match(html, /Bonjour Julie/); assert.match(html, /Connecté : julie@exemple\.ca/);
  assert.match(html, /Soumission Été 2026\.pdf/); assert.match(html, /plan\.png/); assert.ok(html.includes('href="/p/demo-toiture/document/' + docJ.id + '"'));
  assert.match(html, /Réfection de toiture/); assert.match(html, /1\s234,56\s\$/); assert.match(html, /<a class="btn mini" href="https:\/\/buy\.stripe\.com\/test_123" rel="noopener noreferrer">Payer en ligne<\/a>/);
  assert.match(html, /Inspection annuelle 2026<\/b><span class="pastille payee">Payée/); assert.match(html, /À payer : 1\s234,56\s\$/);
  assert.match(html, /id="historique"/); assert.match(html, /Inspection de toiture gratuite/); assert.match(html, /Réparation de solin/); assert.ok(!html.includes("Rendez-vous de Marc"), "seulement les rendez-vous de ce courriel");
  assert.ok(html.indexOf("Inspection de toiture gratuite") < html.indexOf("Passés") && html.indexOf("Réparation de solin") > html.indexOf("Passés"), "à venir, puis passés");
  assert.match(html.slice(0, html.indexOf("Passés")), /Annulé<\/span><br><span class="mut small">Visite annulée/, "rendez-vous à venir annulé : sous « À venir », avec la mention");
  assert.ok(!/<script/i.test(html)); assert.match(r.headers.get("Content-Security-Policy"), /^default-src 'none'/);
  const csrfJ = csrfDe(html); assert.ok(csrfJ); assert.notEqual(csrfJ, csrfA);
  rvReg.get("demo-toiture").actif = 0;
  assert.ok(!(await (await get("/p/demo-toiture/espace", { cookie: tJ })).text()).includes('id="historique"'), "prise de rendez-vous inactive : pas d'historique");
  rvReg.get("demo-toiture").actif = 1;

  // isolement entre clients et entre sites
  sent.length = 0; await post("/p/demo-toiture/connexion", { champs: { courriel: "marc@exemple.ca" }, ip: "6.6.3.1" }); await attendre();
  r = await post(lienDe(sent[0])); const tM = temoin(r); assert.ok(tM);
  html = await (await get("/p/demo-toiture/espace", { cookie: tM })).text(); assert.match(html, /Bonjour Marc/);
  for (const x of ["Soumission Été", "plan.png", "Réfection de toiture", "Inspection de toiture gratuite", "julie@exemple.ca"]) assert.ok(!html.includes(x), "Marc ne voit rien de Julie : " + x);
  assert.match(html, /Rendez-vous de Marc/);
  r = await get("/p/demo-toiture/document/" + docJ.id, { cookie: tM }); assert.equal(r.status, 404, "document d'un autre client : introuvable"); assert.ok(!(await r.text()).includes("%PDF"));
  r = await get("/p/toitures-gagnon/espace", { cookie: tJ }); assert.equal(r.status, 303, "session d'un autre site : rien"); assert.equal(r.headers.get("Location"), "/p/toitures-gagnon?expire=1");
  r = await get("/p/toitures-gagnon/document/" + docTG.id, { cookie: tJ }); assert.equal(r.status, 303);
  html = await (await get("/p/toitures-gagnon/admin", { cookie: tA })).text(); assert.match(html, /Gérer l'espace client/); assert.ok(!html.includes("Ajouter un client"), "session du commerce d'un autre site : rien");
  html = await (await get("/p/demo-toiture/admin", { cookie: tJ.replace("__Secure-lms-portail=", "__Secure-lms-portail-admin=") })).text(); assert.ok(!html.includes("Ajouter un client"), "session d'un client : pas d'administration");
  r = await post("/p/demo-toiture/admin/client", { cookie: tJ.replace("__Secure-lms-portail=", "__Secure-lms-portail-admin="), champs: { nom: "X", courriel: "x@y.ca", _csrf: csrfJ } }); assert.equal(r.status, 401);

  // téléchargement protégé : session du bon client seulement, en pièce jointe
  r = await get("/p/demo-toiture/document/" + docJ.id); assert.equal(r.status, 303, "sans session"); assert.equal(r.headers.get("Location"), "/p/demo-toiture?expire=1");
  r = await get("/p/demo-toiture/document/" + docJ.id, { cookie: "__Secure-lms-portail=" + "a".repeat(64) }); assert.equal(r.status, 303, "faux témoin");
  r = await get("/p/demo-toiture/document/" + docJ.id, { cookie: tJ });
  assert.equal(r.status, 200); assert.equal(r.headers.get("Content-Type"), "application/pdf"); assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(r.headers.get("Content-Disposition"), "attachment; filename=\"Soumission Ete 2026.pdf\"; filename*=UTF-8''Soumission%20%C3%89t%C3%A9%202026.pdf");
  assert.match(r.headers.get("Content-Security-Policy"), /sandbox/); assert.match(r.headers.get("Cache-Control"), /no-store/); assert.deepEqual(new Uint8Array(await r.arrayBuffer()), pdf);
  r = await get("/p/demo-toiture/document/" + docPng.id, { cookie: tJ }); assert.ok(Buffer.from(await r.arrayBuffer()).equals(Buffer.from(png)), "fichier en 2 morceaux rendu intact");
  r = await get("/p/demo-toiture/admin/document/" + docJ.id, { cookie: tA }); assert.equal(r.status, 200, "le commerce télécharge aussi"); assert.match(r.headers.get("Content-Disposition"), /^attachment;/);
  assert.equal((await get("/p/demo-toiture/document/d_" + "1".repeat(20), { cookie: tJ })).status, 404);

  // messages au commerce : relais par courriel (« Répondre » = le client), copie gardée, CSRF, limite
  sent.length = 0;
  r = await post("/p/demo-toiture/message", { cookie: tJ, champs: { _csrf: csrfJ, message: "Bonjour, quand passez-vous <b>?</b>" } }); await attendre();
  assert.equal(r.status, 303); assert.equal(r.headers.get("Location"), "/p/demo-toiture/espace?ok=message-envoye#messages");
  assert.equal(sent.length, 1); assert.equal(sent[0].to[0].email_address.address, "info@lmsdigital.ca"); assert.equal(sent[0].reply_to[0].address, "julie@exemple.ca");
  assert.equal(sent[0].subject, "Message de Julie Tremblay · Espace client"); assert.match(sent[0].textbody, /quand passez-vous <b>\?<\/b>/); assert.ok(sent[0].textbody.includes(API + "/p/demo-toiture/admin?client=" + julie.id));
  assert.equal(pcMsg.at(-1).envoye, 1, "envoi confirmé en base");
  html = await (await get("/p/demo-toiture/espace?ok=message-envoye", { cookie: tJ })).text(); assert.match(html, /Message envoyé/); assert.match(html, /quand passez-vous &lt;b&gt;\?&lt;\/b&gt;/, "copie gardée, échappée");
  html = await (await get("/p/demo-toiture/espace?ok=%3Cscript%3E&erreur=x", { cookie: tJ })).text(); assert.ok(!html.includes("<script>"), "aucun texte de l'adresse réaffiché");
  html = await (await get("/p/demo-toiture/admin?client=" + julie.id, { cookie: tA })).text();
  assert.match(html, /quand passez-vous &lt;b&gt;/, "le commerce voit la copie"); assert.match(html, /enctype="multipart\/form-data"/); assert.match(html, /Soumission Été 2026\.pdf/);
  assert.equal((await post("/p/demo-toiture/message", { cookie: tJ, champs: { message: "x" } })).status, 403, "sans jeton");
  assert.equal((await post("/p/demo-toiture/message", { cookie: tJ, champs: { _csrf: csrfA, message: "x" } })).status, 403, "jeton d'une autre session");
  assert.equal((await post("/p/demo-toiture/message", { cookie: tJ, origin: "https://pirate.ca", champs: { _csrf: csrfJ, message: "x" } })).status, 403, "autre origine");
  assert.equal((await post("/p/demo-toiture/message", { champs: { _csrf: csrfJ, message: "x" } })).status, 401, "sans session");
  assert.match((await post("/p/demo-toiture/message", { cookie: tJ, champs: { _csrf: csrfJ, message: "   " } })).headers.get("Location"), /erreur=message-vide/);
  for (let i = 0; i < 4; i++) await post("/p/demo-toiture/message", { cookie: tJ, champs: { _csrf: csrfJ, message: "Message " + i } });
  assert.match((await post("/p/demo-toiture/message", { cookie: tJ, champs: { _csrf: csrfJ, message: "Un de trop" } })).headers.get("Location"), /erreur=messages-trop/, "5 messages par heure");
  await attendre(); assert.equal(pcMsg.filter(m => m.client_id === julie.id).length, 5);

  // API du commerce (JSON) : liste et fiche, jamais le contenu des fichiers
  j = await (await get("/p/demo-toiture/admin", { cle: CLE })).json(); assert.equal(j.clients.length, 2); assert.equal(j.site.lien, API + "/p/demo-toiture");
  assert.equal(j.clients.find(c => c.id === julie.id).documents, 2); assert.equal(j.clients.find(c => c.id === julie.id).messages, 5);
  j = await (await get("/p/demo-toiture/admin?client=" + julie.id, { cle: CLE })).json(); assert.equal(j.documents.length, 2); assert.equal(j.factures.length, 2); assert.ok(!JSON.stringify(j).includes("contenu"));

  // limites anti-abus des liens : 3 par courriel sur 15 minutes (même réponse), 10 par IP et par heure
  sent.length = 0;
  for (let i = 0; i < 3; i++) assert.equal((await post("/p/demo-toiture/connexion", { champs: { courriel: "julie@exemple.ca" }, ip: "6.6.4." + i })).status, 200);
  await attendre(); assert.equal(sent.length, 1, "3 liens au plus par 15 minutes pour un courriel (2 déjà envoyés)");
  for (let i = 0; i < 10; i++) r = await post("/p/demo-toiture/connexion", { champs: { courriel: `x${i}@exemple.ca` }, ip: "6.6.5.5" });
  assert.equal(r.status, 200); r = await post("/p/demo-toiture/connexion", { champs: { courriel: "x@exemple.ca" }, ip: "6.6.5.5" }); assert.equal(r.status, 429); assert.match(await r.text(), /Trop de demandes/);
  await attendre(); assert.ok(pcDem.every(d => /^[0-9a-f]{64}$/.test(d.ip_hash) && (/^[0-9a-f]{64}$/.test(d.cle) || d.cle === "admin-cle")), "ni IP ni courriel en clair");
  // clé ADMIN_KEY dans la page : session du commerce ; 5 essais par heure et par IP
  r = await post("/p/demo-toiture/admin/cle", { champs: { cle: "mauvaise" }, ip: "6.6.6.1" }); assert.equal(r.status, 401); assert.equal(temoin(r), "");
  r = await post("/p/demo-toiture/admin/cle", { champs: { cle: CLE }, ip: "6.6.6.1" }); assert.equal(r.status, 303); assert.match(temoin(r), /^__Secure-lms-portail-admin=[0-9a-f]{64}$/);
  assert.match(await (await get("/p/demo-toiture/admin", { cookie: temoin(r) })).text(), /Ajouter un client/);
  assert.equal((await post("/p/demo-toiture/admin/cle", { champs: { cle: CLE }, origin: "https://pirate.ca" })).status, 403);
  for (let i = 0; i < 4; i++) await post("/p/demo-toiture/admin/cle", { champs: { cle: "mauvaise" + i }, ip: "6.6.6.1" });
  assert.equal((await post("/p/demo-toiture/admin/cle", { champs: { cle: CLE }, ip: "6.6.6.1" })).status, 429, "trop d'essais : bloqué même avec la bonne clé");

  // plafond quotidien des courriels du portail : les liens passent avant les avis
  const jour = new Date().toISOString().slice(0, 10); pcEnv.set(jour, 30); sent.length = 0;
  r = await post("/p/demo-toiture/connexion", { champs: { courriel: "marc@exemple.ca" }, ip: "6.6.7.1" }); await attendre(); assert.equal(r.status, 200); assert.equal(sent.length, 0, "plafond atteint : rien ne part");
  pcEnv.set(jour, 25);
  j = await (await post("/p/demo-toiture/admin/facture", { cle: CLE, json: { client: marc.id, titre: "Entretien", montant: "99", statut: "a_payer" } })).json(); await attendre();
  assert.ok(j.ok); assert.equal(sent.length, 0, "avis retenu : les 10 dernières places vont aux liens de connexion");
  await post("/p/demo-toiture/connexion", { champs: { courriel: "marc@exemple.ca" }, ip: "6.6.7.2" }); await attendre(); assert.equal(sent.length, 1, "le lien passe"); assert.equal(pcEnv.get(jour), 26);
  j = await (await get("/admin/portail", { cle: CLE })).json(); assert.equal(j.courriels.n, 26); pcEnv.delete(jour);

  // déconnexion : jeton requis, session détruite, témoin effacé
  assert.equal((await post("/p/demo-toiture/deconnexion", { cookie: tJ, champs: { _csrf: "x" } })).status, 403);
  r = await post("/p/demo-toiture/deconnexion", { cookie: tJ, champs: { _csrf: csrfJ } });
  assert.equal(r.status, 303); assert.equal(r.headers.get("Location"), "/p/demo-toiture?deconnecte=1"); assert.match(r.headers.getSetCookie()[0], /^__Secure-lms-portail=; Path=\/p\/demo-toiture; Max-Age=0; HttpOnly; Secure; SameSite=Lax$/);
  assert.equal((await get("/p/demo-toiture/espace", { cookie: tJ })).status, 303, "session détruite");
  assert.match(await (await get("/p/demo-toiture?deconnecte=1")).text(), /Vous êtes déconnecté/);

  // retrait d'un client : confirmation, sessions fermées, plus de lien ; rétablissement possible pendant 30 jours
  j = await (await post("/p/demo-toiture/admin/document", { cle: CLE, json: { client: marc.id, nom: "contrat", contenu: Buffer.from(pdf).toString("base64") } })).json();
  assert.equal(j.document.nom, "contrat.pdf"); const docM = j.document;
  html = await (await get("/p/demo-toiture/espace", { cookie: tM })).text(); await post("/p/demo-toiture/message", { cookie: tM, champs: { _csrf: csrfDe(html), message: "Merci !" } }); await attendre();
  assert.match((await post("/p/demo-toiture/admin/client/retirer", { cookie: tA, champs: { _csrf: csrfA, client: marc.id } })).headers.get("Location"), /erreur=confirmer/);
  assert.equal(marc.retire, null);
  r = await post("/p/demo-toiture/admin/client/retirer", { cookie: tA, champs: { _csrf: csrfA, client: marc.id, confirme: "1" } });
  assert.equal(r.headers.get("Location"), "/p/demo-toiture/admin?ok=client-retire"); assert.ok(marc.retire);
  assert.ok(!pcSess.some(x => x.client_id === marc.id) && !pcLiens.some(x => x.client_id === marc.id), "sessions et liens de Marc détruits");
  assert.equal((await get("/p/demo-toiture/espace", { cookie: tM })).status, 303, "client retiré : déconnecté");
  sent.length = 0; await post("/p/demo-toiture/connexion", { champs: { courriel: "marc@exemple.ca" }, ip: "6.6.8.1" }); await attendre(); assert.equal(sent.length, 0, "client retiré : aucun lien");
  assert.match(await (await get("/p/demo-toiture/admin", { cookie: tA })).text(), /Clients retirés/);
  // documents et factures : retrait
  assert.match((await post("/p/demo-toiture/admin/document/retirer", { cookie: tA, champs: { _csrf: csrfA, document: docPng.id } })).headers.get("Location"), /ok=document-retire/);
  assert.ok(!pcDocs.some(d => d.id === docPng.id) && !pcMorc.some(m => m.document_id === docPng.id), "document et morceaux effacés tout de suite");
  j = await (await post("/p/demo-toiture/admin/facture/retirer", { cle: CLE, json: { client: julie.id, facture: facI.id } })).json(); assert.ok(j.ok); assert.ok(!pcFact.includes(facI));

  // purge quotidienne : liens et sessions expirés ; données des clients retirés depuis plus de 30 jours ; messages de plus de 12 mois
  const vieuxLien = { jeton_hash: "a".repeat(64), site_id: "demo-toiture", client_id: julie.id, admin: 0, expire: dans(-1), utilise: null };
  const vieilleSession = { id_hash: "b".repeat(64), site_id: "demo-toiture", client_id: julie.id, admin: 0, expire: dans(-1), cree: dans(-31) };
  const vieuxMsg = { id: "m_" + "9".repeat(20), site_id: "demo-toiture", client_id: julie.id, corps: "Ancien", cree: dans(-400), envoye: 1 };
  pcLiens.push(vieuxLien); pcSess.push(vieilleSession); pcMsg.push(vieuxMsg); pcEnv.set("2020-01-01", 3);
  const purges = [];
  const DBpc = { prepare(sql) { if (sql.startsWith("DELETE")) purges.push(sql); return DB.prepare(sql); }, batch: DB.batch };
  await W.scheduled({ cron: "*/5 * * * *" }, { ...env, DB: DBpc }); assert.ok(!purges.some(q => q.includes("portail_")), "pas de purge aux 5 minutes");
  await W.scheduled({ cron: "17 7 * * *" }, { ...env, DB: DBpc });
  assert.equal(purges.filter(q => q.includes("portail_")).length, 9, "purge quotidienne du portail");
  assert.ok(!pcLiens.includes(vieuxLien) && !pcSess.includes(vieilleSession), "lien et session expirés effacés"); assert.ok(!pcMsg.includes(vieuxMsg), "message de plus de 12 mois effacé");
  assert.ok(pcSess.some(x => x.admin === 1 && x.site_id === "demo-toiture" && x.expire > new Date().toISOString()), "sessions valides gardées"); assert.ok(!pcEnv.has("2020-01-01"));
  assert.ok(pcCli.includes(marc) && pcDocs.some(d => d.id === docM.id), "retiré depuis moins de 30 jours : données gardées");
  marc.retire = dans(-31);
  await W.scheduled({ cron: "17 7 * * *" }, { ...env, DB: DBpc });
  assert.ok(!pcCli.includes(marc), "client retiré depuis plus de 30 jours : effacé");
  assert.ok(!pcDocs.some(d => d.client_id === marc.id) && !pcMorc.some(m => m.document_id === docM.id) && !pcFact.some(f => f.client_id === marc.id) && !pcMsg.some(m => m.client_id === marc.id), "et toutes ses données");
  assert.ok(pcCli.includes(julie) && pcDocs.some(d => d.id === docJ.id) && pcMorc.some(m => m.document_id === docJ.id) && pcFact.includes(facJ) && pcMsg.some(m => m.client_id === julie.id), "les autres clients restent");
  // rétablir un client retiré (avant la purge) : mêmes données
  await post("/p/demo-toiture/admin/client", { cookie: tA, champs: { nom: "Julie T.", courriel: "julie@exemple.ca", _csrf: csrfA } });     // déjà active : refusé
  r = await post("/p/demo-toiture/admin/client/retirer", { cookie: tA, champs: { _csrf: csrfA, client: julie.id, confirme: "1" } }); assert.ok(julie.retire);
  r = await post("/p/demo-toiture/admin/client", { cookie: tA, champs: { nom: "Julie Tremblay", courriel: "julie@exemple.ca", _csrf: csrfA } });
  assert.match(r.headers.get("Location"), /ok=client-retabli/); assert.equal(julie.retire, null); assert.ok(pcDocs.some(d => d.id === docJ.id));

  // déconnexion du commerce, puis désactivation par LMS : plus rien n'est accessible, les réglages restent
  r = await post("/p/demo-toiture/admin/deconnexion", { cookie: tA, champs: { _csrf: csrfA } }); assert.equal(r.headers.get("Location"), "/p/demo-toiture/admin?deconnecte=1");
  assert.match(r.headers.getSetCookie()[0], /^__Secure-lms-portail-admin=; Path=\/p\/demo-toiture\/admin; Max-Age=0/);
  assert.ok(!(await (await get("/p/demo-toiture/admin", { cookie: tA })).text()).includes("Ajouter un client"), "session du commerce détruite");
  j = await (await post("/admin/portail", { cle: CLE, json: { site_id: "toitures-gagnon", actif: false } })).json(); assert.ok(j.ok); assert.equal(j.actif, false);
  r = await get("/p/toitures-gagnon"); assert.equal(r.status, 404); assert.match(await r.text(), /pas activé/);
  assert.equal((await get("/p/toitures-gagnon/admin", { cle: CLE })).status, 404); assert.equal(pcReg.get("toitures-gagnon").nom_affiche, "Toitures Gagnon inc.", "réglages gardés");
  rvRows.splice(0, rvRows.length, ...rvRows.filter(x => !rvPortail.includes(x)));
}

/* ------------------------------------------------------------------ bout en bout : vraies demandes capturées dans le navigateur (E2E_DIR) */
let nbE2E = 0;
if (process.env.E2E_DIR) {
  const { readdirSync } = await import("node:fs");
  for (const f of readdirSync(process.env.E2E_DIR).filter(n => /^charge-\d+\.json$/.test(n))) {
    const d = JSON.parse(readFileSync(process.env.E2E_DIR + "/" + f, "utf8")), ip = "5.5.5." + (++nbE2E);
    const r = await W.fetch(req(d, { h: { "CF-Connecting-IP": ip } }), envS, ctx); const jj = await r.json();
    assert.equal(r.status, 201, f + " : demande refusée par le serveur : " + JSON.stringify(jj));
    const kitSeulE = d.projet.depart === "marque" && d.projet.marque && d.projet.marque.forfait === "kit";
    assert.equal(!!jj.soumission, kitSeulE, f + " : soumission automatique seulement pour le kit seul");
    const dd = (await (await admin("/admin/demandes", null, envS)).json()).demandes.find(x => x.id === d.projet.ref);
    assert.ok(dd && dd.calcul && !dd.calcul.erreur, f + " : calcul serveur impossible : " + JSON.stringify(dd && dd.calcul));
    assert.equal(Math.round(dd.calcul.total * 100), Math.round(d.projet.totaux.avant_taxes * 100), f + " : le site et le serveur ne donnent pas le même total avant taxes");
    if (jj.soumission) {
      const page = await (await W.fetch(new Request(jj.soumission), envS, ctx)).text();
      assert.match(page, /Kit autonome/, f + " : la soumission ne montre pas le kit");
    }
  }
}

console.log(`Tous les tests passent${nbE2E ? ` (dont ${nbE2E} vraies demandes du navigateur)` : ""} : ${rows.length} demandes, ${arts.length} articles et ${nbPrix} prix synchronisés en ${tours} lots, ${st.invoices.size} factures, ${st.subs.length} abonnement, ${st.appels} appels Stripe simulés.`);
