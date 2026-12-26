const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { LONG_MAX_MS, wavHeader, repairWavFile } = require('./long-recording.cjs');
const TYPING_WORDS_PER_MINUTE = 40; // A visible comparison assumption, not a measured typing speed.
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
function countWords(text) {
  let count = 0;
  for (const part of segmenter.segment(text)) if (part.isWordLike) count++;
  return count;
}
function validDuration(value) {
  return Number.isFinite(value) && value >= 0 && value <= LONG_MAX_MS ? Math.round(value) : null;
}

module.exports = function openHistory(filename) {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const audioDir = path.join(path.dirname(filename), 'audio');
  fs.mkdirSync(audioDir, { recursive: true, mode: 0o700 });
  const audioPath = name => path.join(audioDir, path.basename(name));
  const unlinkAudio = name => { if (name) fs.rmSync(audioPath(name), { force: true }); };
  const db = new DatabaseSync(filename);
  fs.chmodSync(filename, 0o600);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=3000;');
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version < 1) db.exec(`BEGIN;
    CREATE TABLE dictations (id TEXT PRIMARY KEY, text TEXT NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL);
    CREATE INDEX dictations_created ON dictations(created_at DESC, id DESC);
    PRAGMA user_version=1; COMMIT;`);
  if (version < 2) {
    db.exec('BEGIN');
    try {
      db.exec(`ALTER TABLE dictations ADD COLUMN word_count INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE dictations ADD COLUMN recording_ms INTEGER;
        ALTER TABLE dictations ADD COLUMN processing_ms INTEGER;`);
      const update = db.prepare('UPDATE dictations SET word_count=? WHERE id=?');
      for (const row of db.prepare('SELECT id, text FROM dictations').iterate()) update.run(countWords(row.text), row.id);
      db.exec('PRAGMA user_version=2; COMMIT;');
    } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  }
  if (version < 3) {
    db.exec('BEGIN');
    try { db.exec('ALTER TABLE dictations ADD COLUMN raw_text TEXT; PRAGMA user_version=3; COMMIT;'); }
    catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  }
  if (version < 4) {
    db.exec('BEGIN');
    try { db.exec('ALTER TABLE dictations ADD COLUMN audio TEXT; PRAGMA user_version=4; COMMIT;'); }
    catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  }
  if (version < 5) {
    db.exec('BEGIN');
    try {
      db.exec(`CREATE TABLE recording_segments (
        id TEXT PRIMARY KEY,
        dictation_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        audio TEXT,
        rate INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        text TEXT,
        raw_text TEXT,
        status TEXT NOT NULL,
        UNIQUE(dictation_id, seq)
      );
      CREATE INDEX recording_segments_dictation ON recording_segments(dictation_id, seq);
      PRAGMA user_version=5; COMMIT;`);
    } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  }
  for (const row of db.prepare("SELECT id FROM dictations WHERE status = 'recording'").all()) {
    const segs = db.prepare('SELECT id, seq, audio, status FROM recording_segments WHERE dictation_id=? ORDER BY seq ASC').all(row.id);
    let totalMs = 0, keptCount = 0;
    for (const seg of segs) {
      if (!seg.audio) { db.prepare('DELETE FROM recording_segments WHERE id=?').run(seg.id); continue; }
      const repaired = repairWavFile(audioPath(seg.audio));
      if (!repaired.valid) {
        unlinkAudio(seg.audio);
        db.prepare('DELETE FROM recording_segments WHERE id=?').run(seg.id);
        continue;
      }
      const nextStatus = ['transcribed', 'no-speech'].includes(seg.status) ? seg.status : 'audio-saved';
      db.prepare('UPDATE recording_segments SET duration_ms=?, status=? WHERE id=?').run(repaired.durationMs, nextStatus, seg.id);
      totalMs += repaired.durationMs;
      keptCount++;
    }
    if (keptCount > 0 && totalMs >= 350) {
      db.prepare("UPDATE dictations SET status='audio-saved', recording_ms=? WHERE id=?").run(validDuration(totalMs), row.id);
    } else {
      for (const seg of db.prepare('SELECT audio FROM recording_segments WHERE dictation_id=?').all(row.id)) unlinkAudio(seg.audio);
      db.prepare('DELETE FROM recording_segments WHERE dictation_id=?').run(row.id);
      db.prepare('DELETE FROM dictations WHERE id=?').run(row.id);
    }
  }
  const owned = new Set([
    ...db.prepare('SELECT audio FROM dictations WHERE audio IS NOT NULL').all().map(row => row.audio),
    ...db.prepare('SELECT audio FROM recording_segments WHERE audio IS NOT NULL').all().map(row => row.audio),
  ]);
  for (const name of fs.readdirSync(audioDir)) if (!owned.has(name)) fs.rmSync(path.join(audioDir, name), { force: true });
  let cachedStats = null;
  const withSegmentCounts = row => {
    if (!row) return row;
    const summary = db.prepare(`SELECT COUNT(*) AS segment_count,
      SUM(CASE WHEN status IN ('transcribed','no-speech') THEN 1 ELSE 0 END) AS transcribed_segments
      FROM recording_segments WHERE dictation_id=?`).get(row.id);
    return { ...row, segment_count: summary?.segment_count || 0, transcribed_segments: summary?.transcribed_segments || 0 };
  };
  return {
    add(text, timing = {}, rawText) {
      const id = randomUUID();
      db.prepare('INSERT INTO dictations (id,text,created_at,status,word_count,recording_ms,processing_ms,raw_text) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, text, Date.now(), 'saved', countWords(text), validDuration(timing.recordingMs), validDuration(timing.processingMs), typeof rawText === 'string' ? rawText : null);
      cachedStats = null;
      return id;
    },
    update(id, status, processingMs) {
      db.prepare('UPDATE dictations SET status=?, processing_ms=COALESCE(?,processing_ms) WHERE id=?').run(status, validDuration(processingMs), id);
      cachedStats = null;
    },
    stats() {
      if (!cachedStats) {
        const total = db.prepare(`SELECT COUNT(*) AS dictations, COUNT(NULLIF(text, '')) AS transcribedDictations,
          COALESCE(SUM(word_count),0) AS words FROM dictations`).get();
        const timed = db.prepare(`SELECT COUNT(*) AS timedDictations, COALESCE(SUM(word_count),0) AS timedWords,
          COALESCE(SUM(recording_ms + processing_ms),0) AS dictationMs FROM dictations
          WHERE recording_ms IS NOT NULL AND processing_ms IS NOT NULL AND status IN ('inserted','sent','copied')`).get();
        cachedStats = { ...total, ...timed, typingWpm: TYPING_WORDS_PER_MINUTE,
          savedMs: Math.max(0, timed.timedWords * 60000 / TYPING_WORDS_PER_MINUTE - timed.dictationMs) };
      }
      return cachedStats;
    },
    statsBetween(from, to = Date.now()) {
      const total = db.prepare('SELECT COUNT(*) AS dictations, COALESCE(SUM(word_count),0) AS words FROM dictations WHERE created_at >= ? AND created_at < ?').get(from, to);
      const timed = db.prepare(`SELECT COALESCE(SUM(word_count),0) AS timedWords, COALESCE(SUM(recording_ms + processing_ms),0) AS dictationMs FROM dictations
        WHERE created_at >= ? AND created_at < ? AND recording_ms IS NOT NULL AND processing_ms IS NOT NULL AND status IN ('inserted','sent','copied')`).get(from, to);
      return { ...total, savedMs: Math.max(0, timed.timedWords * 60000 / TYPING_WORDS_PER_MINUTE - timed.dictationMs) };
    },
    addAudio(wav, timing = {}) {
      const id = randomUUID(), name = id + '.wav', temporary = audioPath(name) + '.partial';
      fs.writeFileSync(temporary, wav, { mode: 0o600 });
      fs.renameSync(temporary, audioPath(name));
      try {
        db.prepare('INSERT INTO dictations (id,text,created_at,status,word_count,recording_ms,audio) VALUES (?,?,?,?,?,?,?)')
          .run(id, '', Date.now(), 'audio-saved', 0, validDuration(timing.recordingMs), name);
      } catch (error) { unlinkAudio(name); throw error; }
      cachedStats = null;
      return id;
    },
    readAudio(id) {
      const row = db.prepare('SELECT audio FROM dictations WHERE id=?').get(id);
      return row?.audio ? fs.readFileSync(audioPath(row.audio)) : null;
    },
    keepText(id, text, rawText, processingMs, status = 'kept') {
      const row = db.prepare('SELECT audio FROM dictations WHERE id=?').get(id);
      if (!row) return false;
      db.prepare('UPDATE dictations SET text=?, raw_text=?, word_count=?, status=?, processing_ms=COALESCE(?,processing_ms), audio=NULL WHERE id=?')
        .run(text, typeof rawText === 'string' ? rawText : null, countWords(text), status, validDuration(processingMs), id);
      unlinkAudio(row.audio);
      cachedStats = null;
      return true;
    },
    startLongRecording(rate) {
      const id = randomUUID(), segId = randomUUID(), name = id + '-0.wav';
      const file = audioPath(name);
      fs.writeFileSync(file, wavHeader(0, rate), { mode: 0o600 });
      try {
        db.exec('BEGIN');
        db.prepare('INSERT INTO dictations (id,text,created_at,status,word_count,recording_ms) VALUES (?,?,?,?,?,?)')
          .run(id, '', Date.now(), 'recording', 0, 0);
        db.prepare('INSERT INTO recording_segments (id,dictation_id,seq,audio,rate,duration_ms,status) VALUES (?,?,?,?,?,?,?)')
          .run(segId, id, 0, name, rate, 0, 'recording');
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch {}
        unlinkAudio(name);
        throw error;
      }
      cachedStats = null;
      return { id, segmentId: segId, seq: 0, file };
    },
    updateLongProgress(id, seq, segMs, totalMs) {
      db.prepare('UPDATE recording_segments SET duration_ms=? WHERE dictation_id=? AND seq=?').run(validDuration(segMs) ?? 0, id, seq);
      db.prepare('UPDATE dictations SET recording_ms=? WHERE id=?').run(validDuration(totalMs), id);
    },
    rollLongSegment(id, prevSeq, nextSeq, rate) {
      const segId = randomUUID(), name = id + '-' + nextSeq + '.wav';
      const file = audioPath(name);
      fs.writeFileSync(file, wavHeader(0, rate), { mode: 0o600 });
      try {
        db.exec('BEGIN');
        db.prepare("UPDATE recording_segments SET status='audio-saved' WHERE dictation_id=? AND seq=? AND status='recording'").run(id, prevSeq);
        db.prepare('INSERT INTO recording_segments (id,dictation_id,seq,audio,rate,duration_ms,status) VALUES (?,?,?,?,?,?,?)')
          .run(segId, id, nextSeq, name, rate, 0, 'recording');
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch {}
        unlinkAudio(name);
        throw error;
      }
      return { segmentId: segId, seq: nextSeq, file };
    },
    finishLongRecording(id, totalMs) {
      const segs = db.prepare('SELECT id, seq, audio, duration_ms FROM recording_segments WHERE dictation_id=? ORDER BY seq ASC').all(id);
      let actualTotalMs = 0, keptCount = 0;
      for (const seg of segs) {
        if (!seg.audio) { db.prepare('DELETE FROM recording_segments WHERE id=?').run(seg.id); continue; }
        const repaired = repairWavFile(audioPath(seg.audio));
        if (!repaired.valid) {
          unlinkAudio(seg.audio);
          db.prepare('DELETE FROM recording_segments WHERE id=?').run(seg.id);
          continue;
        }
        db.prepare("UPDATE recording_segments SET duration_ms=?, status='audio-saved' WHERE id=? AND status='recording'").run(repaired.durationMs, seg.id);
        actualTotalMs += repaired.durationMs;
        keptCount++;
      }
      const finalMs = actualTotalMs || totalMs || 0;
      if (keptCount === 0 || finalMs < 350) {
        for (const seg of db.prepare('SELECT audio FROM recording_segments WHERE dictation_id=?').all(id)) unlinkAudio(seg.audio);
        db.prepare('DELETE FROM recording_segments WHERE dictation_id=?').run(id);
        db.prepare('DELETE FROM dictations WHERE id=?').run(id);
        cachedStats = null;
        return { kept: false, id, segmentCount: 0, totalMs: finalMs };
      }
      db.prepare("UPDATE dictations SET status='audio-saved', recording_ms=? WHERE id=?").run(validDuration(finalMs), id);
      cachedStats = null;
      return { kept: true, id, segmentCount: keptCount, totalMs: finalMs };
    },
    getSegments(id) {
      return db.prepare('SELECT * FROM recording_segments WHERE dictation_id=? ORDER BY seq ASC').all(id);
    },
    readSegmentAudio(id, seq) {
      const row = db.prepare('SELECT audio FROM recording_segments WHERE dictation_id=? AND seq=?').get(id, seq);
      return row?.audio && fs.existsSync(audioPath(row.audio)) ? fs.readFileSync(audioPath(row.audio)) : null;
    },
    saveSegmentText(id, seq, text, rawText, status = 'transcribed') {
      const result = db.prepare('UPDATE recording_segments SET text=?, raw_text=?, status=? WHERE dictation_id=? AND seq=?')
        .run(typeof text === 'string' ? text : '', typeof rawText === 'string' ? rawText : null, status, id, seq);
      return result.changes > 0;
    },
    completeLongRecording(id, text, rawText, processingMs) {
      const row = db.prepare('SELECT id, audio FROM dictations WHERE id=?').get(id);
      if (!row) return false;
      const segFiles = db.prepare('SELECT audio FROM recording_segments WHERE dictation_id=? AND audio IS NOT NULL').all(id).map(r => r.audio);
      db.exec('BEGIN');
      try {
        db.prepare("UPDATE dictations SET text=?, raw_text=?, word_count=?, status='kept', processing_ms=COALESCE(?,processing_ms), audio=NULL WHERE id=?")
          .run(text, typeof rawText === 'string' ? rawText : null, countWords(text), validDuration(processingMs), id);
        db.prepare('DELETE FROM recording_segments WHERE dictation_id=?').run(id);
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch {}
        throw error;
      }
      unlinkAudio(row.audio);
      for (const file of segFiles) unlinkAudio(file);
      cachedStats = null;
      return true;
    },
    get(id) { return withSegmentCounts(db.prepare('SELECT * FROM dictations WHERE id=?').get(id)); },
    latestSavedRecording() {
      return db.prepare("SELECT id FROM dictations WHERE status='audio-saved' AND audio IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1").get()?.id ?? null;
    },
    list(offset = 0, search = '') {
      const rows = search ? db.prepare('SELECT * FROM dictations WHERE instr(lower(text), lower(?)) > 0 ORDER BY created_at DESC, id DESC LIMIT 50 OFFSET ?').all(search, offset)
        : db.prepare('SELECT * FROM dictations ORDER BY created_at DESC, id DESC LIMIT 50 OFFSET ?').all(offset);
      return rows.map(withSegmentCounts);
    },
    count() { return db.prepare('SELECT COUNT(*) AS total FROM dictations').get().total; },
    remove(id) {
      const row = db.prepare('SELECT audio FROM dictations WHERE id=?').get(id);
      const segFiles = db.prepare('SELECT audio FROM recording_segments WHERE dictation_id=? AND audio IS NOT NULL').all(id).map(r => r.audio);
      db.prepare('DELETE FROM recording_segments WHERE dictation_id=?').run(id);
      db.prepare('DELETE FROM dictations WHERE id=?').run(id);
      unlinkAudio(row?.audio);
      for (const file of segFiles) unlinkAudio(file);
      cachedStats = null;
    },
    close() { db.close(); },
  };
};
