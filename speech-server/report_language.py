"""Language clean-up for consultation reports.

Reports are written in English by default (and can be translated to Hindi on
request). Small local models sometimes leave Hinglish words in the English
report ("bukhaar (3 days)", "CBC test karva lijie") or put values in the
wrong medicine field ("3 times a day" as the dose). This module:

* replaces common Hinglish clinical words with English (deterministic glossary);
* detects text that is still Hinglish, so it can be rewritten in English by
  the model in a second, small request;
* repairs medicine fields (frequency in the dose column, strength inside the
  name, "milligram" -> "mg");
* checks that a rewrite or translation kept every number unchanged.
"""

from __future__ import annotations

import re

# Hinglish (Roman) -> English. Longest phrases are applied first.
GLOSSARY: dict[str, str] = {
    # symptoms
    "bukhaar": "fever", "bukhar": "fever", "bukhār": "fever", "taap": "fever",
    "khansi": "cough", "khaansi": "cough", "khasi": "cough", "sukhi khansi": "dry cough", "balgam": "phlegm", "kaf": "phlegm",
    "zukaam": "cold", "zukam": "cold", "jukam": "cold", "naak behna": "runny nose", "naak band": "blocked nose", "chheenk": "sneezing",
    "gale mein dard": "sore throat", "gale me dard": "sore throat", "gala dard": "sore throat", "gale mein kharash": "throat irritation", "gala kharab": "sore throat",
    "sar dard": "headache", "sir dard": "headache", "sardard": "headache", "sir mein dard": "headache", "sar mein dard": "headache",
    "pet dard": "abdominal pain", "pet mein dard": "abdominal pain", "pet me dard": "abdominal pain", "pet kharab": "upset stomach",
    "badan dard": "body ache", "body pain": "body ache", "jodon mein dard": "joint pain", "jodo me dard": "joint pain", "kamar dard": "back pain", "seene mein dard": "chest pain",
    "ulti": "vomiting", "ultiyan": "vomiting", "ji machlana": "nausea", "jee machlana": "nausea", "matli": "nausea",
    "dast": "diarrhoea", "loose motion": "diarrhoea", "loose motions": "diarrhoea", "kabz": "constipation", "kabj": "constipation",
    "chakkar": "dizziness", "chakkar aana": "dizziness", "kamzori": "weakness", "kamjori": "weakness", "thakaan": "fatigue", "thakan": "fatigue",
    "saans phoolna": "breathlessness", "saans lene mein taklif": "difficulty breathing", "saans ki taklif": "breathlessness",
    "khujli": "itching", "khujali": "itching", "jalan": "burning", "sujan": "swelling", "soojan": "swelling", "daane": "rash", "dane": "rash",
    "peshab mein jalan": "burning micturition", "bhookh nahi": "loss of appetite", "bhookh kam": "reduced appetite", "neend nahi": "insomnia",
    "khoon": "blood", "pus": "pus",
    # time words (complaint durations)
    "din se": "days", "dino se": "days", "hafte se": "weeks", "mahine se": "months", "saal se": "years",
    "din": "days", "hafte": "weeks", "hafta": "week", "mahine": "months", "mahina": "month",
    # instructions / timing
    "khane ke baad": "after food", "khaane ke baad": "after food", "khane se pehle": "before food", "khaane se pehle": "before food",
    "khali pet": "empty stomach", "khaali pet": "empty stomach", "subah": "morning", "shaam": "evening", "raat ko": "at night", "raat": "night",
    "sone se pehle": "at bedtime", "din mein ek baar": "once a day", "din mein do baar": "twice a day", "din mein teen baar": "three times a day",
    "ek baar": "once", "do baar": "twice", "teen baar": "three times",
    "garam paani": "warm water", "garam pani": "warm water", "gungune paani": "lukewarm water", "aaram": "rest", "paani zyada piyen": "drink plenty of water",
}
# Hindi function words / verb endings that do not occur in English clinical text.
_MARKERS = {
    "hai", "hain", "tha", "thi", "ho", "raha", "rahi", "rahe", "karo", "karein", "karen", "kariye", "kijiye", "kijie", "lijiye", "lijie",
    "karwa", "karva", "karvao", "karwao", "lo", "le", "lena", "dena", "dijiye", "aana", "aaiye", "aaye", "jaana", "piyen", "piyiye",
    "mein", "me", "se", "ka", "ki", "ke", "ko", "aur", "nahi", "nahin", "bhi", "wala", "wali", "kuch", "bahut", "zyada", "jyada", "kam",
    "agar", "toh", "to", "par", "pe", "abhi", "baad", "pehle", "saath", "liye", "unko", "inko", "mujhe", "aapko", "kab", "kitna",
}
# Everyday Hindi words that are not also English words (so "pet", "sir", "tab", "jab" are left out).
_MARKERS |= {
    "paani", "pani", "garam", "thanda", "nahana", "nahaiye", "khana", "khaana", "khaiye", "khao", "piyo", "peena", "lagana", "lagaiye",
    "dawai", "dawa", "dawaai", "roz", "rozana", "umar", "naam", "haath", "aankh", "kaan", "naak", "gala", "dard", "bimari", "takleef",
    "taklif", "jaldi", "thoda", "thodi", "bilkul", "accha", "theek", "kyunki", "lagta", "lagti", "hota", "hoti", "karta", "karti", "jaise",
    "wapas", "dobara", "saans", "neend", "bhookh", "kamzori", "chakkar", "ulti", "dast", "khujli", "jalan", "sujan", "bukhar", "bukhaar", "khansi",
}
_WORD = re.compile(r"[A-Za-zऀ-ॿ]+")
_DEVANAGARI = re.compile(r"[ऀ-ॿ]")


def norm_word(w: str) -> str:
    """Spelling-tolerant form of a Roman-Hindi word, so Whisper's variants match:
    haphte -> hafte, bukhaar -> bukhar, dijiye / dijie -> dijie, zyaada -> jyada."""
    w = w.lower()
    for a, b in (("ph", "f"), ("aa", "a"), ("ee", "i"), ("ii", "i"), ("oo", "u"), ("w", "v"), ("z", "j"), ("iye", "ie"), ("iy", "i"), ("q", "k")):
        w = w.replace(a, b)
    return w


_MARKERS_N = {norm_word(m) for m in _MARKERS}
# Also English words, so they only count alongside other Hindi words.
_WEAK_N = {norm_word(w) for w in ("to", "me", "par", "le", "mat", "pair", "do", "ho", "tin", "din", "sat", "the", "pe")}
_MARKERS_N -= _WEAK_N
_MARKERS_N |= {norm_word(w) for w in ("ek", "dijie", "dijiye", "karvaie", "karvaiye", "karvaye", "jata", "jati", "tej", "lal", "leni", "lene", "lijie", "unko", "inko", "aapka", "aapki", "naam", "baar", "bar", "khaane", "khane", "pina", "ghar", "jab", "tab")} - {"jab", "tab", "bar"}
_GLOSSARY_N: dict[tuple[str, ...], str] = {tuple(norm_word(t) for t in k.split()): v for k, v in GLOSSARY.items()}
_GLOSSARY_MAX = max(len(k) for k in _GLOSSARY_N)


def apply_glossary(text: str) -> str:
    """Replaces Hinglish clinical words/phrases with English, tolerant of spelling variants."""
    if not text:
        return text
    tokens = list(_WORD.finditer(text))
    out, pos, i = [], 0, 0
    while i < len(tokens):
        for n in range(min(_GLOSSARY_MAX, len(tokens) - i), 0, -1):
            key = tuple(norm_word(t.group(0)) for t in tokens[i : i + n])
            if key in _GLOSSARY_N:
                start, end = tokens[i].start(), tokens[i + n - 1].end()
                repl = _GLOSSARY_N[key]
                if tokens[i].group(0)[0].isupper():
                    repl = repl[0].upper() + repl[1:]
                out.append(text[pos:start] + repl)
                pos, i = end, i + n
                break
        else:
            i += 1
    out.append(text[pos:])
    return "".join(out)


def looks_hinglish(text: str) -> bool:
    """True if `text` still reads as Hindi/Hinglish rather than English."""
    if not text:
        return False
    if _DEVANAGARI.search(text):
        return True
    words = [norm_word(w) for w in _WORD.findall(text)]
    if not words:
        return False
    hits = sum(1 for w in words if w in _MARKERS_N)
    weak = sum(1 for w in words if w in _WEAK_N)
    glossary = sum(1 for w in words if (w,) in _GLOSSARY_N)
    return hits >= 2 or (hits == 1 and (len(words) <= 4 or weak >= 1 or glossary >= 1)) or (glossary >= 1 and (hits + weak) >= 1)


# --------------------------------------------------------------------------- #
# Medicine field repair
# --------------------------------------------------------------------------- #

_UNIT_RE = [
    (re.compile(r"\b(milligrams?|milli\s?grams?|mgs)\b", re.I), "mg"),
    (re.compile(r"\b(micrograms?|mcgs)\b", re.I), "mcg"),
    (re.compile(r"\b(grams?|gms?)\b", re.I), "g"),
    (re.compile(r"\b(millilit(?:re|er)s?|ml\.?)\b", re.I), "ml"),
]
_FREQ = re.compile(
    r"(\b(once|twice|thrice)\b|\btimes?\s+(a|per)\s+day\b|\bdaily\b|\bevery\s+\d+\s*(hours?|hrs?)\b|\b\d\s*-\s*\d\s*-\s*\d\b|\b(sos|od|bd|bid|tds|tid|qid|hs)\b|\bat\s+(night|bedtime)\b|\bas\s+needed\b|\bwhen\s+needed\b)",
    re.I,
)
_DURATION = re.compile(r"^\s*(for\s+)?\d+(\.\d+)?\s*(days?|weeks?|months?)\s*$", re.I)
_DOSE_AMOUNT = re.compile(r"\b\d+(\.\d+)?\s*(tablets?|tabs?|capsules?|caps?|ml|drops?|puffs?|sachets?|teaspoons?|tsp|spoons?)\b|\bhalf\b|\bthin layer\b", re.I)
_STRENGTH_IN_NAME = re.compile(r"^(?P<name>.*?[A-Za-z])\s+(?P<strength>\d+(\.\d+)?\s*(mg|mcg|g|ml|iu|%)(\s*/\s*\d+(\.\d+)?\s*(mg|ml))?)\s*$", re.I)


def normalise_units(text: str) -> str:
    for rx, repl in _UNIT_RE:
        text = rx.sub(repl, text)
    return re.sub(r"(\d)\s*(mg|mcg|ml)\b", r"\1 \2", text)


def repair_medicine(m: dict) -> dict:
    """Put values back in the right fields. Never invents values."""
    m = dict(m)
    for k in ("name", "strength", "dose", "frequency", "timing", "duration", "route", "instructions"):
        m[k] = normalise_units(m.get(k, "") or "")
    # "Paracetamol 650 mg" in the name -> name + strength.
    if not m["strength"]:
        hit = _STRENGTH_IN_NAME.match(m["name"])
        if hit:
            m["name"], m["strength"] = hit.group("name").strip(), hit.group("strength").strip()
    # Frequency written into the dose field, duration into frequency ("3 times a day" | "3 days").
    if m["dose"] and _FREQ.search(m["dose"]) and not _DOSE_AMOUNT.search(m["dose"]):
        if m["frequency"] and _DURATION.match(m["frequency"]) and not m["duration"]:
            m["duration"] = m["frequency"]
            m["frequency"] = m["dose"]
            m["dose"] = ""
        elif not m["frequency"]:
            m["frequency"], m["dose"] = m["dose"], ""
    if m["frequency"] and _DURATION.match(m["frequency"]) and not m["duration"]:
        m["duration"], m["frequency"] = m["frequency"], ""
    if m["dose"] and _DURATION.match(m["dose"]) and not m["duration"]:
        m["duration"], m["dose"] = m["dose"], ""
    m["duration"] = re.sub(r"^\s*for\s+", "", m["duration"], flags=re.I)
    return m


NUMBER_WORDS: dict[str, float] = {
    # English
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
    "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30,
    "forty": 40, "fifty": 50, "hundred": 100, "half": 0.5, "once": 1, "twice": 2, "thrice": 3, "single": 1, "double": 2,
    "a week": 1, "a day": 1, "a month": 1,
    # Hinglish (Roman)
    "ek": 1, "do": 2, "teen": 3, "tin": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5, "chhe": 6, "che": 6, "chheh": 6,
    "saat": 7, "sat": 7, "aath": 8, "ath": 8, "nau": 9, "das": 10, "gyarah": 11, "barah": 12, "baarah": 12, "pandrah": 15,
    "bees": 20, "tees": 30, "chalis": 40, "pachas": 50, "sau": 100, "aadha": 0.5, "adha": 0.5, "dedh": 1.5, "dhai": 2.5,
    # Hindi (Devanagari)
    "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10,
    "बारह": 12, "पंद्रह": 15, "बीस": 20, "तीस": 30, "सौ": 100, "आधा": 0.5, "डेढ़": 1.5, "ढाई": 2.5,
}
_NUMBER_WORDS_N = {norm_word(k): v for k, v in NUMBER_WORDS.items() if " " not in k}
_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")


def digit_numbers(text: str) -> set[float]:
    return {float(m) for m in re.findall(r"\d+(?:\.\d+)?", text.translate(_DIGITS))}


def numbers_in(text: str) -> set[float]:
    """Numbers written as digits or as English / Hinglish / Hindi words."""
    out = digit_numbers(text)
    for w in _WORD.findall(text.translate(_DIGITS)):
        n = _NUMBER_WORDS_N.get(norm_word(w))
        if n is not None:
            out.add(float(n))
    return out


def numbers_preserved(before: str, after: str) -> bool:
    """A rewrite/translation keeps every number: digits in `before` all appear in
    `after`, and `after` introduces no number that wasn't said (as digits or words,
    allowing week <-> day conversions)."""
    b_all, a_all = numbers_in(before), numbers_in(after)
    if not digit_numbers(before) <= a_all:
        return False
    allowed = b_all | {x * 7 for x in b_all} | {x / 7 for x in b_all}
    return digit_numbers(after) <= allowed


# --------------------------------------------------------------------------- #
# Did the report keep everything that was said?
# --------------------------------------------------------------------------- #


def split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.?!\u0964])\s+|\n+", text.strip())
    return [p.strip() for p in parts if p and p.strip()]


# English clinical words, each with words that count as "covered" in the report.
_CLINICAL = {
    "fever": ("fever", "pyrexia", "febrile", "temperature"),
    "temperature": ("temperature", "fever", "°"),
    "cough": ("cough",), "cold": ("cold", "coryza", "rhinitis"), "throat": ("throat", "pharyn", "tonsil"),
    "pain": ("pain", "ache", "tender"), "ache": ("ache", "pain"), "headache": ("headache", "cephalgia"),
    "vomiting": ("vomit", "emesis"), "nausea": ("nausea",), "diarrhoea": ("diarrh", "loose"), "diarrhea": ("diarrh", "loose"),
    "constipation": ("constipat",), "dizziness": ("dizz", "vertigo", "giddi"), "weakness": ("weak", "fatigue", "tired"),
    "fatigue": ("fatigue", "tired", "weak"), "rash": ("rash", "erupt", "papul", "lesion"), "itching": ("itch", "prurit"),
    "swelling": ("swell", "oedema", "edema"), "burning": ("burn",), "breathlessness": ("breath", "dyspn"),
    "bleeding": ("bleed", "blood"), "bp": ("bp", "blood pressure"), "pulse": ("pulse", "heart rate"), "sugar": ("sugar", "glucose"),
    "weight": ("weight", "kg"), "red": ("red", "erythem", "congest", "inflam"), "phlegm": ("phlegm", "sputum"),
    "sneezing": ("sneez",), "allergy": ("allerg",), "chest": ("chest",), "abdominal": ("abdom", "stomach"),
}
_CLINICAL_RE = re.compile(r"\b(" + "|".join(sorted(_CLINICAL, key=len, reverse=True)) + r")\b", re.I)
_TEMP_CUE = re.compile(r"\b(degrees?|temperature|temp|fever|bukhar|bukhaar|taap)\b|°", re.I)
_NUM_RAW = re.compile(r"\d+(?:\.\d+)*")


def _report_text(report: dict) -> str:
    parts = [report.get("history", ""), report.get("examination", ""), report.get("follow_up", "")]
    parts += [c.get("complaint", "") + " " + c.get("duration", "") for c in report.get("chief_complaints", [])]
    parts += [d.get("text", "") for d in report.get("diagnosis", [])]
    parts += report.get("investigations", []) + report.get("advice", [])
    for m in report.get("medicines", []):
        parts += [m.get(k, "") for k in ("name", "strength", "dose", "frequency", "timing", "duration", "route", "instructions")]
    p = report.get("patient", {})
    parts += [p.get("name", ""), p.get("age", ""), p.get("sex", "")]
    return " ".join(x for x in parts if x).lower()


def coverage_notes(sentences: list[str], english: list[str], report: dict) -> list[str]:
    """Notes for the doctor: sentences with a symptom, finding or value that the
    report does not contain, and temperatures that look misheard. Never edits."""
    text = _report_text(report)
    numbers = numbers_in(text)
    notes: list[str] = []
    for orig, en in zip(sentences, english):
        probe = f"{en} {apply_glossary(orig)}"
        terms = {t.lower() for t in _CLINICAL_RE.findall(probe)}
        nums = digit_numbers(orig)
        if terms or nums:
            covered = any(any(c in text for c in _CLINICAL[t]) for t in terms)
            missing_numbers = [n for n in nums if n not in numbers]
            if (terms and not covered) or (missing_numbers and not covered):
                notes.append(f"Not in the report: \u201c{orig}\u201d")
        if _TEMP_CUE.search(orig) or _TEMP_CUE.search(en):
            raw = _NUM_RAW.findall(orig.translate(_DIGITS))
            values = []
            for r in raw:
                try:
                    values.append((r, float(r)))
                except ValueError:  # e.g. "01.01.5"
                    values.append((r, -1.0))
            odd = [r for r, v in values if not (94 <= v <= 108 or 34 <= v <= 42.5)]
            if values and len(odd) == len(values):
                notes.append(f"Check the temperature in \u201c{orig}\u201d: {', '.join(odd)} doesn't look like a body temperature (possibly misheard).")
    seen: set[str] = set()
    return [n for n in notes if not (n in seen or seen.add(n))]


_DX_CUE = re.compile(
    r"\b(diagnos\w*|impression|provisional|suspect\w*|likely|probabl\w*|lag\s*(raha|rahi|rhe|ra)|lagta|lagti|lagte|ho\s*sakta|case\s+of|consistent\s+with|suggestive|nidan)\b|निदान|लग\s*रहा|लगता",
    re.I,
)


def diagnosis_stated(source: str) -> bool:
    """Did the quoted words present this as a diagnosis (not just a symptom)?"""
    return bool(source) and bool(_DX_CUE.search(source))


# --------------------------------------------------------------------------- #
# Prompts for the second, small request
# --------------------------------------------------------------------------- #

TO_ENGLISH_PROMPT = """You rewrite short phrases from a clinical note into clear, concise clinical English.
The phrases may be Hinglish (Hindi in Roman script) or mixed Hindi/English. Translate the Hindi parts; keep medicine names, numbers, units and medical terms exactly as they are. Do not add information.
Reply with JSON only: {"items": {"<same key>": "<English text>", ...}} using exactly the keys you were given."""

TO_HINDI_PROMPT = """You translate parts of a doctor's prescription from English into simple, clear Hindi (Devanagari script) for the patient.
Rules:
- Keep medicine names, test names (CBC, X-ray, HbA1c…), numbers and units (mg, ml) exactly as written, in English letters.
- Keep every number unchanged. Do not add, remove or explain anything.
- Use common words a patient understands (e.g. "after food" -> "खाने के बाद", "twice a day" -> "दिन में दो बार").
Reply with JSON only: {"items": {"<same key>": "<Hindi text>", ...}} using exactly the keys you were given."""
