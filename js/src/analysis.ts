// What a compile result means for quartz (docs/index-format.md, "When a
// compile needs packages").

import { missingFileCandidates, texErrors, type TexError } from './log';
import { dependencyClosure, type IndexPackage, type ReleaseArchive, type ScopeTable } from './scope';

export interface PackageNeed {
  name: string;
  revision: number;
  // The archive that quartz downloads: the release's archive if there is
  // one, else TeX Live's archive.
  bytes: number;
  sha512: string;
  // Present if the release hosts the package. Without it, the package comes
  // from the TeX Live mirrors (a mirror package): show a warning.
  releaseArchive: ReleaseArchive | null;
}

export type Outcome =
  | { status: 'ok' }
  | { status: 'needsPackages'; packages: PackageNeed[]; missingFiles: string[] }
  | { status: 'needsScope'; scope: 'full'; missingFiles: string[] }
  | { status: 'error'; errors: TexError[] };

export function packageNeed(name: string, packageEntry: IndexPackage): PackageNeed {
  const releaseArchive = packageEntry.releaseArchive ?? null;
  return {
    name,
    revision: packageEntry.revision,
    bytes: releaseArchive ? releaseArchive.bytes : packageEntry.archiveBytes,
    sha512: releaseArchive ? releaseArchive.sha512 : packageEntry.sha512,
    releaseArchive,
  };
}

// The packages that a compile read and that the release does not host.
export function mirrorPackages(packagesRead: string[], scope: ScopeTable): string[] {
  return packagesRead.filter((name) => !scope.packages.get(name)?.releaseArchive);
}

// succeeded: the compile made a PDF with exit code 0.
// isInstalled: whether a package is in the package cache.
// fullScopeHas: for the medium scope, whether the full scope has a file name
// (it can load index-full-extra.json). Not used in the full scope.
// terminal: TeX's terminal output, for a failure without a log.
export function analyzeCompile(
  { succeeded, log, terminal = null }: { succeeded: boolean; log: string | null; terminal?: string | null },
  scope: ScopeTable,
  isInstalled: (packageName: string) => boolean,
  fullScopeHas: ((fileName: string) => boolean) | null,
): Outcome {
  if (succeeded) return { status: 'ok' };
  const needed = new Set<string>();
  const missingFiles: string[] = [];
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
      needed.add(owners[0]);
      missingFiles.push(name);
      break;
    }
    if (!found && scope.scope === 'medium' && fullScopeHas) {
      const name = candidates.find(fullScopeHas);
      if (name) {
        onlyInFullScope = true;
        missingFiles.push(name);
      }
    }
  }
  if (needed.size) {
    const packages = dependencyClosure(needed, scope.packages)
      .filter((name) => !isInstalled(name))
      .map((name) => packageNeed(name, scope.packages.get(name) as IndexPackage));
    return { status: 'needsPackages', packages, missingFiles };
  }
  if (onlyInFullScope) return { status: 'needsScope', scope: 'full', missingFiles };
  const errors = texErrors(log);
  if (!errors.length) {
    // No error in the log, or no log: TeX stopped before it could write one
    // (for example a format that does not load). Its terminal output says why.
    const lastLines = (terminal ?? '').trim().split('\n').slice(-5).join('\n');
    errors.push({ message: lastLines || 'the compile failed, and TeX gave no message', line: null, context: '' });
  }
  return { status: 'error', errors };
}
