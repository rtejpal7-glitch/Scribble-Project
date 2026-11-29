"""Consultation report: turns a dictated transcript into a structured clinical note.

The doctor dictates the consultation (complaints, findings, diagnosis, medicines
with doses and durations). A *local* language model (same backend as the
sentence check) organises what was said into sections. It must not add
anything that was not dictated, and this module double-checks that:

* every medicine and diagnosis carries a "source" quote that must be found in
  the transcript (fuzzy match, because recognition is imperfect);
* every medicine name must itself be found in the transcript;
* numbers in strength / duration must appear in the transcript (as digits or
  as English / Hinglish / Hindi number words).

Items that fail a check are returned with flags so the app can highlight them
for the doctor. The report is a draft for the doctor to review and edit; it is
never used without review.
"""

from __future__ import annotations

import difflib
import json
from collections import OrderedDict
import re
import time
from typing import Protocol

from report_language import (
    TO_ENGLISH_PROMPT,
    TO_HINDI_PROMPT,
    apply_glossary,
    coverage_notes,
    diagnosis_stated,
    looks_hinglish,
    numbers_in,
    numbers_preserved,
    repair_medicine,
    split_sentences,
)
from suggest import LANGUAGE_DESCRIPTIONS, SuggestError, _post_json

MAX_TRANSCRIPT_CHARS = 30000

DICTATION_INTRO = """You turn a doctor's dictated consultation into a structured clinical note.
The text is the doctor dictating. It comes from automatic speech recognition, so it can contain misheard words and rough grammar. Language: {language}."""

CONVERSATION_INTRO = """You turn a recorded consultation into a structured clinical note.
The text is a conversation between a doctor and a patient (sometimes a relative or attendant too), recorded by automatic speech recognition WITHOUT speaker labels, so it can contain misheard words and rough grammar. Language: {language}.
Work out who is speaking from what is said: the doctor asks questions, examines, explains, diagnoses and prescribes; the patient describes symptoms, their duration and history.
- Chief complaints and history come from what the patient (or attendant) reports and the doctor's questions they answer.
- Diagnosis, medicines, investigations, advice and follow-up come ONLY from what the doctor says. A patient's own guess (e.g. "mujhe lagta hai typhoid hai") is history, not a diagnosis, unless the doctor confirms it.
- Ignore greetings and small talk."""

SYSTEM_PROMPT = """{intro}

The transcript is given line by line. Lines spoken in Hindi/Hinglish are followed by "=>" and a machine translation into English: use the English to understand the line, but take medicine names and numbers from the original words, and quote the original words in "source".
Rules:
- Use ONLY what is said in the transcript. Never add a diagnosis, medicine, dose, test, advice or follow-up that was not said. If something is not mentioned, leave it empty ("" or []).
- Write EVERY field in clear, concise clinical English, even when the dictation is in Hindi or Hinglish. No Hindi or Hinglish words may remain (e.g. "bukhar" -> "fever", "khansi" -> "cough", "gale mein dard" -> "sore throat", "CBC karwa lijiye" -> "CBC"). Only the "source" fields stay in the original words.
- Copy medicine names, strengths, numbers and durations exactly as said, converting number words to digits (e.g. "do hafte" -> "2 weeks", "paanch din" -> "5 days", "six fifty mg" -> "650 mg").
- Include EVERY symptom, finding and measured value that is mentioned (fever, temperature, BP, pulse, weight, red throat…): symptoms in chief_complaints/history, findings and values in examination. Do not drop a sentence because a word looks misheard; copy the value as said.
- Diagnosis: only what the doctor stated as the diagnosis or impression (e.g. "diagnosis hai…", "…lag raha hai"). If no diagnosis was stated, leave it empty: a symptom is not a diagnosis. Add "(provisional)" only if the doctor said so.
- Medicines: one entry per medicine, fields used strictly as follows (leave a field "" if it was not said; never move a value into another field):
  name: the medicine only, without strength ("Paracetamol")
  strength: amount of drug per unit ("650 mg", "500 mg", "1%")
  dose: how much per intake ("1 tablet", "5 ml", "thin layer"); NOT how often, NOT how long
  frequency: how often ("once a day", "twice a day", "three times a day", "1-0-1", "at night", "when needed")
  timing: relation to food or time ("after food", "before food", "empty stomach", "at bedtime")
  duration: for how long ("3 days", "2 weeks")
  Example: "Paracetamol 650 mg din mein teen baar teen din" -> {{"name": "Paracetamol", "strength": "650 mg", "dose": "", "frequency": "three times a day", "timing": "", "duration": "3 days"}}
- Investigations: only the test names ("CBC"). Advice: what the patient should do, in English. Follow-up: when to come back.
- For every diagnosis and medicine, "source" must be the exact words from the transcript it came from (copy them, do not translate).
- Patient name, age and sex only if they were said.
- Put anything you could not understand, that seems misheard, or that contradicts itself into "unclear" (quote the transcript words and say briefly what is unclear).
Return only JSON with exactly this shape:
{{"patient": {{"name": "", "age": "", "sex": ""}},
 "chief_complaints": [{{"complaint": "", "duration": ""}}],
 "history": "",
 "examination": "",
 "diagnosis": [{{"text": "", "source": ""}}],
 "medicines": [{{"name": "", "strength": "", "dose": "", "frequency": "", "timing": "", "duration": "", "route": "", "instructions": "", "source": ""}}],
 "investigations": [""],
 "advice": [""],
 "follow_up": "",
 "unclear": [""]}}"""


class Reporter(Protocol):
    name: str

    def describe(self) -> dict: ...

    def generate(self, language: str, transcript: str, medicines: list[str], mode: str = "dictation") -> dict: ...


MODES = ("dictation", "conversation")


def _messages(language: str, transcript: str, medicines: list[str], mode: str = "dictation") -> list[dict]:
    # `transcript` may be numbered lines "original  =>  English" (see english_transcript).
    user = {"transcript": transcript}
    if medicines:
        user["known_medicine_names"] = medicines[:300]
    lang = LANGUAGE_DESCRIPTIONS.get(language, language)
    intro = (CONVERSATION_INTRO if mode == "conversation" else DICTATION_INTRO).format(language=lang)
    return [
        {"role": "system", "content": SYSTEM_PROMPT.format(intro=intro)},
        {"role": "user", "content": json.dumps(user, ensure_ascii=False)},
    ]


def _parse(content: str) -> dict:
    content = content.strip()
    if content.startswith("```"):
        content = re.sub(r"^```(?:json)?|```$", "", content, flags=re.M).strip()
    try:
        data = json.loads(content)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", content, re.S)
        if not m:
            raise SuggestError("The language model did not return a report.")
        try:
            data = json.loads(m.group(0))
        except json.JSONDecodeError as e:
            raise SuggestError("The language model returned an unreadable report.") from e
    if not isinstance(data, dict):
        raise SuggestError("The language model returned an unreadable report.")
    return data


class OllamaReporter:
    name = "ollama"

    def __init__(self, url: str, model: str, timeout: float = 300.0):
        self.url, self.model, self.timeout = url.rstrip("/"), model, timeout

    def describe(self) -> dict:
        return {"backend": self.name, "model": self.model, "enabled": True}

    def complete(self, messages: list[dict]) -> dict:
        out = _post_json(
            f"{self.url}/api/chat",
            {
                "model": self.model,
                "messages": messages,
                "stream": False,
                "format": "json",
                "keep_alive": "10m",
                # Long consultations need a bigger context than Ollama's default.
                "options": {"temperature": 0, "num_ctx": 8192},
            },
            self.timeout,
        )
        return _parse(out.get("message", {}).get("content", ""))

    def generate(self, language, transcript, medicines, mode="dictation"):
        return self.complete(_messages(language, transcript, medicines, mode))


class OpenAICompatibleReporter:
    name = "openai-compatible"

    def __init__(self, url: str, model: str, api_key: str = "", timeout: float = 300.0):
        self.url, self.model, self.api_key, self.timeout = url.rstrip("/"), model, api_key, timeout

    def describe(self) -> dict:
        return {"backend": self.name, "model": self.model, "enabled": True}

    def generate(self, language, transcript, medicines, mode="dictation"):
        return self.complete(_messages(language, transcript, medicines, mode))

    def complete(self, messages: list[dict]) -> dict:
        headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else None
        out = _post_json(
            f"{self.url}/v1/chat/completions",
            {
                "model": self.model,
                "messages": messages,
                "temperature": 0,
                "response_format": {"type": "json_object"},
            },
            self.timeout,
            headers,
        )
        try:
            return _parse(out["choices"][0]["message"]["content"])
        except (KeyError, IndexError, TypeError) as e:
            raise SuggestError("Unexpected reply from the language model server.") from e


def load_reporter(backend: str, url: str, model: str, api_key: str = "") -> Reporter | None:
    spec = (backend or "").strip()
    backend = spec.lower()
    if backend in ("", "off", "none"):
        return None
    if backend == "ollama":
        return OllamaReporter(url or "http://127.0.0.1:11434", model or "qwen2.5:7b-instruct")
    if backend in ("openai", "openai-compatible"):
        return OpenAICompatibleReporter(url or "http://127.0.0.1:8080", model or "local-model", api_key)
    if ":" in spec:  # module:Class (tests)
        module_name, _, cls_name = spec.partition(":")
        module = __import__(module_name, fromlist=[cls_name])
        return getattr(module, cls_name)()
    raise ValueError(f"Unknown REPORT_BACKEND '{backend}'")


# --------------------------------------------------------------------------- #
# Grounding checks
# --------------------------------------------------------------------------- #

NUMBER_WORDS = {
    # English
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
    "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30,
    "forty": 40, "fifty": 50, "hundred": 100, "half": 0.5, "once": 1, "twice": 2, "thrice": 3, "single": 1, "double": 2,
    # Hinglish (Roman)
    "ek": 1, "do": 2, "teen": 3, "tin": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5, "chhe": 6, "che": 6, "chheh": 6,
    "saat": 7, "sat": 7, "aath": 8, "ath": 8, "nau": 9, "das": 10, "gyarah": 11, "barah": 12, "baarah": 12, "pandrah": 15,
    "bees": 20, "tees": 30, "chalis": 40, "pachas": 50, "sau": 100, "aadha": 0.5, "adha": 0.5, "dedh": 1.5, "dhai": 2.5,
    # Hindi (Devanagari)
    "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10,
    "बारह": 12, "पंद्रह": 15, "बीस": 20, "तीस": 30, "सौ": 100, "आधा": 0.5, "डेढ़": 1.5, "ढाई": 2.5,
}
# Units implied by a word ("hafta" = 7 days etc.) let "1 week" match "ek hafta".
_DEVANAGARI_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")


def _norm_text(s: str) -> str:
    s = s.translate(_DEVANAGARI_DIGITS).lower()
    s = re.sub(r"[^\w\s.]", " ", s)
    s = re.sub(r"(?<!\d)\.|\.(?!\d)", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _numbers_in(s: str) -> set[float]:
    return numbers_in(s)


def _find(needle: str, words: list[str], threshold: float) -> bool:
    """Fuzzy search: does `needle` (roughly) occur as a run of words in `words`?"""
    target = _norm_text(needle).split()
    if not target:
        return False
    n = len(target)
    joined_target = " ".join(target)
    if n == 1 and len(joined_target) < 3:
        return joined_target in words
    best = 0.0
    for size in {max(1, n - 1), n, n + 1}:
        for i in range(0, max(1, len(words) - size + 1)):
            window = " ".join(words[i : i + size])
            if abs(len(window) - len(joined_target)) > max(4, len(joined_target) * 0.5):
                continue
            r = difflib.SequenceMatcher(None, joined_target, window, autojunk=False).ratio()
            if r > best:
                best = r
                if best >= threshold:
                    return True
    return False


def _s(v, limit: int = 400) -> str:
    if v is None:
        return ""
    if isinstance(v, (int, float)):
        v = str(v)
    if not isinstance(v, str):
        return ""
    return re.sub(r"\s+", " ", v).strip()[:limit]


def _list(v, limit: int = 30) -> list:
    return v[:limit] if isinstance(v, list) else []


def sanitise(raw: dict, transcript: str) -> dict:
    """Coerce the model's JSON into the report shape and add grounding flags."""
    words = _norm_text(transcript).split()
    transcript_numbers = _numbers_in(transcript)
    patient = raw.get("patient") if isinstance(raw.get("patient"), dict) else {}

    complaints = []
    for c in _list(raw.get("chief_complaints")):
        if isinstance(c, str):
            c = {"complaint": c}
        if isinstance(c, dict) and _s(c.get("complaint")):
            complaints.append({"complaint": _s(c.get("complaint"), 200), "duration": _s(c.get("duration"), 80)})

    diagnosis = []
    for d in _list(raw.get("diagnosis"), 10):
        if isinstance(d, str):
            d = {"text": d}
        if not isinstance(d, dict) or not _s(d.get("text")):
            continue
        source = _s(d.get("source"), 300)
        flags = [] if source and _find(source, words, 0.72) else ["source-not-found"]
        diagnosis.append({"text": _s(d.get("text"), 200), "source": source, "flags": flags})

    medicines = []
    for m in _list(raw.get("medicines"), 25):
        if not isinstance(m, dict) or not _s(m.get("name")):
            continue
        item = repair_medicine({k: _s(m.get(k), 160) for k in ("name", "strength", "dose", "frequency", "timing", "duration", "route", "instructions")})
        item["source"] = _s(m.get("source"), 300)
        flags = []
        if not _find(item["name"], words, 0.75):
            flags.append("name-not-in-transcript")
        if not item["source"] or not _find(item["source"], words, 0.72):
            flags.append("source-not-found")
        spoken = _numbers_in(item["strength"] + " " + item["duration"])
        # "1 week" may be said as "7 din"; accept either side of week/day conversions.
        alt = {x * 7 for x in transcript_numbers} | {x / 7 for x in transcript_numbers}
        if any(n not in transcript_numbers and n not in alt for n in spoken):
            flags.append("number-not-in-transcript")
        item["flags"] = flags
        medicines.append(item)

    def strings(key: str, limit: int = 20) -> list[str]:
        return [x for x in (_s(v, 300) for v in _list(raw.get(key), limit)) if x]

    return {
        "patient": {"name": _s(patient.get("name"), 80), "age": _s(patient.get("age"), 20), "sex": _s(patient.get("sex"), 20)},
        "chief_complaints": complaints,
        "history": _s(raw.get("history"), 2000),
        "examination": _s(raw.get("examination"), 2000),
        "diagnosis": diagnosis,
        "medicines": medicines,
        "investigations": strings("investigations"),
        "advice": strings("advice"),
        "follow_up": _s(raw.get("follow_up"), 200),
        "unclear": strings("unclear", 15),
    }


# --------------------------------------------------------------------------- #
# English throughout (and Hindi on request)
# --------------------------------------------------------------------------- #

_MED_TEXT = ("dose", "frequency", "timing", "duration", "route", "instructions")


def _flatten(report: dict) -> dict[str, str]:
    """Report text fields (not names, strengths or sources) as key -> text."""
    flat: dict[str, str] = {}
    for k in ("history", "examination", "follow_up"):
        flat[k] = report.get(k, "")
    for i, c in enumerate(report.get("chief_complaints", [])):
        flat[f"chief_complaints.{i}.complaint"] = c.get("complaint", "")
        flat[f"chief_complaints.{i}.duration"] = c.get("duration", "")
    for i, d in enumerate(report.get("diagnosis", [])):
        flat[f"diagnosis.{i}.text"] = d.get("text", "")
    for key in ("investigations", "advice"):
        for i, v in enumerate(report.get(key, [])):
            flat[f"{key}.{i}"] = v
    for i, m in enumerate(report.get("medicines", [])):
        for f in _MED_TEXT:
            flat[f"medicines.{i}.{f}"] = m.get(f, "")
    return {k: v for k, v in flat.items() if v}


def _unflatten_into(report: dict, flat: dict[str, str]) -> None:
    for key, value in flat.items():
        parts = key.split(".")
        if len(parts) == 1:
            report[parts[0]] = value
        elif len(parts) == 2:
            report[parts[0]][int(parts[1])] = value
        else:
            report[parts[0]][int(parts[1])][parts[2]] = value


def _rewrite(reporter, prompt: str, items: dict[str, str]) -> dict[str, str]:
    if not items or not hasattr(reporter, "complete"):
        return {}
    out = reporter.complete(
        [{"role": "system", "content": prompt}, {"role": "user", "content": json.dumps({"items": items}, ensure_ascii=False)}]
    )
    res = out.get("items") if isinstance(out, dict) else None
    if not isinstance(res, dict):
        return {}
    return {k: _s(v, 2000) for k, v in res.items() if k in items and isinstance(v, str) and v.strip()}


def make_english(reporter, report: dict) -> dict:
    """Leaves no Hindi/Hinglish in the report's English fields.

    Single words go through the glossary; whole phrases that are still Hinglish
    are rewritten by the model in one small extra request. A rewrite that
    changes any number is rejected. Anything left over is listed under
    "unclear" so the doctor sees it.
    """
    flat = _flatten(report)
    pending = {k: v for k, v in flat.items() if looks_hinglish(v)}
    result = {k: apply_glossary(v) for k, v in flat.items() if k not in pending}
    rewritten: dict[str, str] = {}
    if pending:
        try:
            rewritten = _rewrite(reporter, TO_ENGLISH_PROMPT, pending)
        except SuggestError:
            rewritten = {}
    for k, original in pending.items():
        new = rewritten.get(k)
        new = apply_glossary(new if new and numbers_preserved(original, new) else original)
        if looks_hinglish(new):
            report["unclear"].append(f"Not translated to English: \u201c{original}\u201d")
        result[k] = new
    _unflatten_into(report, result)
    return report


MAX_TRANSLATE_ITEMS = 120


def run_translate(reporter: Reporter, body: dict) -> dict:
    """Translates report text items (key -> English) into Hindi for the patient."""
    if body.get("target") != "hi":
        raise ValueError("target must be hi")
    items = body.get("items")
    if not isinstance(items, dict) or not items:
        raise ValueError("items must be a non-empty object")
    clean = {str(k)[:80]: v[:1000] for k, v in list(items.items())[:MAX_TRANSLATE_ITEMS] if isinstance(v, str) and v.strip()}
    started = time.perf_counter()
    translated = _rewrite(reporter, TO_HINDI_PROMPT, clean)
    out: dict[str, str] = {}
    kept_english: list[str] = []
    for k, english in clean.items():
        hindi = translated.get(k)
        # A translation that changes a number (dose, duration…) is not used.
        if hindi and numbers_preserved(english, hindi):
            out[k] = hindi
        else:
            kept_english.append(k)
    return {
        "items": out,
        "kept_english": kept_english,
        "model": reporter.describe().get("model"),
        "llm_ms": int((time.perf_counter() - started) * 1000),
    }


# Sentence -> English translations, kept between requests so live updates only
# translate the sentences that are new. In memory only; never logged or saved.
_EN_CACHE: "OrderedDict[str, str]" = OrderedDict()
_EN_CACHE_MAX = 4000


def english_sentences(translator, sentences: list[str]) -> list[str]:
    """English for each sentence (unchanged if already English). Cached."""
    out: list[str | None] = []
    todo: dict[str, str] = {}
    for i, sent in enumerate(sentences):
        if not looks_hinglish(sent):
            out.append(sent)
        elif sent in _EN_CACHE:
            _EN_CACHE.move_to_end(sent)
            out.append(_EN_CACHE[sent])
        else:
            out.append(None)
            todo[f"s{i}"] = sent
    if todo:
        try:
            done = _rewrite(translator, TO_ENGLISH_PROMPT, todo)
        except SuggestError:
            done = {}
        for key, sent in todo.items():
            en = done.get(key)
            # A translation that changes a number is not used (the original words are kept).
            final = en if en and numbers_preserved(sent, en) else apply_glossary(sent)
            if key in done:  # remember the outcome, so live updates don't ask again
                _EN_CACHE[sent] = final
                while len(_EN_CACHE) > _EN_CACHE_MAX:
                    _EN_CACHE.popitem(last=False)
            out[int(key[1:])] = final
    return [o if o is not None else s for o, s in zip(out, sentences)]


def english_transcript(sentences: list[str], english: list[str]) -> str:
    lines = []
    for i, (orig, en) in enumerate(zip(sentences, english), 1):
        lines.append(f"{i}. {orig}" if en == orig else f"{i}. {orig}  =>  {en}")
    return "\n".join(lines)


def run_report(reporter: Reporter, body: dict, translator=None) -> dict:
    language = body.get("language")
    if language not in LANGUAGE_DESCRIPTIONS:
        raise ValueError("language must be en-IN, hi-IN or hinglish")
    transcript = body.get("transcript")
    if not isinstance(transcript, str) or not transcript.strip():
        raise ValueError("transcript must be non-empty text")
    transcript = transcript.strip()
    if len(transcript) > MAX_TRANSCRIPT_CHARS:
        raise ValueError(f"transcript is longer than {MAX_TRANSCRIPT_CHARS} characters")
    medicines = [m[:60] for m in body.get("medicines", []) if isinstance(m, str)][:300]
    mode = body.get("mode", "dictation")
    if mode not in MODES:
        raise ValueError("mode must be dictation or conversation")
    started = time.perf_counter()
    # 1. Hinglish/Hindi sentences -> English first: the report model reads English far more reliably.
    sentences = split_sentences(transcript)
    english = english_sentences(translator or reporter, sentences) if language != "en-IN" else sentences
    prompt_text = english_transcript(sentences, english)
    # 2. Draft the report; ground it against the original words and the English translation.
    raw = reporter.generate(language, prompt_text, medicines, mode)
    report = make_english(reporter, sanitise(raw, transcript + "\n" + "\n".join(english)))
    # 3. Anything said that the report left out, or a value that looks misheard, is listed for the doctor.
    report["unclear"].extend(coverage_notes(sentences, english, report))
    for d in report["diagnosis"]:
        if "source-not-found" not in d["flags"] and not diagnosis_stated(d.get("source", "")):
            d["flags"].append("not-stated-as-diagnosis")
    return {
        "report": report,
        "model": reporter.describe().get("model"),
        "llm_ms": int((time.perf_counter() - started) * 1000),
        "mode": mode,
    }
