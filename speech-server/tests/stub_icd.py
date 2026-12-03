"""Test-only ICD-11 source."""


class StubIcd:
    def describe(self):
        return {"enabled": True, "source": "stub", "release": "2025-01"}

    def search(self, q, limit=6):
        table = {
            "acute upper respiratory tract infection": [{"code": "CA07.0", "title": "Acute nasopharyngitis", "uri": "u1"},
                                                       {"code": "CA07", "title": "Acute upper respiratory infections of multiple or unspecified sites", "uri": "u2"}],
            "allergic dermatitis": [{"code": "EK00", "title": "Allergic contact dermatitis", "uri": "u3"}],
        }
        return table.get(q.lower().strip(), [])[:limit]
