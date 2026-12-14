r"""Does a lighter PII engine find exactly the same things, and how much CPU does it save? Local only, no API calls.

Run from backend/:
    .\.venv\Scripts\python.exe ..\evals\eval_pii.py            # every variant, then the comparison
    .\.venv\Scripts\python.exe ..\evals\eval_pii.py --only baseline no_torch

Each variant runs in its own fresh process (so import cost is real), scrubs the same corpus with scrub_pii, and writes
the scrubbed texts, the Presidio spans and its CPU times to results/pii_<variant>.json. The comparison then lists every
document whose scrubbed text or spans differ from the baseline.

Corpus: the 60 GitHub READMEs of the larger retrieval eval, the demo campaign's sources, the compost demo's interview
files, and a synthetic set of names and phone numbers in several countries' formats.
The compost demo files live in docs-local/, which is not in the public repo; without them the script skips that part
of the corpus, so its counts will differ from the ones in results/RESULTS.md.
"""

import argparse
import contextlib
import gzip
import json
import pathlib
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "backend"))

REGIONS_SEA = ("MY", "SG", "US", "GB", "IN", "AU", "ID", "PH")

VARIANTS = {
    "baseline": {},
    "no_torch": {"block_torch": True},
    "no_parser": {"disable": ["parser"]},
    "no_parser_lemma": {"disable": ["parser", "lemmatizer"]},
    "phones_sea": {"regions": REGIONS_SEA},
    "light": {"block_torch": True, "disable": ["parser"]},
}

SYNTHETIC = [
    "Interviewer: Thanks Sarah. Participant (Sarah Lim): call me on +60 12-345 6789 or email sarah.lim@example.com.",
    "Ahmad Faiz said the courier never called his number 012-3456789 and he waited two days.",
    "Reach Priya Raman at +91 98765 43210, she runs the Chennai office with Arjun.",
    "Our Singapore lead, Tan Wei Ming, uses 9123 4567 for WhatsApp and +65 6123 4567 at the desk.",
    "John Smith (555-123-4567) from Ohio and Emma Brown on +44 20 7946 0958 both asked for refunds.",
    "Contact: Lukas Becker, +49 30 123456, Berlin. Backup: Chloe Martin +33 1 23 45 67 89.",
    "Order 2024-03-15 shipped; ticket #48213 is open. Invoice 0012345678 was paid by Maria Santos (+63 917 123 4567).",
    "Budi Santoso, Jakarta, +62 812-3456-7890. Jessica Nguyen in Sydney, 0412 345 678.",
    "The meeting is on 12/03/2025 at 3pm; room 4-12. Dial-in 1800 123 456 (toll free).",
    "Kumar told us the app crashed. Mei Ling agreed. Nobody mentioned David again after the call on 03-04-2025.",
]


def corpus() -> list[tuple[str, str]]:
    docs: list[tuple[str, str]] = []
    big = HERE / "big_cache.json.gz"
    if big.exists():
        docs += [(f"readme:{d['title']}", d["text"]) for d in json.load(gzip.open(big, "rt", encoding="utf-8"))["docs"]]
    from app.demo import load_definition
    docs += [(f"demo:{r['key']}", r["content"]) for r in load_definition()["resources"]]
    for path in sorted((ROOT / "docs-local" / "compost-demo").rglob("*")):
        if path.suffix in {".md", ".txt", ".csv"} and path.is_file():
            docs.append((f"compost:{path.name}", path.read_text(encoding="utf-8", errors="replace")))
    docs += [(f"synthetic:{i}", t) for i, t in enumerate(SYNTHETIC)]
    return docs


@contextlib.contextmanager
def without(*names: str):
    """Make `import <name>` fail while the block runs, unless the module is already loaded."""
    blocked = [n for n in names if n not in sys.modules]
    for n in blocked:
        sys.modules[n] = None  # type: ignore[assignment]
    try:
        yield
    finally:
        for n in blocked:
            if sys.modules.get(n, 0) is None:
                del sys.modules[n]


def build_engines(cfg: dict):
    guard = without("torch", "transformers") if cfg.get("block_torch") else contextlib.nullcontext()
    with guard:
        from presidio_analyzer import AnalyzerEngine
        from presidio_analyzer.nlp_engine import NlpEngineProvider
        from presidio_anonymizer import AnonymizerEngine
        nlp = NlpEngineProvider(nlp_configuration={
            "nlp_engine_name": "spacy", "models": [{"lang_code": "en", "model_name": "en_core_web_sm"}]}).create_engine()
        if cfg.get("disable"):
            import spacy
            nlp.nlp["en"] = spacy.load("en_core_web_sm", disable=cfg["disable"])
        analyzer = AnalyzerEngine(nlp_engine=nlp, supported_languages=["en"])
        if cfg.get("regions"):
            from presidio_analyzer.predefined_recognizers import PhoneRecognizer
            analyzer.registry.remove_recognizer("PhoneRecognizer")
            analyzer.registry.add_recognizer(PhoneRecognizer(supported_regions=cfg["regions"]))
    return analyzer, AnonymizerEngine()


def run_variant(name: str) -> None:
    cfg = VARIANTS[name]
    docs = corpus()
    cpu0 = time.process_time()
    from app.core import pii_shield
    engines = build_engines(cfg)
    pii_shield._engines = lambda: engines  # the module calls _engines() on every scrub
    load_cpu = time.process_time() - cpu0
    torch_loaded = "torch" in sys.modules

    analyzer = engines[0]
    out, scrub_cpu, chars = {}, 0.0, 0
    for key, text in docs:
        t = time.process_time()
        result = pii_shield.scrub_pii(text)
        scrub_cpu += time.process_time() - t
        chars += len(text)
        spans = []
        if result.engine == "presidio":
            for block in pii_shield._blocks(text):
                found = analyzer.analyze(text=block, entities=pii_shield.ENTITIES, language="en", score_threshold=0.5)
                spans.append(sorted((r.entity_type, r.start, r.end) for r in found))
        out[key] = {"text": result.text, "redactions": result.redactions, "engine": result.engine, "spans": spans}
    report = {"variant": name, "load_cpu_s": round(load_cpu, 2), "scrub_cpu_s": round(scrub_cpu, 2), "chars": chars,
              "ms_per_kb": round(scrub_cpu * 1000 / (chars / 1024), 2), "torch_loaded": torch_loaded, "docs": out}
    (HERE / "results" / f"pii_{name}.json").write_text(json.dumps(report), encoding="utf-8")
    print(f"{name:16} load {report['load_cpu_s']:5.2f} s   scrub {report['scrub_cpu_s']:6.2f} s for {chars // 1024} KB "
          f"({report['ms_per_kb']} ms/KB)   torch loaded: {torch_loaded}", flush=True)


def compare(names: list[str]) -> None:
    base = json.loads((HERE / "results" / "pii_baseline.json").read_text(encoding="utf-8"))
    print(f"\n{'variant':16} {'load s':>7} {'ms/KB':>7}  same text  same spans  differences")
    for name in names:
        r = json.loads((HERE / "results" / f"pii_{name}.json").read_text(encoding="utf-8"))
        diff_text = [k for k in base["docs"] if base["docs"][k]["text"] != r["docs"][k]["text"]]
        diff_spans = [k for k in base["docs"] if base["docs"][k]["spans"] != r["docs"][k]["spans"]]
        n = len(base["docs"])
        print(f"{name:16} {r['load_cpu_s']:7.2f} {r['ms_per_kb']:7.2f}  {n - len(diff_text):4}/{n}  {n - len(diff_spans):5}/{n}   "
              + ", ".join(diff_text[:6]) + (" ..." if len(diff_text) > 6 else ""))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", nargs="+", choices=list(VARIANTS))
    parser.add_argument("--variant", choices=list(VARIANTS), help=argparse.SUPPRESS)  # internal: one fresh process
    args = parser.parse_args()
    if args.variant:
        run_variant(args.variant)
        return 0
    names = args.only or list(VARIANTS)
    if "baseline" not in names and not (HERE / "results" / "pii_baseline.json").exists():
        names = ["baseline", *names]
    for name in names:
        subprocess.run([sys.executable, __file__, "--variant", name], check=True)
    compare([n for n in names if n != "baseline"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
