import argparse, json, os, re, hashlib
from pathlib import Path

def read_file(p: Path) -> str:
    return p.read_text(encoding='utf-8', errors='ignore')

def semantic_chunks(text: str, max_tokens=900, min_tokens=200, overlap=80):
    words = text.split()
    n = len(words)
    i = 0
    while i < n:
        j = min(i + max_tokens, n)
        chunk = " ".join(words[i:j])
        if len(chunk.split()) >= min_tokens or j == n:
            yield chunk
        i = max(i + (max_tokens - overlap), j)

def heading_split(text: str, heading_regex: str):
    lines = text.splitlines()
    chunks, current = [], []
    hdr = re.compile(heading_regex)
    for ln in lines:
        if hdr.match(ln.strip()) and current:
            chunks.append("\n".join(current))
            current = [ln]
        else:
            current.append(ln)
    if current:
        chunks.append("\n".join(current))
    return chunks

def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('--input', nargs='+', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--tag', nargs='+', help='Tags paralelos a cada input: NMS/CRM', default=[])
    ap.add_argument('--max_tokens', type=int, default=900)
    ap.add_argument('--min_tokens', type=int, default=200)
    ap.add_argument('--overlap', type=int, default=80)
    ap.add_argument('--heading_regex', default=r'^(#|##|###|####|[A-Z][A-Za-z0-9 \/-]{3,}\:)$')
    args = ap.parse_args()

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as fout:
        for idx, p in enumerate(args.input):
            path = Path(p)
            text = read_file(path)
            tag = (args.tag[idx] if idx < len(args.tag) else "DOC")
            # Básico: si es swagger.json intenta leer versión para metadata
            version = None
            if path.suffix.lower() == ".json":
                try:
                    j = json.loads(text)
                    version = j.get('info', {}).get('version')
                except Exception:
                    pass

            chunks = heading_split(text, args.heading_regex)
            if len(chunks) < 4:
                chunks = list(semantic_chunks(text, args.max_tokens, args.min_tokens, args.overlap))

            import hashlib
            for ch in chunks:
                h = hashlib.sha1(ch.encode('utf-8')).hexdigest()[:12]
                rec = {
                    "id": f"{path.name}:{h}",
                    "text": ch,
                    "metadata": {
                        "source_filename": path.name,
                        "tag": tag,
                        "path": None,
                        "operationId": None,
                        "section": "body",
                        "version": version
                    }
                }
                fout.write(json.dumps(rec, ensure_ascii=False) + "\n")
    print(f"Index escrito en {args.out}")

if __name__ == '__main__':
    main()
