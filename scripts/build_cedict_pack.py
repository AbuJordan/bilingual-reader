"""
build_cedict_pack.py
Builds the CC-CEDICT Chinese-English offline dictionary pack (`zh-en-cedict.json.gz`)
with both Simplified and Traditional Chinese lookup support and tone-marked Pinyin.

Source: CC-CEDICT (MDBG, CC-BY-SA 4.0)
"""
import gzip
import json
import os
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

USER_AGENT = "BilingualEditionDictBuilder/1.0 (+https://bilingualedition.com)"
CEDICT_URL = "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz"
CDN_BASE = "https://bilingual-dicts.pages.dev"

CEDICT_LINE_RE = re.compile(r"^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+/(.+)/$")
PINYIN_SYL_RE = re.compile(r"([A-Za-züÜvV:]+)([1-5])")

TONE_MARKS = {
    "a": ("ā", "á", "ǎ", "à", "a"),
    "e": ("ē", "é", "ě", "è", "e"),
    "i": ("ī", "í", "ǐ", "ì", "i"),
    "o": ("ō", "ó", "ǒ", "ò", "o"),
    "u": ("ū", "ú", "ǔ", "ù", "u"),
    "ü": ("ǖ", "ǘ", "ǚ", "ǜ", "ü"),
    "A": ("Ā", "Á", "Ǎ", "À", "A"),
    "E": ("Ē", "É", "Ě", "È", "E"),
    "I": ("Ī", "Í", "Ǐ", "Ì", "I"),
    "O": ("Ō", "Ó", "Ǒ", "Ò", "O"),
    "U": ("Ū", "Ú", "Ǔ", "Ù", "U"),
    "Ü": ("Ǖ", "Ǘ", "Ǚ", "Ǜ", "Ü"),
}


def _mark_syllable(match: re.Match) -> str:
    syl = match.group(1).replace("u:", "ü").replace("U:", "Ü").replace("v", "ü").replace("V", "Ü")
    tone = int(match.group(2))
    if tone == 5:
        return syl
    idx = tone - 1
    lower = syl.lower()

    # Standard Pinyin tone placement rules:
    # 1. 'a' or 'e' always takes the tone mark.
    # 2. In 'ou', 'o' takes the tone mark.
    # 3. Otherwise, the final vowel takes the tone mark.
    target_pos = -1
    for vowel in ("a", "e"):
        pos = lower.find(vowel)
        if pos != -1:
            target_pos = pos
            break
    if target_pos == -1:
        ou_pos = lower.find("ou")
        if ou_pos != -1:
            target_pos = ou_pos
    if target_pos == -1:
        for i in range(len(syl) - 1, -1, -1):
            if lower[i] in ("a", "e", "i", "o", "u", "ü"):
                target_pos = i
                break

    if target_pos == -1:
        return syl
    ch = syl[target_pos]
    marked = TONE_MARKS.get(ch, (ch,) * 5)[idx]
    return syl[:target_pos] + marked + syl[target_pos + 1 :]


def numbered_pinyin_to_marks(pinyin: str) -> str:
    return PINYIN_SYL_RE.sub(_mark_syllable, pinyin or "").strip()


def _clean_gloss(g: str) -> str:
    g = g.strip()
    if not g:
        return ""
    # Convert embedded [pin1 yin1] inside definitions to tone marks for readability
    g = re.sub(r"\[([A-Za-z0-9üÜvV:\s]+)\]", lambda m: f"[{numbered_pinyin_to_marks(m.group(1))}]", g)
    if len(g) > 130:
        g = g[:127].rstrip(" ,;:|") + "..."
    return g


def build_cedict_pack(out_dir: str) -> dict:
    """Download CC-CEDICT and build packs/zh-en-cedict.json.gz."""
    t0 = time.time()
    dict_id = "zh-en-cedict"
    req = urllib.request.Request(CEDICT_URL, headers={"User-Agent": USER_AGENT})
    raw_gz = urllib.request.urlopen(req, timeout=60).read()
    text = gzip.decompress(raw_gz).decode("utf-8")

    # Group by Simplified headword; track Traditional aliases & multiple readings
    grouped = {}
    for line in text.splitlines():
        if not line or line.startswith("#"):
            continue
        m = CEDICT_LINE_RE.match(line)
        if not m:
            continue
        trad, simp, raw_py, raw_defs = m.group(1), m.group(2), m.group(3), m.group(4)
        if not simp or len(simp) > 24:
            continue

        glosses = [_clean_gloss(g) for g in raw_defs.split("/")]
        glosses = [g for g in glosses if g]
        if not glosses:
            continue

        py = numbered_pinyin_to_marks(raw_py)
        rec = grouped.get(simp)
        if rec is None:
            rec = {
                "d": simp,
                "py": [],
                "glosses": [],
                "forms": set(),
            }
            grouped[simp] = rec

        if trad and trad != simp:
            rec["forms"].add(trad)
        if py and py not in rec["py"] and len(rec["py"]) < 3:
            rec["py"].append(py)
        for g in glosses:
            if g not in rec["glosses"] and len(rec["glosses"]) < 6:
                rec["glosses"].append(g)

    compact = []
    for simp, rec in grouped.items():
        if not rec["glosses"]:
            continue
        # Prefer substantive definitions over pure "variant of ..." if both exist
        substantive = [g for g in rec["glosses"] if not g.lower().startswith(("old variant of ", "variant of ", "erhua variant of "))]
        chosen_glosses = (substantive or rec["glosses"])[:5]
        ipa_str = " / ".join(rec["py"])
        forms = sorted(rec["forms"])
        row = [rec["d"], [["", chosen_glosses]], ipa_str]
        if forms:
            row.append(forms)
        compact.append(row)

    title = "CC-CEDICT Chinese–English (Simplified & Traditional)"
    payload = {
        "v": 1,
        "id": dict_id,
        "src": "zh",
        "tgt": "en",
        "tier": "full",
        "name": title,
        "source": "CC-CEDICT (MDBG)",
        "license": "CC-BY-SA 4.0",
        "entryCount": len(compact),
        "entries": compact,
    }

    packs_dir = os.path.join(out_dir, "packs")
    os.makedirs(packs_dir, exist_ok=True)
    out_file = os.path.join(packs_dir, f"{dict_id}.json.gz")
    raw_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(out_file, "wb", compresslevel=9) as f:
        f.write(raw_json)

    gz_size = os.path.getsize(out_file)
    print(f"  [CC-CEDICT] {dict_id:22s}: {len(compact):6d} entries | {gz_size/1024/1024:5.2f} MB gz ({time.time()-t0:.1f}s)")
    return {
        "id": dict_id,
        "src": "zh",
        "tgt": "en",
        "pairKey": "zh-en",
        "tier": "full",
        "name": title,
        "source": "CC-CEDICT (MDBG)",
        "license": "CC-BY-SA 4.0",
        "entryCount": len(compact),
        "sizeBytes": gz_size,
        "path": f"/packs/{dict_id}.json.gz",
    }


def patch_live_cdn(out_dir: str) -> None:
    """
    Mirror all existing healthy packs from bilingual-dicts.pages.dev into out_dir,
    replace broken zh-en-wiktionary with zh-en-cedict, and regenerate catalog.json.
    """
    os.makedirs(os.path.join(out_dir, "packs"), exist_ok=True)

    print(f"Fetching live catalog from {CDN_BASE}/catalog.json ...")
    req = urllib.request.Request(f"{CDN_BASE}/catalog.json", headers={"User-Agent": "Mozilla/5.0"})
    live_cat = json.loads(urllib.request.urlopen(req, timeout=30).read().decode("utf-8"))
    existing_packs = [p for p in live_cat.get("packs", []) if p.get("id") not in ("zh-en-wiktionary", "zh-en-cedict")]

    # Remove stale broken pack if present locally
    stale = os.path.join(out_dir, "packs", "zh-en-wiktionary.json.gz")
    if os.path.exists(stale):
        os.unlink(stale)

    print(f"Syncing {len(existing_packs)} existing packs into {out_dir}/packs ...")

    def _download_pack(pack: dict):
        rel = pack["path"].lstrip("/")
        dest = os.path.join(out_dir, rel.replace("/", os.sep))
        if os.path.exists(dest) and os.path.getsize(dest) == pack.get("sizeBytes"):
            return pack["id"], False
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        url = f"{CDN_BASE}{pack['path']}"
        data = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read()
        with open(dest, "wb") as f:
            f.write(data)
        return pack["id"], True

    downloaded = 0
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(_download_pack, p) for p in existing_packs]
        for fut in as_completed(futs):
            _, did_dl = fut.result()
            if did_dl:
                downloaded += 1
    print(f"Synced existing packs ({downloaded} downloaded, {len(existing_packs) - downloaded} cached).")

    print("Building CC-CEDICT Chinese-English pack...")
    cedict_meta = build_cedict_pack(out_dir)

    all_packs = existing_packs + [cedict_meta]
    all_packs.sort(key=lambda p: (p["pairKey"], 0 if p["tier"] == "full" else 1, -p["entryCount"]))
    unique_pairs = sorted(set(p["pairKey"] for p in all_packs))
    total_bytes = sum(p["sizeBytes"] for p in all_packs)

    catalog = {
        "version": 1,
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "packCount": len(all_packs),
        "pairCount": len(unique_pairs),
        "languages": live_cat.get("languages", {}),
        "packs": all_packs,
    }

    with open(os.path.join(out_dir, "catalog.json"), "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, separators=(",", ":"))

    with open(os.path.join(out_dir, "_headers"), "w", encoding="utf-8") as f:
        f.write(
            "/*\n"
            "  Access-Control-Allow-Origin: *\n"
            "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS\n"
            "  Cache-Control: public, max-age=604800\n\n"
            "/catalog.json\n"
            "  Cache-Control: public, max-age=3600\n"
        )

    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as f:
        f.write(
            f"<!doctype html><title>BilingualEdition Offline Dictionaries</title>"
            f"<p>{len(all_packs)} packs across {len(unique_pairs)} language pairs. "
            f"See <a href='/catalog.json'>catalog.json</a>.</p>"
        )

    print(
        f"✓ Ready to deploy: {len(all_packs)} packs across {len(unique_pairs)} pairs "
        f"({total_bytes/1024/1024:.1f} MB total) -> {out_dir}"
    )


if __name__ == "__main__":
    target_dir = sys.argv[2] if len(sys.argv) > 2 else "C:/android-cache/bilingual-dicts-dist"
    if len(sys.argv) > 1 and sys.argv[1] == "--patch-cdn":
        patch_live_cdn(target_dir)
    else:
        build_cedict_pack(target_dir)
