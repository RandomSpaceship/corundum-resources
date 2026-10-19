// What a compile result means for quartz (docs/plans/dependency-closures.md,
// "The `needs` result").

import { missingFileCandidates, texErrors, type TexError } from './log';
import type { IndexPackage, ScopeTable } from './scope';

// Why a package is in a `needs` result, in order of priority:
// log: TeX stopped because a file of it was missing;
// loads: a measured record of another package lists it;
// depends: the `depends` closure of another package lists it.
// (The scan of the preamble adds 'scan', before 'log'.)
export type NeedReason = 'log' | 'loads' | 'depends';

export interface PackageNeed {
  name: string;
  reason: NeedReason;
  // For 'log': the file names that caused it.
  files?: string[];
  // For 'loads' and 'depends': one package that needs it (the first that
  // the library found). The app can follow the chain back to a file.
  requiredBy?: string;
}

export type Outcome =
  | { status: 'ok' }
  // packages: install them, call packagesInstalled(), and compile again.
  // files: file names that no loaded index has.
  // errors: TeX's errors, for when no scope has the files.
  | { status: 'needs'; packages: PackageNeed[]; files: string[]; errors: TexError[] }
  | { status: 'needsScope'; scope: 'full'; missingFiles: string[] }
  | { status: 'error'; errors: TexError[] };

export interface AnalysisContext {
  // Whether a package is in the package cache.
  isInstalled: (packageName: string) => boolean;
  // The packages that have files in the preloaded bundle. A closure does not
  // list them: the bundle has the files that their usual documents read. If
  // a document needs another file of one of them, the log names it.
  bundlePackages?: ReadonlySet<string>;
  // For the medium scope: whether the full scope has a file name (the worker
  // can load index-full-extra.json). Not used in the full scope.
  fullScopeHas?: ((fileName: string) => boolean) | null;
}

const REASON_ORDER: NeedReason[] = ['log', 'loads', 'depends'];

// The measured set for a missing file: the file's own record, else its
// package's record. Null if the package was not measured.
function measuredLoads(packageEntry: IndexPackage, fileName: string): string[] | null {
  for (const relativePath in packageEntry.files) {
    const file = packageEntry.files[relativePath];
    if (typeof file !== 'number' && relativePath.endsWith('/' + fileName)) return file.loads;
  }
  return packageEntry.loads ?? null;
}

// The packages that the missing files need. `direct` has the package of
// each missing file, with the file names. Lookup for each file: its record,
// else its package's record, else the `depends` closure of its package. A
// measured package in a `depends` closure adds its record, and the closure
// does not go further through it (a record is the complete set).
export function packageNeeds(direct: Map<string, string[]>, scope: ScopeTable,
  { isInstalled, bundlePackages = new Set() }: AnalysisContext): PackageNeed[] {
  const needs = new Map<string, PackageNeed>();
  const add = (need: PackageNeed) => {
    const existing = needs.get(need.name);
    if (!existing || REASON_ORDER.indexOf(need.reason) < REASON_ORDER.indexOf(existing.reason)) needs.set(need.name, need);
  };
  for (const [name, files] of direct) add({ name, reason: 'log', files });
  const addLoads = (loads: string[], requiredBy: string) => {
    for (const name of loads) add({ name, reason: 'loads', requiredBy });
  };
  for (const [name, files] of direct) {
    const packageEntry = scope.packages.get(name) as IndexPackage;
    const fileSets = files.map((fileName) => measuredLoads(packageEntry, fileName));
    for (const loads of fileSets) if (loads) addLoads(loads, name);
    if (fileSets.every((loads) => loads)) continue;
    // Not measured: walk the depends closure, breadth first, so that
    // requiredBy is the nearest package.
    const visited = new Set([name]);
    const pending = [name];
    while (pending.length) {
      const parent = pending.shift() as string;
      for (const dependency of scope.packages.get(parent)?.depends ?? []) {
        if (visited.has(dependency) || !scope.packages.has(dependency)) continue;
        visited.add(dependency);
        add({ name: dependency, reason: 'depends', requiredBy: parent });
        const dependencyEntry = scope.packages.get(dependency) as IndexPackage;
        if (dependencyEntry.loads) addLoads(dependencyEntry.loads, dependency);
        else pending.push(dependency);
      }
    }
  }
  return [...needs.values()]
    .filter((need) => !isInstalled(need.name) && (need.reason === 'log' || !bundlePackages.has(need.name)))
    .sort((a, b) => REASON_ORDER.indexOf(a.reason) - REASON_ORDER.indexOf(b.reason) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// succeeded: the compile made a PDF with exit code 0.
// terminal: TeX's terminal output, for a failure without a log.
export function analyzeCompile(
  { succeeded, log, terminal = null }: { succeeded: boolean; log: string | null; terminal?: string | null },
  scope: ScopeTable,
  context: AnalysisContext,
): Outcome {
  if (succeeded) return { status: 'ok' };
  const { isInstalled, fullScopeHas = null } = context;
  const direct = new Map<string, string[]>();
  const unknownFiles: string[] = [];
  let onlyInFullScope = false;
  // A fatal pdfTeX error (for example a missing Type 1 font) can be only in
  // the terminal output.
  const seen = new Set<string>();
  for (const candidates of missingFileCandidates(`${log ?? ''}\n${terminal ?? ''}`)) {
    // The log and the terminal output usually report the same file.
    const key = candidates.join('\n');
    if (seen.has(key)) continue;
    seen.add(key);
    let found = false;
    for (const name of candidates) {
      const owners = scope.packagesWithFileName(name);
      if (!owners.length) continue;
      found = true;
      // Most names have one package. If several have it, and one is already
      // installed, the missing file is not the reason.
      if (owners.some(isInstalled)) break;
      direct.set(owners[0], [...(direct.get(owners[0]) ?? []), name]);
      break;
    }
    if (!found) {
      const name = fullScopeHas && scope.scope === 'medium' ? candidates.find(fullScopeHas) : undefined;
      if (name) onlyInFullScope = true;
      unknownFiles.push(name ?? candidates[0]);
    }
  }
  const errors = texErrors(log);
  if (direct.size) return { status: 'needs', packages: packageNeeds(direct, scope, context), files: unknownFiles, errors };
  if (onlyInFullScope) return { status: 'needsScope', scope: 'full', missingFiles: unknownFiles.filter((name) => fullScopeHas?.(name)) };
  if (!errors.length) {
    // No error in the log, or no log: TeX stopped before it could write one
    // (for example a format that does not load). Its terminal output says why.
    const lastLines = (terminal ?? '').trim().split('\n').slice(-5).join('\n');
    errors.push({ message: lastLines || 'the compile failed, and TeX gave no message', line: null, context: '' });
  }
  return { status: 'error', errors };
}
