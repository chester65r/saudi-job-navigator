#!/usr/bin/env python3
"""Career screening, audit and consent-gated application CRM primitives.

This module does not submit job applications. ``PATH_A_AUTO`` means only that
initial eligibility checks passed; execution still requires explicit approval
and a separately recorded submission reservation/confirmation.
"""
from __future__ import annotations

import hashlib
import inspect
import ipaddress
import json
import math
import os
import re
import sqlite3
from dataclasses import asdict, dataclass
from datetime import date, datetime, time, timedelta, timezone
from email.utils import parseaddr
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence, Tuple
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

RIYADH = ZoneInfo("Asia/Riyadh")
MAX_DAILY_APPLICATIONS = 15
DEDUPE_DAYS = 60
MAX_TEXT_LENGTH = 20_000
MAX_JOB_URL_LENGTH = 2_048
MAX_CV_BYTES = 50 * 1024 * 1024
LATEST_SCHEMA_VERSION = 2

HARD_EXCLUSION_PATTERNS = (
    r"\b(?:female|women)[- ]only\b",
    r"\bfor women only\b",
    r"\b(?:saudi|ksa) nationals? only\b",
    r"\bsaudis? only\b",
    r"\bmust be (?:a )?saudi national\b",
    r"\blocal nationals? only\b",
    r"للنساء فقط|للإناث فقط|للسعوديين فقط|للسعوديات فقط|سعودي الجنسية فقط",
)
PLACEHOLDER_PATTERNS = (
    r"\[insert[^\]]*\]", r"\[tbd\]", r"\[xx\]%?", r"\{\{[^}]+\}\}", r"<insert[^>]*>",
)


@dataclass(frozen=True)
class ScreeningPolicy:
    """One candidate's private screening rules. Never commit real values."""

    configured: bool = False
    target_job_families: Tuple[str, ...] = ()
    skip_role_keywords: Tuple[str, ...] = ()
    permanent_excluded_employers: Tuple[str, ...] = ()
    immediate_stop_employers: Tuple[str, ...] = ()
    immediate_stop_company_roles: Tuple[Tuple[str, str], ...] = ()
    immediate_stop_oracle_ids: Tuple[str, ...] = ()
    bounced_domains: Tuple[str, ...] = ()
    prohibited_claim_patterns: Tuple[Tuple[str, str], ...] = ()


_POLICY_PAIR_FIELDS = {"immediate_stop_company_roles", "prohibited_claim_patterns"}
_active_policy: Optional[ScreeningPolicy] = None


def parse_policy(raw: Any) -> ScreeningPolicy:
    """Validate policy JSON strictly: a typo must not silently drop an exclusion."""
    if not isinstance(raw, Mapping):
        raise ValueError("Screening policy must be a JSON object")
    allowed = set(ScreeningPolicy.__dataclass_fields__) - {"configured"}
    unknown = set(raw) - allowed
    if unknown:
        raise ValueError(f"Screening policy has unknown fields: {', '.join(sorted(map(str, unknown)))}")
    values: dict[str, Any] = {}
    for field in allowed:
        items = raw.get(field, [])
        if not isinstance(items, list):
            raise ValueError(f"Screening policy field {field} must be a list")
        if field in _POLICY_PAIR_FIELDS:
            if any(
                not isinstance(item, list) or len(item) != 2
                or any(not isinstance(part, str) or not part.strip() for part in item)
                for item in items
            ):
                raise ValueError(f"Screening policy field {field} must contain pairs of text")
            values[field] = tuple((item[0], item[1]) for item in items)
        else:
            if any(not isinstance(item, str) or not item.strip() for item in items):
                raise ValueError(f"Screening policy field {field} must contain non-empty text")
            values[field] = tuple(item.strip() for item in items)
    for pattern, _message in values["prohibited_claim_patterns"]:
        try:
            re.compile(pattern)
        except re.error as error:
            raise ValueError("Screening policy contains an invalid claim pattern") from error
    values["bounced_domains"] = tuple(domain.casefold() for domain in values["bounced_domains"])
    return ScreeningPolicy(configured=True, **values)


def set_policy(policy: Optional[ScreeningPolicy]) -> None:
    """Install a policy; ``None`` makes the next read reload it from the environment."""
    global _active_policy
    _active_policy = policy


def get_policy() -> ScreeningPolicy:
    """Return the policy at ``CAREER_OPS_POLICY_PATH``, or an unconfigured one.

    Without a policy, listings are never Path A eligible (see evaluation below).
    """
    global _active_policy
    if _active_policy is None:
        path = os.environ.get("CAREER_OPS_POLICY_PATH", "").strip()
        _active_policy = (
            parse_policy(json.loads(Path(path).expanduser().read_text(encoding="utf-8")))
            if path else ScreeningPolicy()
        )
    return _active_policy


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS candidate_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    full_name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '', current_work_location TEXT NOT NULL DEFAULT '',
    availability TEXT NOT NULL DEFAULT '', mobility TEXT NOT NULL DEFAULT '', iqama_status TEXT NOT NULL DEFAULT '',
    absher_profession TEXT NOT NULL DEFAULT '', driving_licence TEXT NOT NULL DEFAULT '',
    education TEXT NOT NULL DEFAULT '', approved_cv TEXT NOT NULL DEFAULT '',
    profile_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS employers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, normalized_name TEXT NOT NULL,
    domain TEXT, is_permanently_excluded INTEGER NOT NULL DEFAULT 0,
    is_immediate_stop INTEGER NOT NULL DEFAULT 0, is_bounced_domain INTEGER NOT NULL DEFAULT 0,
    exclusion_reason TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employer_id INTEGER NOT NULL REFERENCES employers(id), external_job_id TEXT,
    dedupe_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL, normalized_title TEXT NOT NULL, location TEXT NOT NULL,
    ats_platform TEXT, job_url TEXT NOT NULL, published_salary_min INTEGER,
    published_salary_max INTEGER, requirements_summary TEXT,
    fit_status TEXT NOT NULL DEFAULT 'PENDING', discovered_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blocked_domains (
    domain TEXT PRIMARY KEY,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cv_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, version_name TEXT NOT NULL UNIQUE,
    file_path TEXT NOT NULL, drive_url TEXT, target_role TEXT,
    lint_passed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT '',
    sha256 TEXT, is_approved INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL REFERENCES jobs(id),
    employer_id INTEGER NOT NULL REFERENCES employers(id), cv_version_id INTEGER REFERENCES cv_versions(id),
    decision_path TEXT NOT NULL, status TEXT NOT NULL,
    expected_salary_sar INTEGER, current_salary_sar INTEGER,
    confirmation_evidence TEXT, submitted_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, employer_id INTEGER NOT NULL REFERENCES employers(id),
    full_name TEXT, role_title TEXT, email TEXT UNIQUE, source_url TEXT,
    is_verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS emails_followups (
    id INTEGER PRIMARY KEY AUTOINCREMENT, application_id INTEGER REFERENCES applications(id),
    contact_id INTEGER REFERENCES contacts(id), direction TEXT NOT NULL, subject TEXT NOT NULL,
    gmail_thread_id TEXT, status TEXT NOT NULL, followup_count INTEGER NOT NULL DEFAULT 0, sent_at TEXT
);
CREATE TABLE IF NOT EXISTS interviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT, application_id INTEGER NOT NULL REFERENCES applications(id),
    stage TEXT NOT NULL, scheduled_for TEXT, meeting_link TEXT, notes TEXT,
    status TEXT NOT NULL DEFAULT 'INVITED'
);
CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT NOT NULL, entity_type TEXT NOT NULL,
    entity_id TEXT, outcome TEXT NOT NULL, details_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS application_submission_slots (
    idempotency_key TEXT PRIMARY KEY, application_id INTEGER NOT NULL REFERENCES applications(id),
    local_date TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('RESERVED','SUBMITTED','FAILED','CANCELLED')),
    reserved_at TEXT NOT NULL, submitted_at TEXT, confirmation_evidence TEXT
);
CREATE TABLE IF NOT EXISTS ingestion_batches (
    idempotency_key TEXT PRIMARY KEY,
    payload_sha256 TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('PROCESSING','COMPLETE')),
    result_json TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
);
"""

# Additive defaults let old databases acquire the current contract without dropping data.
LEGACY_COLUMNS = {
    "candidate_profile": {
        "full_name": "TEXT NOT NULL DEFAULT ''", "email": "TEXT NOT NULL DEFAULT ''",
        "phone": "TEXT NOT NULL DEFAULT ''", "location": "TEXT NOT NULL DEFAULT ''",
        "current_work_location": "TEXT NOT NULL DEFAULT ''", "availability": "TEXT NOT NULL DEFAULT ''",
        "mobility": "TEXT NOT NULL DEFAULT ''", "iqama_status": "TEXT NOT NULL DEFAULT ''",
        "absher_profession": "TEXT NOT NULL DEFAULT ''", "driving_licence": "TEXT NOT NULL DEFAULT ''",
        "education": "TEXT NOT NULL DEFAULT ''", "approved_cv": "TEXT NOT NULL DEFAULT ''",
        "profile_json": "TEXT NOT NULL DEFAULT '{}'", "updated_at": "TEXT NOT NULL DEFAULT ''",
    },
    "employers": {
        "name": "TEXT NOT NULL DEFAULT ''", "normalized_name": "TEXT NOT NULL DEFAULT ''",
        "domain": "TEXT", "is_permanently_excluded": "INTEGER NOT NULL DEFAULT 0",
        "is_immediate_stop": "INTEGER NOT NULL DEFAULT 0", "is_bounced_domain": "INTEGER NOT NULL DEFAULT 0",
        "exclusion_reason": "TEXT", "updated_at": "TEXT NOT NULL DEFAULT ''",
    },
    "jobs": {
        "employer_id": "INTEGER NOT NULL DEFAULT 0", "external_job_id": "TEXT",
        "dedupe_key": "TEXT NOT NULL DEFAULT ''",
        "title": "TEXT NOT NULL DEFAULT ''", "normalized_title": "TEXT NOT NULL DEFAULT ''",
        "location": "TEXT NOT NULL DEFAULT ''", "ats_platform": "TEXT", "job_url": "TEXT NOT NULL DEFAULT ''",
        "published_salary_min": "INTEGER", "published_salary_max": "INTEGER",
        "requirements_summary": "TEXT", "fit_status": "TEXT NOT NULL DEFAULT 'PENDING'",
        "discovered_at": "TEXT NOT NULL DEFAULT ''",
    },
    "cv_versions": {
        "version_name": "TEXT NOT NULL DEFAULT ''", "file_path": "TEXT NOT NULL DEFAULT ''",
        "drive_url": "TEXT", "target_role": "TEXT", "lint_passed": "INTEGER NOT NULL DEFAULT 0",
        "created_at": "TEXT NOT NULL DEFAULT ''", "sha256": "TEXT",
        "is_approved": "INTEGER NOT NULL DEFAULT 0",
    },
    "applications": {
        "job_id": "INTEGER NOT NULL DEFAULT 0", "employer_id": "INTEGER NOT NULL DEFAULT 0",
        "cv_version_id": "INTEGER", "decision_path": "TEXT NOT NULL DEFAULT 'PATH_B_REVIEW'",
        "status": "TEXT NOT NULL DEFAULT 'PENDING_REVIEW'", "expected_salary_sar": "INTEGER",
        "current_salary_sar": "INTEGER", "confirmation_evidence": "TEXT", "submitted_at": "TEXT",
        "created_at": "TEXT NOT NULL DEFAULT ''",
    },
    "contacts": {
        "employer_id": "INTEGER NOT NULL DEFAULT 0", "full_name": "TEXT", "role_title": "TEXT",
        "email": "TEXT", "source_url": "TEXT", "is_verified": "INTEGER NOT NULL DEFAULT 0",
        "created_at": "TEXT NOT NULL DEFAULT ''",
    },
    "emails_followups": {
        "application_id": "INTEGER", "contact_id": "INTEGER", "direction": "TEXT NOT NULL DEFAULT 'OUTBOUND'",
        "subject": "TEXT NOT NULL DEFAULT ''", "gmail_thread_id": "TEXT", "status": "TEXT NOT NULL DEFAULT 'BLOCKED'",
        "followup_count": "INTEGER NOT NULL DEFAULT 0", "sent_at": "TEXT",
    },
    "interviews": {
        "application_id": "INTEGER NOT NULL DEFAULT 0", "stage": "TEXT NOT NULL DEFAULT ''",
        "scheduled_for": "TEXT", "meeting_link": "TEXT", "notes": "TEXT",
        "status": "TEXT NOT NULL DEFAULT 'INVITED'",
    },
    "audit_logs": {
        "event_type": "TEXT NOT NULL DEFAULT 'LEGACY'", "entity_type": "TEXT NOT NULL DEFAULT 'UNKNOWN'",
        "entity_id": "TEXT", "outcome": "TEXT NOT NULL DEFAULT 'UNKNOWN'",
        "details_json": "TEXT NOT NULL DEFAULT '{}'", "created_at": "TEXT NOT NULL DEFAULT ''",
    },
}


def now_utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def _as_aware_datetime(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def normalize_text(value: str) -> str:
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", value).strip().casefold()


def canonical_company_name(value: str) -> str:
    normalized = re.sub(r"[^\w\s]", " ", normalize_text(value), flags=re.UNICODE)
    legal_suffixes = {"llc", "ltd", "limited", "inc", "incorporated", "corp", "corporation", "company", "co", "group", "ksa", "saudi", "arabia"}
    tokens = [token for token in normalized.split() if token not in legal_suffixes]
    return " ".join(tokens) or normalize_text(value)


def compute_job_dedupe_key(employer_id: int, role_title: str, external_job_id: str, job_url: str) -> str:
    identity = str(external_job_id or "").strip().casefold()
    if not identity:
        identity = (job_url or "").strip().casefold()
    raw = "\0".join((str(employer_id), normalize_text(role_title), identity))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _ensure_legacy_columns(conn: sqlite3.Connection) -> None:
    for table, columns in LEGACY_COLUMNS.items():
        found = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
        for column, declaration in columns.items():
            if column not in found:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {declaration}")
    conn.execute("UPDATE employers SET normalized_name = lower(trim(name)) WHERE normalized_name = ''")
    conn.execute("UPDATE jobs SET normalized_title = lower(trim(title)) WHERE normalized_title = ''")
    conn.execute("UPDATE jobs SET dedupe_key = 'legacy:' || id WHERE dedupe_key IS NULL OR trim(dedupe_key) = ''")
    conn.execute("UPDATE candidate_profile SET profile_json = '{}' WHERE profile_json IS NULL OR trim(profile_json) = ''")
    employer_columns = {row['name'] for row in conn.execute("PRAGMA table_info(employers)")}
    if 'is_bounced_domain' in employer_columns:
        conn.execute("""INSERT OR IGNORE INTO blocked_domains(domain, reason, created_at)
            SELECT lower(trim(COALESCE(domain, normalized_name))), 'Migrated legacy bounced-domain marker', updated_at
            FROM employers WHERE is_bounced_domain=1 AND trim(COALESCE(domain, normalized_name)) <> ''""")


def init_db(db_path: str | Path) -> sqlite3.Connection:
    """Open a WAL-backed DB and run additive, transactional, data-preserving migrations."""
    db_text = str(db_path)
    if db_text != ":memory:":
        Path(db_text).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_text, timeout=30, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    if db_text != ":memory:":
        conn.execute("PRAGMA journal_mode = WAL")
    version = int(conn.execute("PRAGMA user_version").fetchone()[0])
    if version > LATEST_SCHEMA_VERSION:
        conn.close()
        raise RuntimeError(f"Database schema {version} is newer than supported {LATEST_SCHEMA_VERSION}")
    try:
        conn.executescript("BEGIN IMMEDIATE;\n" + SCHEMA_SQL)
        _ensure_legacy_columns(conn)
        duplicate_keys = conn.execute(
            "SELECT dedupe_key FROM jobs GROUP BY dedupe_key HAVING COUNT(*) > 1"
        ).fetchall()
        for duplicate in duplicate_keys:
            rows = conn.execute("SELECT id FROM jobs WHERE dedupe_key=? ORDER BY id", (duplicate[0],)).fetchall()
            for row in rows:
                conn.execute("UPDATE jobs SET dedupe_key=? WHERE id=?", (f"legacy:{row['id']}", row["id"]))
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_dedupe_key ON jobs(dedupe_key)")
        duplicate_app_jobs = conn.execute(
            "SELECT job_id FROM applications GROUP BY job_id HAVING COUNT(*) > 1 LIMIT 1"
        ).fetchone()
        if duplicate_app_jobs is None:
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_unique_job ON applications(job_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_employers_normalized_name ON employers(normalized_name)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_external_id ON jobs(external_job_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_url ON jobs(job_url)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_applications_status_submitted ON applications(status, submitted_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_applications_employer_created ON applications(employer_id, created_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_slots_local_date_status ON application_submission_slots(local_date, status)")
        conn.execute("PRAGMA user_version = 2")
        conn.commit()
    except Exception:
        conn.rollback()
        conn.close()
        raise
    return conn


_EMAIL_RE = re.compile(r"^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,63}$", re.IGNORECASE)


def validate_email_target(email_addr: str, conn: Optional[sqlite3.Connection] = None) -> Tuple[bool, str]:
    """Validate syntax and local deny-lists; this does not verify mailbox ownership or delivery."""
    if not isinstance(email_addr, str):
        return False, "Email must be text"
    addr = email_addr.strip()
    if not addr or len(addr) > 254 or any(ch.isspace() for ch in addr):
        return False, "Invalid email length or whitespace"
    parsed_name, parsed_addr = parseaddr(addr)
    if parsed_name or parsed_addr.casefold() != addr.casefold() or not _EMAIL_RE.fullmatch(addr):
        return False, "Invalid email syntax"
    local_part, domain = addr.rsplit("@", 1)
    domain = domain.rstrip(".").casefold()
    if len(local_part) > 64 or ".." in local_part or ".." in domain:
        return False, "Invalid email syntax"
    if local_part.casefold() in {"info", "noreply", "no-reply", "support", "contact"}:
        return False, "Generic/non-hiring mailbox is blocked"
    if any(domain == blocked or domain.endswith("." + blocked) for blocked in get_policy().bounced_domains):
        return False, "Email domain is on the local bounced-domain blocklist"
    if conn is not None:
        row = conn.execute(
            "SELECT 1 FROM blocked_domains WHERE ?=domain OR ? LIKE '%.' || domain LIMIT 1",
            (domain, domain),
        ).fetchone()
        if row:
            return False, "Email domain is on the registered bounced-domain blocklist"
    return True, "Email syntax accepted; mailbox ownership/deliverability is unverified"


def validate_job_url(value: str) -> Tuple[bool, str]:
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > MAX_JOB_URL_LENGTH:
        return False, "Job URL is missing or exceeds the allowed length"
    try:
        parsed = urlsplit(value.strip())
        host = (parsed.hostname or "").rstrip(".").casefold()
        if parsed.scheme.casefold() != "https" or not host or parsed.username is not None or parsed.password is not None:
            return False, "Job URL must be an HTTPS URL without embedded credentials"
        if parsed.port not in (None, 443):
            return False, "Non-standard URL ports are not allowed"
        if host == "localhost" or host.endswith(".localhost") or host.endswith(".local"):
            return False, "Local/private hostnames are not valid job sources"
        try:
            ip = ipaddress.ip_address(host.strip("[]"))
            if not ip.is_global:
                return False, "Private or reserved IP job URLs are not allowed"
        except ValueError:
            pass
        if parsed.fragment and len(parsed.fragment) > 512:
            return False, "Job URL fragment is too long"
        return True, "HTTPS job URL accepted; destination content is not verified"
    except ValueError:
        return False, "Malformed job URL"


def validate_cv_file(file_path: str | Path, expected_sha256: str, allowed_root: str | Path) -> Tuple[bool, str, Optional[str]]:
    """Verify an existing PDF, its resolved containment under an approved root, and SHA-256."""
    if not isinstance(expected_sha256, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", expected_sha256.strip()):
        return False, "A 64-character expected SHA-256 digest is required", None
    try:
        root = Path(allowed_root).expanduser().resolve(strict=True)
        target = Path(file_path).expanduser().resolve(strict=True)
        if not target.is_relative_to(root):
            return False, "CV path resolves outside the approved CV directory", None
        if not target.is_file() or target.suffix.casefold() != ".pdf":
            return False, "CV must be an existing PDF file", None
        if target.stat().st_size <= 0 or target.stat().st_size > MAX_CV_BYTES:
            return False, "CV file is empty or exceeds the 50 MiB limit", None
        digest = hashlib.sha256()
        with target.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        actual = digest.hexdigest()
        if actual.casefold() != expected_sha256.strip().casefold():
            return False, "CV SHA-256 mismatch", actual
        return True, "CV path and SHA-256 verified", actual
    except (OSError, RuntimeError, ValueError) as exc:
        return False, f"CV file could not be verified ({type(exc).__name__})", None


def register_cv_version(
    conn: sqlite3.Connection,
    *,
    version_name: str,
    file_path: str | Path,
    expected_sha256: str,
    allowed_root: str | Path,
    target_role: Optional[str] = None,
    approved: bool = False,
    lint_passed: bool = False,
) -> int:
    """Register a CV only after path and digest checks; approval is an explicit user action."""
    if not isinstance(version_name, str) or not version_name.strip() or len(version_name.strip()) > 160:
        raise ValueError("CV version name must be non-empty and at most 160 characters")
    if target_role is not None and (not isinstance(target_role, str) or len(target_role) > 160):
        raise ValueError("CV target role is invalid")
    valid, reason, digest = validate_cv_file(file_path, expected_sha256, allowed_root)
    if not valid or digest is None:
        raise ValueError(reason)
    conn.execute(
        """INSERT INTO cv_versions (version_name, file_path, target_role, lint_passed, created_at, sha256, is_approved)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(version_name) DO UPDATE SET file_path=excluded.file_path,
             target_role=excluded.target_role, lint_passed=excluded.lint_passed,
             sha256=excluded.sha256, is_approved=excluded.is_approved""",
        (version_name.strip(), str(Path(file_path).expanduser().resolve(strict=True)), target_role,
         int(bool(lint_passed)), now_utc_iso(), digest, int(bool(approved))),
    )
    row = conn.execute("SELECT id FROM cv_versions WHERE version_name=?", (version_name.strip(),)).fetchone()
    return int(row["id"])


def validate_candidate_profile(profile: Mapping[str, Any]) -> Tuple[bool, list[str]]:
    errors: list[str] = []
    if not isinstance(profile, Mapping):
        return False, ["Candidate profile must be an object"]
    if any(key in profile for key in ("current_salary", "current_salary_sar")):
        errors.append("Current salary is not inferred or accepted by this engine")
    text_limits = {
        "full_name": 100, "email": 254, "phone": 40, "location": 120,
        "current_work_location": 120, "availability": 160, "mobility": 160,
        "iqama_status": 200, "absher_profession": 120, "driving_licence": 120,
        "education": 500, "approved_cv": 255, "approved_cv_path": 4096, "approved_cv_sha256": 64,
    }
    for field, limit in text_limits.items():
        value = profile.get(field, "")
        if value is not None and (not isinstance(value, str) or len(value.strip()) > limit):
            errors.append(f"{field} must be text no longer than {limit} characters")
    if profile.get("email"):
        ok, reason = validate_email_target_for_profile(profile["email"])
        if not ok:
            errors.append(f"email: {reason}")
    numeric_fields = ("total_experience_years", "ksa_sales_experience_years", "b2b_sales_experience_years")
    for field in numeric_fields:
        if field in profile and profile[field] is not None:
            value = profile[field]
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 60:
                errors.append(f"{field} must be a finite number between 0 and 60")
    total = profile.get("total_experience_years")
    for field in ("ksa_sales_experience_years", "b2b_sales_experience_years"):
        value = profile.get(field)
        if isinstance(total, (int, float)) and not isinstance(total, bool) and isinstance(value, (int, float)) and not isinstance(value, bool) and value > total:
            errors.append(f"{field} cannot exceed total_experience_years")
    approved_sha = profile.get("approved_cv_sha256")
    if approved_sha is not None and approved_sha != "" and (
        not isinstance(approved_sha, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", approved_sha.strip())
    ):
        errors.append("approved_cv_sha256 must be a 64-character hexadecimal SHA-256 digest")
    return not errors, errors


def validate_email_target_for_profile(email_addr: str) -> Tuple[bool, str]:
    if not isinstance(email_addr, str) or len(email_addr) > 254 or not _EMAIL_RE.fullmatch(email_addr.strip()):
        return False, "Invalid email syntax"
    return True, "Email syntax accepted"


def load_candidate_profile(
    conn: sqlite3.Connection,
    config_path: Optional[str | Path] = None,
) -> dict[str, Any]:
    row = conn.execute("SELECT profile_json FROM candidate_profile WHERE id = 1").fetchone()
    if row:
        try:
            profile = json.loads(row["profile_json"] or "{}")
            if isinstance(profile, dict) and profile:
                return profile
        except (TypeError, json.JSONDecodeError):
            raise ValueError("Stored candidate profile JSON is invalid")

    private_path = config_path or os.environ.get("CAREER_OPS_PROFILE_PATH")
    if private_path:
        path = Path(private_path).expanduser().resolve(strict=True)
        raw = json.loads(path.read_text(encoding="utf-8"))
        valid, errors = validate_candidate_profile(raw)
        if not valid:
            raise ValueError("Private candidate profile is invalid: " + "; ".join(errors))
        return raw
    return {}


def upsert_candidate_profile(conn: sqlite3.Connection, profile: Mapping[str, Any]) -> None:
    valid, errors = validate_candidate_profile(profile)
    if not valid:
        raise ValueError("Invalid candidate profile: " + "; ".join(errors))
    safe_profile = dict(profile)
    text_fields = (
        "full_name", "email", "phone", "location", "current_work_location", "availability",
        "mobility", "iqama_status", "absher_profession", "driving_licence", "education", "approved_cv",
    )
    values = {key: (safe_profile.get(key) or "").strip() for key in text_fields}
    conn.execute(
        """INSERT INTO candidate_profile (
            id, full_name, email, phone, location, current_work_location, availability, mobility,
            iqama_status, absher_profession, driving_licence, education, approved_cv, profile_json, updated_at
        ) VALUES (1, :full_name, :email, :phone, :location, :current_work_location, :availability,
            :mobility, :iqama_status, :absher_profession, :driving_licence, :education, :approved_cv,
            :profile_json, :updated_at)
        ON CONFLICT(id) DO UPDATE SET
            full_name=excluded.full_name, email=excluded.email, phone=excluded.phone,
            location=excluded.location, current_work_location=excluded.current_work_location,
            availability=excluded.availability, mobility=excluded.mobility, iqama_status=excluded.iqama_status,
            absher_profession=excluded.absher_profession, driving_licence=excluded.driving_licence,
            education=excluded.education, approved_cv=excluded.approved_cv,
            profile_json=excluded.profile_json, updated_at=excluded.updated_at""",
        {**values, "profile_json": json.dumps(safe_profile, ensure_ascii=False, allow_nan=False), "updated_at": now_utc_iso()},
    )


def lint_text_for_submission(text: str) -> Tuple[bool, list[str]]:
    if not isinstance(text, str) or len(text) > MAX_TEXT_LENGTH:
        return False, [f"Submission text must be text no longer than {MAX_TEXT_LENGTH} characters"]
    errors: list[str] = []
    for pattern, message in get_policy().prohibited_claim_patterns:
        if re.search(pattern, text, flags=re.IGNORECASE):
            errors.append(message)
    for pattern in PLACEHOLDER_PATTERNS:
        match = re.search(pattern, text, flags=re.IGNORECASE)
        if match:
            errors.append(f"Unreplaced template placeholder detected: {match.group(0)}")
    return not errors, errors


def _valid_salary_number(value: Any) -> bool:
    return value is None or (isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 1_000_000)


def validate_salary(
    role_title: str,
    expected_salary: Optional[int],
    published_min: Optional[int] = None,
    published_max: Optional[int] = None,
) -> Tuple[bool, Optional[int], None, str]:
    """Validate only published bounds or an explicit user-entered expectation.

    No market band, candidate current salary, or current-salary-minus-delta is inferred.
    """
    if not _valid_salary_number(expected_salary):
        return False, None, None, "Expected salary must be a positive whole SAR/month amount"
    if not _valid_salary_number(published_min) or not _valid_salary_number(published_max):
        return False, expected_salary, None, "Published salary bounds must be positive whole SAR/month amounts"
    if (published_min is None) != (published_max is None):
        return False, expected_salary, None, "Both published salary bounds are required when either is supplied"
    if published_min is not None and published_max is not None:
        if published_max < published_min:
            return False, expected_salary, None, "Published salary maximum is below its minimum"
        midpoint = (published_min + published_max) // 2
        chosen = published_min if expected_salary is None else expected_salary
        if chosen < published_min or chosen > midpoint:
            return False, chosen, None, f"Expected salary SAR {chosen} is outside the published minimum-to-midpoint range"
        return True, chosen, None, "Published salary range accepted"
    if expected_salary is None:
        return False, None, None, "No published salary range or explicit user expectation; no salary estimate was generated"
    return True, expected_salary, None, "Explicit expected salary accepted; current salary remains unknown"


def upsert_employer(
    conn: sqlite3.Connection,
    name: str,
    domain: Optional[str] = None,
    perm_excl: bool = False,
    stop_list: bool = False,
    bounced: bool = False,
    reason: Optional[str] = None,
) -> int:
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 160:
        raise ValueError("Employer name must be non-empty text up to 160 characters")
    norm = normalize_text(name)
    if domain is not None and (not isinstance(domain, str) or len(domain) > 253):
        raise ValueError("Employer domain is invalid")
    if conn.in_transaction:
        raise RuntimeError("Employer upsert requires a transaction-free connection")
    conn.execute("BEGIN IMMEDIATE")
    try:
        row = conn.execute(
            "SELECT id FROM employers WHERE normalized_name = ? ORDER BY id LIMIT 1", (norm,)
        ).fetchone()
        values = (
            name.strip(), norm, domain.strip().casefold() if domain else None,
            int(perm_excl), int(stop_list), int(bounced), reason, now_utc_iso(),
        )
        if row:
            employer_id = int(row["id"])
            conn.execute(
                """UPDATE employers SET name=?, normalized_name=?, domain=COALESCE(?, domain),
                   is_permanently_excluded=MAX(is_permanently_excluded, ?),
                   is_immediate_stop=MAX(is_immediate_stop, ?), is_bounced_domain=MAX(is_bounced_domain, ?),
                   exclusion_reason=COALESCE(?, exclusion_reason), updated_at=? WHERE id=?""",
                (*values, employer_id),
            )
        else:
            cur = conn.execute(
                """INSERT INTO employers (name, normalized_name, domain, is_permanently_excluded,
                   is_immediate_stop, is_bounced_domain, exclusion_reason, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                values,
            )
            employer_id = int(cur.lastrowid)
        conn.commit()
        return employer_id
    except sqlite3.Error:
        conn.rollback()
        raise


def upsert_blocked_domain(conn: sqlite3.Connection, domain: str, reason: str) -> None:
    normalized = (domain or "").strip().casefold().rstrip(".")
    hostname_label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if (
        not normalized or len(normalized) > 253
        or not re.fullmatch(rf"{hostname_label}(?:\.{hostname_label})*", normalized)
    ):
        raise ValueError("Blocked domain must be a valid hostname")
    conn.execute(
        """INSERT INTO blocked_domains(domain, reason, created_at) VALUES (?, ?, ?)
           ON CONFLICT(domain) DO UPDATE SET reason=excluded.reason""",
        (normalized, str(reason).strip()[:500], now_utc_iso()),
    )


def upsert_job(
    conn: sqlite3.Connection,
    *,
    company_name: str,
    role_title: str,
    location: str,
    job_url: str,
    external_job_id: str = "",
    ats_platform: str = "",
    published_salary_min: Optional[int] = None,
    published_salary_max: Optional[int] = None,
    requirements_summary: str = "",
    fit_status: str = "PENDING",
) -> Tuple[int, bool]:
    if not isinstance(role_title, str) or not role_title.strip() or len(role_title.strip()) > 160:
        raise ValueError("Job title is missing or too long")
    if not isinstance(location, str) or not location.strip() or len(location.strip()) > 200:
        raise ValueError("Job location is missing or too long")
    if not isinstance(requirements_summary, str) or len(requirements_summary) > MAX_TEXT_LENGTH:
        raise ValueError("Job requirements summary is invalid or too long")
    url_ok, url_reason = validate_job_url(job_url)
    if not url_ok:
        raise ValueError(url_reason)
    if (published_salary_min is not None or published_salary_max is not None) and not validate_salary(
        role_title, None, published_salary_min, published_salary_max
    )[0]:
        raise ValueError("Published salary range is invalid")
    if fit_status not in {"PENDING", "QUALIFIED", "BORDERLINE", "REJECTED"}:
        raise ValueError("Invalid job fit status")
    if external_job_id is None:
        external_job_id = ""
    if not isinstance(external_job_id, str) or len(external_job_id) > 256:
        raise ValueError("External job identifier is invalid")
    if not isinstance(ats_platform, str) or len(ats_platform) > 120:
        raise ValueError("ATS platform is invalid")

    if conn.in_transaction:
        raise RuntimeError("Job upsert requires a transaction-free connection")
    employer_id = upsert_employer(conn, company_name)
    normalized_external_id = external_job_id.strip()
    normalized_title = normalize_text(role_title)
    normalized_url = job_url.strip()
    dedupe_key = compute_job_dedupe_key(employer_id, role_title, normalized_external_id, normalized_url)
    conn.execute("BEGIN IMMEDIATE")
    try:
        previous = conn.execute(
            """SELECT id FROM jobs WHERE employer_id=? AND
               ((? <> '' AND external_job_id=?) OR lower(job_url)=lower(?))
               ORDER BY id LIMIT 1""",
            (employer_id, normalized_external_id, normalized_external_id, normalized_url),
        ).fetchone()
        values = (
            employer_id, normalized_external_id, dedupe_key, role_title.strip(), normalized_title,
            location.strip(), ats_platform.strip()[:120], normalized_url, published_salary_min,
            published_salary_max, requirements_summary.strip(), fit_status,
        )
        if previous:
            conn.execute(
                """UPDATE jobs SET employer_id=?, external_job_id=?, dedupe_key=?, title=?, normalized_title=?,
                   location=?, ats_platform=?, job_url=?, published_salary_min=?, published_salary_max=?,
                   requirements_summary=?, fit_status=? WHERE id=?""",
                (*values, previous["id"]),
            )
            job_id = int(previous["id"])
        else:
            cursor = conn.execute(
                """INSERT INTO jobs (employer_id, external_job_id, dedupe_key, title, normalized_title,
                   location, ats_platform, job_url, published_salary_min, published_salary_max,
                   requirements_summary, fit_status, discovered_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (*values, now_utc_iso()),
            )
            job_id = int(cursor.lastrowid)
        conn.commit()
        return job_id, previous is None
    except sqlite3.Error:
        conn.rollback()
        raise


def log_audit(conn: sqlite3.Connection, event_type: str, entity_type: str, entity_id: Optional[str], outcome: str, details: Mapping[str, Any]) -> None:
    conn.execute(
        "INSERT INTO audit_logs (event_type, entity_type, entity_id, outcome, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (event_type, entity_type, entity_id, outcome, json.dumps(dict(details), ensure_ascii=False, allow_nan=False), now_utc_iso()),
    )


@dataclass
class EvaluationResult:
    decision: str
    reasons: list[str]
    expected_salary_sar: Optional[int] = None
    current_salary_sar: None = None
    submission_authorized: bool = False

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _contains_phrase(haystack: str, phrase: str) -> bool:
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(phrase)}(?![a-z0-9])", haystack))


def _location_classification(location: str) -> str:
    text = normalize_text(location)
    if not text:
        return "unknown"
    ksa_markers = (
        "saudi arabia", "kingdom of saudi arabia", "ksa", "riyadh", "jeddah", "dammam",
        "khobar", "al khobar", "makkah", "mecca", "medina", "madinah", "tabuk", "neom",
        "jubail", "yanbu", "taif", "abha", "jazan", "الرياض", "جدة", "الدمام", "الخبر",
        "مكة", "مكة المكرمة", "المدينة", "المدينة المنورة", "تبوك", "نيوم", "الجبيل", "ينبع",
    )
    outside_markers = ("united arab emirates", "uae", "dubai", "abu dhabi", "qatar", "doha", "kuwait", "bahrain", "oman", "egypt", "jordan", "india", "pakistan", "united kingdom", "usa", "united states", "ohio", "london", "cairo", "amman")
    if any(_contains_phrase(text, marker) for marker in outside_markers):
        return "outside"
    if any(_contains_phrase(text, marker) for marker in ksa_markers):
        return "ksa"
    return "unknown"


def _local_today(now: Optional[datetime] = None) -> date:
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    return current.astimezone(RIYADH).date()


def count_submissions_on_riyadh_date(conn: sqlite3.Connection, local_day: date) -> int:
    """Count actual submissions on their confirmation date and active reservations on reservation date."""
    count = 0
    rows = conn.execute(
        "SELECT id, submitted_at FROM applications WHERE submitted_at IS NOT NULL"
    ).fetchall()
    slotted_ids = {
        row["application_id"]
        for row in conn.execute(
            "SELECT application_id FROM application_submission_slots WHERE status='SUBMITTED'"
        )
    }
    for row in rows:
        if row["id"] in slotted_ids:
            continue
        moment = _as_aware_datetime(row["submitted_at"])
        if moment and moment.astimezone(RIYADH).date() == local_day:
            count += 1

    slots = conn.execute(
        """SELECT application_id, local_date, status, submitted_at
           FROM application_submission_slots
           WHERE status IN ('RESERVED','SUBMITTED')"""
    ).fetchall()
    for slot in slots:
        if slot["status"] == "RESERVED":
            if slot["local_date"] == local_day.isoformat():
                count += 1
            continue
        # Confirmed submissions count on the actual confirmation date, not the
        # earlier reservation date. Missing/malformed timestamps are conservatively
        # counted on the reservation date so they cannot create extra capacity.
        moment = _as_aware_datetime(slot["submitted_at"])
        slot_day = moment.astimezone(RIYADH).date() if moment else None
        if slot_day == local_day or (slot_day is None and slot["local_date"] == local_day.isoformat()):
            count += 1
    return count


def reserve_submission_slot(
    conn: sqlite3.Connection,
    application_id: int,
    idempotency_key: str,
    *,
    user_approved: bool,
    now: Optional[datetime] = None,
) -> Tuple[bool, str]:
    """Atomically reserve one daily slot after explicit user approval; sends nothing."""
    if user_approved is not True:
        return False, "Explicit user approval is required; eligibility is not authority to submit"
    if isinstance(application_id, bool) or not isinstance(application_id, int) or application_id <= 0:
        return False, "Invalid application id"
    if not isinstance(idempotency_key, str) or not re.fullmatch(r"[A-Za-z0-9._:-]{8,128}", idempotency_key):
        return False, "Idempotency key must be 8-128 safe characters"
    if conn.in_transaction:
        return False, "Submission reservation requires a transaction-free connection"
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    local_day = current.astimezone(RIYADH).date()
    try:
        conn.execute("BEGIN IMMEDIATE")
        existing = conn.execute("SELECT application_id, status FROM application_submission_slots WHERE idempotency_key=?", (idempotency_key,)).fetchone()
        if existing:
            if existing["application_id"] == application_id and existing["status"] in {"RESERVED", "SUBMITTED"}:
                conn.commit()
                return True, "Existing reservation returned idempotently"
            conn.rollback()
            return False, "Idempotency key is already bound to another or closed reservation"
        app = conn.execute(
            "SELECT status, submitted_at, confirmation_evidence FROM applications WHERE id=?",
            (application_id,),
        ).fetchone()
        if not app:
            conn.rollback()
            return False, "Application record does not exist"
        if (
            str(app["status"] or "").upper() in {"SUBMITTED", "CONFIRMED", "INTERVIEW", "REJECTED"}
            or app["submitted_at"] is not None
            or app["confirmation_evidence"]
        ):
            conn.rollback()
            return False, "This application already has a recorded submission or terminal outcome"
        prior = conn.execute("SELECT status FROM application_submission_slots WHERE application_id=? AND status IN ('RESERVED','SUBMITTED')", (application_id,)).fetchone()
        if prior:
            conn.rollback()
            return False, "This application already has an active or completed submission reservation"
        count = count_submissions_on_riyadh_date(conn, local_day)
        if count >= MAX_DAILY_APPLICATIONS:
            conn.rollback()
            return False, f"Daily submission limit reached ({count}/{MAX_DAILY_APPLICATIONS}) in Asia/Riyadh"
        conn.execute(
            "INSERT INTO application_submission_slots (idempotency_key, application_id, local_date, status, reserved_at) VALUES (?, ?, ?, 'RESERVED', ?)",
            (idempotency_key, application_id, local_day.isoformat(), current.astimezone(timezone.utc).isoformat()),
        )
        log_audit(conn, "SUBMISSION_SLOT_RESERVED", "APPLICATION", str(application_id), "APPROVED", {"local_date": local_day.isoformat(), "idempotency_key": idempotency_key})
        conn.commit()
        return True, "Submission slot reserved after explicit user approval; no application was sent"
    except sqlite3.Error:
        conn.rollback()
        raise


def record_submission_confirmation(conn: sqlite3.Connection, idempotency_key: str, evidence: str, *, now: Optional[datetime] = None) -> Tuple[bool, str]:
    """Record external confirmation only; this function never performs a submission."""
    if not isinstance(evidence, str) or not evidence.strip() or len(evidence.strip()) > 4_000:
        return False, "A concise external confirmation evidence reference is required"
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    if conn.in_transaction:
        return False, "Confirmation recording requires a transaction-free connection"
    try:
        conn.execute("BEGIN IMMEDIATE")
        slot = conn.execute("SELECT application_id, status FROM application_submission_slots WHERE idempotency_key=?", (idempotency_key,)).fetchone()
        if not slot:
            conn.rollback()
            return False, "No submission reservation exists for this idempotency key"
        if slot["status"] == "SUBMITTED":
            conn.commit()
            return True, "Submission confirmation was already recorded"
        if slot["status"] != "RESERVED":
            conn.rollback()
            return False, "Reservation is not active"
        submitted_at = current.astimezone(timezone.utc).isoformat()
        conn.execute("UPDATE application_submission_slots SET status='SUBMITTED', submitted_at=?, confirmation_evidence=? WHERE idempotency_key=?", (submitted_at, evidence.strip(), idempotency_key))
        conn.execute("UPDATE applications SET status='SUBMITTED', submitted_at=?, confirmation_evidence=? WHERE id=?", (submitted_at, evidence.strip(), slot["application_id"]))
        log_audit(conn, "SUBMISSION_CONFIRMED", "APPLICATION", str(slot["application_id"]), "RECORDED", {"evidence_reference": evidence.strip()})
        conn.commit()
        return True, "External submission confirmation recorded"
    except sqlite3.Error:
        conn.rollback()
        raise


def release_submission_slot(conn: sqlite3.Connection, idempotency_key: str, *, failed: bool) -> Tuple[bool, str]:
    """Close an unused reservation after the external action failed or was cancelled."""
    if conn.in_transaction:
        return False, "Reservation release requires a transaction-free connection"
    new_status = "FAILED" if failed else "CANCELLED"
    try:
        conn.execute("BEGIN IMMEDIATE")
        cur = conn.execute("UPDATE application_submission_slots SET status=? WHERE idempotency_key=? AND status='RESERVED'", (new_status, idempotency_key))
        if cur.rowcount != 1:
            conn.rollback()
            return False, "No active reservation was found"
        conn.commit()
        return True, f"Reservation closed as {new_status}; no external action was performed by this engine"
    except sqlite3.Error:
        conn.rollback()
        raise


def _evaluate_job_and_application(
    conn: sqlite3.Connection,
    company_name: str,
    role_title: str,
    location: str,
    job_description: str = "",
    external_job_id: str = "",
    ats_platform: str = "",
    expected_salary: Optional[int] = None,
    published_salary_min: Optional[int] = None,
    published_salary_max: Optional[int] = None,
    required_years_exp: Optional[float] = None,
    missing_mandatory_answers: bool = False,
    requires_sensitive_doc: bool = False,
    cv_text_for_lint: Optional[str] = None,
    job_url: Optional[str] = None,
    email_target: Optional[str] = None,
    cv_file_path: Optional[str | Path] = None,
    cv_sha256: Optional[str] = None,
    allowed_cv_root: Optional[str | Path] = None,
    cv_version_id: Optional[int] = None,
    candidate_profile: Optional[Mapping[str, Any]] = None,
    now: Optional[datetime] = None,
) -> EvaluationResult:
    """Evaluate listing eligibility only. A Path A result never grants submit permission."""
    review_reasons: list[str] = []
    if not isinstance(company_name, str) or not company_name.strip() or len(company_name.strip()) > 160:
        return EvaluationResult("PATH_B_REVIEW", ["Employer name is missing or invalid"])
    if not isinstance(role_title, str) or not role_title.strip() or len(role_title.strip()) > 160:
        return EvaluationResult("PATH_B_REVIEW", ["Job title is missing or invalid"])
    if not isinstance(location, str) or len(location) > 200:
        return EvaluationResult("PATH_B_REVIEW", ["Work location is missing or invalid"])
    if not isinstance(job_description, str) or len(job_description) > MAX_TEXT_LENGTH:
        return EvaluationResult("PATH_B_REVIEW", ["Job description is too long or invalid"])
    norm_company, norm_role = normalize_text(company_name), normalize_text(role_title)
    norm_desc = normalize_text(job_description)

    loc = _location_classification(location)
    if loc == "outside":
        return EvaluationResult("REJECT", ["Work location is explicitly outside Saudi Arabia"])
    if loc == "unknown":
        review_reasons.append("Work location is ambiguous; confirm it is within Saudi Arabia")

    if job_url is None or not job_url.strip():
        review_reasons.append("A job listing URL is required for source verification")
    else:
        url_ok, url_reason = validate_job_url(job_url)
        if not url_ok:
            return EvaluationResult("REJECT", [url_reason])

    for excluded in sorted(get_policy().permanent_excluded_employers, key=len, reverse=True):
        if _contains_phrase(norm_company, excluded):
            return EvaluationResult("REJECT", [f"Permanent employer exclusion matched: {excluded}"])
    for stopped in sorted(get_policy().immediate_stop_employers, key=len, reverse=True):
        if _contains_phrase(norm_company, stopped):
            return EvaluationResult("REJECT", [f"Immediate-stop employer exclusion matched: {stopped}"])
    candidate_company = canonical_company_name(company_name)
    db_excluded_employers = conn.execute(
        """SELECT name, normalized_name, is_permanently_excluded, is_immediate_stop
           FROM employers
           WHERE is_permanently_excluded = 1 OR is_immediate_stop = 1"""
    ).fetchall()
    for emp in db_excluded_employers:
        emp_norm = emp["normalized_name"] or normalize_text(emp["name"])
        emp_canonical = canonical_company_name(emp["name"])
        matched_db_emp = (
            (emp_norm and emp_norm == norm_company)
            or (emp_canonical and candidate_company and emp_canonical == candidate_company)
        )
        if matched_db_emp:
            if emp["is_permanently_excluded"]:
                return EvaluationResult("REJECT", [f"Registered permanent employer exclusion matched: {emp['name']}"])
            return EvaluationResult("REJECT", [f"Registered immediate-stop employer exclusion matched: {emp['name']}"])
    for stopped_company, stopped_role in get_policy().immediate_stop_company_roles:
        if _contains_phrase(norm_company, stopped_company) and _contains_phrase(norm_role, stopped_role):
            return EvaluationResult("REJECT", ["Immediate-stop company/role exclusion matched"])
    # Oracle requisition IDs are only meaningful within Oracle Recruiting.
    # Do not apply this deny-list to identifiers supplied by other ATS providers.
    if (
        external_job_id
        and "oracle" in normalize_text(ats_platform)
        and str(external_job_id).strip() in get_policy().immediate_stop_oracle_ids
    ):
        return EvaluationResult("REJECT", ["Immediate-stop Oracle requisition identifier matched"])
    for keyword in get_policy().skip_role_keywords:
        if _contains_phrase(norm_role, keyword):
            return EvaluationResult("REJECT", [f"Excluded role keyword matched: {keyword}"])
    for pattern in HARD_EXCLUSION_PATTERNS:
        if re.search(pattern, f"{norm_role} {norm_desc}", flags=re.IGNORECASE):
            return EvaluationResult("REJECT", ["Listing explicitly restricts eligibility by sex or Saudi nationality"])

    now_aware = now or datetime.now(timezone.utc)
    if now_aware.tzinfo is None:
        now_aware = now_aware.replace(tzinfo=timezone.utc)
    now_utc = now_aware.astimezone(timezone.utc)
    cutoff = now_utc - timedelta(days=DEDUPE_DAYS)
    past = conn.execute(
        """SELECT a.id, a.status, a.created_at, a.submitted_at, e.name AS employer_name,
                  e.normalized_name, j.normalized_title, j.external_job_id, j.job_url,
                  j.ats_platform
           FROM applications a JOIN employers e ON e.id=a.employer_id
           JOIN jobs j ON j.id=a.job_id"""
    ).fetchall()
    candidate_company = canonical_company_name(company_name)
    for row in past:
        if row["status"] == "SKIPPED":
            continue
        if job_url and row["job_url"] and normalize_text(row["job_url"]) == normalize_text(job_url):
            return EvaluationResult("REJECT", [f"Duplicate listing URL already recorded (application #{row['id']})"])
        same_company = (
            row["normalized_name"] == norm_company
            or canonical_company_name(row["employer_name"]) == candidate_company
        )
        if not same_company:
            continue
        # An unknown ATS on either side must not hide a duplicate at the same employer.
        row_ats, listing_ats = normalize_text(row["ats_platform"] or ""), normalize_text(ats_platform or "")
        same_ats = not row_ats or not listing_ats or row_ats == listing_ats
        if (
            external_job_id and row["external_job_id"]
            and str(row["external_job_id"]).strip() == str(external_job_id).strip()
            and same_ats
        ):
            return EvaluationResult("REJECT", [f"Duplicate external listing already recorded for this employer and ATS (application #{row['id']})"])
        if normalize_text(row["normalized_title"]) == norm_role:
            return EvaluationResult("REJECT", [f"Company/title duplicate is permanently blocked (application #{row['id']})"])
        if row["submitted_at"]:
            submitted = _as_aware_datetime(row["submitted_at"])
            if submitted is None:
                review_reasons.append("Prior submission timestamp is malformed; verify before reapplying")
            elif submitted >= cutoff:
                review_reasons.append(f"Another role at this employer was submitted within the {DEDUPE_DAYS}-day cooling-off period")

    today = _local_today(now_utc)
    daily_count = count_submissions_on_riyadh_date(conn, today)
    if daily_count >= MAX_DAILY_APPLICATIONS:
        review_reasons.append(f"Riyadh daily submission limit reached ({daily_count}/{MAX_DAILY_APPLICATIONS})")

    try:
        profile = dict(candidate_profile) if candidate_profile is not None else load_candidate_profile(conn)
    except (OSError, ValueError, json.JSONDecodeError) as error:
        return EvaluationResult("PATH_B_REVIEW", [f"Candidate profile could not be verified ({type(error).__name__})"])
    if not profile:
        review_reasons.append("No candidate profile is configured; verify experience before eligibility")
    else:
        profile_ok, profile_errors = validate_candidate_profile(profile)
        if not profile_ok:
            review_reasons.extend(f"Candidate profile: {message}" for message in profile_errors)
        if profile.get("total_experience_years") is None:
            review_reasons.append("Total candidate experience is not explicitly verified")
    if required_years_exp is not None:
        if isinstance(required_years_exp, bool) or not isinstance(required_years_exp, (int, float)) or not math.isfinite(required_years_exp) or not 0 <= required_years_exp <= 60:
            review_reasons.append("Required experience value is invalid")
        else:
            candidate_years = profile.get("total_experience_years") if isinstance(profile, Mapping) else None
            if candidate_years is None:
                review_reasons.append("Candidate experience is unverified; compare it to the posting")
            elif required_years_exp > candidate_years:
                review_reasons.append("Posting requires more experience than the verified candidate profile states")

    if not get_policy().configured:
        review_reasons.append("No private screening policy is configured; employer and role exclusions were not applied")
    elif not any(_contains_phrase(norm_role, family) for family in get_policy().target_job_families):
        review_reasons.append("Role does not clearly match an approved target job family")

    sal_ok, expected_value, _never_inferred_current_salary, salary_reason = validate_salary(
        role_title, expected_salary, published_salary_min, published_salary_max
    )
    if not sal_ok:
        review_reasons.append(salary_reason)

    if cv_version_id is None or cv_file_path is None or cv_sha256 is None or allowed_cv_root is None:
        review_reasons.append("An explicitly approved CV version, path, SHA-256, and allowed root are required before Path A eligibility")
    else:
        version = conn.execute(
            "SELECT file_path, sha256, is_approved, lint_passed FROM cv_versions WHERE id=?",
            (cv_version_id,),
        ).fetchone()
        if not version or not version["is_approved"]:
            review_reasons.append("CV version is not explicitly approved by the user")
        elif Path(version["file_path"]).resolve() != Path(cv_file_path).expanduser().resolve():
            review_reasons.append("CV path differs from the registered approved CV version")
        elif version["sha256"] != cv_sha256:
            review_reasons.append("CV digest differs from the registered approved CV version")
        else:
            cv_ok, cv_reason, _actual_hash = validate_cv_file(cv_file_path, cv_sha256, allowed_cv_root)
            if not cv_ok:
                review_reasons.append(cv_reason)
            if not version["lint_passed"]:
                review_reasons.append("Approved CV has not passed the submission text lint gate")
    if cv_text_for_lint is not None:
        lint_ok, lint_reasons = lint_text_for_submission(cv_text_for_lint)
        if not lint_ok:
            review_reasons.extend(lint_reasons)
    if email_target is not None:
        email_ok, email_reason = validate_email_target(email_target, conn=conn)
        if not email_ok:
            review_reasons.append(email_reason)
    if missing_mandatory_answers:
        review_reasons.append("Mandatory application answers are unavailable without guessing")
    if requires_sensitive_doc:
        review_reasons.append("Application requests a sensitive identity document; human review is mandatory")

    if review_reasons:
        return EvaluationResult("PATH_B_REVIEW", review_reasons, expected_value)
    return EvaluationResult("PATH_A_AUTO", ["Initial eligibility checks passed; explicit user approval is still required before any external action", salary_reason], expected_value)


def evaluate_job_and_application(conn: sqlite3.Connection, *args: Any, **kwargs: Any) -> EvaluationResult:
    """Evaluate a listing and persist a privacy-minimized decision audit record."""
    bound = inspect.signature(_evaluate_job_and_application).bind(conn, *args, **kwargs)
    result = _evaluate_job_and_application(conn, *args, **kwargs)
    fields = bound.arguments
    company = fields.get("company_name")
    role = fields.get("role_title")
    external_id = fields.get("external_job_id")
    details = {
        "decision": result.decision,
        "reasons": result.reasons[:20],
        "company_name": company.strip()[:160] if isinstance(company, str) else None,
        "role_title": role.strip()[:160] if isinstance(role, str) else None,
        "external_job_id": str(external_id)[:256] if external_id else None,
        "submission_authorized": False,
    }
    log_audit(conn, "JOB_EVALUATION", "JOB_LISTING", details["external_job_id"], result.decision, details)
    return result


def seed_initial_data(
    db_path: str | Path,
    config_path: Optional[str | Path] = None,
) -> sqlite3.Connection:
    """Initialize policy data and optionally import a private profile without overwriting existing data."""
    conn = init_db(db_path)
    private_path = config_path or os.environ.get("CAREER_OPS_PROFILE_PATH")
    if private_path:
        existing = conn.execute("SELECT profile_json FROM candidate_profile WHERE id=1").fetchone()
        if not existing or not json.loads(existing["profile_json"] or "{}"):
            profile_path = Path(private_path).expanduser().resolve(strict=True)
            raw = json.loads(profile_path.read_text(encoding="utf-8"))
            upsert_candidate_profile(conn, raw)
    for employer in sorted(get_policy().permanent_excluded_employers):
        upsert_employer(conn, employer.title(), perm_excl=True, reason="Permanent exclusion list")
    for employer in sorted(get_policy().immediate_stop_employers):
        upsert_employer(conn, employer.title(), stop_list=True, reason="Immediate stop list")
    for domain in sorted(get_policy().bounced_domains):
        upsert_blocked_domain(conn, domain, "Known bounced domain")
    conn.commit()
    return conn


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Initialize an empty Career Operations SQLite database")
    parser.add_argument("--db", type=Path, default=Path(__file__).resolve().parent / "career_ops.db")
    args = parser.parse_args()
    connection = init_db(args.db)
    print(json.dumps({"schema_version": LATEST_SCHEMA_VERSION, "database_initialized": True}, indent=2))
    connection.close()
