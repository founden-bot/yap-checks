# The public recordings of tests/fixtures/fleurs-model-change.json (google/fleurs, CC BY 4.0): python fleurs.py <folder>
import hashlib, json, os, sys, urllib.request
import pyarrow.parquet as pq
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[1]; os.makedirs(out, exist_ok=True)
corpus = json.load(open(os.path.join(here, "../tests/fixtures/fleurs-model-change.json"), encoding="utf-8"))
by = {}
for row in corpus["rows"]: by.setdefault(row["fleursConfig"], []).append(row)
for config, rows in by.items():
    file = os.path.join(out, "set.parquet")
    urllib.request.urlretrieve(f"https://huggingface.co/datasets/google/fleurs/resolve/{corpus['revision']}/parquet-data/{config}/test-00000-of-00001.parquet", file)
    table = pq.read_table(file, columns=["audio"])["audio"]
    for row in rows:
        sound = table[row["row"]].as_py()["bytes"]
        assert hashlib.sha256(sound).hexdigest() == row["sha256"], row["id"]
        open(os.path.join(out, row["id"] + ".wav"), "wb").write(sound)
    os.remove(file); print(config, len(rows))
