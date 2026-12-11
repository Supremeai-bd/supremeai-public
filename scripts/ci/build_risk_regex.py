#!/usr/bin/env python3
"""বাংলা মন্তব্য: risk policy → grep ERE ও Dependabot group patterns; stdlib only।"""

import argparse
import json
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[2]
POLICY_PATH = ROOT / "scripts/ci/dependency_risk_policy.json"
DEPENDABOT_PATH = ROOT / ".github/dependabot.yml"
# বাংলা মন্তব্য: YAML-এর বিদ্যমান block-style group patterns-ই শুধু বদলাবে।
GROUP = re.compile(
    r"(?m)^      (?P<name>[a-z0-9-]+):\n"
    r"(?:        #[^\n]*\n)*"
    r"        patterns:\n(?P<patterns>(?:          - '[^'\n]+'\n)+)"
)


def validate_policy(policy):
    if not isinstance(policy, dict) or set(policy) != {"high_risk", "pairs"}:
        raise ValueError("Policy must contain high_risk and pairs")
    if not isinstance(policy["pairs"], dict) or not policy["pairs"]:
        raise ValueError("Policy pairs must be a nonempty mapping")
    for name in policy["pairs"]:
        if not re.fullmatch(r"[a-z0-9-]+", name):
            raise ValueError(f"Invalid group name: {name}")
    for patterns in [policy["high_risk"], *policy["pairs"].values()]:
        if not isinstance(patterns, list) or not patterns:
            raise ValueError("Pattern lists must be nonempty")
        if any(not isinstance(p, str) or not re.fullmatch(r"[@a-zA-Z0-9_./-]+\*?", p)
               for p in patterns):
            raise ValueError("Only literal package names and trailing wildcard patterns are supported")
        if len(patterns) != len(set(patterns)):
            raise ValueError("Duplicate pattern in policy")
    return policy


def load_policy(path=POLICY_PATH):
    return validate_policy(json.loads(path.read_text(encoding="utf-8")))


def high_risk_patterns(policy):
    # বাংলা মন্তব্য: জোড়ের প্রতিটি সদস্যও high-risk; একই তালিকা দুবার লিখতে হবে না।
    validate_policy(policy)
    return sorted(set(policy["high_risk"]).union(*map(set, policy["pairs"].values())))


def build_regex(policy):
    # বাংলা মন্তব্য: regex metachar escape; policy-র শুধু trailing * wildcard হবে।
    parts = [re.escape(p).replace(r"\-", "-").replace(r"\*", ".*")
             for p in high_risk_patterns(policy)]
    return "^(" + "|".join(parts) + ")$"


def sync_dependabot(text, policy):
    validate_policy(policy)
    seen = set()
    headers = list(re.finditer(
        r"(?m)^      [a-z0-9-]+:\n(?:        #[^\n]*\n)*        patterns:([^\n]*)", text
    ))
    if len(headers) != len(re.findall(r"(?m)^        patterns:", text)):
        raise ValueError("Unsupported Dependabot group format")
    for header in headers:
        inline = header[1].strip()
        if inline and inline not in ("['*']", '["*"]'):
            raise ValueError("Specialized Dependabot patterns must use block format")

    def replace(match):
        name = match["name"]
        if name not in policy["pairs"]:
            raise ValueError(f"Dependabot specialized group missing from policy: {name}")
        if name in seen:
            raise ValueError(f"Duplicate Dependabot group: {name}")
        seen.add(name)
        patterns = "".join(f"          - '{p}'\n" for p in policy["pairs"][name])
        return match[0][:match.start("patterns") - match.start()] + patterns

    rendered = GROUP.sub(replace, text)
    if seen != set(policy["pairs"]):
        raise ValueError("Dependabot group missing or not in supported block format: "
                         + ", ".join(sorted(set(policy["pairs"]) - seen)))
    return rendered


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    args = parser.parse_args()
    try:
        policy = load_policy()
        if args.check or args.write:
            text = DEPENDABOT_PATH.read_text(encoding="utf-8")
            rendered = sync_dependabot(text, policy)
            if args.write:
                DEPENDABOT_PATH.write_text(rendered, encoding="utf-8")
            elif text != rendered:
                parser.exit(1, "Dependabot policy drift; run python3 scripts/ci/build_risk_regex.py --write\n")
        else:
            print(build_regex(policy))
    except (ValueError, OSError) as exc:
        parser.exit(1, f"Dependency risk policy error: {exc}\n")


if __name__ == "__main__":
    main()
