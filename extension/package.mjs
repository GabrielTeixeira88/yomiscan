// The Chrome Web Store package: a clean release build of dist/, the store checks
// (tools/store-checks.mjs: no remote code, manifest, icons, licenses, size), then a reproducible
// ZIP (fixed order and dates, in the layout the store accepts) and a JSON report. Exit status 1 if
// any check fails.
//   node package.mjs [--out <folder>]     (default ../.cache/store-package)
import {execFileSync} from "node:child_process";
import {mkdir, readFile, rm, writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import path from "node:path";
import {crc32, deflateRawSync} from "node:zlib";
import {checkPackage, files} from "./tools/store-checks.mjs";

const args = process.argv.slice(2), at = args.indexOf("--out");
const out = path.resolve(at >= 0 ? args[at + 1] : "../.cache/store-package");

await rm("dist", {recursive: true, force: true});
execFileSync(process.execPath, ["build.mjs", "--release"], {stdio: "inherit"});
const problems = checkPackage("dist");
if (problems.length) {
  console.error("The package fails the store checks:\n- " + problems.join("\n- "));
  process.exit(1);
}

/** 2026-01-01 00:00 as a DOS date: one fixed date, so equal inputs give equal bytes. */
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/**
 * A ZIP in the layout the Chrome Web Store accepted on 2026-11-28 (it rejected an earlier layout
 * with "No manifest found in package"): manifest.json first, then an entry for every folder, then
 * the files in name order; DOS "made by" with Python zipfile's attributes; the UTF-8 flag only for
 * non-ASCII names; files deflated, folders stored.
 */
function zip(entries) {
  const manifest = entries.find(e => e.name === "manifest.json");
  if (!manifest) throw new Error("The package has no manifest.json at its root");
  const folders = [...new Set(entries.flatMap(({name}) =>
    name.split("/").slice(0, -1).map((_, k, parts) => parts.slice(0, k + 1).join("/") + "/")))].sort();
  const ordered = [manifest, ...folders.map(name => ({name, data: null})), ...entries.filter(e => e !== manifest)];
  const local = [], central = [];
  let offset = 0;
  for (const {name, data} of ordered) {
    const nameBytes = Buffer.from(name, "utf8"), flags = /[^\x20-\x7e]/.test(name) ? 0x0800 : 0;
    const method = data ? 8 : 0, packed = data ? deflateRawSync(data, {level: 9}) : Buffer.alloc(0);
    const crc = data ? crc32(data) : 0, size = data ? data.length : 0;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(flags, 6);
    header.writeUInt16LE(method, 8); header.writeUInt16LE(0, 10); header.writeUInt16LE(DOS_DATE, 12);
    header.writeUInt32LE(crc, 14); header.writeUInt32LE(packed.length, 18); header.writeUInt32LE(size, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0); record.writeUInt16LE(20, 4); record.writeUInt16LE(20, 6);  // made by DOS, 2.0
    record.writeUInt16LE(flags, 8); record.writeUInt16LE(method, 10); record.writeUInt16LE(0, 12); record.writeUInt16LE(DOS_DATE, 14);
    record.writeUInt32LE(crc, 16); record.writeUInt32LE(packed.length, 20); record.writeUInt32LE(size, 24);
    record.writeUInt16LE(nameBytes.length, 28); record.writeUInt32LE((0o600 << 16) >>> 0, 38); record.writeUInt32LE(offset, 42);
    local.push(header, nameBytes, packed); central.push(record, nameBytes);
    offset += header.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(ordered.length, 8); end.writeUInt16LE(ordered.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

const names = files("dist");
const entries = await Promise.all(names.map(async name => ({name, data: await readFile(path.join("dist", name))})));
const manifest = JSON.parse(entries.find(e => e.name === "manifest.json").data.toString("utf8"));
const archive = zip(entries);
await mkdir(out, {recursive: true});
const file = path.join(out, `yomiscan-extension-${manifest.version}.zip`);
await writeFile(file, archive);
const report = {version: manifest.version, zip: path.basename(file), zip_bytes: archive.length,
  sha256: createHash("sha256").update(archive).digest("hex"),
  unpacked_bytes: entries.reduce((total, e) => total + e.data.length, 0), files: entries.length,
  largest: [...entries].sort((a, b) => b.data.length - a.data.length).slice(0, 5).map(e => ({name: e.name, bytes: e.data.length})),
  checks: ["manifest (MV3, name, description, version, permissions as listed)", "icons 16/32/48/128",
    "no remotely hosted code (scripts, imports, importScripts, remote .js/.wasm)", "pages load only packaged files",
    "no source maps or other file types", "LICENSE.txt and THIRD-PARTY-NOTICES.txt", "size budget"]};
await writeFile(path.join(out, "store-package-report.json"), JSON.stringify(report, null, 1) + "\n");
console.log(JSON.stringify(report, null, 1));
