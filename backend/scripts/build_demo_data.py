"""Grow data/demo/demo.json to about 40 sources over 8 weeks, deterministically (no model calls).

The ten hand-written sources (keys r1..r10) stay as they are. Every other source (keys g1, g2, ...) is generated
here from the sentence pools below, so the demo has a past: one theme rising (report exports), one cooling (bank
connection), one that only appears this week (slow dashboard), and the rest steady. Each insight's quote is a whole
sentence of its source, so the check in tests/test_demo.py (quote is in the text) holds by construction.

Run from backend/ after editing the pools, then build the vectors for the new texts:
    python scripts/build_demo_data.py
    PYTHONPATH=. python scripts/build_demo_embeddings.py     (needs GEMINI_API_KEY; sends only texts without a vector)
"""

import json
import pathlib
import random

DEMO = pathlib.Path(__file__).resolve().parent.parent / "data" / "demo" / "demo.json"
HAND_WRITTEN_AGES = [44, 37, 31, 26, 20, 15, 11, 7, 4, 1.5]  # days old, oldest first: the ten sources are spread over the weeks too

NEW_THEME = {
    "key": "perf", "label": "Dashboard loads slowly", "color": "#f97316", "ease": 5,
    "description": "The dashboard takes many seconds to open for accounts with a lot of history, and charts spin before they appear.",
    "title": "Speed up the dashboard",
    "plan": "Cache the heavy totals, load charts one by one and show the numbers first, so the dashboard opens at once for large accounts.",
}

# (quote, summary, severity, kind, sentiment)
EN = {
    "recon": [
        ("The suggested matches are wrong more often than they are right", "Suggested bank matches are often wrong.", 4, "pain_point", "negative"),
        ("I still reconcile everything by hand because I cannot trust the matching", "Reconciles by hand because matching is not trusted.", 4, "pain_point", "negative"),
        ("There is no way to see why Ledgerly matched a payment to an invoice", "Cannot see why a match was suggested.", 3, "feature_request", "negative"),
        ("Partial payments never match and I have to split them myself", "Partial payments are not matched.", 3, "pain_point", "negative"),
        ("Close takes an extra two days because unmatched lines pile up", "Unmatched lines add days to month-end close.", 4, "pain_point", "negative"),
        ("Please let me set my own matching rules for recurring suppliers", "Wants custom matching rules for recurring suppliers.", 3, "feature_request", "neutral"),
        ("Matching ignores the reference field even when it is identical", "Matching ignores identical reference fields.", 3, "pain_point", "negative"),
        ("I spend most of the last day of the month fixing wrong matches", "Fixes wrong matches on the last day of the month.", 4, "pain_point", "negative"),
        ("Foreign currency payments are matched to the wrong invoice every month", "Foreign currency payments are mismatched.", 4, "pain_point", "negative"),
        ("An undo button for a bad match would save me a lot of time", "Wants an undo for a bad match.", 2, "feature_request", "neutral"),
        ("Bulk matching is fast but I have to double check every line", "Double checks every bulk-matched line.", 3, "pain_point", "negative"),
        ("The matching screen is the part of the product I trust least", "Trusts the matching screen least.", 3, "pain_point", "negative"),
    ],
    "export": [
        ("The export spins for ten minutes and then fails with no message", "Export runs for ten minutes then fails silently.", 4, "pain_point", "negative"),
        ("Our group ledger report times out every single month", "Group ledger report times out monthly.", 5, "pain_point", "negative"),
        ("I have to export by quarter and stitch the files together", "Splits exports by quarter and stitches them.", 4, "pain_point", "negative"),
        ("Large CSV downloads stop at about half the rows", "Large CSV downloads are cut off.", 4, "pain_point", "negative"),
        ("Please run big exports in the background and email me when they are ready", "Wants big exports to run in the background.", 3, "feature_request", "neutral"),
        ("The PDF report never finishes for our biggest entity", "PDF report never finishes for the largest entity.", 5, "pain_point", "negative"),
        ("An export that fails should say why instead of just stopping", "Wants a clear reason when an export fails.", 3, "feature_request", "negative"),
        ("My auditors ask for the full ledger and I cannot produce it in one file", "Cannot produce one full ledger file for auditors.", 5, "pain_point", "negative"),
        ("Exporting last year takes so long that I run it overnight and hope", "Runs year exports overnight and hopes.", 4, "pain_point", "negative"),
        ("The report page freezes while it builds the download", "Report page freezes during export.", 3, "pain_point", "negative"),
        ("Every month the same export fails and support tells me to try again", "Same export fails monthly; support says retry.", 4, "pain_point", "negative"),
        ("I would pay more for reliable exports of the whole ledger", "Would pay for reliable full-ledger exports.", 3, "feature_request", "neutral"),
    ],
    "approval": [
        ("Nobody can tell which approver an invoice is waiting on", "Cannot see who an invoice is waiting on.", 4, "pain_point", "negative"),
        ("I chase approvers by email because there are no reminders", "Chases approvers by email; no reminders.", 3, "pain_point", "negative"),
        ("The approval screen on my phone is almost impossible to use", "Mobile approval screen is hard to use.", 3, "pain_point", "negative"),
        ("Auditors ask for the approval history and I cannot export it", "Cannot export approval history for auditors.", 4, "pain_point", "negative"),
        ("Please show the current approver and how long the invoice has waited", "Wants current approver and wait time shown.", 3, "feature_request", "neutral"),
        ("Invoices sit for days because the approver never saw the request", "Invoices stall because approvers miss requests.", 4, "pain_point", "negative"),
        ("I cannot reassign an approval when someone is on leave", "Cannot reassign approvals during leave.", 3, "pain_point", "negative"),
        ("A simple status badge on each invoice would help a lot", "Wants a status badge on invoices.", 2, "feature_request", "neutral"),
        ("The approval trail is missing steps when two people approve at once", "Approval trail misses simultaneous approvals.", 3, "pain_point", "negative"),
        ("Rejected invoices come back with no comment on what to fix", "Rejections carry no comment.", 3, "pain_point", "negative"),
    ],
    "bank": [
        ("The bank feed stopped updating last week and nothing told me", "Bank feed stopped with no warning.", 5, "pain_point", "negative"),
        ("Some transactions came in twice after the connection dropped", "Transactions duplicated after a dropped connection.", 4, "pain_point", "negative"),
        ("Reconnecting the bank takes me through six screens every time", "Reconnecting the bank is long and awkward.", 3, "pain_point", "negative"),
        ("I only noticed the missing days when the balance did not match the bank", "Noticed a stalled feed only from a balance mismatch.", 4, "pain_point", "negative"),
        ("Please send an alert as soon as a bank feed stalls", "Wants an alert when a bank feed stalls.", 3, "feature_request", "neutral"),
        ("The feed shows connected even though no new lines arrive", "Feed shows connected but delivers nothing.", 4, "pain_point", "negative"),
        ("Duplicate bank lines mean I have to delete them one by one", "Deletes duplicate bank lines one by one.", 3, "pain_point", "negative"),
        ("After the bank changed its login the feed broke for three days", "Feed broke for three days after a bank login change.", 4, "pain_point", "negative"),
    ],
    "integrations": [
        ("I copy payroll totals into Ledgerly by hand every month", "Copies payroll totals in by hand.", 3, "pain_point", "negative"),
        ("There is no QuickBooks sync so I upload a file every week", "Uploads a file weekly for lack of a QuickBooks sync.", 3, "feature_request", "negative"),
        ("Please connect to our payroll provider so the journal posts itself", "Wants payroll to post the journal automatically.", 3, "feature_request", "neutral"),
        ("Our ERP and Ledgerly never agree because I retype the numbers", "Retypes numbers between ERP and Ledgerly.", 4, "pain_point", "negative"),
        ("An open API for our own tools would solve most of this", "Wants an open API for internal tools.", 2, "feature_request", "neutral"),
        ("Every integration I need is on the roadmap but none is here yet", "Needed integrations are not available yet.", 3, "pain_point", "negative"),
        ("Syncing with the tax filing tool should not be a manual export", "Tax filing sync is a manual export.", 3, "feature_request", "neutral"),
        ("We lost half a day last month fixing a payroll import", "Lost half a day fixing a payroll import.", 4, "pain_point", "negative"),
    ],
    "templates": [
        ("Our clients keep telling us the invoices look very professional", "Clients say invoices look professional.", 1, "pain_point", "positive"),
        ("The invoice templates are clean and easy to change", "Templates are clean and easy to change.", 1, "pain_point", "positive"),
        ("I love that I can add my logo and send in a minute", "Likes adding a logo and sending quickly.", 1, "pain_point", "positive"),
        ("A few more template styles would be nice", "Would like more template styles.", 1, "feature_request", "neutral"),
        ("The invoice design is the reason I recommended Ledgerly", "Recommended Ledgerly for its invoice design.", 1, "pain_point", "positive"),
    ],
    "perf": [
        ("The dashboard takes more than ten seconds to open since we passed a year of data", "Dashboard takes over ten seconds to open.", 4, "pain_point", "negative"),
        ("Charts keep spinning and I refresh the page just to see my totals", "Charts spin; user refreshes to see totals.", 3, "pain_point", "negative"),
        ("Opening the app first thing on Monday is painfully slow", "App is slow to open on busy mornings.", 3, "pain_point", "negative"),
        ("Please load the numbers first and the charts after", "Wants numbers before charts load.", 2, "feature_request", "neutral"),
    ],
}

MS = {
    "recon": [
        ("Padanan bank yang dicadangkan sering salah", "Padanan bank yang dicadangkan sering salah.", 4, "pain_point", "negative"),
        ("Saya masih padankan semua transaksi secara manual", "Masih memadankan semua transaksi secara manual.", 4, "pain_point", "negative"),
    ],
    "export": [
        ("Laporan eksport kehabisan masa setiap bulan", "Eksport laporan tamat masa setiap bulan.", 4, "pain_point", "negative"),
        ("Fail CSV yang besar terputus separuh jalan", "Muat turun CSV besar terputus.", 4, "pain_point", "negative"),
    ],
    "approval": [
        ("Tiada siapa tahu siapa yang perlu meluluskan invois", "Tidak tahu siapa yang perlu meluluskan invois.", 3, "pain_point", "negative"),
    ],
    "bank": [
        ("Suapan bank berhenti dan tiada sebarang amaran", "Suapan bank berhenti tanpa amaran.", 5, "pain_point", "negative"),
        ("Transaksi muncul dua kali selepas sambungan terputus", "Transaksi berganda selepas sambungan terputus.", 4, "pain_point", "negative"),
    ],
    "integrations": [
        ("Saya salin data gaji ke Ledgerly secara manual", "Menyalin data gaji secara manual.", 3, "pain_point", "negative"),
    ],
}

# Insights per theme in each week, oldest first (7 weeks ago ... this week).
WEEKS = {
    "recon": [3, 3, 3, 3, 3, 3, 3, 4],
    "export": [0, 0, 1, 1, 2, 3, 5, 6],
    "approval": [1, 2, 1, 2, 2, 1, 2, 1],
    "bank": [5, 4, 4, 3, 2, 1, 0, 0],
    "integrations": [2, 2, 1, 2, 2, 1, 1, 1],
    "templates": [1, 1, 1, 1, 1, 1, 1, 0],
    "perf": [0, 0, 0, 0, 0, 0, 0, 3],
}
SOURCES_PER_WEEK = [3, 3, 3, 4, 4, 4, 4, 5]

SEGMENTS = ["Enterprise", "Mid-Market", "Mid-Market", "Free", "Enterprise", "Free", None, "Mid-Market"]
ROLES = ["finance lead", "controller", "accounts payable clerk", "founder", "bookkeeper", "CFO", "finance manager", "operations manager",
         "accountant", "office manager", "head of finance", "freelance consultant"]
SUBJECTS = {"recon": "Wrong bank matches", "export": "Report export fails", "approval": "Where is my invoice approval",
            "bank": "Bank feed problem", "integrations": "Payroll and accounting sync", "templates": "Invoice templates", "perf": "Dashboard is slow"}
USE_CASE = {"recon": "Month-end close", "export": "Monthly reporting", "approval": "Invoice approvals", "bank": "Bank feeds",
            "integrations": "Payroll and accounting", "templates": "Sending invoices", "perf": "Daily use"}
INTERVIEW_ASK = ["How has the month been?", "What slowed you down most?", "What do you do when that happens?", "Anything else on your mind?"]


class Pool:
    """Hands out each sentence of a theme once before any repeats, in a seeded order."""

    def __init__(self, rng, items):
        self.rng, self.items, self.queue = rng, items, []

    def take(self, avoid):
        if not self.queue:
            self.queue = self.items[:]
            self.rng.shuffle(self.queue)
        for i, item in enumerate(self.queue):
            if item[0] not in avoid:
                return self.queue.pop(i)
        return self.queue.pop(0)


def body(kind, language, theme_keys, sentences, role, n):
    if language == "ms":
        if kind == "ticket":
            return f"Subjek: Masalah {SUBJECTS[theme_keys[0]].lower()}\n\nHai pasukan, " + ". ".join(sentences) + ". Terima kasih."
        return f"Penemuduga: Bagaimana bulan ini?\nPeserta ({role}): " + ". ".join(sentences) + "."
    if kind == "ticket":
        return f"Subject: {SUBJECTS[theme_keys[0]]}\n\nHi team, " + ". ".join(sentences) + ". Thanks, ticket #{n}.".replace("{n}", str(5000 + n))
    if kind == "survey":
        half = (len(sentences) + 1) // 2
        return ("What is the one thing we should fix first?\n" + ". ".join(sentences[:half]) + ".\nAnything else?\n"
                + (". ".join(sentences[half:]) + "." if sentences[half:] else "Nothing else for now."))
    lines = []
    for i, s in enumerate(sentences):
        lines.append(f"Interviewer: {INTERVIEW_ASK[i % len(INTERVIEW_ASK)]}\nParticipant ({role}): {s}.")
    return "\n".join(lines)


def build() -> dict:
    definition = json.loads(DEMO.read_text(encoding="utf-8"))
    rng = random.Random(137)

    definition["themes"] = [t for t in definition["themes"] if t["key"] != "perf"] + [NEW_THEME]
    kept = [r for r in definition["resources"] if not r["key"].startswith("g")]
    for resource, age in zip(kept, HAND_WRITTEN_AGES):
        resource["age_days"] = age
    definition["insights"] = [i for i in definition["insights"] if not i["resource"].startswith("g")]

    pools_en = {k: Pool(rng, v) for k, v in EN.items()}
    pools_ms = {k: Pool(rng, v) for k, v in MS.items()}
    generated, n = [], 0
    for week in range(8):  # 0 is the oldest of the eight
        weeks_ago = 7 - week
        tokens = [theme for theme, per_week in WEEKS.items() for _ in range(per_week[week])]
        rng.shuffle(tokens)
        slots = SOURCES_PER_WEEK[week]
        groups = [tokens[i::slots] for i in range(slots)]
        for group in groups:
            if not group:
                continue
            n += 1
            segment = SEGMENTS[(n * 3) % len(SEGMENTS)]
            kind = ["transcript", "ticket", "survey"][n % 3]
            language = "ms" if n % 7 == 0 and all(t in MS for t in group) else "en"
            role = ROLES[n % len(ROLES)]
            picks = []
            for theme in group:
                picks.append((theme, (pools_ms if language == "ms" else pools_en)[theme].take({p[1][0] for p in picks})))
            sentences = [item[0] for _, item in picks]
            content = body(kind, language, [t for t, _ in picks], sentences, role, n)
            seg_name = segment or "no segment"
            title = {"transcript": f"Interview: {role}, {seg_name} customer", "ticket": f"Support ticket #{5000 + n}",
                     "survey": f"Survey response: {role}"}[kind]
            if language == "ms":
                title += " (Malay)"
            key = f"g{n}"
            generated.append({"key": key, "title": title, "source_type": kind, "language": language, "segment": segment,
                              "content": content, "age_days": round(weeks_ago * 7 + rng.uniform(0.4, 6.6), 1)})
            for theme, (quote, summary, severity, ikind, sentiment) in picks:
                if sentiment != "positive":
                    severity = max(1, min(5, severity + rng.choice([-1, 0, 0, 0, 1])))
                definition["insights"].append({"resource": key, "theme": theme, "segment": segment, "use_case": USE_CASE[theme],
                                               "severity": severity, "sentiment": sentiment, "kind": ikind, "summary": summary, "quote": quote})
    definition["resources"] = kept + generated
    return definition


def main() -> int:
    definition = build()
    DEMO.write_text(json.dumps(definition, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(definition['resources'])} sources, {len(definition['insights'])} pain points, {len(definition['themes'])} themes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
