"""
build_dictionary_cdn.py
Builds 110+ offline bilingual dictionary packs across the 100+ most common language pairs
using WikDict (Wiktionary CC-BY-SA, 2026-11), FreeDict (GPL/CC-BY-SA), and selective Kaikki.org
packs, outputting compact `.json.gz` files + `catalog.json` ready to deploy to Cloudflare Pages
(`bilingual-dicts.pages.dev`).
"""
import gzip
import io
import json
import os
import re
import sqlite3
import sys
import tarfile
import tempfile
import time
import urllib.request
import xml.etree.ElementTree as ET
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed

USER_AGENT = "BilingualEditionDictBuilder/1.0 (+https://bilingualedition.com)"
WIKDICT_BASE = "https://download.wikdict.com/dictionaries/sqlite/2_2026-11/"

ISO3_TO_1 = {
    "eng": "en", "deu": "de", "fra": "fr", "spa": "es", "ita": "it",
    "por": "pt", "rus": "ru", "ara": "ar", "zho": "zh", "cmn": "zh",
    "jpn": "ja", "kor": "ko", "nld": "nl", "pol": "pl", "swe": "sv",
    "tur": "tr", "ell": "el", "fin": "fi", "ces": "cs", "hun": "hu",
    "hin": "hi", "heb": "he", "ukr": "uk", "vie": "vi", "fas": "fa",
    "nor": "no", "nob": "no", "nno": "no", "dan": "da", "ron": "ro",
    "ind": "id", "lat": "la", "cat": "ca", "hrv": "hr", "bul": "bg",
    "slk": "sk", "slv": "sl", "lit": "lt", "srp": "sr", "epo": "eo",
    "swa": "sw", "tha": "th", "afr": "af", "isl": "is", "gle": "ga",
    "cym": "cy", "est": "et", "lav": "lv",
}

LANG_NAMES = {
    "en": "English", "de": "German", "fr": "French", "es": "Spanish",
    "it": "Italian", "pt": "Portuguese", "ru": "Russian", "ar": "Arabic",
    "zh": "Chinese", "ja": "Japanese", "ko": "Korean", "nl": "Dutch",
    "pl": "Polish", "sv": "Swedish", "tr": "Turkish", "el": "Greek",
    "fi": "Finnish", "cs": "Czech", "hu": "Hungarian", "hi": "Hindi",
    "he": "Hebrew", "uk": "Ukrainian", "vi": "Vietnamese", "fa": "Persian",
    "no": "Norwegian", "da": "Danish", "ro": "Romanian", "id": "Indonesian",
    "la": "Latin", "ca": "Catalan", "hr": "Croatian", "bg": "Bulgarian",
    "sk": "Slovak", "sl": "Slovenian", "lt": "Lithuanian", "sr": "Serbian",
    "eo": "Esperanto", "sw": "Swahili", "th": "Thai", "af": "Afrikaans",
    "is": "Icelandic", "ga": "Irish", "cy": "Welsh", "et": "Estonian",
    "lv": "Latvian",
}

# Normalize multilingual Wiktionary POS tags (e.g. French nom, German Substantiv, Spanish sustantivo)
POS_MAP = {
    "noun": "n.", "nom": "n.", "substantiv": "n.", "sustantivo": "n.", "sostantivo": "n.",
    "substantivo": "n.", "naamwoord": "n.", "rzeczownik": "n.", "n": "n.", "sub": "n.",
    "verb": "v.", "verbe": "v.", "verbo": "v.", "werkwoord": "v.", "czasownik": "v.", "v": "v.",
    "adj": "adj.", "adjective": "adj.", "adjectif": "adj.", "adjektiv": "adj.", "adjetivo": "adj.",
    "aggettivo": "adj.", "adjetivo": "adj.", "bijvoeglijk": "adj.", "przymiotnik": "adj.", "a": "adj.",
    "adv": "adv.", "adverb": "adv.", "adverbe": "adv.", "adverbio": "adv.", "avverbio": "adv.",
    "pron": "pron.", "pronoun": "pron.", "pronom": "pron.", "pronomen": "pron.", "pronombre": "pron.",
    "prep": "prep.", "preposition": "prep.", "prép": "prep.", "präposition": "prep.", "preposición": "prep.",
    "conj": "conj.", "conjunction": "conj.", "konjunktion": "conj.", "conjunción": "conj.",
    "intj": "interj.", "interj": "interj.", "interjection": "interj.", "interjektion": "interj.",
    "num": "num.", "numeral": "num.", "art": "art.", "article": "art.", "det": "det.",
    "part": "part.", "particle": "part.", "phrase": "phr.", "phr": "phr.", "name": "prop. n.",
    "proper noun": "prop. n.", "eigenname": "prop. n.", "nom-pr": "prop. n.",
}

# Top 100+ most common language pairs to build from WikDict (Wiktionary Full)
WIKDICT_PRIORITY_PAIRS = [
    # Major languages -> English (zh-en uses CC-CEDICT instead of WikDict)
    "de-en", "fr-en", "es-en", "it-en", "pt-en", "ru-en", "ja-en",
    "nl-en", "pl-en", "sv-en", "tr-en", "el-en", "fi-en", "cs-en", "hu-en",
    "no-en", "da-en", "id-en", "la-en", "ca-en", "bg-en", "lt-en", "et-en",
    "ga-en", "ku-en", "mg-en",
    # English -> Major languages
    "en-de", "en-fr", "en-es", "en-it", "en-pt", "en-ru", "en-zh", "en-ja",
    "en-nl", "en-pl", "en-sv", "en-tr", "en-el", "en-fi", "en-cs", "en-hu",
    "en-no", "en-da", "en-id", "en-la", "en-ca", "en-bg", "en-lt", "en-et",
    # German <-> European & Asian
    "de-fr", "fr-de", "de-es", "es-de", "de-it", "it-de", "de-pt", "pt-de",
    "de-ru", "ru-de", "de-nl", "nl-de", "de-pl", "pl-de", "de-sv", "sv-de",
    "de-tr", "tr-de", "de-el", "el-de", "de-fi", "fi-de", "de-cs", "cs-de",
    "de-hu", "hu-de", "de-da", "da-de", "de-no", "no-de", "de-ja", "ja-de",
    "de-zh", "zh-de", "de-la", "la-de",
    # French <-> European & Asian
    "fr-es", "es-fr", "fr-it", "it-fr", "fr-pt", "pt-fr", "fr-ru", "ru-fr",
    "fr-nl", "nl-fr", "fr-pl", "pl-fr", "fr-sv", "sv-fr", "fr-tr", "tr-fr",
    "fr-el", "el-fr", "fr-ja", "ja-fr", "fr-zh", "zh-fr", "fr-ca", "ca-fr",
    "fr-la", "la-fr",
    # Spanish <-> European & Asian
    "es-it", "it-es", "es-pt", "pt-es", "es-ru", "ru-es", "es-nl", "nl-es",
    "es-pl", "pl-es", "es-sv", "sv-es", "es-ca", "ca-es", "es-ja", "ja-es",
    "es-zh", "zh-es",
    # Italian, Portuguese, Russian, Dutch, Polish, Nordic, Asian cross-pairs
    "it-pt", "pt-it", "it-ru", "ru-it", "it-nl", "nl-it", "it-pl", "pl-it",
    "ru-pl", "pl-ru", "ru-zh", "zh-ru", "ru-ja", "ja-ru", "ru-tr", "tr-ru",
    "sv-fi", "fi-sv", "sv-no", "no-sv", "sv-da", "da-sv", "nl-sv", "ja-zh", "zh-ja",
]

# Additional FreeDict pairs (including Arabic, Hindi, Croatian, Esperanto, and Lite alternatives for top pairs)
FREEDICT_EXTRA_PAIRS = [
    ("ara-eng", "full"),
    ("eng-ara", "full"),
    ("ara-deu", "standard"),
    ("eng-hin", "full"),
    ("hrv-eng", "full"),
    ("eng-hrv", "full"),
    ("epo-eng", "standard"),
    ("eng-srp", "standard"),
    ("srp-eng", "standard"),
    ("slk-eng", "standard"),
    ("eng-swa", "standard"),
    ("swa-eng", "standard"),
    ("afr-eng", "standard"),
    ("eng-afr", "standard"),
    # Lite packs for the most popular X->EN pairs so users have both Full (Wiktionary) and Lite (FreeDict) options
    ("deu-eng", "lite"),
    ("eng-deu", "lite"),
    ("jpn-eng", "lite"),
    ("rus-eng", "lite"),
    ("ita-eng", "lite"),
    ("por-eng", "lite"),
    ("fra-eng", "lite"),
    ("spa-eng", "lite"),
    ("nld-eng", "lite"),
    ("pol-eng", "lite"),
    ("ell-eng", "lite"),
    ("fin-eng", "lite"),
    ("hun-eng", "lite"),
]

# Compact Kaikki.org Wiktionary packs for languages missing in both WikDict & FreeDict
KAIKKI_GAP_LANGS = [
    ("ko", "Korean"),
    ("he", "Hebrew"),
    ("hi", "Hindi"),
    ("uk", "Ukrainian"),
    ("vi", "Vietnamese"),
    ("fa", "Persian"),
    ("ro", "Romanian"),
    ("th", "Thai"),
]

TASHKEEL_RE = re.compile(r"[\u064B-\u0652\u0670\u0640]")
WS_RE = re.compile(r"\s+")
WIKILINK_RE = re.compile(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]")


def norm_key(word: str) -> str:
    return TASHKEEL_RE.sub("", word or "").strip().lower()


def clean_text(t: str, max_len: int = 120) -> str:
    t = WIKILINK_RE.sub(r"\1", t or "")
    t = WS_RE.sub(" ", t).strip()
    if len(t) > max_len:
        t = t[: max_len - 3].rstrip(" ,;:|") + "..."
    return t


def extract_wikdict_pos(lexentry: str) -> str:
    if not lexentry:
        return ""
    # Format examples: "fra/maison__nom__1", "deu/Haus__Substantiv__1", "eng/run__verb__1"
    parts = str(lexentry).split("__")
    if len(parts) >= 2:
        raw = parts[1].strip().lower()
        return POS_MAP.get(raw, raw + "." if len(raw) <= 6 else "")
    return ""


def build_wikdict_pack(pair: str, out_dir: str, max_entries: int = 45000):
    src, tgt = pair.split("-")
    dict_id = f"{src}-{tgt}-wiktionary"
    url = f"{WIKDICT_BASE}{pair}.sqlite3"
    t0 = time.time()

    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    db_bytes = urllib.request.urlopen(req, timeout=60).read()

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".sqlite3")
    tmp.write(db_bytes)
    tmp.close()

    entries = {}
    try:
        con = sqlite3.connect(tmp.name)
        cur = con.cursor()
        # Query top translations ordered by importance & score
        rows = cur.execute(
            """
            SELECT lexentry, written_rep, trans_list, score, importance
            FROM translation
            WHERE written_rep IS NOT NULL AND trans_list IS NOT NULL
            ORDER BY COALESCE(importance, 0) DESC, COALESCE(score, 0) DESC
            LIMIT 220000
            """
        ).fetchall()
        con.close()
    finally:
        try:
            os.unlink(tmp.name)
        except Exception:
            pass

    for lexentry, written_rep, trans_list, score, importance in rows:
        word = clean_text(written_rep, 60)
        if not word or word.startswith(("(", "[", "&", "$", "-")) or len(word) > 56:
            continue
        nk = norm_key(word)
        if not nk:
            continue

        glosses = [clean_text(g, 90) for g in str(trans_list).split("|")]
        glosses = [g for g in glosses if g]
        if not glosses:
            continue

        pos = extract_wikdict_pos(lexentry)
        rec = entries.get(nk)
        if rec is None:
            if len(entries) >= max_entries * 2:
                continue
            rec = {
                "d": word,
                "s": {},
                "prio": float(importance or 0) * 100.0 + float(score or 0) * 0.1 + (20.0 if " " not in word else 0.0),
            }
            entries[nk] = rec

        pb = rec["s"].setdefault(pos, [])
        for g in glosses:
            if g not in pb and len(pb) < 5:
                pb.append(g)

    all_items = list(entries.items())
    if len(all_items) > max_entries:
        all_items.sort(key=lambda kv: kv[1]["prio"], reverse=True)
        all_items = all_items[:max_entries]

    compact = []
    for nk, rec in all_items:
        senses_arr = [[p, gs] for p, gs in list(rec["s"].items())[:3] if gs]
        if senses_arr:
            compact.append([rec["d"], senses_arr, ""])

    if len(compact) < 500:
        return None

    src_name = LANG_NAMES.get(src, src.upper())
    tgt_name = LANG_NAMES.get(tgt, tgt.upper())
    title = f"Wiktionary {src_name}–{tgt_name} (Full)"
    payload = {
        "v": 1,
        "id": dict_id,
        "src": src,
        "tgt": tgt,
        "tier": "full",
        "name": title,
        "source": "Wiktionary (WikDict)",
        "license": "CC-BY-SA 4.0",
        "entryCount": len(compact),
        "entries": compact,
    }

    os.makedirs(os.path.join(out_dir, "packs"), exist_ok=True)
    out_file = os.path.join(out_dir, "packs", f"{dict_id}.json.gz")
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(out_file, "wb", compresslevel=9) as f:
        f.write(raw)

    gz_size = os.path.getsize(out_file)
    print(f"  [WikDict]  {dict_id:22s}: {len(compact):6d} entries | {gz_size/1024/1024:5.2f} MB gz ({time.time()-t0:.1f}s)")
    return {
        "id": dict_id,
        "src": src,
        "tgt": tgt,
        "pairKey": f"{src}-{tgt}",
        "tier": "full",
        "name": title,
        "source": "Wiktionary (WikDict)",
        "license": "CC-BY-SA 4.0",
        "entryCount": len(compact),
        "sizeBytes": gz_size,
        "path": f"/packs/{dict_id}.json.gz",
    }


def build_freedict_pack(fd_entry: dict, out_dir: str, tier: str = "lite", max_entries: int = 55000):
    fd_name = fd_entry["name"]
    parts = fd_name.split("-")
    if len(parts) != 2:
        return None
    src = ISO3_TO_1.get(parts[0])
    tgt = ISO3_TO_1.get(parts[1])
    if not src or not tgt or src == tgt:
        return None

    src_rel = next((r for r in fd_entry.get("releases", []) if r.get("platform") == "src" and r.get("URL")), None)
    if not src_rel:
        return None

    dict_id = f"{src}-{tgt}-freedict"
    url = src_rel["URL"]
    t0 = time.time()
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    tar_bytes = urllib.request.urlopen(req, timeout=90).read()

    entries = {}
    with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode="r:*") as tf:
        tei_member = next((m for m in tf.getmembers() if m.name.endswith(".tei")), None)
        if not tei_member:
            return None
        tei_f = tf.extractfile(tei_member)
        if not tei_f:
            return None

        for _, elem in ET.iterparse(tei_f, events=("end",)):
            tag = elem.tag.split("}")[-1]
            if tag != "entry":
                continue
            orths = []
            ipa = ""
            pos = ""
            glosses = []

            for child in elem.iter():
                ctag = child.tag.split("}")[-1]
                txt = (child.text or "").strip()
                if not txt:
                    continue
                if ctag == "orth" and txt not in orths and len(orths) < 5:
                    orths.append(txt)
                elif ctag == "pron" and not ipa:
                    ipa = txt[:48]
                elif ctag == "pos" and not pos:
                    p_low = txt.lower()
                    pos = POS_MAP.get(p_low, p_low + "." if len(p_low) <= 6 else "")
                elif ctag in ("quote", "def"):
                    g = clean_text(txt, 100)
                    if g and g not in glosses and len(glosses) < 5:
                        glosses.append(g)

            if orths and glosses:
                head = orths[0]
                nk = norm_key(head)
                if nk and len(head) <= 60:
                    rec = entries.get(nk)
                    if rec is None and len(entries) < max_entries * 2:
                        rec = {"d": head, "s": {}, "ipa": ipa, "f": set(), "prio": 2 if " " not in head else 0}
                        entries[nk] = rec
                    if rec is not None:
                        pb = rec["s"].setdefault(pos, [])
                        for g in glosses:
                            if g not in pb and len(pb) < 5:
                                pb.append(g)
                        rec["prio"] += len(glosses)
                        for alt in orths[1:]:
                            if norm_key(alt) != nk and len(rec["f"]) < 10:
                                rec["f"].add(alt)
            elem.clear()

    all_items = list(entries.items())
    if len(all_items) > max_entries:
        all_items.sort(key=lambda kv: (kv[1]["prio"], -len(kv[0])), reverse=True)
        all_items = all_items[:max_entries]

    compact = []
    for nk, rec in all_items:
        senses_arr = [[p, gs] for p, gs in list(rec["s"].items())[:3] if gs]
        if not senses_arr:
            continue
        forms_arr = sorted(rec["f"])[:10]
        row = [rec["d"], senses_arr, rec["ipa"] or ""]
        if forms_arr:
            row.append(forms_arr)
        compact.append(row)

    if len(compact) < 500:
        return None

    src_name = LANG_NAMES.get(src, src.upper())
    tgt_name = LANG_NAMES.get(tgt, tgt.upper())
    suffix = " (Lite)" if tier == "lite" else " (Full)" if tier == "full" else ""
    title = f"FreeDict {src_name}–{tgt_name}{suffix}"
    payload = {
        "v": 1,
        "id": dict_id,
        "src": src,
        "tgt": tgt,
        "tier": tier,
        "name": title,
        "source": "FreeDict",
        "license": "GPL / CC-BY-SA",
        "entryCount": len(compact),
        "entries": compact,
    }

    os.makedirs(os.path.join(out_dir, "packs"), exist_ok=True)
    out_file = os.path.join(out_dir, "packs", f"{dict_id}.json.gz")
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(out_file, "wb", compresslevel=9) as f:
        f.write(raw)

    gz_size = os.path.getsize(out_file)
    print(f"  [FreeDict] {dict_id:22s}: {len(compact):6d} entries | {gz_size/1024/1024:5.2f} MB gz ({time.time()-t0:.1f}s)")
    return {
        "id": dict_id,
        "src": src,
        "tgt": tgt,
        "pairKey": f"{src}-{tgt}",
        "tier": tier,
        "name": title,
        "source": "FreeDict",
        "license": "GPL / CC-BY-SA",
        "entryCount": len(compact),
        "sizeBytes": gz_size,
        "path": f"/packs/{dict_id}.json.gz",
    }


def build_kaikki_pack(src_code: str, lang_name: str, out_dir: str, max_entries: int = 40000):
    tgt_code = "en"
    dict_id = f"{src_code}-{tgt_code}-wiktionary"
    url = f"https://kaikki.org/dictionary/{urllib.request.quote(lang_name)}/kaikki.org-dictionary-{urllib.request.quote(lang_name)}.jsonl.gz"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    entries = {}
    extra_forms = defaultdict(set)
    t0 = time.time()

    with urllib.request.urlopen(req, timeout=120) as resp:
        decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS)
        buf = b""
        while True:
            chunk = resp.read(262144)
            if not chunk:
                break
            buf += decompressor.decompress(chunk)
            while True:
                nl = buf.find(b"\n")
                if nl < 0:
                    break
                raw_line = buf[:nl]
                buf = buf[nl + 1:]
                if not raw_line:
                    continue
                try:
                    obj = json.loads(raw_line)
                except Exception:
                    continue
                word = (obj.get("word") or "").strip()
                if not word or len(word) > 60:
                    continue
                nk = norm_key(word)
                if not nk:
                    continue

                pos_raw = (obj.get("pos") or "").lower().strip()
                pos = POS_MAP.get(pos_raw, pos_raw + "." if len(pos_raw) <= 6 else "")
                senses = obj.get("senses") or []

                is_pure_form_of = True
                lemma_targets = set()
                gloss_list = []
                for s in senses:
                    if not isinstance(s, dict):
                        continue
                    fof = s.get("form_of") or s.get("alt_of")
                    if fof and isinstance(fof, list):
                        for fo in fof:
                            if isinstance(fo, dict) and fo.get("word"):
                                lemma_targets.add(norm_key(fo["word"]))
                    gs = s.get("glosses") or []
                    if gs:
                        g0 = clean_text(gs[0], 110)
                        if g0 and not g0.lower().startswith(("inflection of ", "alternative spelling of ", "alternative form of ", "misspelling of ", "plural of ")):
                            is_pure_form_of = False
                            if g0 not in gloss_list and len(gloss_list) < 4:
                                gloss_list.append(g0)

                if lemma_targets and is_pure_form_of:
                    for lt in lemma_targets:
                        if lt and lt != nk and len(extra_forms[lt]) < 16:
                            extra_forms[lt].add(word)
                    continue
                if not gloss_list:
                    continue

                rec = entries.get(nk)
                if rec is None:
                    if len(entries) >= max_entries * 2:
                        continue
                    rec = {"d": word, "s": {}, "ipa": "", "f": set(), "prio": 2 if " " not in word else 0}
                    entries[nk] = rec
                rec["prio"] += len(gloss_list)
                if not rec["ipa"]:
                    for snd in (obj.get("sounds") or []):
                        if isinstance(snd, dict) and snd.get("ipa"):
                            rec["ipa"] = str(snd["ipa"])[:48]
                            break
                pb = rec["s"].setdefault(pos, [])
                for g in gloss_list:
                    if g not in pb and len(pb) < 4:
                        pb.append(g)
                for fm in (obj.get("forms") or []):
                    if isinstance(fm, dict):
                        fs = (fm.get("form") or "").strip()
                        if fs and len(fs) <= 44 and " " not in fs and norm_key(fs) != nk and len(rec["f"]) < 16:
                            rec["f"].add(fs)

    for lt, fset in extra_forms.items():
        rec = entries.get(lt)
        if rec is not None:
            for fw in fset:
                if len(rec["f"]) < 20:
                    rec["f"].add(fw)

    all_items = list(entries.items())
    if len(all_items) > max_entries:
        all_items.sort(key=lambda kv: (kv[1]["prio"], len(kv[1]["f"]), -len(kv[0])), reverse=True)
        all_items = all_items[:max_entries]

    compact = []
    for nk, rec in all_items:
        senses_arr = [[p, gs] for p, gs in list(rec["s"].items())[:3] if gs]
        if not senses_arr:
            continue
        forms_arr = sorted(rec["f"])[:20]
        row = [rec["d"], senses_arr, rec["ipa"] or ""]
        if forms_arr:
            row.append(forms_arr)
        compact.append(row)

    title = f"Wiktionary {lang_name}–English (Full)"
    payload = {
        "v": 1,
        "id": dict_id,
        "src": src_code,
        "tgt": tgt_code,
        "tier": "full",
        "name": title,
        "source": "Wiktionary (Kaikki)",
        "license": "CC-BY-SA 4.0",
        "entryCount": len(compact),
        "entries": compact,
    }
    os.makedirs(os.path.join(out_dir, "packs"), exist_ok=True)
    out_file = os.path.join(out_dir, "packs", f"{dict_id}.json.gz")
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(out_file, "wb", compresslevel=9) as f:
        f.write(raw)

    gz_size = os.path.getsize(out_file)
    print(f"  [Kaikki]   {dict_id:22s}: {len(compact):6d} entries | {gz_size/1024/1024:5.2f} MB gz ({time.time()-t0:.1f}s)")
    return {
        "id": dict_id,
        "src": src_code,
        "tgt": tgt_code,
        "pairKey": f"{src_code}-{tgt_code}",
        "tier": "full",
        "name": title,
        "source": "Wiktionary (Kaikki)",
        "license": "CC-BY-SA 4.0",
        "entryCount": len(compact),
        "sizeBytes": gz_size,
        "path": f"/packs/{dict_id}.json.gz",
    }


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else "C:/android-cache/bilingual-dicts-dist"
    os.makedirs(out_dir, exist_ok=True)

    print("Checking available WikDict 2_2026-11 SQLite pairs...")
    wd_html = urllib.request.urlopen(WIKDICT_BASE, timeout=25).read().decode("utf-8", errors="ignore")
    available_wd = set(m.replace(".sqlite3", "") for m in re.findall(r'href="([a-z]{2,3}-[a-z]{2,3}\.sqlite3)"', wd_html))
    selected_wd = [p for p in WIKDICT_PRIORITY_PAIRS if p in available_wd]
    print(f"Selected {len(selected_wd)} WikDict Wiktionary pairs.")

    print("Fetching FreeDict catalog...")
    fd_raw = json.loads(urllib.request.urlopen("https://freedict.org/freedict-database.json", timeout=25).read())
    fd_by_name = {x["name"]: x for x in fd_raw if isinstance(x, dict) and "name" in x and "releases" in x}

    catalog_packs = []

    # 1. WikDict Wiktionary Full packs (parallel 6 workers)
    print(f"\n=== Building {len(selected_wd)} WikDict (Wiktionary) Packs ===")
    with ThreadPoolExecutor(max_workers=6) as ex:
        futs = {ex.submit(build_wikdict_pack, pair, out_dir, 40000): pair for pair in selected_wd}
        for fut in as_completed(futs):
            pair = futs[fut]
            try:
                meta = fut.result()
                if meta:
                    catalog_packs.append(meta)
            except Exception as e:
                print(f"  [WikDict ERROR] {pair}: {e}")

    # 2. FreeDict packs (Arabic, Hindi, Croatian, Lite packs, etc.)
    selected_fd = [(fd_by_name[name], tier) for name, tier in FREEDICT_EXTRA_PAIRS if name in fd_by_name]
    print(f"\n=== Building {len(selected_fd)} FreeDict Packs ===")
    with ThreadPoolExecutor(max_workers=6) as ex:
        futs = {ex.submit(build_freedict_pack, item, out_dir, tier, 55000): item["name"] for item, tier in selected_fd}
        for fut in as_completed(futs):
            nm = futs[fut]
            try:
                meta = fut.result()
                if meta:
                    catalog_packs.append(meta)
            except Exception as e:
                print(f"  [FreeDict ERROR] {nm}: {e}")

    # 3. Kaikki gap languages (Korean, Hebrew, Hindi, Ukrainian, Vietnamese, Persian, Romanian, Thai -> EN)
    print(f"\n=== Building {len(KAIKKI_GAP_LANGS)} Kaikki Gap-Language Packs ===")
    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = {ex.submit(build_kaikki_pack, code, lname, out_dir, 35000): code for code, lname in KAIKKI_GAP_LANGS}
        for fut in as_completed(futs):
            code = futs[fut]
            try:
                meta = fut.result()
                if meta:
                    catalog_packs.append(meta)
            except Exception as e:
                print(f"  [Kaikki ERROR] {code}: {e}")

    # 4. CC-CEDICT Chinese-English (Simplified + Traditional + tone-marked Pinyin)
    print("\n=== Building CC-CEDICT Chinese-English Pack ===")
    try:
        from build_cedict_pack import build_cedict_pack
        cedict_meta = build_cedict_pack(out_dir)
        if cedict_meta:
            catalog_packs.append(cedict_meta)
    except Exception as e:
        print(f"  [CC-CEDICT ERROR] zh-en: {e}")

    catalog_packs.sort(key=lambda p: (p["pairKey"], 0 if p["tier"] == "full" else 1, -p["entryCount"]))
    unique_pairs = sorted(set(p["pairKey"] for p in catalog_packs))
    total_bytes = sum(p["sizeBytes"] for p in catalog_packs)

    catalog = {
        "version": 1,
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "packCount": len(catalog_packs),
        "pairCount": len(unique_pairs),
        "languages": LANG_NAMES,
        "packs": catalog_packs,
    }

    with open(os.path.join(out_dir, "catalog.json"), "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, separators=(",", ":"))

    with open(os.path.join(out_dir, "_headers"), "w", encoding="utf-8") as f:
        f.write("/*\n  Access-Control-Allow-Origin: *\n  Access-Control-Allow-Methods: GET, HEAD, OPTIONS\n  Cache-Control: public, max-age=604800\n\n/catalog.json\n  Cache-Control: public, max-age=3600\n")

    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as f:
        f.write(f"<!doctype html><title>BilingualEdition Offline Dictionaries</title><p>{len(catalog_packs)} packs across {len(unique_pairs)} language pairs. See <a href='/catalog.json'>catalog.json</a>.</p>")

    print(f"\n✓ BUILT {len(catalog_packs)} packs across {len(unique_pairs)} unique language pairs ({total_bytes/1024/1024:.1f} MB total) -> {out_dir}")


if __name__ == "__main__":
    main()
