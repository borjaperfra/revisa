#!/usr/bin/env node
// revisa.mjs: the fixed checks of /revisa, with no dependencies beyond Node 20+.
// It writes a JSON result and a plain-language report with a traffic light.
// The model (or a person) then interprets what needs judgement.
//
// Usage:
//   node revisa.mjs --url https://example.com [--repo <path>] [options]
//
// Options:
//   --url <url>            web to review (required)
//   --repo <path>          the web's git repo (optional)
//   --ref <ref>            repo commit or branch to read (default HEAD)
//   --diff <base-ref>      review only what changed since <base-ref> (a PR)
//   --config <file>        JSON config (default: <repo>/.revisa.json, then ~/.revisa/<host>.json)
//   --pages /a,/b          pages to measure (default: config, or home + sitemap)
//   --propia               it is the person's own web: allows active probes (exposed files, private areas)
//   --lighthouse <mode>    local | psi | off (default local)
//   --campo                add real-visitor data (CrUX through PageSpeed Insights)
//   --history <file>       .jsonl history: compare with the previous run and append this one
//   --alcance <text>       run label in the history (web, main, pr-12...)
//   --out <dir>            where to write resultado.json and informe.md (default .)
//   --comparar-con <a>     compare with the last run of another scope (a PR against "web")
//   --no-guardar           read the history but do not append to it
//   --preview              the URL is a preview: skip what depends on the hosting (https, HSTS)
//   --ci                   do not read ~/.revisa; the config comes only from the repo or --config
//
// PSI_API_KEY (optional) raises the PageSpeed Insights quota.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { TEXTOS, textoAuditoria } from "./textos.mjs";

// ─── arguments ───────────────────────────────────────────────
const args = parseArgs(process.argv.slice(2));
if (!args.url) {
  console.error("Missing --url. Usage: node revisa.mjs --url https://example.com [--repo <path>]");
  process.exit(2);
}
const base = new URL(args.url);
const origen = base.origin;
const host = base.hostname;
const esLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host) || host.endsWith(".localhost");
const repo = args.repo ? resolve(args.repo) : null;
const ref = args.ref || "HEAD";
const config = cargarConfig();
const propia = Boolean(args.propia || config.propia);
const modoLH = args.lighthouse || config.lighthouse || "local";
const outDir = resolve(args.out || ".");
mkdirSync(outDir, { recursive: true });

const hallazgos = []; // { id, area, nivel: "rojo"|"amarillo", titulo, explicacion, arreglo, donde, urgencia }
const notas = []; // what could not be checked, said plainly
const datos = { url: args.url, fecha: new Date().toISOString().slice(0, 10), alcance: args.alcance || "web" };

const add = (h) => hallazgos.push({ urgencia: h.nivel === "rojo" ? "hoy" : "cuando se pueda", ...h });

// ─── main ─────────────────────────────────────────────────────
await comprobarWeb();
if (repo) {
  datos.commit = git(["rev-parse", "--short", ref]).trim();
  comprobarSecretos();
  comprobarFicherosSensibles();
  comprobarVariablesPublicas();
  comprobarDependencias();
  comprobarCI();
} else {
  notas.push("Sin código: solo se ha revisado la web publicada.");
}
await comprobarRendimiento();

const anterior = leerAnterior();
const resultado = construirResultado();
resultado.cambios = compararCon(anterior, resultado);
writeFileSync(join(outDir, "resultado.json"), JSON.stringify(resultado, null, 2));
writeFileSync(join(outDir, "informe.md"), informe(resultado));
if (args.history && !args["no-guardar"]) appendFileSync(args.history, JSON.stringify(resumenHistorial(resultado)) + "\n");
console.log(informe(resultado));

// ═════════════════════════════════════════════════════════════
// The live web
// ═════════════════════════════════════════════════════════════
async function comprobarWeb() {
  // HTTPS
  if (!esLocal && !args.preview && base.protocol === "https:") {
    const r = await pedir(`http://${base.host}/`, { redirect: "manual" });
    const loc = r?.headers.get("location") || "";
    if (r && !(r.status >= 300 && r.status < 400 && loc.startsWith("https://"))) {
      add({ id: "web.sin-redireccion-https", area: "seguridad", nivel: "amarillo", ...TEXTOS["web.sin-redireccion-https"], donde: `http://${base.host}/` });
    }
  }

  const home = await pedir(origen + "/");
  if (!home) {
    add({ id: "web.no-responde", area: "funciona", nivel: "rojo", ...TEXTOS["web.no-responde"], donde: origen });
    return;
  }
  if (home.status >= 500) add({ id: "web.error-servidor", area: "funciona", nivel: "rojo", ...TEXTOS["web.error-servidor"], donde: origen + "/" });
  const h = home.headers;
  datos.cabeceras = Object.fromEntries([...h.entries()].filter(([k]) => /strict-transport|content-security|x-frame|x-content-type|referrer-policy|permissions-policy/i.test(k)));

  // Browser protections
  const faltan = [];
  if (!esLocal && !args.preview && !h.get("strict-transport-security")) faltan.push("HSTS (obliga a usar siempre la conexión segura)");
  const csp = h.get("content-security-policy") || "";
  if (!csp) faltan.push("Content-Security-Policy (limita qué código puede ejecutarse en la página)");
  if (!/frame-ancestors/i.test(csp) && !h.get("x-frame-options")) faltan.push("protección contra marcos (que otra web no pueda meter la tuya dentro para engañar a quien la visita)");
  if ((h.get("x-content-type-options") || "").toLowerCase() !== "nosniff") faltan.push("X-Content-Type-Options: nosniff");
  if (faltan.length) {
    add({ id: "web.cabeceras", area: "seguridad", nivel: "amarillo", ...TEXTOS["web.cabeceras"], explicacion: TEXTOS["web.cabeceras"].explicacion + " Faltan: " + faltan.join("; ") + ".", donde: origen + "/" });
  }

  // Cookies
  const cookies = typeof h.getSetCookie === "function" ? h.getSetCookie() : [];
  for (const c of cookies) {
    const nombre = c.split("=")[0];
    const flojas = [];
    if (!esLocal && !/;\s*secure/i.test(c)) flojas.push("Secure");
    if (!/;\s*httponly/i.test(c)) flojas.push("HttpOnly");
    if (!/;\s*samesite/i.test(c)) flojas.push("SameSite");
    if (flojas.length && /sess|auth|token|sid/i.test(nombre)) {
      add({ id: `web.cookie.${nombre}`, area: "seguridad", nivel: "amarillo", ...TEXTOS["web.cookie"], explicacion: `La cookie "${nombre}" no lleva ${flojas.join(", ")}. ` + TEXTOS["web.cookie"].explicacion, donde: origen + "/" });
    }
  }

  if (!propia) {
    notas.push("No consta que la web sea tuya: no se han buscado ficheros expuestos ni probado zonas privadas.");
    return;
  }

  // Exposed files: only flagged when what comes back is the real file
  const firmas = {
    "/.env": (t, ct) => !/html/i.test(ct) && /^\s*[A-Z][A-Z0-9_]*\s*=/m.test(t),
    "/.git/HEAD": (t) => /^ref: refs\//.test(t.trim()),
    "/.git/config": (t) => /\[core\]/.test(t),
    "/.DS_Store": (t) => t.includes("Bud1"),
    "/.dev.vars": (t, ct) => !/html/i.test(ct) && /^\s*[A-Z][A-Z0-9_]*\s*=/m.test(t),
  };
  for (const [ruta, firma] of Object.entries(firmas)) {
    const r = await pedir(origen + ruta);
    if (!r || r.status !== 200) continue;
    const t = await r.text();
    if (firma(t, r.headers.get("content-type") || "")) {
      add({ id: `web.expuesto${ruta}`, area: "seguridad", nivel: "rojo", ...TEXTOS["web.expuesto"], titulo: `Cualquiera puede descargar ${ruta}`, donde: origen + ruta });
    }
  }

  // Private areas: listed in the config
  const privadas = config.privadas || [];
  const hosts = [origen, ...(config.hostsAlternativos || [])];
  for (const ruta of privadas) {
    for (const o of hosts) {
      const r = await pedir(o + ruta, { redirect: "manual" });
      if (!r) continue;
      const ok = [401, 403, 404, 410].includes(r.status) || (r.status >= 300 && r.status < 400);
      if (!ok) {
        add({ id: `web.privada-abierta:${o}${ruta}`, area: "seguridad", nivel: "rojo", ...TEXTOS["web.privada-abierta"], donde: o + ruta });
      }
    }
  }
  datos.privadasComprobadas = privadas.length * hosts.length;
}

// ═════════════════════════════════════════════════════════════
// The code
// ═════════════════════════════════════════════════════════════
function comprobarSecretos() {
  const patron = String.raw`sk-[A-Za-z0-9]{24,}|sk_live_[A-Za-z0-9]{10,}|rk_live_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[bpa]-[0-9A-Za-z-]{10,}|BEGIN [A-Z ]*PRIVATE KEY|AIza[0-9A-Za-z_\-]{35}|\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{16,}|(api[_-]?key|secret|password|auth[_-]?token|access[_-]?token)["']?\s*[:=]\s*["'][A-Za-z0-9_\-\.]{16,}["']`;
  const ignorar = /your[-_]?key|example|placeholder|xxx|<|dummy|changeme|test_|sk_test_/i;
  let lineas;
  if (args.diff) {
    // Only added lines
    const diff = git(["diff", "-U0", `${args.diff}...${ref}`]);
    const re = new RegExp(patron, "i");
    let fichero = "";
    lineas = [];
    let n = 0;
    for (const l of diff.split("\n")) {
      if (l.startsWith("+++ b/")) fichero = l.slice(6);
      else if (l.startsWith("@@")) n = Number(/\+(\d+)/.exec(l)?.[1] || 0) - 1;
      else if (l.startsWith("+") && !l.startsWith("+++")) {
        n++;
        if (re.test(l)) lineas.push(`${fichero}:${n}:${l.slice(1)}`);
      } else if (!l.startsWith("-")) n++;
    }
  } else {
    const r = spawnSync("git", ["-C", repo, "grep", "-nIE", patron, ref, "--", ".", ":!*lock*", ":!*.csv", ":!*.min.js"], { encoding: "utf8", maxBuffer: 64 << 20 });
    lineas = (r.stdout || "").split("\n").filter(Boolean).map((l) => l.replace(new RegExp(`^${escapar(ref)}:`), ""));
  }
  const excluidos = (config.ignorar?.secretos || []).map((p) => new RegExp(p));
  let n = 0;
  for (const l of lineas) {
    if (ignorar.test(l) || excluidos.some((re) => re.test(l))) continue;
    const [fichero, linea] = l.split(":");
    n++;
    if (n <= 10) add({ id: `codigo.secreto:${fichero}:${linea}`, area: "seguridad", nivel: "rojo", ...TEXTOS["codigo.secreto"], donde: `${fichero}:${linea}` });
  }
  datos.secretos = n;
}

function comprobarFicherosSensibles() {
  const ls = git(["ls-tree", "-r", "--name-only", ref]).split("\n");
  const re = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.dev\.vars|[^/]*\.(sqlite3?|pem|p12|pfx)|id_rsa|credentials[^/]*\.json|service-account[^/]*\.json)$/i;
  const reDb = /(^|\/)[^/]*\.db$/i;
  for (const f of ls) {
    if (!f) continue;
    if (re.test(f)) add({ id: `codigo.fichero-sensible:${f}`, area: "seguridad", nivel: "rojo", ...TEXTOS["codigo.fichero-sensible"], donde: f });
    else if (reDb.test(f)) add({ id: `codigo.base-de-datos:${f}`, area: "seguridad", nivel: "amarillo", ...TEXTOS["codigo.base-de-datos"], donde: f });
  }
}

function comprobarVariablesPublicas() {
  const patron = String.raw`\b(PUBLIC_|NEXT_PUBLIC_|VITE_|NUXT_PUBLIC_|REACT_APP_|EXPO_PUBLIC_)[A-Z0-9_]*(SECRET|PRIVATE|PASSWORD|_TOKEN|SERVICE_ROLE)[A-Z0-9_]*\b`;
  const r = spawnSync("git", ["-C", repo, "grep", "-nIoE", patron, ref, "--", ".", ":!*lock*"], { encoding: "utf8", maxBuffer: 64 << 20 });
  const vistos = new Map();
  for (const l of (r.stdout || "").split("\n").filter(Boolean)) {
    const partes = l.replace(new RegExp(`^${escapar(ref)}:`), "").split(":");
    const nombre = partes.at(-1);
    if (!vistos.has(nombre)) vistos.set(nombre, `${partes[0]}:${partes[1]}`);
  }
  for (const [nombre, donde] of vistos) {
    add({ id: `codigo.variable-publica:${nombre}`, area: "seguridad", nivel: "rojo", ...TEXTOS["codigo.variable-publica"], titulo: `${nombre} acaba en el navegador`, donde });
  }
}

function comprobarDependencias() {
  // npm / pnpm: audit reads only the lockfile, with nothing installed
  const tmp = mkdtempSync(join(tmpdir(), "revisa-"));
  const lock = ["package-lock.json", "npm-shrinkwrap.json"].find((f) => existeEnRef(f));
  if (lock) {
    writeFileSync(join(tmp, "package.json"), git(["show", `${ref}:package.json`]));
    writeFileSync(join(tmp, lock), git(["show", `${ref}:${lock}`]));
    const web = auditNpm(tmp, true);
    const todo = auditNpm(tmp, false);
    datos.audit = { web: web?.conteo, todo: todo?.conteo };
    if (web) {
      const textoArreglo = (d) => d.arreglo
        ? `${d.arreglo.nombre} a ${d.arreglo.version}${d.arreglo.mayor ? " (un salto de versión grande, unas horas de trabajo con pruebas)" : " (cambio pequeño)"}`
        : `${d.nombre}: sin versión arreglada todavía, vigilar`;
      const graves = web.directas.filter((d) => ["critical", "high", "moderate"].includes(d.severidad));
      // Critical ones on their own; the rest in one notice, so the report does not fill up with libraries
      for (const d of graves.filter((d) => d.severidad === "critical")) {
        add({
          id: `deps.${d.nombre}`, area: "seguridad", nivel: "amarillo", revisar: true,
          titulo: `${d.nombre} ${d.version || ""} y las piezas que arrastra tienen ${d.avisos} ${d.avisos === 1 ? "fallo publicado" : "fallos publicados"}, alguno crítico`,
          explicacion: TEXTOS["deps"].explicacion,
          arreglo: `Actualizar ${textoArreglo(d)}.`, donde: "package.json", urgencia: "esta semana",
        });
      }
      const resto = graves.filter((d) => d.severidad !== "critical");
      if (resto.length) {
        add({
          id: "deps.actualizar", area: "seguridad", nivel: "amarillo", revisar: resto.some((d) => d.severidad === "high"),
          titulo: resto.length === 1 ? `${resto[0].nombre} tiene fallos publicados` : `${resto.length} librerías de la web tienen fallos publicados`,
          explicacion: (resto.length === 1 ? TEXTOS["deps"].explicacion : TEXTOS["deps"].plural) + " " + resto.map((d) => `${d.nombre} ${d.version || ""}: ${d.avisos} (el peor, ${traducirSeveridad(d.severidad)})`).join("; ") + ".",
          arreglo: "Actualizar " + resto.map(textoArreglo).join("; ") + ".", donde: "package.json",
        });
      }
      datos.librerias = graves.map((d) => ({ nombre: d.nombre, version: d.version, severidad: d.severidad, avisos: d.avisos }));
      const soloDev = todo ? restar(todo.conteo, web.conteo) : null;
      if (soloDev && (soloDev.critical || soloDev.high)) {
        add({ id: "deps.desarrollo", area: "seguridad", nivel: "amarillo", ...TEXTOS["deps.desarrollo"], explicacion: `${soloDev.critical + soloDev.high} avisos graves en herramientas de desarrollo. ` + TEXTOS["deps.desarrollo"].explicacion, donde: "package.json (devDependencies)", urgencia: "cuando se pueda" });
      }
    }
  } else if (existeEnRef("package.json") && /"dependencies"\s*:\s*\{\s*"/.test(git(["show", `${ref}:package.json`]))) {
    notas.push("package.json sin lockfile: no se han podido revisar las librerías.");
  }

  // Python
  const req = ["requirements.txt"].find((f) => existeEnRef(f));
  if (req) {
    const f = join(tmp, "requirements.txt");
    writeFileSync(f, git(["show", `${ref}:${req}`]));
    const r = spawnSync("uvx", ["--quiet", "pip-audit", "-r", f, "--format", "json", "--progress-spinner", "off"], { encoding: "utf8", shell: process.platform === "win32", timeout: 180000 });
    if (r.status === null || r.error || !r.stdout) notas.push("No se han podido revisar las librerías de Python (hace falta uv/uvx).");
    else {
      try {
        const j = JSON.parse(r.stdout);
        for (const d of j.dependencies || []) {
          if (d.vulns?.length) add({ id: `deps.py.${d.name}`, area: "seguridad", nivel: "amarillo", titulo: `${d.name} ${d.version} tiene ${d.vulns.length} fallos publicados`, explicacion: TEXTOS["deps"].explicacion, arreglo: `Actualizar a ${d.vulns[0].fix_versions?.at(-1) || "una versión arreglada cuando la haya"}.`, donde: req, urgencia: "cuando se pueda" });
        }
      } catch {}
    }
  }
}

function auditNpm(dir, soloWeb) {
  const a = ["audit", "--json", "--package-lock-only"];
  if (soloWeb) a.push("--omit=dev");
  const r = spawnSync("npm", a, { cwd: dir, encoding: "utf8", shell: process.platform === "win32", maxBuffer: 64 << 20, timeout: 180000 });
  let j;
  try { j = JSON.parse(r.stdout); } catch { notas.push("npm audit no ha respondido; librerías sin revisar."); return null; }
  const v = j.vulnerabilities || {};
  const conteo = j.metadata?.vulnerabilities || {};
  // Group each vulnerability under the direct dependency it comes from
  const directas = new Map();
  const orden = ["info", "low", "moderate", "high", "critical"];
  // Climb the lockfile's dependency tree (npm audit's "effects" field does not
  // always record the full chain) up to the dependencies the web declares.
  let lock = {};
  try { lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")); } catch {}
  const raiz = lock.packages?.[""] || {};
  const raices = new Set(Object.keys(soloWeb ? raiz.dependencies || {} : { ...raiz.dependencies, ...raiz.devDependencies }));
  const padres = new Map();
  for (const [clave, p] of Object.entries(lock.packages || {})) {
    if (!clave) continue;
    const nombre = clave.split("node_modules/").at(-1);
    for (const h of Object.keys({ ...p.dependencies, ...p.optionalDependencies, ...p.peerDependencies })) {
      if (!padres.has(h)) padres.set(h, new Set());
      padres.get(h).add(nombre);
    }
  }
  // Each vulnerability is counted once, under the nearest declared dependency.
  // npm audit itself flags it as vulnerable (that is what npm audit fix would touch).
  const vulnerables = new Set([...raices].filter((r) => v[r]));
  const subir = (nombre) => {
    if (raices.has(nombre)) return [nombre];
    for (const objetivo of [vulnerables, raices]) {
      const vistos = new Set([nombre]);
      let nivel = [nombre];
      while (nivel.length) {
        const siguiente = [];
        for (const n of nivel) for (const p of padres.get(n) || []) {
          if (vistos.has(p)) continue;
          vistos.add(p);
          siguiente.push(p);
        }
        const hit = siguiente.filter((p) => objetivo.has(p)).sort();
        if (hit.length) return [hit[0]];
        nivel = siguiente;
      }
    }
    return [nombre];
  };
  for (const [nombre, x] of Object.entries(v)) {
    const avisos = (x.via || []).filter((y) => typeof y === "object").length;
    for (const d of new Set(subir(nombre))) {
      const cur = directas.get(d) || { nombre: d, severidad: "info", avisos: 0, version: null, arreglo: null };
      if (orden.indexOf(x.severity) > orden.indexOf(cur.severidad)) cur.severidad = x.severity;
      cur.avisos += avisos;
      const fa = v[d]?.fixAvailable;
      if (fa && typeof fa === "object") cur.arreglo = { nombre: fa.name, version: fa.version, mayor: fa.isSemVerMajor };
      else if (fa === true) cur.arreglo = { nombre: d, version: "la última compatible (npm audit fix)", mayor: false };
      // The direct dependency's vulnerable range: if it reaches a higher major, part of the fix is a big jump
      const tope = /<=?\s*(\d+)\.\d+\.\d+\s*$/.exec(v[d]?.range || "") || /-\s*(\d+)\.\d+\.\d+\s*$/.exec(v[d]?.range || "");
      if (tope) cur.topeMayor = Number(tope[1]);
      directas.set(d, cur);
    }
  }
  // Installed version, read from the lockfile
  try {
    for (const d of directas.values()) {
      d.version = lock.packages?.[`node_modules/${d.nombre}`]?.version || null;
      const mayor = Number((d.version || "0").split(".")[0]);
      if (d.arreglo && !d.arreglo.mayor && d.topeMayor > mayor) {
        d.arreglo = { ...d.arreglo, parcial: true, version: `la última compatible (npm audit fix) arregla una parte; el resto pide pasar a la versión ${d.topeMayor}.x o posterior`, mayor: true };
      }
    }
  } catch {}
  return { conteo, directas: [...directas.values()].sort((a, b) => orden.indexOf(b.severidad) - orden.indexOf(a.severidad)) };
}

function comprobarCI() {
  const remoto = spawnSync("git", ["-C", repo, "remote", "get-url", "origin"], { encoding: "utf8" }).stdout?.trim() || "";
  const m = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(remoto);
  if (!m) return;
  const sha = git(["rev-parse", ref]).trim();
  const r = spawnSync("gh", ["run", "list", "-R", m[1], "--commit", sha, "--json", "name,status,conclusion,url", "--limit", "20"], { encoding: "utf8", shell: process.platform === "win32" });
  if (r.status !== 0) { notas.push("No se ha podido consultar el CI (hace falta gh con sesión iniciada)."); return; }
  // Without the review's own workflow, which can be running right now
  const runs = JSON.parse(r.stdout || "[]").filter((x) => !/^revisa\b/i.test(x.name));
  datos.ci = runs.map((x) => ({ nombre: x.name, estado: x.conclusion || x.status }));
  if (!runs.length) {
    const flujos = spawnSync("git", ["-C", repo, "ls-tree", "--name-only", `${ref}:.github/workflows`], { encoding: "utf8" }).stdout?.trim();
    if (!flujos) add({ id: "ci.no-hay", area: "funciona", nivel: "amarillo", ...TEXTOS["ci.no-hay"], donde: m[1] });
    return;
  }
  for (const x of runs) {
    if (x.conclusion === "failure") add({ id: `ci.fallo:${x.name}`, area: "funciona", nivel: "rojo", ...TEXTOS["ci.fallo"], titulo: `La comprobación automática "${x.name}" falla`, donde: x.url });
  }
}

// ═════════════════════════════════════════════════════════════
// Speed and accessibility
// ═════════════════════════════════════════════════════════════
async function comprobarRendimiento() {
  if (modoLH === "off") { notas.push("Velocidad y accesibilidad sin medir (--lighthouse off)."); return; }
  const paginas = await elegirPaginas();
  const informes = [];
  for (const p of paginas) {
    const url = new URL(p.ruta, origen).href;
    let lhr = modoLH === "psi" ? await psi(url) : lighthouseLocal(url, p.idioma);
    if (lhr && lhr.categories?.performance?.score < 0.5 && modoLH === "local") {
      const otra = lighthouseLocal(url, p.idioma); // la nota varía: repetir y quedarse con la mejor
      if (otra && otra.categories.performance.score > lhr.categories.performance.score) lhr = otra;
    }
    if (!lhr) { notas.push(`No se ha podido medir ${p.ruta}.`); continue; }
    informes.push({ ruta: p.ruta, lhr });
    writeFileSync(join(outDir, `lighthouse${p.ruta.replace(/[^a-z0-9]+/gi, "_")}.json`), JSON.stringify(lhr));
  }
  datos.lighthouse = {};
  const fallosPorPagina = [];
  for (const { ruta, lhr } of informes) {
    const c = lhr.categories;
    const n = (k) => (c[k] ? Math.round(c[k].score * 100) : null);
    const final = new URL(lhr.finalDisplayedUrl || lhr.finalUrl).pathname;
    datos.lighthouse[ruta] = { perf: n("performance"), a11y: n("accessibility"), bp: n("best-practices"), seo: n("seo"), lcp: lhr.audits["largest-contentful-paint"]?.displayValue, final: final !== new URL(ruta, origen).pathname ? final : undefined };
    if (datos.lighthouse[ruta].final) notas.push(`${ruta} acabó en ${final} (redirige): revisa el idioma con el que se mide.`);
    const fallos = new Map();
    for (const k of ["accessibility", "best-practices", "seo"]) {
      for (const r of c[k]?.auditRefs || []) {
        const a = lhr.audits[r.id];
        if (!a || a.score !== 0 || !(r.weight > 0)) continue;
        const elementos = (a.details?.items || []).slice(0, 3).map((i) => i.node?.snippet || i.node?.selector || i.url).filter(Boolean);
        fallos.set(r.id, { id: r.id, categoria: k, titulo: a.title, elementos });
      }
    }
    fallosPorPagina.push({ ruta, fallos });
  }
  // Failures shared by every page = shared components: counted once
  const todas = fallosPorPagina.length;
  const ids = new Map();
  for (const { ruta, fallos } of fallosPorPagina) for (const [id, f] of fallos) {
    const cur = ids.get(id) || { ...f, rutas: [] };
    cur.rutas.push(ruta);
    ids.set(id, cur);
  }
  for (const f of ids.values()) {
    const t = textoAuditoria(f.id, f.titulo);
    const comun = todas > 1 && f.rutas.length === todas;
    add({
      id: `lh.${f.id}`,
      area: f.categoria === "accessibility" ? "accesibilidad" : "calidad",
      nivel: "amarillo",
      titulo: t.titulo,
      explicacion: t.explicacion,
      arreglo: t.arreglo,
      donde: (comun ? "en todas las páginas (pieza común)" : f.rutas.join(", ")) + (f.elementos.length ? `: ${f.elementos[0].slice(0, 140)}` : ""),
      urgencia: "cuando se pueda",
    });
  }
  for (const [ruta, s] of Object.entries(datos.lighthouse)) {
    if (s.perf !== null && s.perf < 50) add({ id: `lh.lenta:${ruta}`, area: "velocidad", nivel: "rojo", ...TEXTOS["lh.lenta"], titulo: `${ruta} es muy lenta en el móvil (${s.perf}/100)`, explicacion: TEXTOS["lh.lenta"].explicacion + ` Tarda ${s.lcp} en mostrar lo principal.`, donde: ruta, urgencia: "esta semana" });
    else if (s.perf !== null && s.perf < 80) add({ id: `lh.lenta:${ruta}`, area: "velocidad", nivel: "amarillo", ...TEXTOS["lh.lenta"], titulo: `${ruta} es algo lenta en el móvil (${s.perf}/100)`, explicacion: TEXTOS["lh.lenta"].explicacion + ` Tarda ${s.lcp} en mostrar lo principal.`, donde: ruta });
    if (s.a11y !== null && s.a11y < 75) add({ id: `lh.accesibilidad-baja:${ruta}`, area: "accesibilidad", nivel: "rojo", ...TEXTOS["lh.accesibilidad-baja"], titulo: `${ruta} tiene muchos problemas de accesibilidad (${s.a11y}/100)`, donde: ruta, urgencia: "esta semana" });
  }

  // Real-visitor data
  if (args.campo && !esLocal && !process.env.PSI_API_KEY) {
    notas.push("Datos de visitantes reales sin consultar: hace falta una clave gratuita de PageSpeed Insights en PSI_API_KEY.");
  } else if (args.campo && !esLocal) {
    const j = await psiBruto(origen + "/");
    const le = j?.originLoadingExperience || j?.loadingExperience;
    if (le?.metrics) {
      const m = le.metrics;
      datos.campo = {
        lcp_ms: m.LARGEST_CONTENTFUL_PAINT_MS?.percentile,
        inp_ms: m.INTERACTION_TO_NEXT_PAINT?.percentile,
        cls: m.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile / 100,
        veredicto: le.overall_category,
      };
      if (le.overall_category === "SLOW") add({ id: "campo.lenta", area: "velocidad", nivel: "rojo", ...TEXTOS["campo.lenta"], donde: origen, urgencia: "esta semana" });
      else if (le.overall_category === "AVERAGE") add({ id: "campo.lenta", area: "velocidad", nivel: "amarillo", ...TEXTOS["campo.lenta"], donde: origen });
    } else if (j) {
      notas.push("Google no tiene todavía datos de visitantes reales de esta web (le hacen falta más visitas).");
    }
  }
}

async function elegirPaginas() {
  if (args.pages) return args.pages.split(",").map((r) => ({ ruta: r.trim(), idioma: config.idioma }));
  if (config.paginas?.length) return config.paginas.map((p) => (typeof p === "string" ? { ruta: p, idioma: config.idioma } : p));
  const rutas = new Set(["/"]);
  const sm = await pedir(origen + "/sitemap.xml");
  if (sm?.ok) {
    const locs = [...(await sm.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    // One per "template": first URL for each first-level path segment
    const vistos = new Set();
    for (const l of locs) {
      try {
        const u = new URL(l);
        if (u.origin !== origen) continue;
        const seg = u.pathname.split("/").filter(Boolean)[0] || "";
        if (vistos.has(seg)) continue;
        vistos.add(seg);
        rutas.add(u.pathname);
      } catch {}
      if (rutas.size >= 5) break;
    }
  }
  return [...rutas].map((r) => ({ ruta: r, idioma: config.idioma }));
}

function lighthouseLocal(url, idioma) {
  const f = join(mkdtempSync(join(tmpdir(), "revisa-lh-")), "lh.json");
  const flags = `--headless=new --no-sandbox${idioma ? ` --lang=${idioma}` : ""}`;
  const r = spawnSync("npx", ["-y", "lighthouse@12", url, "--only-categories=performance,accessibility,best-practices,seo", "--output=json", `--output-path=${f}`, "--quiet", `--chrome-flags="${flags}"`], { encoding: "utf8", shell: true, timeout: 240000 });
  if (!existsSync(f)) { if (r.stderr) notas.push(`Lighthouse: ${r.stderr.split("\n").find((l) => /error/i.test(l)) || "no ha podido abrir Chrome"}`); return null; }
  return JSON.parse(readFileSync(f, "utf8"));
}

async function psiBruto(url) {
  const q = new URLSearchParams({ url, strategy: "mobile" });
  for (const c of ["PERFORMANCE", "ACCESSIBILITY", "BEST_PRACTICES", "SEO"]) q.append("category", c);
  if (process.env.PSI_API_KEY) q.set("key", process.env.PSI_API_KEY);
  const r = await pedir(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, {}, 120000);
  if (!r?.ok) { notas.push(`PageSpeed Insights no ha respondido (${r?.status ?? "sin conexión"}). Con PSI_API_KEY hay más cuota.`); return null; }
  return r.json();
}
async function psi(url) { return (await psiBruto(url))?.lighthouseResult || null; }

// ═════════════════════════════════════════════════════════════
// Result, comparison and report
// ═════════════════════════════════════════════════════════════
function construirResultado() {
  // Known notices that do not apply: always (config ignorar.hallazgos) or only in
  // previews (noindex is right there; ignorar.preview for each web's own ones).
  const fuera = [...(config.ignorar?.hallazgos || []), ...(args.preview ? ["lh.is-crawlable", ...(config.ignorar?.preview || [])] : [])];
  for (let i = hallazgos.length - 1; i >= 0; i--) if (fuera.some((p) => hallazgos[i].id.startsWith(p))) hallazgos.splice(i, 1);
  // In a preview, speed varies (another environment, ±10 points between runs): a
  // "somewhat slow" only counts if the page drops 15 points or more against production.
  if (args.preview && anterior?.lighthouse) {
    for (let i = hallazgos.length - 1; i >= 0; i--) {
      const h = hallazgos[i];
      if (!h.id.startsWith("lh.lenta:") || h.nivel !== "amarillo") continue;
      const ruta = h.id.slice("lh.lenta:".length);
      const antes = anterior.lighthouse[ruta]?.perf, ahora = datos.lighthouse?.[ruta]?.perf;
      if (antes != null && ahora != null && antes - ahora < 15) hallazgos.splice(i, 1);
    }
  }
  const areas = { funciona: "verde", seguridad: "verde", velocidad: "verde", accesibilidad: "verde" };
  const peor = (a, b) => (["verde", "amarillo", "rojo"].indexOf(b) > ["verde", "amarillo", "rojo"].indexOf(a) ? b : a);
  for (const h of hallazgos) {
    const area = h.area === "calidad" ? "accesibilidad" : h.area;
    areas[area] = peor(areas[area], h.nivel);
  }
  if (!repo) areas.funciona = hallazgos.some((h) => h.area === "funciona") ? areas.funciona : "sin-codigo";
  if (modoLH === "off") { areas.velocidad = "sin-medir"; areas.accesibilidad = hallazgos.some((h) => h.area === "accesibilidad") ? areas.accesibilidad : "sin-medir"; }
  const veredicto = Object.values(areas).reduce((a, b) => (["verde", "amarillo", "rojo"].includes(b) ? peor(a, b) : a), "verde");
  const orden = { rojo: 0, amarillo: 1 };
  const urg = { hoy: 0, "esta semana": 1, "cuando se pueda": 2 };
  hallazgos.sort((a, b) => orden[a.nivel] - orden[b.nivel] || urg[a.urgencia] - urg[b.urgencia]);
  return { ...datos, veredicto, areas, hallazgos, notas };
}

function leerAnterior() {
  if (!args.history || !existsSync(args.history)) return null;
  const lineas = readFileSync(args.history, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const alcance = args["comparar-con"] || datos.alcance;
  return lineas.reverse().find((l) => l.alcance === alcance && Array.isArray(l.ids)) || null;
}

function compararCon(anterior, r) {
  if (!anterior) return { primera: true };
  const antes = new Set(anterior.ids);
  const ahora = new Set(r.hallazgos.map((h) => h.id));
  const nuevos = r.hallazgos.filter((h) => !antes.has(h.id)).map((h) => h.id);
  // In preview mode the hosting checks are skipped: their absence is not a fix
  const noMedido = (id) => args.preview && /^web\.(sin-redireccion-https|cabeceras)/.test(id);
  const arreglados = [...antes].filter((id) => !ahora.has(id) && !noMedido(id));
  const igual = [...ahora].filter((id) => antes.has(id));
  const notas = {};
  for (const [ruta, s] of Object.entries(r.lighthouse || {})) {
    const a = anterior.lighthouse?.[ruta];
    if (!a) continue;
    if (s.perf !== null && a.perf !== null && Math.abs(s.perf - a.perf) >= 10) notas[ruta] = `velocidad ${a.perf} → ${s.perf}`;
    if (s.a11y !== null && a.a11y !== null && s.a11y !== a.a11y) notas[ruta] = [notas[ruta], `accesibilidad ${a.a11y} → ${s.a11y}`].filter(Boolean).join(", ");
  }
  return { desde: anterior.fecha, nuevos, arreglados, igual: igual.length, notas, hayCambios: nuevos.length > 0 || arreglados.length > 0 || r.veredicto !== anterior.veredicto };
}

function resumenHistorial(r) {
  return { fecha: r.fecha, alcance: r.alcance, commit: r.commit, veredicto: r.veredicto, areas: r.areas, lighthouse: r.lighthouse, campo: r.campo, ids: r.hallazgos.map((h) => h.id), problemas: r.hallazgos.map((h) => h.titulo) };
}

function informe(r) {
  const color = { verde: "🟢", amarillo: "🟡", rojo: "🔴", "sin-codigo": "⚪", "sin-medir": "⚪" };
  const rojos = r.hallazgos.filter((h) => h.nivel === "rojo");
  const esPR = /^pr/i.test(r.alcance);
  const nuevos = r.cambios && !r.cambios.primera ? r.cambios.nuevos.length : null;
  const frase = esPR ? (
    r.veredicto === "verde" ? "Puedes fusionarlo." :
    r.veredicto === "amarillo" ? (nuevos === 0 ? "Puedes fusionarlo: no añade problemas nuevos." : nuevos ? `Puedes fusionarlo, pero añade ${nuevos === 1 ? "un aviso (marcado como nuevo)" : `${nuevos} avisos (marcados como nuevos)`}.` : "Puedes fusionarlo; hay avisos para cuando se pueda.") :
    `No lo fusiones todavía: ${rojos[0].titulo.charAt(0).toLowerCase() + rojos[0].titulo.slice(1)}.`
  ) :
    r.veredicto === "verde" ? "Todo en orden." :
    r.veredicto === "amarillo" ? `Está bien; ${r.hallazgos.length === 1 ? "hay una cosa" : `hay ${r.hallazgos.length} cosas`} para cuando se pueda.` :
    `Hay que arreglar ${rojos.length === 1 ? "una cosa" : `${rojos.length} cosas`} cuanto antes: ${rojos[0].titulo.charAt(0).toLowerCase() + rojos[0].titulo.slice(1)}.`;
  const resumenArea = (area) => {
    const hs = r.hallazgos.filter((h) => (h.area === "calidad" ? "accesibilidad" : h.area) === area);
    if (area === "funciona") {
      if (r.areas.funciona === "sin-codigo") return "sin código: solo se ha revisado la web publicada";
      const ok = (r.ci || []).filter((x) => x.estado === "success").length;
      const enCurso = (r.ci || []).filter((x) => ["in_progress", "queued", "pending", "waiting", "requested"].includes(x.estado)).length;
      const ci = !r.ci?.length ? "sin comprobaciones automáticas para este commit"
        : [`${ok} de ${r.ci.length} comprobaciones automáticas en verde`, enCurso && `${enCurso} en curso`].filter(Boolean).join(", ");
      return hs.length ? hs.map((h) => h.titulo).join("; ") : ci;
    }
    if (area === "seguridad") {
      const p = [];
      if (r.secretos !== undefined) p.push(r.secretos ? `${r.secretos} posibles claves en el código` : "ninguna clave en el código");
      if (r.privadasComprobadas) p.push(hs.some((h) => h.id.startsWith("web.privada")) ? "alguna zona privada abierta" : "zonas privadas cerradas");
      const otros = hs.filter((h) => !h.id.startsWith("codigo.secreto") && !h.id.startsWith("web.privada")).length;
      if (otros) p.push(`${otros} ${otros === 1 ? "aviso" : "avisos"}`);
      return p.join("; ") || "nada que señalar";
    }
    const lh = Object.values(r.lighthouse || {});
    if (!lh.length) return "sin medir";
    const k = area === "velocidad" ? "perf" : "a11y";
    const vals = lh.map((s) => s[k]).filter((x) => x !== null);
    const rango = vals.length ? `${Math.min(...vals) === Math.max(...vals) ? vals[0] : `${Math.min(...vals)}-${Math.max(...vals)}`} en ${vals.length} ${vals.length === 1 ? "página" : "páginas"}` : "sin medir";
    if (area === "velocidad" && r.campo) return `${rango}; visitantes reales: ${r.campo.veredicto === "FAST" ? "rápida" : r.campo.veredicto === "AVERAGE" ? "normal" : "lenta"}`;
    return rango + (hs.length && area === "accesibilidad" ? `; ${hs.length} ${hs.length === 1 ? "fallo" : "fallos"}` : "");
  };
  const cambio = (area) => {
    if (!r.cambios || r.cambios.primera) return "";
    const ids = (lista) => lista.filter((id) => { const h = r.hallazgos.find((x) => x.id === id); return h ? (h.area === "calidad" ? "accesibilidad" : h.area) === area : id.startsWith(area === "accesibilidad" ? "lh." : area === "seguridad" ? "web." : "ci."); });
    const n = ids(r.cambios.nuevos).length, a = ids(r.cambios.arreglados).length;
    return [n && `${n} nuevo${n > 1 ? "s" : ""}`, a && `${a} arreglado${a > 1 ? "s" : ""}`].filter(Boolean).join(", ") || "igual";
  };
  const nombres = { funciona: "Funciona", seguridad: "Seguridad", velocidad: "Velocidad", accesibilidad: "Accesibilidad" };
  let md = `**Veredicto: ${color[r.veredicto]} ${frase}**\n\n| | | |\n| --- | --- | --- |\n`;
  for (const a of Object.keys(nombres)) md += `| ${color[r.areas[a]]} ${nombres[a]} | ${resumenArea(a)} | ${cambio(a)} |\n`;
  if (r.cambios && !r.cambios.primera && r.cambios.arreglados.length) {
    md += `\n**${esPR ? "Arregla respecto a producción" : `Arreglado desde el ${r.cambios.desde}`}:** ${r.cambios.arreglados.length} ${r.cambios.arreglados.length === 1 ? "problema" : "problemas"}.\n`;
  }
  if (r.hallazgos.length) {
    md += `\n### Lo que hay que arreglar\n`;
    r.hallazgos.forEach((h, i) => {
      const nuevo = r.cambios && !r.cambios.primera && r.cambios.nuevos.includes(h.id) ? " *(nuevo)*" : "";
      md += `\n**${i + 1}. ${h.titulo}.**${nuevo} ${h.explicacion} Urgencia: ${h.urgencia}. ${h.arreglo}${h.donde ? ` Dónde: \`${h.donde}\`.` : ""}\n`;
    });
  }
  if (r.notas.length) md += `\n${r.notas.map((n) => `_${n}_`).join("\n")}\n`;
  return md;
}

// ═════════════════════════════════════════════════════════════
// Utilities
// ═════════════════════════════════════════════════════════════
function parseArgs(a) {
  const o = {};
  for (let i = 0; i < a.length; i++) {
    if (!a[i].startsWith("--")) continue;
    const k = a[i].slice(2);
    if (i + 1 < a.length && !a[i + 1].startsWith("--")) o[k] = a[++i];
    else o[k] = true;
  }
  return o;
}
function cargarConfig() {
  const rutas = [args.config, repo && join(repo, ".revisa.json"), !args.ci && join(homedir(), ".revisa", `${host}.json`)].filter(Boolean);
  for (const r of rutas) if (existsSync(r)) return JSON.parse(readFileSync(r, "utf8"));
  return {};
}
async function pedir(url, opts = {}, ms = 20000) {
  try {
    return await fetch(url, { ...opts, headers: { "user-agent": "revisa" , ...(opts.headers || {}) }, signal: AbortSignal.timeout(ms) });
  } catch { return null; }
}
function git(a) { return execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 256 << 20 }); }
function existeEnRef(f) { return spawnSync("git", ["-C", repo, "cat-file", "-e", `${ref}:${f}`]).status === 0; }
function escapar(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function restar(a, b) { const o = {}; for (const k of Object.keys(a)) o[k] = (a[k] || 0) - (b?.[k] || 0); return o; }
function traducirSeveridad(s) { return { critical: "crítico", high: "grave", moderate: "moderado", low: "leve" }[s] || s; }
