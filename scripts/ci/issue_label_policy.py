"""বাংলা: static label-policy reader; public mirror একই file/data পায় Rule-10 patch-এ।"""
from __future__ import annotations

import json
import re
from pathlib import Path

POLICY = json.loads(Path(__file__).with_suffix('.json').read_text(encoding='utf-8'))
HUMAN = frozenset(name for names in POLICY['human'].values() for name in names)
CANONICAL = {name.casefold(): name for name in HUMAN}
ALIASES = POLICY['aliases']
SYSTEM = frozenset(POLICY['system_exact'])
PATTERNS = tuple(re.compile(pattern) for pattern in POLICY['system_patterns'])


class LabelPolicyError(ValueError):
    """বাংলা: অনুমোদন ছাড়া নতুন vocabulary/contradictory human type নয়।"""


def normalize_labels(labels: list[str]) -> list[str]:
    """বাংলা: কেবল নিশ্চিত type aliases; priority/risk/ambiguous area অপরিবর্তিত।"""
    protected = any(isinstance(name, str) and name.strip().casefold() in POLICY['protected_labels'] for name in labels)
    result = []
    seen = set()
    for label in labels:
        if not isinstance(label, str):
            raise LabelPolicyError('Label names must be strings')
        name = label.strip()
        name = name if protected else ALIASES.get(name.casefold(), CANONICAL.get(name.casefold(), name))
        if name and name.casefold() not in seen:
            result.append(name)
            seen.add(name.casefold())
    return result


def validate_new_labels(labels: list[str], existing: set[str] | frozenset[str]) -> list[str]:
    """বাংলা: সম্পূর্ণ batch যাচাই আগে; পুরোনো machine contracts হারানো নয়।"""
    normalized = normalize_labels(labels)
    known = {name.casefold() for name in existing}
    rejected = [name for name in normalized if name.casefold() not in known
                and name not in HUMAN and name not in SYSTEM
                and not any(pattern.fullmatch(name) for pattern in PATTERNS)]
    if rejected:
        raise LabelPolicyError('Unapproved new label definitions: ' + ', '.join(rejected))
    # বাংলা: migrated human types conflict হলে guessing/last-wins নয়; legacy
    # type:ledger/platform-alert/security-কে এখানে human alias ধরা হচ্ছে না।
    types = set(normalized) & set(POLICY['human']['type'])
    if len(types) > 1:
        raise LabelPolicyError('Conflicting canonical human types: ' + ', '.join(sorted(types)))
    return normalized
