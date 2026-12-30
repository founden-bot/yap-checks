"""Install a local archive into a disposable Anki 26.11 profile and reopen it in a fresh process."""
import subprocess
import os, sys, tempfile, time, traceback
from pathlib import Path
import json, sqlite3
from types import SimpleNamespace
import aqt, anki.lang
from aqt.profiles import ProfileManager
from aqt.addons import AddonManager, InstallOk
from aqt.qt import *
from anki.collection import Collection
anki.lang.set_lang("en_US")
if len(sys.argv)==2:
    with tempfile.TemporaryDirectory() as testdir:
        for step in (["install"] if os.environ.get("YAP_REVIEW_ONLY") else ["install","restart"]):
            subprocess.run([sys.executable, "-u", __file__,sys.argv[1],testdir,step],check=True,timeout=60)
    sys.exit(0)
base=Path(sys.argv[2])
restart=sys.argv[3]=="restart"
assert os.environ.get('YAP_TEST_PROFILE') or os.environ.get('CI'), 'An isolated profile is required'
data=Path(os.environ.get('YAP_TEST_PROFILE',base / 'Yap #1'))
os.environ["YAP_DATA_DIR"]=str(data)
if not restart and not os.environ.get("YAP_TEST_PROFILE"):
    # Transcript of the public WAV from the offline recognition check.
    expected="This is a voice dictation test. My spoken words stay on this device."
    (data / 'dictation-history').mkdir(parents=True)
    (data / 'expected.txt').write_text(expected)
    db=sqlite3.connect(data / 'dictation-history/history.sqlite')
    db.execute("CREATE TABLE dictations(id TEXT, text TEXT, created_at INTEGER, status TEXT, word_count INTEGER)")
    # Export of text, date, delivery status and count from the test-only Mac history.
    rows = json.loads(Path(__file__).with_name("dictations.json").read_text(encoding="utf-8"))
    assert rows[1][0] == expected and rows[1][2:] == ["inserted", 13]
    db.executemany("INSERT INTO dictations VALUES (?,?,?,?,?)",[(str(i), *row) for i,row in enumerate(rows)])
    db.commit()
    db.close()
    (data / 'custom-words.json').write_text(json.dumps({
        "words":[{"word":"Kyiv","heard":["Keeve"],"language":"uk"}],
        "declined":[{"word":"a","heard":str(i)} for i in range(2501)],"future":{"test":42}
    }))
words=data / "custom-words.json"
original=words.read_bytes()
expected=(data / "expected.txt").read_text()

if not restart:
    pm=ProfileManager(base)
    pm.setupMeta()
    pm.create("Study")
    pm.load("Study")
    pm.meta.update(defaultLang='en_US',updates=False,firstRun=False)
    pm.profile.update(autoSync=False)
    pm.save()
    mgr=AddonManager.__new__(AddonManager);mgr.mw=SimpleNamespace(pm=pm)
    inst=mgr.install(str(Path(sys.argv[1]).absolute()))
    print("Anki package installation",inst)
    assert isinstance(inst, InstallOk) and inst.compatible
    pm.db.close()
print("Start isolated Anki",base.name)
app=aqt._run(['anki','-b',str(base),'-p','Study','-l','en_US'],exec=False)
mw=aqt.mw
def until(condition, message, timeout=12):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        app.processEvents()
        if condition(): return
        QTest.qWait(20)
    raise RuntimeError(message + str([d.windowTitle() for d in app.topLevelWidgets() if d.isVisible()]))
from PyQt6.QtTest import QTest
def go():
    until(lambda:getattr(mw,'col',None) is not None, 'loading profile ')
    import yap_offline_dictation as plugin
    print('Loaded',type(mw),type(plugin),mw.col.decks.current()['name'])
    until(lambda:mw.state=='deckBrowser','deck browser ')
    col=mw.col
    if restart:
        saved=json.loads((base/"test-note.json").read_text())
        assert col.get_note(saved["id"]).fields==saved["fields"]
        assert plugin._history(1)[0]["text"]==expected
        assert plugin.storage.read_custom_words(str(data))[0][-1]["word"]=="São Paulo"
        col.close()
        print("PASS fresh Anki process, installed add-on, saved fields, history and imported term")
        return
    note=col.new_note(col.models.current())
    note.fields=['<strong>São Paulo</strong>', '']
    col.add_note(note,1)
    print('note',note.id)
    other=col.new_note(col.models.current())
    other.fields=["Omit this","example"]
    col.add_note(other,1)
    col.decks.id("Other")
    third=col.new_note(col.models.current())
    third.fields=["Different deck","example"]
    col.add_note(third,col.decks.id("Other"))
    messages=[]
    plugin.tooltip=plugin.showInfo=plugin.showWarning=messages.append
    def review(cancel):
        dlg=app.activeModalWidget()
        box=dlg.findChild(QPlainTextEdit)
        print("Review",box.toPlainText().splitlines())
        assert sorted(box.toPlainText().splitlines())==["Omit this", "São Paulo"]
        if cancel:
            dlg.reject()
            return
        box.setPlainText("Kyiv")
        ok=dlg.findChild(QDialogButtonBox).button(QDialogButtonBox.StandardButton.Ok)
        assert not ok.isEnabled()
        box.setPlainText("São Paulo")
        assert ok.isEnabled()
        ok.click()
    for cancel in (True,False):
        QTimer.singleShot(100,lambda:review(cancel))
        plugin._on_sync_current_deck_words()
        if cancel: assert words.read_bytes()==original
    after=json.loads(words.read_bytes())
    assert after["words"].pop()=={"word":"São Paulo","heard":[]}
    assert after==json.loads(original)
    print("PASS review, cancel, current deck, single term, preservation",messages)
    if os.environ.get("YAP_REVIEW_ONLY"):
        col.close()
        return
    messages.clear()
    import aqt.editor
    dlg=QDialog(mw)
    layout=QVBoxLayout(dlg)
    widget=QWidget(dlg); layout.addWidget(widget)
    editor=aqt.editor.Editor(mw,widget,dlg)
    dlg.resize(880,550);dlg.show()
    editor.set_note(note,focusTo=1)
    dlg.activateWindow(); editor.web.setFocus(); QTest.qWait(1700)
    def js(code):
        r=[]
        editor.web.evalWithCallback(code,r.append)
        until(lambda:len(r)>0,'web ')
        return r[0]
    js('focusField(1)'); QTest.qWait(250); print('current',editor.currentField)
    print('Buttons',js('Array.from(document.querySelectorAll("button")).map(el=>el.textContent.trim()).filter(x=>x.startsWith("Yap"))'))
    def click(label):
        assert js("""(() => {
           const button = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "%s");
           if (!button || button.disabled) return false;
           button.click(); return true;
        })()""" % label), label
    # An unrelated text control must not receive the dictation.
    js("(() => {const t = document.createElement('input'); t.id='test-search'; document.body.append(t); t.focus()})()")
    plugin._on_insert_latest(editor)
    until(lambda:messages, "missing focus warning")
    assert "Click inside" in messages[-1]
    assert js("document.getElementById('test-search').value")==""
    print("PASS unrelated field stays empty")
    messages.clear()
    js("document.getElementById('test-search').remove();focusField(1)")
    QTest.qWait(250)
    click("Yap Last")
    until(lambda:messages,'insert ')
    print('result',messages)
    saved=[]
    editor.call_after_note_saved(lambda:saved.append(True),keepFocus=True)
    until(lambda:saved,'save ')
    print('note content',getattr(editor,'note',note).fields)
    until(lambda:col.get_note(note.id).fields[1]==expected,'persist last ')
    print("PASS actual editor toolbar, insertion and saved note")
    def history():
        dlg=app.activeModalWidget()
        search=dlg.findChild(QLineEdit)
        ok=dlg.findChild(QDialogButtonBox).button(QDialogButtonBox.StandardButton.Ok)
        search.setText("unmatched")
        assert not ok.isEnabled()
        search.setText("EQUATOR")
        assert ok.isEnabled()
        assert "equator" in dlg.findChild(QPlainTextEdit).toPlainText()
        ok.click()
    messages.clear()
    QTimer.singleShot(400,history)
    click("Yap History")
    until(lambda:messages, "history ")
    print("History",messages)
    saved.clear()
    editor.call_after_note_saved(lambda:saved.append(True),keepFocus=True)
    until(lambda:saved,'save history ')
    until(lambda:"equator" in col.get_note(note.id).fields[1],'persist history ')
    fields=col.get_note(note.id).fields
    print("saved note",fields)
    assert fields[0]==note.fields[0] and expected in fields[1] and "&lt;em&gt;" in fields[1]
    editor.cleanup()
    dlg.close()
    (base/"test-note.json").write_text(json.dumps({"id":note.id,"fields":fields}))
    filename=col.path
    col.close()
    reopened=Collection(filename)
    assert reopened.get_note(note.id).fields==fields
    reopened.close()
    print("PASS search, literal text and reopening the collection")
try:
    go()
except BaseException:
    traceback.print_exc()
    os._exit(1)
os._exit(0)
