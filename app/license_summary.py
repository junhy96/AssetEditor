"""라이선스·읽어보기 문서에서 중요한 조건만 뽑아 쉬운 한국어로 요약한다.

자동 요약이라 틀릴 수 있다. 화면에는 근거 문장을 같이 보여 준다.
"""
import re

NEG = r"(?:do not|don't|dont|cannot|can't|cant|can not|may not|must not|are not allowed to|is not allowed to|not allowed to|not permitted to|are prohibited from|is prohibited|prohibited from|forbidden to|never)"

RULES = [
    {
        "key": "commercial",
        "label": "상업적 사용 (게임 팔기)",
        "checks": [
            ("불가 — 개인·비상업용만", "bad", r"non[- ]?commercial|not for commercial|no commercial|personal use only|personal (?:and|&) educational use only|personal projects? only|" + NEG + r"[^.\n]{0,40}commercial|cc[- ]by[- ]nc|상업적\s*(?:이용|사용)?\s*(?:은|는)?\s*(?:불가|금지|안\s*됩)|비상업"),
            ("가능", "ok", r"free for (?:personal and |both personal and )?commercial|commercial (?:and non-commercial )?(?:use|projects?|games?|purposes?)[^.\n]{0,40}(?:allowed|permitted|ok\b|okay|fine|free|welcome)|(?:can|may|are free to|you're free to|feel free to)\s+use[^.\n]{0,80}commercial|(?:use|used) (?:it |them |this |these assets )?(?:in|for) (?:both )?(?:personal (?:and|&|or) )?commercial|for commercial (?:use|projects|games|purposes)|\bcc0\b|public domain|royalty[- ]free|상업적\s*(?:이용|사용)?\s*(?:도)?\s*(?:가능|허용|ok|OK|됩니다)"),
        ],
    },
    {
        "key": "credit",
        "label": "출처 표기 (크레딧)",
        "checks": [
            ("안 해도 됨 (선택)", "ok", r"credits? (?:is |are )?(?:not required|optional|not necessary|not needed|appreciated but not required|not mandatory)|credits? optional|no (?:credit|attribution)s? (?:is |are )?(?:required|needed|necessary)|attribution (?:is )?not required|(?:without|no need (?:to|for)) (?:giving |any )?(?:credit|attribution)|\bcc0\b|public domain|출처\s*표기\s*(?:는|은)?\s*(?:선택|안\s*해도|필요\s*없)"),
            ("꼭 해야 함", "warn", r"(?:credit|attribution)s? (?:is |are )?(?:required|mandatory|necessary|needed|a must)|must (?:give |provide |include )?(?:credit|attribut)|you (?:must|have to|need to) credit|requires? (?:credit|attribution)|cc[- ]by(?![- ]?nc)|creative commons attribution|출처\s*(?:를|을)?\s*(?:꼭|반드시)|출처\s*표기\s*(?:필수|해\s*주세요|필요)"),
            ("해 주면 좋음 (부탁)", "info", r"(?:please|would be nice|appreciated?)[^.\n]{0,40}(?:credit|attribution|mention)|credit[^.\n]{0,30}(?:appreciated|welcome|would be nice)"),
        ],
    },
    {
        "key": "redistribute",
        "label": "재배포·재판매 (그림 파일 자체를 나눠 주기·팔기)",
        "checks": [
            ("금지", "bad", NEG + r"[^.\n]{0,30}(?:re-?distribut|re-?sell|resale|sell (?:the|these|this|them|it|my) (?:assets?|sprites?|files?|pack|art|graphics|tiles)|share (?:the|these|this) (?:assets?|files?|pack)|re-?upload|repackag|claim (?:as|it as|them as) your|sell (?:it|them) as)|(?:redistribut\w*|resell\w*|resale|re-?upload\w*)[^.\n]{0,40}(?:not allowed|prohibited|forbidden|not permitted|is not ok)|no (?:redistribution|reselling|resale)|재배포\s*(?:는|를)?\s*(?:금지|불가|안\s*됩)|재판매\s*(?:는|를)?\s*(?:금지|불가)"),
            ("가능", "ok", r"(?:can|may|free to|allowed to) (?:re-?distribute|share|redistribute)"),
        ],
    },
    {
        "key": "ai",
        "label": "AI 학습·NFT",
        "checks": [
            ("금지", "bad", r"(?:\bai\b|a\.i\.|artificial intelligence|machine learning|neural network|data ?sets?|generative|\bnfts?\b|blockchain|crypto)[^.\n]{0,80}(?:not allowed|prohibited|forbidden|not permitted|strictly|is not ok|banned)|" + NEG + r"[^.\n]{0,60}(?:\bai\b|a\.i\.|machine learning|train(?:ing)?\b|data ?sets?|\bnfts?\b|blockchain|crypto)|no (?:\bai\b|nfts?)|ai\s*학습\s*(?:금지|불가)|nft\s*(?:금지|불가)"),
        ],
    },
    {
        "key": "modify",
        "label": "고쳐 쓰기 (수정·편집)",
        "checks": [
            ("금지", "bad", NEG + r" (?:modify|edit|alter|change) (?:the|these|this|my)"),
            ("가능", "ok", r"(?:can|may|free to|allowed to|feel free to) (?:\w+ )?(?:modify|edit|remix|alter|adapt|change)|(?:modify|edit|remix|alter)[^.\n]{0,30}(?:allowed|permitted|ok\b|okay|fine)|use and (?:remix|modify|edit)|change of shape or color|수정\s*(?:가능|허용)"),
        ],
    },
]

LICENSE_NAMES = [
    ("CC0 (마음대로 써도 됨)", r"\bcc0\b|creative commons zero|public domain dedication"),
    ("CC BY-NC (비상업만, 출처 표기)", r"cc[- ]by[- ]nc|attribution[- ]noncommercial"),
    ("CC BY-SA (출처 표기, 같은 조건으로 공유)", r"cc[- ]by[- ]sa|attribution[- ]sharealike"),
    ("CC BY-ND (출처 표기, 고치기 금지)", r"cc[- ]by[- ]nd|attribution[- ]noderivs"),
    ("CC BY (출처 표기만 하면 됨)", r"cc[- ]by(?![- ](?:nc|sa|nd))(?:[- ]\d\.\d)?|creative commons attribution(?![- ](?:non|share|no))"),
    ("SIL OFL (폰트 라이선스)", r"open font license|\bofl\b"),
    ("MIT", r"\bmit license\b"),
    ("GPL", r"\bgnu general public license\b|\bgpl\b"),
    ("Apache", r"apache license"),
    ("공공 영역 (Public Domain)", r"public domain"),
]


_BOUND = re.compile(r"(?<=[.!?。])\s|\n")


def _sentence(text, start, end):
    """일치한 곳이 든 문장 하나 (게임-icons.net 이나 3.0 의 점에서는 안 끊음)."""
    a = 0
    for m in _BOUND.finditer(text, 0, start):
        a = m.end()
    m = _BOUND.search(text, end)
    b = m.start() if m else len(text)
    s = " ".join(text[a:b].split())
    if len(s) > 220:
        s = s[:217] + "…"
    return s


def summarize(docs):
    """docs: [{p, role, text}] → 요약 dict."""
    lic_docs = [d for d in docs if d.get("role") in ("license", "credits", "readme")]
    other_txt = [d for d in docs if d.get("role") == "other" and d.get("text")]
    pool = lic_docs + other_txt
    items = []
    names = []
    if pool:
        for rule in RULES:
            found = None
            for label, level, pat in rule["checks"]:
                rx = re.compile(pat, re.I)
                for d in pool:
                    t = d.get("text") or ""
                    m = rx.search(t)
                    if m:
                        found = {"key": rule["key"], "label": rule["label"], "value": label, "level": level,
                                 "evidence": _sentence(t, m.start(), m.end()), "file": d["p"]}
                        break
                if found:
                    break
            if not found:
                found = {"key": rule["key"], "label": rule["label"], "value": "글에 안 적혀 있음", "level": "unknown",
                         "evidence": "", "file": None}
            items.append(found)
        alltext = "\n".join(d.get("text") or "" for d in pool)
        for nm, pat in LICENSE_NAMES:
            if re.search(pat, alltext, re.I) and nm not in names:
                names.append(nm)
        if "CC BY-NC (비상업만, 출처 표기)" in names or "CC BY-SA (출처 표기, 같은 조건으로 공유)" in names or "CC BY-ND (출처 표기, 고치기 금지)" in names:
            names = [n for n in names if not n.startswith("CC BY (")]
        urls = sorted(set(re.findall(r"https?://[^\s)>\]\"']+", alltext)))[:12]
    else:
        urls = []
    # 이름은 평범해도(예: "팩이름.txt") 내용에 조건이 적혀 있으면 라이선스 글로 친다
    used_files = sorted({it["file"] for it in items if it.get("file")})
    lic_paths = [d["p"] for d in lic_docs]
    for f in used_files:
        if f not in lic_paths:
            lic_paths.append(f)
    return {
        "found": bool(lic_paths),
        "docs": lic_paths,
        "docs": [d["p"] for d in lic_docs],
        "otherDocs": [d["p"] for d in other_txt if d["p"] not in lic_paths],
        "items": items,
        "names": names,
        "urls": urls,
    }
