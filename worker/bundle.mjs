// Produit dist/worker.js : un seul fichier à coller dans l'éditeur Cloudflare (stripe.js et JSON intégrés).
// En temps normal, inutile : Cloudflare redéploie automatiquement depuis GitHub (dossier worker/).
import { writeFileSync, mkdirSync } from "node:fs";
import { assembler } from "./assembler.mjs";

const out = assembler();
mkdirSync(new URL("./dist/", import.meta.url), { recursive: true });
writeFileSync(new URL("./dist/worker.js", import.meta.url), "// Fichier généré par worker/bundle.mjs : ne pas modifier à la main.\n" + out);
console.log("dist/worker.js :", out.length, "octets");
