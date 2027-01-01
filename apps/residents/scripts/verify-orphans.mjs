#!/usr/bin/env node
// Is there a mechanism no resident can reach, or that nothing sets going any more?
//
//   pnpm --filter @aivilization/residents verify:orphans      after verify:loops and the rehearsals
//
// Every kind of event the code declares has to be committed, and every part of the state has to
// hold something, and every act of every tool has to be done with every argument it takes, in at
// least one of the offline towns (`.local/seen`). What cannot be there is in
// never-offline.mjs with its reason. What is said there never to happen and does is a fault as
// well: the list tells the truth or it is of no use. A refusal with words that no code gives is a
// fault too.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { NEVER_OFFLINE } from './never-offline.mjs';
import { SEEN_DIR } from './seen.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const HELD = ['OpenSocietyState', 'WorldProjection', 'WorldAgentState', 'WorldEnterpriseState'];

// A package that is gone may have left its built output behind.
const PACKAGES = readdirSync(join(ROOT, 'packages'))
  .map((name) => join('packages', name, 'src'))
  .filter((dir) => existsSync(join(ROOT, dir)));

const sources = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /(?<!\.test|\.d)\.ts$/u.test(entry.name) ? [path] : [];
  });

/** name -> where: the keys of `*EventPayloadByType`, the `type` words of `*Event`, the state. */
function declared() {
  const found = new Map();
  const literals = (type) =>
    ts.isUnionTypeNode(type)
      ? type.types.flatMap(literals)
      : ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)
        ? [type.literal.text]
        : [];
  for (const dir of [...PACKAGES, 'apps/worker/src/openSociety'])
    for (const path of sources(join(ROOT, dir))) {
      const text = readFileSync(path, 'utf8');
      const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
      for (const statement of file.statements) {
        if (!ts.isTypeAliasDeclaration(statement) && !ts.isInterfaceDeclaration(statement))
          continue;
        const name = statement.name.text;
        const note = (what) => found.set(what, `${relative(ROOT, path)} ${name}`);
        const eachMember = (node, act) => {
          if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node))
            node.members.forEach(act);
          else if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node))
            node.types.forEach((one) => eachMember(one, act));
        };
        const body = ts.isInterfaceDeclaration(statement) ? statement : statement.type;
        if (/EventPayloadByType$/u.test(name)) eachMember(body, (one) => note(one.name.text));
        else if (/Events?$/u.test(name))
          eachMember(body, (one) => {
            if (one.name?.text === 'type' && one.type) literals(one.type).forEach(note);
          });
        else if (HELD.includes(name)) eachMember(body, (one) => note(`${name}.${one.name.text}`));
      }
    }
  return found;
}

/** The refusals declared in a `RefusalCatalog` whose code stands in no source but their words. */
function unsaid() {
  const paths = [...PACKAGES, 'apps/worker/src'].flatMap((dir) => sources(join(ROOT, dir)));
  const wordsOnly = (path) => path.endsWith('refusals.ts');
  const said = paths
    .filter((path) => !wordsOnly(path))
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n');
  const codes = [];
  const visit = (node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'RefusalCatalog')
      for (const one of node.members) codes.push(one.name.text);
    else ts.forEachChild(node, (child) => void visit(child));
  };
  for (const path of paths.filter(wordsOnly))
    visit(ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest));
  return codes.filter((code) => !["'", '"', '`'].some((q) => said.includes(`${q}${code}${q}`)));
}

const seen = new Set();
const askable = new Map();
for (const name of readdirSync(SEEN_DIR)) {
  const left = JSON.parse(readFileSync(join(SEEN_DIR, name), 'utf8'));
  for (const one of [...left.events, ...left.slots, ...left.asked]) seen.add(one);
  for (const one of left.askable) askable.set(one, 'toolContract.ts TOOL_ACTIONS');
}
const excused = new Map();
for (const { what, ...one } of NEVER_OFFLINE) for (const name of what) excused.set(name, one);

const known = new Map([...declared(), ...askable]);
const faults = [
  ...[...known]
    .filter(([one]) => !seen.has(one) && !excused.has(one))
    .map(([one, where]) => `${one} (${where}) never happened in any offline town`),
  ...[...excused.keys()]
    .filter((one) => !known.has(one))
    .map((one) => `never-offline.mjs names ${one}, which is not declared any more`),
  ...[...excused]
    .filter(([one, { sometimes }]) => !sometimes && known.has(one) && seen.has(one))
    .map(([one, { why }]) => `${one} did happen; never-offline.mjs says: ${why}`),
  ...unsaid().map((one) => `refusal '${one}' has words and nothing says it`),
];
for (const fault of faults.sort()) process.stdout.write(`${fault}\n`);
process.stdout.write(
  `verify:orphans: ${known.size} declared, ${excused.size} excused, ${faults.length} faults\n`,
);
if (faults.length > 0) process.exitCode = 1;
