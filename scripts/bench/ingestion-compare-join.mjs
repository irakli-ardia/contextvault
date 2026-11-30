// Joins `groupSession().runs` to `loadDirectory().entries` by exact `file`, never by array index
// (grouped runs are chronological, entries are sorted by name). Pure and non-throwing: every
// ambiguity becomes an explicit association failure and nothing is dropped or guessed. A file that
// is duplicated on either side is never paired; it is reported once per side.

const note = (code, detail) => ({ code, detail });
const fileOf = (x) => (x !== null && typeof x === "object" ? x.file : undefined);
const validFile = (f) => typeof f === "string" && f !== "";
const shown = (f) => (typeof f === "string" ? f.slice(0, 80) : typeof f);

/** Files of `list` grouped by name; an unusable file name is reported into `failures`. */
function indexByFile(list, side, failures) {
  const byFile = new Map();
  for (const item of list) {
    const file = fileOf(item);
    if (validFile(file)) byFile.set(file, [...(byFile.get(file) ?? []), item]);
    else failures.push(note("file-identity-invalid", `${side}: ${shown(file)}`));
  }
  return byFile;
}

const repeated = (byFile, code) =>
  [...byFile].filter(([, items]) => items.length > 1).map(([file]) => note(code, file));

/** `{ pairs: [{ file, run, entry }], failures }`; pairs follow the order of `runs`. */
export function joinByFile(runs, entries) {
  const failures = [];
  const byRun = indexByFile(Array.isArray(runs) ? runs : [], "grouped", failures);
  const byEntry = indexByFile(Array.isArray(entries) ? entries : [], "loader", failures);
  failures.push(...repeated(byEntry, "duplicate-loader-file"));
  failures.push(...repeated(byRun, "duplicate-grouped-file"));
  const pairs = [];
  for (const [file, [run, ...extra]] of byRun) {
    const found = byEntry.get(file);
    if (found === undefined) failures.push(note("missing-loader-entry", file));
    else if (extra.length === 0 && found.length === 1) pairs.push({ file, run, entry: found[0] });
  }
  for (const file of byEntry.keys())
    if (!byRun.has(file)) failures.push(note("orphan-loader-entry", file));
  return { pairs, failures };
}
