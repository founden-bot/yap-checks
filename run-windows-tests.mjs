import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";

const helperSrc = fs
  .readFileSync(path.join(process.cwd(), "yap-offline-dictation/yap-words-helper.js"), "utf8")
  .replace(/^\.pragma library\s*/m, "");

const helper = {};
vm.runInNewContext(
  helperSrc +
    "\nObject.assign(this, { cleanTerm, extractTermsFromNote, mergeCustomWords, candidateDataDirs, parseLatestDictation, buildWindowsEnvReadCommand, parseWindowsEnvOutput, parseAtomicWriteOutcome, isAtomicWriteSuccess, formatAtomicWriteErrorMessage, buildWindowsAtomicWriteCommand, buildWriteEnvelope });",
  helper
);

// 1. Local unit checks (cross-platform)
const envSample = helper.buildWriteEnvelope(
  "C:\\Users\\Jürgen\\AppData\\Roaming\\Yap\\custom-words.json",
  JSON.stringify({ words: [{ word: "São Paulo", heard: ["Krstić"] }], declined: [] }) + "\n"
);
assert.equal(/[^\x00-\x7f]/.test(envSample), false, "Envelope must be pure ASCII to survive any OEM code page");
assert.equal(helper.parseAtomicWriteOutcome("YAP_WRITE_OK\r\n").ok, true);
assert.equal(helper.parseAtomicWriteOutcome("YAP_WRITE_RESTORED:boom\r\n").status, "restored");
assert.equal(
  helper.parseAtomicWriteOutcome("YAP_WRITE_BACKUP_RETAINED:C:\\Yap\\.custom-words.x.tmp.bak|locked\r\n").backupPath,
  "C:\\Yap\\.custom-words.x.tmp.bak"
);
assert.equal(helper.parseAtomicWriteOutcome("unexpected error").status, "unknown");
assert.equal(helper.formatAtomicWriteErrorMessage(helper.parseAtomicWriteOutcome("unexpected error")).includes("left unchanged"), false);

if (process.platform !== "win32") {
  console.log("Local non-Windows helper checks passed.");
  process.exit(0);
}

// 2. Real Windows PowerShell 5.1 end-to-end verification
const root = fs.mkdtempSync(path.join(os.tmpdir(), "yap-qown-"));
const unicodeDir = path.join(root, "Jürgen_Łukasz_日本語", "Yap");
const dest = path.join(unicodeDir, "custom-words.json");

function runPs(psScript, stdinText, extraEnv = {}) {
  const res = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
    input: stdinText,
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
  });
  return { status: res.status, stdout: res.stdout || "", stderr: res.stderr || "" };
}

function inspectAcl(filePath) {
  const cmd = "$utf8=New-Object System.Text.UTF8Encoding($false); $rd=New-Object System.IO.StreamReader([Console]::OpenStandardInput(),$utf8); $p=($rd.ReadToEnd()|ConvertFrom-Json).dest; $rd.Dispose(); $a=[System.IO.File]::GetAccessControl($p); @{ protected = $a.AreAccessRulesProtected; rules = @($a.Access | ForEach-Object { $_.IdentityReference.Value + ':' + $_.FileSystemRights }) } | ConvertTo-Json -Compress";
  const r = runPs(cmd, helper.buildWriteEnvelope(filePath, "{}"));
  assert.equal(r.status, 0, "GetAccessControl failed: " + r.stderr);
  return JSON.parse(r.stdout.trim());
}

try {
  // Test A: Non-ASCII env var resolution (USERPROFILE & APPDATA with Unicode)
  const fakeHome = path.join(root, "Jürgen_Łukasz_日本語");
  const fakeAppData = path.join(fakeHome, "AppData", "Roaming");
  const envRes = runPs(helper.buildWindowsEnvReadCommand(), "", { USERPROFILE: fakeHome, APPDATA: fakeAppData });
  assert.equal(envRes.status, 0, "Env read failed: " + envRes.stderr);
  const parsedEnv = helper.parseWindowsEnvOutput(envRes.stdout);
  assert.equal(parsedEnv.home, fakeHome, "Unicode USERPROFILE must round-trip losslessly");
  assert.equal(parsedEnv.appData, fakeAppData, "Unicode APPDATA must round-trip losslessly");
  console.log("PASS Test A: Non-ASCII USERPROFILE/APPDATA resolution");

  // Test B: Fresh create with non-ASCII directory and non-ASCII terms
  const initialMerged = helper.mergeCustomWords("", ["São Paulo", "Krstić", "München"], false);
  const createRes = runPs(helper.buildWindowsAtomicWriteCommand(), helper.buildWriteEnvelope(dest, initialMerged.json));
  assert.equal(createRes.status, 0, "Create failed: " + createRes.stdout + createRes.stderr);
  assert.equal(helper.parseAtomicWriteOutcome(createRes.stdout).ok, true);
  const rawCreateBytes = fs.readFileSync(dest);
  assert.notEqual(rawCreateBytes[0], 0xef, "Must be UTF-8 without BOM");
  const createdJson = JSON.parse(rawCreateBytes.toString("utf8"));
  assert.deepEqual(
    createdJson.words.map((w) => w.word),
    ["São Paulo", "Krstić", "München"]
  );
  const createAcl = inspectAcl(dest);
  assert.equal(createAcl.protected, true, "Created file must have protected ACL");
  assert.equal(createAcl.rules.some((r) => /Everyone/i.test(r)), false, "Everyone must not be in ACL");
  assert.deepEqual(fs.readdirSync(unicodeDir), ["custom-words.json"], "Zero leftover temp/bak files after create");
  console.log("PASS Test B: Fresh create in non-ASCII path with non-ASCII terms + protected ACL");

  // Test C: Replace existing file that has permissive Everyone:FullControl ACL + extra fields + 2500 declined
  const grantEveryone = runPs(
    "$utf8=New-Object System.Text.UTF8Encoding($false); $rd=New-Object System.IO.StreamReader([Console]::OpenStandardInput(),$utf8); $p=($rd.ReadToEnd()|ConvertFrom-Json).dest; $rd.Dispose(); $a=[System.IO.File]::GetAccessControl($p); $a.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule('Everyone','FullControl','Allow'))); [System.IO.File]::SetAccessControl($p, $a)",
    helper.buildWriteEnvelope(dest, "{}")
  );
  assert.equal(grantEveryone.status, 0, "Grant Everyone failed: " + grantEveryone.stderr);
  assert.equal(inspectAcl(dest).rules.some((r) => /Everyone/i.test(r)), true, "Setup: Everyone rule present");

  const richOriginal = JSON.stringify({
    schemaVersion: 2,
    words: [{ word: "Krstić", heard: ["ker stitch"], note: "keep" }],
    declined: Array.from({ length: 2500 }, (_, i) => ({ word: "w" + i, heard: "h" + i })),
  }) + "\n";
  fs.writeFileSync(dest, richOriginal, "utf8");

  const replacedMerged = helper.mergeCustomWords(fs.readFileSync(dest, "utf8"), ["Düsseldorf", "Zürich", "krstić"], true);
  const replaceRes = runPs(helper.buildWindowsAtomicWriteCommand(), helper.buildWriteEnvelope(dest, replacedMerged.json));
  assert.equal(replaceRes.status, 0, "Replace failed: " + replaceRes.stdout + replaceRes.stderr);
  assert.equal(helper.parseAtomicWriteOutcome(replaceRes.stdout).ok, true);
  const replacedJson = JSON.parse(fs.readFileSync(dest, "utf8"));
  assert.equal(replacedJson.schemaVersion, 2);
  assert.equal(replacedJson.declined.length, 2500);
  assert.deepEqual(
    replacedJson.words.map((w) => w.word),
    ["Krstić", "Düsseldorf", "Zürich"]
  );
  const replaceAcl = inspectAcl(dest);
  assert.equal(replaceAcl.protected, true, "Replaced file must have protected ACL");
  assert.equal(replaceAcl.rules.some((r) => /Everyone/i.test(r)), false, "Everyone must be stripped on replace");
  assert.deepEqual(fs.readdirSync(unicodeDir), ["custom-words.json"], "Zero leftover temp/bak files after replace");
  console.log("PASS Test C: Replace permissive-ACL file with non-ASCII terms + ACL locked at publication");

  // Test D: Failure path 1 - Post-move SetAccessControl failure automatically restores exact original from backup (YAP_WRITE_RESTORED)
  const beforeFailBytes = fs.readFileSync(dest, "utf8");
  const failingAclCmd = helper
    .buildWindowsAtomicWriteCommand()
    .replace("[System.IO.File]::SetAccessControl($dest, $acl)", "throw 'Simulated SetAccessControl failure'");
  const nextPayload = JSON.stringify({ words: [{ word: "ShouldRollback", heard: [] }], declined: [] }) + "\n";
  const failRestoreRes = runPs(failingAclCmd, helper.buildWriteEnvelope(dest, nextPayload));
  assert.notEqual(failRestoreRes.status, 0);
  const restoreOutcome = helper.parseAtomicWriteOutcome(failRestoreRes.stdout);
  assert.equal(restoreOutcome.status, "restored", "Expected restored outcome, got: " + failRestoreRes.stdout);
  assert.equal(fs.readFileSync(dest, "utf8"), beforeFailBytes, "Original file content must be fully restored");
  assert.deepEqual(fs.readdirSync(unicodeDir), ["custom-words.json"], "Zero leftover tmp/bak/failed files after clean restore");
  console.log("PASS Test D: Failure path automatically restores original from backup (YAP_WRITE_RESTORED)");

  // Test E: Failure path 2 - When rollback itself cannot move backup back to dest, backup is RETAINED intact (YAP_WRITE_BACKUP_RETAINED)
  const failingBothCmd = helper
    .buildWindowsAtomicWriteCommand()
    .replace(
      "[System.IO.File]::SetAccessControl($dest, $acl)",
      "throw 'Simulated post-publish failure'"
    )
    .replace(
      "if (Test-Path -LiteralPath $dest) { [System.IO.File]::Move($dest, $failed) }",
      "throw 'Simulated rollback destination locked'"
    );
  const failRetainRes = runPs(failingBothCmd, helper.buildWriteEnvelope(dest, nextPayload));
  assert.notEqual(failRetainRes.status, 0);
  const retainOutcome = helper.parseAtomicWriteOutcome(failRetainRes.stdout);
  assert.equal(retainOutcome.status, "backup_retained", "Expected backup_retained outcome, got: " + failRetainRes.stdout);
  assert.ok(retainOutcome.backupPath, "Backup path must be reported");
  assert.equal(fs.existsSync(retainOutcome.backupPath), true, "Backup file must be retained on disk");
  assert.equal(fs.readFileSync(retainOutcome.backupPath, "utf8"), beforeFailBytes, "Retained backup must hold exact original bytes");
  console.log("PASS Test E: Unrecoverable rollback retains intact backup and reports exact path (YAP_WRITE_BACKUP_RETAINED)");

  console.log("ALL 5 WINDOWS POWERSHELL 5.1 TESTS PASSED.");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
