"""Test-only report generator: returns a fixed report, including items that are
NOT in the transcript so the grounding checks can be tested. Never used by default."""


class StubReporter:
    name = "stub"

    def describe(self):
        return {"backend": "stub", "model": "stub-report", "enabled": True}

    def generate(self, language, transcript, medicines, mode="dictation"):
        self.last_mode = mode
        return {
            "patient": {"name": "Rahul", "age": 32, "sex": "male"},
            "chief_complaints": [{"complaint": "Itching", "duration": "2 weeks"}, "Rash on arms", {"complaint": "Bukhaar", "duration": "3 din"}],
            "history": "Itching for two weeks, worse at night.",
            "examination": "Red papules on both forearms.",
            "diagnosis": [
                {"text": "Allergic dermatitis", "source": "allergic dermatitis lag raha hai"},
                {"text": "Psoriasis", "source": "plaque psoriasis"},
            ],
            "medicines": [
                {"name": "Cetirizine", "strength": "10 mg", "dose": "1 tablet", "frequency": "at night",
                 "timing": "after food", "duration": "5 days", "route": "oral", "instructions": "",
                 "source": "cetirizine 10 mg raat ko khane ke baad paanch din"},
                # Values in the wrong fields, as small models sometimes return them:
                {"name": "Mometasone cream", "strength": "", "dose": "twice daily", "frequency": "2 weeks",
                 "timing": "", "duration": "", "route": "topical", "instructions": "",
                 "source": "mometasone cream din mein do baar do hafte"},
                {"name": "Prednisolone 40 milligram", "strength": "", "dose": "", "frequency": "once daily",
                 "timing": "", "duration": "10 days", "route": "oral", "instructions": "", "source": ""},
            ],
            "investigations": ["CBC", ""],
            "advice": ["Avoid hot water baths", "Garam paani se mat nahana"],
            "follow_up": "After 2 weeks",
            "unclear": ["'jalan wala' - unclear which area"],
        }

    # Second, small requests: Hinglish -> English rewrite and English -> Hindi translation.
    def complete(self, messages):
        import json

        system, user = messages[0]["content"], json.loads(messages[1]["content"])
        items = user["items"]
        if "clinical English" in system:
            fixed = {"Garam paani se mat nahana": "Avoid bathing with hot water"}
            return {"items": {k: fixed.get(v, v) for k, v in items.items()}}
        out = {}
        for k, v in items.items():
            # Deliberately change a number in one item: such translations must be rejected.
            out[k] = "७ दिन" if v == "10 days" else f"हिंदी: {v}"
        return {"items": out}
