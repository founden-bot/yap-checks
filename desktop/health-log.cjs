const fs = require('node:fs');
const path = require('node:path');
module.exports = function healthLog(file) {
  const fields = ['event','reason','at','state','gesture','locked','backend','routeReason','appVersion','freeDiskMB','prepareMs','primaryPrepareMs','inferenceMs','detectionMs','recognitionMs','audioMs','startupMs','policyMs','authorizationMs','formattingMs','microphoneMs','contextMs','workletMs','operation','helperMs','focusMs','focusAttempts','axError','systemAxError','manualAxError','enhancedAxError','fieldKind','appKind','editable','fieldMoved','stage','outcome','memoryMB','pressure','thermal','cpu','stateAgeMs','heartbeatAgeMs','memoryLimitMB','disabled','recovering','firstAudioMs','native','busyMs','samples','peak','heldMs','unusedMs','wakeMs','early','button','deviceCode','mode','device','hr','targetVersion','plan','count'];
  let entries = [];
  let writing = null, revision = 0, written = 0;
  try {
    if (fs.statSync(file).size < 256000) {
      const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(previous)) entries = retain(previous.map(clean));
    }
  } catch { /* No log yet, or an interrupted write. */ }
  function clean(row) { return Object.fromEntries(fields.filter(key => ['string','number','boolean'].includes(typeof row?.[key])).map(key => [key, typeof row[key] === 'string' ? row[key].slice(0,80) : row[key]])); }
  function retain(rows) {
    const counts = {};
    return rows.slice().reverse().filter(row => {
      const kind = ['speech-timing','capture-startup','capture-native','delivery'].includes(row.event) ? row.event : ['input-stop','input-cancel','input-escape','input-device'].includes(row.event) ? 'key' : ['launch','shutdown','session-end'].includes(row.event) ? 'run' : 'other';
      counts[kind] = (counts[kind] || 0) + 1;
      return counts[kind] <= 100;
    }).reverse();
  }
  function save() {
    if (writing) return writing;
    writing = Promise.resolve().then(async () => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      while (written !== revision) {
        const current = revision;
        await fs.promises.writeFile(file + '.tmp', JSON.stringify(entries), { mode: 0o600 });
        await fs.promises.rename(file + '.tmp', file);
        written = current;
      }
    }).catch(() => { written = revision; /* Retry with the next event if disk is full. */ })
      .finally(() => { writing = null; if (written !== revision) void save(); });
    return writing;
  }
  function record(row) {
    entries.push(clean(row)); entries = retain(entries); revision++;
    void save();
  }
  function recordNow(row) {
    entries.push(clean(row)); entries = retain(entries); revision++;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file + '.now', JSON.stringify(entries), { mode: 0o600 });
      fs.renameSync(file + '.now', file);
      written = revision;
    } catch { void save(); }
  }
  return { record, recordNow, entries: () => entries, flush: () => writing || Promise.resolve() };
};

module.exports.previousEnd = function previousEnd(entries) {
  const launch = entries.map(row => row.event).lastIndexOf('launch');
  if (launch < 0) return null;
  return entries.slice(launch + 1).some(row => row.event === 'shutdown' || row.event === 'session-end') ? 'clean' : 'unexpected';
};
