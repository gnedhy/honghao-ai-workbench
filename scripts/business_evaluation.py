"""Offline checks of authorized execution exports; no model calls or database access.

Rules detect regressions, not semantic correctness. A clean run still needs human review.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys

if __package__ in (None, ''):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from api.business_evaluation import business_evidence, evaluate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cases', type=Path, default=Path('scripts/fixtures/business-evaluation.json'))
    parser.add_argument('--case', required=True)
    parser.add_argument('--run', type=Path, required=True, help='Existing authorized execution JSON export')
    parser.add_argument('--context-run', type=Path, action='append', default=[], help='Earlier authorized same-conversation execution export')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    cases = json.loads(args.cases.read_text(encoding='utf-8'))['cases']
    case = next((c for c in cases if c['id'] == args.case), None)
    if case is None:
        parser.error('unknown case')
    raw = args.run.read_bytes()
    prior = [json.loads(p.read_text(encoding='utf-8-sig')) for p in args.context_run]
    report = evaluate(case, json.loads(raw.decode('utf-8-sig')), prior)
    report['input_sha256'] = hashlib.sha256(raw).hexdigest()
    report['context_sha256'] = [hashlib.sha256(p.read_bytes()).hexdigest() for p in args.context_run]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'case': args.case, 'status': report['status'], 'report': str(args.output)}, ensure_ascii=False))
    return 1 if report['status'] == 'fail' else 2 if report['status'] == 'incomplete' else 0


if __name__ == '__main__':
    raise SystemExit(main())
