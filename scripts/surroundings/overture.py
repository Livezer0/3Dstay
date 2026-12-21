"""Read only the row groups of Overture GeoParquet files that overlap a bbox, over HTTP range requests."""
import io, sys, json, requests, pyarrow.parquet as pq, xml.etree.ElementTree as ET
BASE = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/"
S = requests.Session()
S.headers["User-Agent"] = "manila3d-builder/1.0"

class HttpFile(io.RawIOBase):
    def __init__(self, url):
        self.url, self.pos = url, 0
        self.size = int(S.head(url, timeout=60).headers["Content-Length"])
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos
    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos
    def read(self, n=-1):
        if n < 0: n = self.size - self.pos
        if n == 0 or self.pos >= self.size: return b""
        end = min(self.size, self.pos + n) - 1
        for k in range(4):
            try:
                r = S.get(self.url, headers={"Range": f"bytes={self.pos}-{end}"}, timeout=120)
                r.raise_for_status(); break
            except Exception:
                if k == 3: raise
        self.pos = end + 1
        return r.content
    def readinto(self, b):
        d = self.read(len(b)); b[:len(d)] = d; return len(d)

def keys(prefix):
    out, tok = [], None
    while True:
        u = f"{BASE}?list-type=2&prefix={prefix}" + (f"&continuation-token={requests.utils.quote(tok)}" if tok else "")
        x = ET.fromstring(S.get(u, timeout=60).content)
        ns = {"s": x.tag.split("}")[0][1:]}
        out += [k.text for k in x.findall("s:Contents/s:Key", ns)]
        t = x.find("s:NextContinuationToken", ns)
        if t is None: return out
        tok = t.text

def stats_bbox(rg, names):
    v = {}
    for i in range(rg.num_columns):
        c = rg.column(i)
        if c.path_in_schema in names and c.statistics is not None and c.statistics.has_min_max:
            v[c.path_in_schema] = (c.statistics.min, c.statistics.max)
    return v

def read(prefix, bbox, columns):
    w, s, e, n = bbox
    tables = []
    for k in keys(prefix):
        f = pq.ParquetFile(HttpFile(BASE + k))
        md = f.metadata
        rgs = []
        for i in range(md.num_row_groups):
            st = stats_bbox(md.row_group(i), {"bbox.xmin", "bbox.xmax", "bbox.ymin", "bbox.ymax"})
            if len(st) < 4: rgs.append(i); continue
            if st["bbox.xmin"][0] > e or st["bbox.xmax"][1] < w or st["bbox.ymin"][0] > n or st["bbox.ymax"][1] < s: continue
            rgs.append(i)
        print(k.split("/")[-1][:12], md.num_row_groups, "groups ->", len(rgs), file=sys.stderr, flush=True)
        if rgs:
            tables.append(f.read_row_groups(rgs, columns=columns))
    return tables
