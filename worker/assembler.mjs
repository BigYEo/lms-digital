// Assemble le Worker en un seul fichier (stripe.js et les JSON intégrés).
// Sert aux tests (node test.mjs) et à bundle.mjs ; Cloudflare, lui, assemble tout seul au déploiement.
import { readFileSync } from "node:fs";

const lire = f => readFileSync(new URL(f, import.meta.url), "utf8");

export function assembler() {
  let src = lire("./src/index.js");
  const imp = /^import \{[^}]+\} from "\.\/([a-z0-9-]+)\.js";\n/gm;
  const modules = [...src.matchAll(imp)].map(m => m[1]);
  for (const nom of ["stripe", "admin", "soumission", "kitpage", "sites", "depart", "surveillance", "rdv", "modif", "chat", "portail", "parcours", "envois", "acces", "boutique", "retours", "domaines", "figer", "fiabilite", "conservation", "vieprivee", "partage", "typo", "desabo", "infolettre", "fidelite"]) if (!modules.includes(nom)) throw new Error(`import de ${nom}.js introuvable dans index.js`);
  src = src.replace(imp, (_, nom) => {
    const code = lire(`./src/${nom}.js`)
      .replace(/^import \{[^}]+\} from "\.\/[a-z0-9-]+\.js";\n/gm, "")      // modules déjà intégrés plus haut
      .replace(/^export (?=(async )?function |const |class )/gm, "");
    return `/* ---- ${nom}.js (intégré) ---- */\n${code}\n/* ---- fin de ${nom}.js ---- */\n`;
  });
  for (const nom of ["courriels", "catalogue", "fidelite", "infolettre"]) {
    const ligne = `import ${nom} from "../../data/${nom}.json";`;
    if (!src.includes(ligne)) throw new Error(`import de ${nom}.json introuvable dans index.js`);
    src = src.replace(ligne, () => `const ${nom} = ${JSON.stringify(JSON.parse(lire(`../data/${nom}.json`)))};`);
  }
  return src;
}
