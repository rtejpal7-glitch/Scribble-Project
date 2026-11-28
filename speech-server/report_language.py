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
_GLOSSARY_RE = re.compile(
    r"\b(" + "|".join(re.escape(k) for k in sorted(GLOSSARY, key=len, reverse=True)) + r")\b",
    re.IGNORECASE,
)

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


def apply_glossary(text: str) -> str:
    if not text:
        return text

    def sub(m: re.Match) -> str:
        word = m.group(0)
        repl = GLOSSARY[word.lower()]
        return repl[0].upper() + repl[1:] if word[0].isupper() else repl

    return _GLOSSARY_RE.sub(sub, text)


def looks_hinglish(text: str) -> bool:
    """True if `text` still reads as Hindi/Hinglish rather than English."""
    if not text:
        return False
    if _DEVANAGARI.search(text):
        return True
    words = [w.lower() for w in _WORD.findall(text)]
    if not words:
        return False
    weak_words = ("to", "me", "par", "le", "mat", "pair", "do", "ho")  # also English words
    hits = sum(1 for w in words if w in _MARKERS and w not in weak_words)
    weak = sum(1 for w in words if w in weak_words)
    return hits >= 2 or (hits == 1 and (len(words) <= 4 or weak >= 1))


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


def numbers_in(text: str) -> list[str]:
    return sorted(re.findall(r"\d+(?:\.\d+)?", text.translate(str.maketrans("०१२३४५६७८९", "0123456789"))))


def numbers_preserved(before: str, after: str) -> bool:
    return numbers_in(before) == numbers_in(after)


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
