import path from "node:path";
import { NOT_APP_CODE, baseName, readEach, sortFacts } from "./walk.ts";
import type { Fact, Reader, Scan } from "./types.ts";

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const IN_ROUTES = /(?:^|\/)routes\//;
// Express, Fastify and Hono all register routes as `thing.get("/path", ...)`.
// Only a path that starts with `/` is a route: `app.get("port")` reads a
// setting. The usual names count in any file; any other name only in a file
// that uses a server framework, where `permitsRouter.get(...)` is a route but
// an HTTP client's `api.get("/users")` elsewhere is not. A route has a
// handler after its path, so `cache.get("/key")` is not one.
const ROUTE =
  /\b(app|router|server|fastify)\.(get|post|put|patch|delete)\(\s*(["'`])(\/.*?)\3\s*,/g;
const ANY_ROUTE =
  /(?<![\w$])([A-Za-z_$][\w$]*)\.(get|post|put|patch|delete|head|options|all)\(\s*(["'`])(\/.*?)\3\s*,/g;
// A value import of the framework (not `import type`), a require, or a call
// that creates an app or router.
const FRAMEWORK_IMPORT =
  /\bimport\s+(?!type\s)(?:(?!\bimport\b)[^;])*?\bfrom\s+["'](?:express|fastify|hono)["']/;
const FRAMEWORK =
  /\brequire\(\s*["'](?:express|fastify|hono)["']\s*\)|(?<![\w$.])(?:Router|express|Fastify|fastify|Hono)\(/;
const usesFramework = (text: string): boolean =>
  FRAMEWORK_IMPORT.test(text) || FRAMEWORK.test(text);
// `x.use("/prefix", auth, name)` (Express) or `x.route("/prefix", name)`
// (Hono) mounts the routers among the arguments after the prefix under it.
// Every plain name is a candidate; only the ones that hold routes matter.
const MOUNT =
  /(?<![\w$])([A-Za-z_$][\w$]*)\.(?:use|route)\(\s*(["'`])(\/.*?)\2\s*,/g;
// `x.register(plugin, { prefix: "/api" })` (Fastify) mounts every route the
// plugin's module registers under the prefix.
const REGISTER =
  /(?<![\w$])([A-Za-z_$][\w$]*)\.register\(\s*([A-Za-z_$][\w$]*)\s*,\s*\{[^}]*?\bprefix\s*:\s*(["'`])(\/.*?)\3/g;
// Where a module's names come from: ES imports and CommonJS requires. The
// clause can't run past another `import`, so a side-effect import with no
// semicolon doesn't swallow the next one.
const IMPORT =
  /\bimport\s+((?:(?!\bimport\b)[^;])*?)\s+from\s+["']([^"']+)["']/g;
// Re-exports: `export { a, default as b } from "./x"` and `export * from`.
const REEXPORT_LIST = /\bexport\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g;
const REEXPORT_ALL = /\bexport\s*\*\s*from\s*["']([^"']+)["']/g;
const REQUIRE =
  /\b(?:const|let|var)\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*require\(\s*["']([^"']+)["']\s*\)/g;
const EXPORT_DECL =
  /\bexport\s+(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/g;
const EXPORT_LIST = /\bexport\s*\{([^}]*)\}(?!\s*from\b)/g;
const EXPORT_DEFAULT =
  /\b(?:export\s+default|module\.exports\s*=)\s*(?!(?:function|class|async|new)\b)([A-Za-z_$][\w$]*)(?![\w$.(])/g;
// `export default function createRouter(` and the nameless forms, which
// functionReturns files under "default".
const EXPORT_DEFAULT_FUNCTION =
  /\b(?:export\s+default|module\.exports\s*=)\s+(?:async\s+|)(?:function\s*([A-Za-z_$][\w$]*)|function\s*(?=\()|(?=\())/g;
const SOURCE_EXT = [
  ...[".ts", ".tsx", ".js", ".jsx"],
  ...[".mts", ".cts", ".mjs", ".cjs"],
];

export const readsRoutes = (f: string): boolean =>
  CODE.test(baseName(f)) && !NOT_APP_CODE.test(f);

// Next.js app router: the URL is the folder under app/, and the methods are
// the handlers route.ts exports. OPTIONS and HEAD are left out, as above.
export const isNextRoute = (file: string): boolean => {
  const parts = file.split("/");
  return (
    parts.slice(0, -1).includes("app") &&
    /^route\.(?:[cm]?[jt]s|[jt]sx)$/.test(parts.at(-1) ?? "")
  );
};
const NEXT_METHOD =
  /^export (?:async )?(?:function|const|let) (GET|POST|PUT|PATCH|DELETE)\b/gm;
// Route groups `(name)` and parallel slots `@name` don't appear in the URL.
const nextPath = (file: string): string => {
  const parts = file.split("/");
  const url = parts
    .slice(parts.indexOf("app") + 1, -1)
    .filter((p) => !/^\(.*\)$/.test(p) && !p.startsWith("@"));
  return `/${url.join("/")}`;
};
// A routes/ folder with .tsx or .jsx files in it holds a client router's
// pages, not API endpoints.
const routesFolder = (file: string): string => {
  const parts = file.split("/");
  return parts.slice(0, parts.lastIndexOf("routes") + 1).join("/");
};
// Comments (`//` and `/* ... */`) are blanked rather than removed, keeping
// line breaks, so a call spread over several lines still matches. Strings are
// skipped whole, so a route "/*" or a URL's `//` is not a comment. A '- or
// "-string ends at the line's end at the latest, so a quote in a regex literal
// costs at most the rest of its line.
const withoutComments = (text: string): string => {
  const out: string[] = [];
  let last = 0;
  let i = 0;
  while (i < text.length) {
    const char = text.charAt(i);
    const next = text.charAt(i + 1);
    if (char === "/" && (next === "/" || next === "*")) {
      const close = next === "/" ? "\n" : "*/";
      const found = text.indexOf(close, i + 2);
      const end = found === -1 ? text.length : next === "/" ? found : found + 2;
      out.push(text.slice(last, i), text.slice(i, end).replace(/[^\n]/g, " "));
      last = end;
      i = end;
    } else if (char === '"' || char === "'" || char === "`") {
      let j = i + 1;
      while (j < text.length) {
        const c = text.charAt(j);
        if (c === "\\") j += 2;
        else if (c === char) {
          j++;
          break;
        } else if (c === "\n" && char !== "`") break;
        else j++;
      }
      i = j;
    } else {
      i++;
    }
  }
  out.push(text.slice(last));
  return out.join("");
};

// A call of a plain name, `createRouter(deps)`: a router built by a function.
const CALL_OF = /^([A-Za-z_$][\w$]*)\s*\(/;

// The index of the bracket that closes the one at `open`, skipping strings;
// -1 when it never closes.
const closeOf = (code: string, open: number): number => {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const char = code.charAt(i);
    if (char === '"' || char === "'" || char === "`") {
      let j = i + 1;
      while (j < code.length && code.charAt(j) !== char) {
        if (code.charAt(j) === "\\") j++;
        else if (code.charAt(j) === "\n" && char !== "`") break;
        j++;
      }
      i = j;
    } else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
};

// Where a named function starts, up to the `(` of its parameters:
// `function make(`, `const make = (`, `const make = async (`,
// `const make: Factory = (`.
// `export default function (`, `export default async (`, `module.exports = (`
// and `module.exports = function (` are functions too, named "default" here.
const FUNCTION_START = [
  /(?<![\w$.])function\s+([A-Za-z_$][\w$]*)\s*(?=\()/g,
  /(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;(]*|)=\s*(?:async\s+|)(?:function\s*|)(?=\()/g,
  /\b(?:export\s+default|module\.exports\s*=)\s+(?:async\s+|)(?:function\s*|)(?=\()/g,
];
// After the parameters: an optional return type and arrow, then the body's `{`.
const BODY_AFTER_PARAMS = /^\s*(?::[^{;=]*|)(?:=>\s*|)\{/;
const RETURNED = /\breturn\s+([A-Za-z_$][\w$]*)\s*(?=[;\n}])/g;

// For each named function, the plain names it returns: `createRouter` returns
// `router`. A mount of `createRouter(deps)` is then a mount of that router.
const functionReturns = (code: string): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const start of FUNCTION_START)
    for (const m of code.matchAll(start)) {
      const name = m[1] ?? "default";
      const paramsEnd = closeOf(code, m.index + m[0].length);
      if (paramsEnd < 0) continue;
      const head = BODY_AFTER_PARAMS.exec(
        code.slice(paramsEnd + 1, paramsEnd + 400),
      );
      if (!head) continue;
      const open = paramsEnd + head[0].length;
      const close = closeOf(code, open);
      if (close < 0) continue;
      const names = [...code.slice(open, close).matchAll(RETURNED)].flatMap(
        (r) => (r[1] ? [r[1]] : []),
      );
      if (names.length) out.set(name, [...new Set(names)]);
    }
  return out;
};

// `const usersRouter = createUsersRouter(deps)`: a name for what a call gives.
const ALIAS =
  /(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;(]*|)=\s*(?:await\s+|)([A-Za-z_$][\w$]*)\s*\(/g;
// `const API = "/api/v1"`: a path kept in a constant.
const PATH_CONSTANT =
  /(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;(]*|)=\s*(["'`])(\/[^"'`$\n]*)\2/g;
// `new Router({ prefix: "/users" })` (Koa) and `new Hono().basePath("/api")`:
// a router that carries its own prefix.
const OWN_PREFIX = [
  /(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;(]*|)=\s*new\s+[A-Za-z_$][\w$]*\(\s*\{[^}]*?\bprefix\s*:\s*(["'`])(\/.*?)\2/g,
  /(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;(]*|)=\s*new\s+[A-Za-z_$][\w$]*\([^)]*\)\s*\.basePath\(\s*(["'`])(\/.*?)\2/g,
];
// A mount or route whose path is a constant's name, not a string.
const MOUNT_BY_NAME =
  /(?<![\w$])([A-Za-z_$][\w$]*)\.(?:use|route)\(\s*([A-Za-z_$][\w$]*)\s*,/g;
const ROUTE_BY_NAME =
  /(?<![\w$])([A-Za-z_$][\w$]*)\.(get|post|put|patch|delete|head|options|all)\(\s*([A-Za-z_$][\w$]*)\s*,/g;
// The same with a template that starts with a constant: `${API}/users`.
const MOUNT_BY_TEMPLATE =
  /(?<![\w$])([A-Za-z_$][\w$]*)\.(?:use|route)\(\s*`(\$\{[^`]*)`\s*,/g;
const ROUTE_BY_TEMPLATE =
  /(?<![\w$])([A-Za-z_$][\w$]*)\.(get|post|put|patch|delete|head|options|all)\(\s*`(\$\{[^`]*)`\s*,/g;
// `router.route("/users").get(list).post(create)` (Express).
const ROUTE_CHAIN =
  /(?<![\w$])([A-Za-z_$][\w$]*)\.route\(\s*(["'`])(\/.*?)\2\s*\)/g;
const CHAINED = /^\s*\.(get|post|put|patch|delete|head|options|all)\s*(?=\()/;
// `fastify.route({ method: "GET", url: "/users" })`, method first or url first.
const ROUTE_OBJECT =
  /(?<![\w$])([A-Za-z_$][\w$]*)\.route\(\s*(?=\{)/g;
const OBJECT_URL = /\b(?:url|path)\s*:\s*(["'`])(\/.*?)\1/;
const OBJECT_METHOD = /\bmethod\s*:\s*(\[[^\]]*\]|["'`][A-Za-z]+["'`])/;
const INLINE_REQUIRE = /^require\(\s*["']([^"']+)["']\s*\)/;

// `from`: the argument was `require("./x")`, not a name.
type Argument = { name: string; call: boolean; from?: string };

// The plain names among a call's arguments, and the names of functions called
// there, from just after an argument's comma up to the bracket that closes the
// call.
const nameArguments = (code: string, from: number): Argument[] => {
  const names: string[] = [];
  let depth = 0;
  let current = "";
  for (let i = from; i < code.length; i++) {
    const char = code.charAt(i);
    if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) {
      if (depth === 0) {
        names.push(current.trim());
        break;
      }
      depth--;
    }
    if (depth === 0 && char === ",") {
      names.push(current.trim());
      current = "";
    } else current += char;
  }
  const read = (n: string): Argument[] => {
    if (NAME.test(n)) return [{ name: n, call: false }];
    // `[usersRouter, ordersRouter]` mounts each.
    if (n.startsWith("[") && n.endsWith("]"))
      return n
        .slice(1, -1)
        .split(",")
        .flatMap((x) => read(x.trim()));
    const required = INLINE_REQUIRE.exec(n);
    if (required)
      return [
        {
          name: `require:${required[1] ?? ""}`,
          from: required[1] ?? "",
          // `require("./x")(deps)` calls what the module exports.
          call: n.slice(required[0].length).trim().startsWith("("),
        },
      ];
    const called = CALL_OF.exec(n)?.[1];
    return called && n.endsWith(")") ? [{ name: called, call: true }] : [];
  };
  return names.flatMap(read);
};

type Route = { owner: string; method: string; path: string };
// `whole`: the target is a plugin whose module's routes all go under prefix.
// `call`: the target is a function, and what is mounted is the router it returns.
type Mount = {
  owner: string;
  prefix: string;
  target: string;
  whole?: boolean;
  call?: boolean;
};
type Module = {
  routes: Route[];
  mounts: Mount[];
  // Local name -> where it was imported from.
  imports: Map<string, { from: string; name: string }>;
  // Exported name -> local name.
  exports: Map<string, string>;
  // Exported name -> the module and name it is re-exported from.
  reexports: Map<string, { from: string; name: string }>;
  // `export * from` modules.
  reexportAll: string[];
  // Function name -> the local names it returns.
  returns: Map<string, string[]>;
  // Local name -> the function whose call it holds.
  aliases: Map<string, string>;
  // Local name -> the path it holds.
  constants: Map<string, string>;
  // Router name -> the prefix it was created with.
  ownPrefix: Map<string, string>;
  // Routes and mounts whose path is a name, to settle once every module is read.
  // `template`: the path is a template's text, not one name.
  named: {
    owner: string;
    method?: string;
    path: string;
    targets: Argument[];
    template?: boolean;
  }[];
  // Makes a mount in this module, recording where an inline require points.
  toMount: (owner: string, prefix: string, target: Argument) => Mount;
};

const NAME = /^[A-Za-z_$][\w$]*$/;
// `a`, `a as b` (ES) or `a: b` (CommonJS destructuring), as [name, local].
const namedItems = (list: string, sep: RegExp): [string, string][] =>
  list.split(",").flatMap((item) => {
    const [name = "", local = name] = item
      .trim()
      .replace(/^type\s+/, "")
      .split(sep)
      .map((p) => p.trim());
    return NAME.test(name) && NAME.test(local) ? [[name, local]] : [];
  });

const readModule = (text: string, framework: boolean): Module => {
  const code = withoutComments(text);
  const routes = [...code.matchAll(framework ? ANY_ROUTE : ROUTE)].map((m) => ({
    owner: m[1] ?? "",
    method: (m[2] ?? "").toUpperCase(),
    path: m[4] ?? "",
  }));
  const imports: Module["imports"] = new Map();
  const toMount = (owner: string, prefix: string, target: Argument): Mount => {
    if (target.from !== undefined)
      imports.set(target.name, { from: target.from, name: "default" });
    return {
      owner,
      prefix,
      target: target.name,
      ...(target.call ? { call: true } : {}),
    };
  };
  const mounts: Mount[] = [...code.matchAll(MOUNT)].flatMap((m) =>
    nameArguments(code, m.index + m[0].length).map((target) =>
      toMount(m[1] ?? "", m[3] ?? "", target),
    ),
  );
  // `x.route("/users").get(a).post(b)`: one route per chained method.
  for (const m of code.matchAll(ROUTE_CHAIN)) {
    let at = m.index + m[0].length;
    for (;;) {
      const next = CHAINED.exec(code.slice(at, at + 200));
      if (!next) break;
      const end = closeOf(code, at + next[0].length);
      if (end < 0) break;
      routes.push({
        owner: m[1] ?? "",
        method: (next[1] ?? "").toUpperCase(),
        path: m[3] ?? "",
      });
      at = end + 1;
    }
  }
  if (framework)
    for (const m of code.matchAll(ROUTE_OBJECT)) {
      const open = m.index + m[0].length;
      const close = closeOf(code, open);
      if (close < 0) continue;
      const body = code.slice(open, close);
      const url = OBJECT_URL.exec(body)?.[2];
      const methods = OBJECT_METHOD.exec(body)?.[1]?.match(/[A-Za-z]+/g);
      if (!url || !methods) continue;
      for (const method of methods)
        routes.push({
          owner: m[1] ?? "",
          method: method.toUpperCase(),
          path: url,
        });
    }
  const named: Module["named"] = [];
  for (const m of code.matchAll(MOUNT_BY_NAME))
    named.push({
      owner: m[1] ?? "",
      path: m[2] ?? "",
      targets: nameArguments(code, m.index + m[0].length),
    });
  if (framework)
    for (const m of code.matchAll(ROUTE_BY_NAME))
      named.push({
        owner: m[1] ?? "",
        method: (m[2] ?? "").toUpperCase(),
        path: m[3] ?? "",
        targets: [],
      });
  for (const m of code.matchAll(MOUNT_BY_TEMPLATE))
    named.push({
      owner: m[1] ?? "",
      path: m[2] ?? "",
      targets: nameArguments(code, m.index + m[0].length),
      template: true,
    });
  if (framework)
    for (const m of code.matchAll(ROUTE_BY_TEMPLATE))
      named.push({
        owner: m[1] ?? "",
        method: (m[2] ?? "").toUpperCase(),
        path: m[3] ?? "",
        targets: [],
        template: true,
      });
  const aliases = new Map<string, string>();
  for (const m of code.matchAll(ALIAS)) aliases.set(m[1] ?? "", m[2] ?? "");
  const constants = new Map<string, string>();
  for (const m of code.matchAll(PATH_CONSTANT))
    constants.set(m[1] ?? "", m[3] ?? "");
  const ownPrefix = new Map<string, string>();
  for (const pattern of OWN_PREFIX)
    for (const m of code.matchAll(pattern))
      ownPrefix.set(m[1] ?? "", m[3] ?? "");
  for (const m of code.matchAll(REGISTER))
    mounts.push({
      owner: m[1] ?? "",
      prefix: m[4] ?? "",
      target: m[2] ?? "",
      whole: true,
    });
  for (const m of code.matchAll(IMPORT)) {
    const clause = (m[1] ?? "").replace(/^type\s+/, "");
    const from = m[2] ?? "";
    const braces = /\{([^}]*)\}/.exec(clause);
    for (const [name, local] of namedItems(braces?.[1] ?? "", /\s+as\s+/))
      imports.set(local, { from, name });
    const def =
      clause
        .replace(/\{[^}]*\}/, "")
        .split(",")[0]
        ?.trim() ?? "";
    if (NAME.test(def)) imports.set(def, { from, name: "default" });
  }
  for (const m of code.matchAll(REQUIRE)) {
    const target = m[1] ?? "";
    const from = m[2] ?? "";
    if (target.startsWith("{"))
      for (const [name, local] of namedItems(target.slice(1, -1), /\s*:\s*/))
        imports.set(local, { from, name });
    else imports.set(target, { from, name: "default" });
  }
  const exports: Module["exports"] = new Map();
  for (const m of code.matchAll(EXPORT_DECL))
    exports.set(m[1] ?? "", m[1] ?? "");
  for (const m of code.matchAll(EXPORT_LIST))
    for (const [local, name] of namedItems(m[1] ?? "", /\s+as\s+/))
      exports.set(name, local);
  for (const m of code.matchAll(EXPORT_DEFAULT))
    exports.set("default", m[1] ?? "");
  for (const m of code.matchAll(EXPORT_DEFAULT_FUNCTION))
    exports.set("default", m[1] ?? "default");
  const reexports: Module["reexports"] = new Map();
  for (const m of code.matchAll(REEXPORT_LIST))
    for (const [name, exported] of namedItems(m[1] ?? "", /\s+as\s+/))
      reexports.set(exported, { from: m[2] ?? "", name });
  const reexportAll = [...code.matchAll(REEXPORT_ALL)].map((m) => m[1] ?? "");
  return {
    routes,
    mounts,
    imports,
    exports,
    reexports,
    reexportAll,
    returns: functionReturns(code),
    aliases,
    constants,
    ownPrefix,
    named,
    toMount,
  };
};

// The repo file a relative import names, trying the usual source extensions
// (TypeScript imports "./a.js" for a.ts) and index files.
const resolveImport = (
  from: string,
  spec: string,
  files: Set<string>,
): string | undefined => {
  if (!spec.startsWith(".")) return undefined;
  const base = path.posix.join(path.posix.dirname(from), spec);
  const stem = base.replace(/\.[cm]?jsx?$/, "");
  return [
    base,
    ...SOURCE_EXT.map((ext) => stem + ext),
    ...SOURCE_EXT.map((ext) => `${base}${ext}`),
    ...SOURCE_EXT.map((ext) => `${base}/index${ext}`),
  ].find((f) => files.has(f));
};

const joinPath = (prefix: string, rest: string): string =>
  `${prefix.replace(/\/+$/, "")}${rest === "/" ? "" : rest}` || "/";

// Where the name `name` exported by `file` is defined, as `file#local`,
// following re-exports (`export { x } from`, `export * from`) and exported
// imports; undefined when the module doesn't export it. `seen` stops a cycle
// of barrels.
const findExport = (
  modules: Map<string, Module>,
  files: Set<string>,
  file: string,
  name: string,
  seen: Set<string>,
): string | undefined => {
  const key = `${file}#${name}`;
  const mod = modules.get(file);
  if (!mod || seen.has(key)) return undefined;
  seen.add(key);
  const local = mod.exports.get(name);
  if (local !== undefined)
    return localDefinition(modules, files, file, local, seen);
  const re = mod.reexports.get(name);
  if (re) {
    const target = resolveImport(file, re.from, files);
    return target && importedDefinition(modules, files, target, re.name, seen);
  }
  if (name === "default") return undefined;
  for (const from of mod.reexportAll) {
    const target = resolveImport(file, from, files);
    const found = target && findExport(modules, files, target, name, seen);
    if (found) return found;
  }
  return undefined;
};

// What importing `name` from `file` gives: its definition, or failing that
// `file#name` (a router the scanner couldn't trace further).
const importedDefinition = (
  modules: Map<string, Module>,
  files: Set<string>,
  file: string,
  name: string,
  seen: Set<string>,
): string => findExport(modules, files, file, name, seen) ?? `${file}#${name}`;

// Where the local name `local` in `file` is defined: itself, or what it was
// imported as. Undefined when the import names no file in the repo.
const localDefinition = (
  modules: Map<string, Module>,
  files: Set<string>,
  file: string,
  local: string,
  seen: Set<string> = new Set(),
): string | undefined => {
  const imported = modules.get(file)?.imports.get(local);
  if (!imported) return `${file}#${local}`;
  const target = resolveImport(file, imported.from, files);
  return (
    target && importedDefinition(modules, files, target, imported.name, seen)
  );
};

// The path a name holds: a constant in this module, or one it imports.
const constantOf = (
  modules: Map<string, Module>,
  files: Set<string>,
  file: string,
  name: string,
): string | undefined => {
  const mod = modules.get(file);
  const own = mod?.constants.get(name);
  if (own !== undefined) return own;
  const imported = mod?.imports.get(name);
  const target = imported && resolveImport(file, imported.from, files);
  if (!imported || !target) return undefined;
  const there = modules.get(target);
  return there?.constants.get(there.exports.get(imported.name) ?? "");
};

// `${API}/users` with the constants it names filled in; a name that isn't a
// known path is left as written.
const expand = (
  modules: Map<string, Module>,
  files: Set<string>,
  file: string,
  path: string,
): string =>
  path.replace(
    /\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g,
    (whole, name: string) => constantOf(modules, files, file, name) ?? whole,
  );

// Full paths: each router's routes get the prefixes of every chain of mounts
// that reaches it. A router no resolvable mount reaches keeps its own paths.
// A Fastify plugin mounts its whole module: `file#*` stands for every router
// in the file that isn't mounted on its own.
const mountedRoutes = (
  modules: Map<string, Module>,
  files: Set<string>,
): Fact<{ method: string; path: string }>[] => {
  // Paths given by a constant's name become routes and mounts like any other;
  // a name that holds no path (middleware, say) is dropped.
  for (const [file, mod] of modules) {
    for (const n of mod.named) {
      const path = n.template
        ? expand(modules, files, file, n.path)
        : constantOf(modules, files, file, n.path);
      // A template that still doesn't begin with a path names no constant.
      if (path === undefined || !path.startsWith("/")) continue;
      if (n.method) mod.routes.push({ owner: n.owner, method: n.method, path });
      else
        for (const target of n.targets)
          mod.mounts.push(mod.toMount(n.owner, path, target));
    }
    for (const route of mod.routes)
      route.path = expand(modules, files, file, route.path);
    for (const mount of mod.mounts)
      mount.prefix = expand(modules, files, file, mount.prefix);
  }
  // The routers a mount's target stands for: the name itself, or, for a
  // function's call or a name holding one, the routers the function returns.
  const routersOf = (
    file: string,
    target: string,
    call: boolean,
    seen: Set<string>,
  ): string[] => {
    const found = localDefinition(modules, files, file, target);
    if (!found || seen.has(`${found} ${call}`)) return [];
    seen.add(`${found} ${call}`);
    const at = found.lastIndexOf("#");
    const home = found.slice(0, at);
    const name = found.slice(at + 1);
    const mod = modules.get(home);
    if (call)
      return (mod?.returns.get(name) ?? []).flatMap((returned) =>
        routersOf(home, returned, false, seen),
      );
    const alias = mod?.aliases.get(name);
    const via = alias ? routersOf(home, alias, true, seen) : [];
    return via.length ? via : [found];
  };
  const parents = new Map<string, { parent: string; prefix: string }[]>();
  for (const [file, mod] of modules)
    for (const mount of mod.mounts) {
      let children: string[];
      if (mount.whole) {
        const found = localDefinition(modules, files, file, mount.target);
        // A plugin defined in the same file can't be told apart from the app.
        if (!found || found.startsWith(`${file}#`)) continue;
        children = [`${found.slice(0, found.lastIndexOf("#"))}#*`];
      } else
        children = routersOf(file, mount.target, mount.call ?? false, new Set());
      for (const child of children) {
        const list = parents.get(child) ?? [];
        list.push({ parent: `${file}#${mount.owner}`, prefix: mount.prefix });
        parents.set(child, list);
      }
    }
  const above = (key: string) => {
    const own = parents.get(key);
    if (own?.length) return own;
    return parents.get(`${key.slice(0, key.lastIndexOf("#"))}#*`) ?? [];
  };
  // The prefix a router was created with, after whatever it is mounted under.
  const created = (key: string): string | undefined => {
    const at = key.lastIndexOf("#");
    return modules.get(key.slice(0, at))?.ownPrefix.get(key.slice(at + 1));
  };
  const prefixes = (key: string, seen: Set<string>): string[] => {
    const up = above(key).filter((p) => !seen.has(p.parent));
    const mounted = up.length
      ? up.flatMap((p) =>
          prefixes(p.parent, new Set([...seen, key])).map((x) =>
            joinPath(x, p.prefix),
          ),
        )
      : [""];
    const own = created(key);
    return own ? mounted.map((m) => joinPath(m, own)) : mounted;
  };
  const out = new Map<string, Fact<{ method: string; path: string }>>();
  for (const [file, mod] of modules)
    for (const route of mod.routes)
      for (const prefix of prefixes(`${file}#${route.owner}`, new Set())) {
        const full = prefix ? joinPath(prefix, route.path) : route.path;
        out.set(`${file} ${route.method} ${full}`, {
          file,
          method: route.method,
          path: full,
        });
      }
  return [...out.values()];
};

// NestJS: `@Controller("users")` on a class, `@Get(":id")` on its methods, and
// one `app.setGlobalPrefix("api")` for the whole app.
const NEST_CONTROLLER = /@Controller\s*(?=\()/g;
const NEST_METHOD =
  /@(Get|Post|Put|Patch|Delete|All|Head|Options)\(\s*(?:(["'`])(.*?)\2\s*|)\)/g;
const NEST_GLOBAL = /\.setGlobalPrefix\(\s*(["'`])(.*?)\1/;
const QUOTED = /(["'`])(.*?)\1/g;
const nestJoin = (...parts: string[]): string =>
  `/${parts
    .map((p) => p.replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/")}`;

const nestRoutes = (code: string): { method: string; path: string }[] => {
  const out: { method: string; path: string }[] = [];
  const starts = [...code.matchAll(NEST_CONTROLLER)];
  starts.forEach((m, i) => {
    const open = m.index + m[0].length;
    const close = closeOf(code, open);
    if (close < 0) return;
    // "users", { path: "users" } or ["users", "people"]; none is the root.
    const arg = code.slice(open + 1, close);
    const inPath = /\bpath\s*:\s*(\[[^\]]*\]|["'`][^"'`]*["'`])/.exec(arg)?.[1];
    const bases = [...(arg.trim().startsWith("{") ? (inPath ?? "") : arg).matchAll(QUOTED)].map(
      (q) => q[2] ?? "",
    );
    const body = code.slice(close, starts.at(i + 1)?.index ?? code.length);
    for (const method of body.matchAll(NEST_METHOD))
      for (const base of bases.length ? bases : [""])
        out.push({
          method: (method[1] ?? "").toUpperCase(),
          path: nestJoin(base, method[3] ?? ""),
        });
  });
  return out;
};

export const routesReader: Reader = (root, files, cache) => {
  const routes: Scan["routes"] = [];
  const routeFiles: Scan["routeFiles"] = [];
  const modules = new Map<string, Module>();
  const nest: { global?: string; routes: Scan["routes"] } = { routes: [] };
  const unreadable = readEach(
    root,
    files,
    readsRoutes,
    (file, text) => {
      if (isNextRoute(file)) {
        for (const match of withoutComments(text).matchAll(NEXT_METHOD)) {
          routes.push({ file, method: match[1] ?? "", path: nextPath(file) });
        }
        return;
      }
      if (text.includes("@nestjs/")) {
        const code = withoutComments(text);
        nest.global ??= NEST_GLOBAL.exec(code)?.[2];
        for (const r of nestRoutes(code)) nest.routes.push({ file, ...r });
      }
      const mod = readModule(text, usesFramework(text));
      modules.set(file, mod);
      if (!mod.routes.length && !mod.mounts.length && IN_ROUTES.test(file))
        routeFiles.push({ file });
    },
    cache,
  );
  routes.push(...mountedRoutes(modules, new Set(files)));
  for (const r of nest.routes)
    routes.push({ ...r, path: nestJoin(nest.global ?? "", r.path) });
  const pageFolders = new Set(
    files
      .filter((f) => IN_ROUTES.test(f) && /\.[jt]sx$/.test(f))
      .map(routesFolder),
  );
  return {
    routes: sortFacts(routes, "path", "method"),
    routeFiles: sortFacts(
      routeFiles.filter((f) => !pageFolders.has(routesFolder(f.file))),
    ),
    unreadable,
  };
};
