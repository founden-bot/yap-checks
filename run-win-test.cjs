const fs = require("fs");
const cp = require("child_process");
const os = require("os");
const path = require("path");

const code =
  fs.readFileSync("yap-words-helper.js", "utf8").replace(/^\.pragma library\s*/m, "") +
  "\nmodule.exports = { buildWindowsAtomicWriteCommand, buildWriteEnvelope, isAtomicWriteSuccess, mergeCustomWords };\n";
fs.writeFileSync("helper_cjs.js", code);
const h = require("./helper_cjs.js");
const ps = h.buildWindowsAtomicWriteCommand();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yap-qown-"));
const dest = path.join(dir, "custom-words.json");

// 1. Create fresh file via Windows PowerShell 5.1 (powershell.exe)
const m1 = h.mergeCustomWords("", ["PostgreSQL", "HIPAA"], false);
const r1 = cp.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
  input: h.buildWriteEnvelope(dest, m1.json),
  encoding: "utf8",
});
console.log("CREATE status:", r1.status, "stdout:", JSON.stringify(r1.stdout), "stderr:", JSON.stringify(r1.stderr));
if (r1.status !== 0 || !h.isAtomicWriteSuccess(r1.stdout)) process.exit(1);

const raw1 = fs.readFileSync(dest);
if (raw1[0] === 0xef && raw1[1] === 0xbb && raw1[2] === 0xbf) {
  console.error("Unexpected UTF-8 BOM");
  process.exit(1);
}
const getAclCmd = `$a = [System.IO.File]::GetAccessControl('${dest}'); "Protected=$($a.AreAccessRulesProtected)"; $a.Access | ForEach-Object { "$($_.IdentityReference.Value):$($_.FileSystemRights):Inherited=$($_.IsInherited)" }`;
const acl1 = cp.execFileSync("powershell.exe", ["-NoProfile", "-Command", getAclCmd], { encoding: "utf8" });
console.log("ACL after create:\n" + acl1);
if (!acl1.includes("Protected=True")) {
  console.error("ACL inheritance was not disabled after create!");
  process.exit(1);
}

// 2. Grant Everyone:Read on existing destination, then replace and verify Replace + Set-Acl strips Everyone and preserves terms
const loosenCmd = `$a = [System.IO.File]::GetAccessControl('${dest}'); $a.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule('Everyone','Read','Allow'))); [System.IO.File]::SetAccessControl('${dest}', $a)`;
cp.execFileSync("powershell.exe", ["-NoProfile", "-Command", loosenCmd]);

const existing = fs.readFileSync(dest, "utf8");
const m2 = h.mergeCustomWords(existing, ["Nextcloud"], true);
const r2 = cp.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
  input: h.buildWriteEnvelope(dest, m2.json),
  encoding: "utf8",
});
console.log("REPLACE status:", r2.status, "stdout:", JSON.stringify(r2.stdout), "stderr:", JSON.stringify(r2.stderr));
if (r2.status !== 0 || !h.isAtomicWriteSuccess(r2.stdout)) process.exit(1);

const parsed = JSON.parse(fs.readFileSync(dest, "utf8"));
console.log("Final words:", parsed.words.map((w) => w.word));
if (parsed.words.length !== 3) {
  console.error("Expected 3 words");
  process.exit(1);
}
const acl2 = cp.execFileSync("powershell.exe", ["-NoProfile", "-Command", getAclCmd], { encoding: "utf8" });
console.log("ACL after replace:\n" + acl2);
if (acl2.includes("Everyone") || !acl2.includes("Protected=True")) {
  console.error("Permissive ACL leaked after replace!");
  process.exit(1);
}
const leftover = fs.readdirSync(dir).filter((f) => f !== "custom-words.json");
console.log("Leftover temp/bak files:", leftover);
if (leftover.length > 0) {
  console.error("Leftover files found:", leftover);
  process.exit(1);
}
console.log("ALL WINDOWS PS5.1 ATOMIC WRITE + ACL CHECKS PASSED");
