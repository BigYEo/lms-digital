// Produit dist/worker.js : un seul fichier à coller dans l'éditeur Cloudflare (courriels.json intégré).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const src = readFileSync(new URL("./src/index.js", import.meta.url), "utf8");
const data = readFileSync(new URL("../data/courriels.json", import.meta.url), "utf8");
const out = src.replace('import courriels from "../../data/courriels.json";', "const courriels = " + JSON.stringify(JSON.parse(data)) + ";");
if (out === src) throw new Error("import de courriels.json introuvable");
mkdirSync(new URL("./dist/", import.meta.url), { recursive: true });
writeFileSync(new URL("./dist/worker.js", import.meta.url), "// Fichier généré par worker/bundle.mjs : ne pas modifier à la main.\n" + out);
console.log("dist/worker.js :", out.length, "octets");
