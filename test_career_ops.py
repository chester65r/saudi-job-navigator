#!/usr/bin/env python3
"""Regression tests for Career Operations validation, migrations and consent gates."""
import hashlib
import json
import os
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

import career_ops_engine as career
from career_ops_engine import (
    DEDUPE_DAYS,
    MAX_DAILY_APPLICATIONS,
    count_submissions_on_riyadh_date,
    evaluate_job_and_application,
    init_db,
    lint_text_for_submission,
    load_candidate_profile,
    normalize_text,
    record_submission_confirmation,
    register_cv_version,
    release_submission_slot,
    reserve_submission_slot,
    seed_initial_data,
    upsert_blocked_domain,
    upsert_candidate_profile,
    upsert_employer,
    upsert_job,
    validate_candidate_profile,
    validate_cv_file,
    validate_email_target,
    validate_job_url,
    validate_salary,
)


# Fictional screening rules. Real ones live outside the repository.
TEST_POLICY = {
    "target_job_families": ["account manager", "business development", "b2b sales"],
    "skip_role_keywords": ["client advisor"],
    "permanent_excluded_employers": ["blocked systems", "möven hotels"],
    "immediate_stop_employers": ["stopped group"],
    "immediate_stop_company_roles": [["partial stop", "sales executive"]],
    "immediate_stop_oracle_ids": ["1053"],
    "bounced_domains": ["bounced.example"],
    "prohibited_claim_patterns": [[r"\b55\+", "Unverified branch count"]],
}


class CareerOpsTestCase(unittest.TestCase):
    def setUp(self):
        career.set_policy(career.parse_policy(TEST_POLICY))
        self.addCleanup(career.set_policy, None)
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.db_path = self.root / "career.db"
        self.conn = seed_initial_data(self.db_path)
        self.cv_root = self.root / "approved-cvs"
        self.cv_root.mkdir()
        self.cv = self.cv_root / "candidate.pdf"
        self.cv.write_bytes(b"%PDF-1.4\nverified test fixture\n%%EOF\n")
        self.cv_hash = hashlib.sha256(self.cv.read_bytes()).hexdigest()
        self.cv_version_id = register_cv_version(
            self.conn,
            version_name="approved-test-cv",
            file_path=self.cv,
            expected_sha256=self.cv_hash,
            allowed_root=self.cv_root,
            target_role="Account management",
            approved=True,
            lint_passed=True,
        )
        self.profile = {
            "full_name": "Test Candidate",
            "email": "candidate@example.com",
            "phone": "+966500000000",
            "location": "Jeddah, Saudi Arabia",
            "total_experience_years": 8.0,
            "ksa_sales_experience_years": 5.0,
            "b2b_sales_experience_years": 4.0,
        }
        upsert_candidate_profile(self.conn, self.profile)

    def tearDown(self):
        self.conn.close()
        self.temp.cleanup()

    def evaluate(self, **overrides):
        args = {
            "company_name": "Example Employer",
            "role_title": "Key Account Manager",
            "location": "Jeddah, Saudi Arabia",
            "job_description": "B2B account growth and customer partnerships.",
            "job_url": "https://careers.example.com/jobs/123",
            "expected_salary": 10_000,
            "required_years_exp": 6.0,
            "cv_file_path": self.cv,
            "cv_sha256": self.cv_hash,
            "allowed_cv_root": self.cv_root,
            "cv_version_id": self.cv_version_id,
            "candidate_profile": self.profile,
        }
        args.update(overrides)
        return evaluate_job_and_application(self.conn, **args)

    def add_application(self, company, role, *, status="SUBMITTED", created_at=None, submitted_at=None, job_url=None, external_id=""):
        employer_id = upsert_employer(self.conn, company)
        cur = self.conn.execute(
            """INSERT INTO jobs (employer_id, external_job_id, dedupe_key, title, normalized_title, location,
               ats_platform, job_url, discovered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (employer_id, external_id, f"test:{employer_id}:{role}:{external_id or job_url or len(role)}",
             role, normalize_text(role), "Riyadh, Saudi Arabia", "ATS",
             job_url or f"https://careers.example.com/{employer_id}/{len(role)}", created_at or "2025-01-01T00:00:00+00:00"),
        )
        job_id = cur.lastrowid
        cur = self.conn.execute(
            """INSERT INTO applications (job_id, employer_id, decision_path, status, submitted_at, created_at)
               VALUES (?, ?, 'PATH_B_REVIEW', ?, ?, ?)""",
            (job_id, employer_id, status, submitted_at, created_at or "2025-01-01T00:00:00+00:00"),
        )
        return int(cur.lastrowid)

    def test_path_a_only_means_eligibility_not_authority_and_is_audited(self):
        result = self.evaluate(external_job_id="audit-job-1")
        self.assertEqual(result.decision, "PATH_A_AUTO")
        self.assertFalse(result.submission_authorized)
        self.assertIsNone(result.current_salary_sar)
        row = self.conn.execute(
            "SELECT event_type, outcome, details_json FROM audit_logs ORDER BY id DESC LIMIT 1"
        ).fetchone()
        self.assertEqual(row["event_type"], "JOB_EVALUATION")
        self.assertEqual(row["outcome"], "PATH_A_AUTO")
        self.assertIn('"submission_authorized": false', row["details_json"])

    def test_missing_candidate_or_cv_requires_review(self):
        no_profile = self.evaluate(candidate_profile={})
        self.assertEqual(no_profile.decision, "PATH_B_REVIEW")
        self.assertTrue(any("profile" in reason.lower() for reason in no_profile.reasons))
        no_cv = self.evaluate(cv_file_path=None, cv_sha256=None, allowed_cv_root=None)
        self.assertEqual(no_cv.decision, "PATH_B_REVIEW")

    def test_salary_validation_never_infers_market_or_current_salary(self):
        missing_ok, missing_expected, missing_current, _ = validate_salary("Key Account Manager", None)
        self.assertFalse(missing_ok)
        self.assertIsNone(missing_expected)
        self.assertIsNone(missing_current)
        user_ok, user_expected, user_current, _ = validate_salary("Key Account Manager", 10_000)
        self.assertTrue(user_ok)
        self.assertEqual(user_expected, 10_000)
        self.assertIsNone(user_current)
        pub_ok, pub_expected, pub_current, _ = validate_salary("Sales Executive", None, 8_000, 12_000)
        self.assertTrue(pub_ok)
        self.assertEqual(pub_expected, 8_000)
        self.assertIsNone(pub_current)

    def test_invalid_salary_types_ranges_and_partial_bounds_route_to_review(self):
        for salary in (True, -1, 0, 1.5, "9000", 1_000_001):
            result = self.evaluate(expected_salary=salary)
            self.assertEqual(result.decision, "PATH_B_REVIEW", salary)
        self.assertFalse(validate_salary("Sales Executive", 9_000, 8_000, None)[0])
        self.assertFalse(validate_salary("Sales Executive", 9_000, 10_000, 8_000)[0])
        self.assertFalse(validate_salary("Sales Executive", None)[0])

    def test_candidate_profile_validation_rejects_bad_years_and_current_salary(self):
        ok, errors = validate_candidate_profile({**self.profile, "total_experience_years": float("nan")})
        self.assertFalse(ok)
        self.assertTrue(any("finite" in error for error in errors))
        ok, errors = validate_candidate_profile({**self.profile, "b2b_sales_experience_years": 9})
        self.assertFalse(ok)
        self.assertTrue(any("cannot exceed" in error for error in errors))
        ok, errors = validate_candidate_profile({**self.profile, "current_salary_sar": 7000})
        self.assertFalse(ok)
        self.assertTrue(any("not inferred" in error for error in errors))

    def test_profile_round_trip_is_explicit_and_does_not_seed_personal_data(self):
        loaded = load_candidate_profile(self.conn)
        self.assertEqual(loaded["full_name"], "Test Candidate")
        self.assertNotIn("current_salary_sar", loaded)
        empty_conn = seed_initial_data(self.root / "empty.db")
        try:
            self.assertEqual(load_candidate_profile(empty_conn), {})
            self.assertEqual(empty_conn.execute("SELECT COUNT(*) FROM applications").fetchone()[0], 0)
        finally:
            empty_conn.close()

    def test_cv_path_hash_and_symlink_validation(self):
        self.assertTrue(validate_cv_file(self.cv, self.cv_hash, self.cv_root)[0])
        self.assertFalse(validate_cv_file(self.cv, "0" * 64, self.cv_root)[0])
        outside = self.root / "outside.pdf"
        outside.write_bytes(b"%PDF fake")
        outside_hash = hashlib.sha256(outside.read_bytes()).hexdigest()
        self.assertFalse(validate_cv_file(outside, outside_hash, self.cv_root)[0])
        linked = self.cv_root / "linked.pdf"
        try:
            linked.symlink_to(outside)
        except OSError:
            pass
        if linked.is_symlink():
            self.assertFalse(validate_cv_file(linked, outside_hash, self.cv_root)[0])

    def test_url_validation_requires_safe_https_public_urls(self):
        self.assertTrue(validate_job_url("https://careers.example.com/jobs/1")[0])
        for url in (
            "javascript:alert(1)", "http://careers.example.com/job", "https://user:pass@example.com/job",
            "https://localhost/job", "https://127.0.0.1/job", "https://example.com:8443/job", "/jobs/1",
        ):
            self.assertFalse(validate_job_url(url)[0], url)

    def test_email_validation_checks_syntax_generic_and_bounced_domains(self):
        self.assertTrue(validate_email_target("talent.lead@example.com")[0])
        for address in ("info@example.com", "a@@example.com", "x..y@example.com", "hr@sub.bounced.example", "not-an-email"):
            self.assertFalse(validate_email_target(address)[0], address)
        upsert_blocked_domain(self.conn, "Talent.Example.", "Previously bounced")
        self.conn.commit()
        self.assertFalse(validate_email_target("recruiter@talent.example", self.conn)[0])
        self.assertFalse(validate_email_target("recruiter@sub.talent.example", self.conn)[0])
        with self.assertRaises(ValueError):
            upsert_blocked_domain(self.conn, "bad/domain", "invalid")

    def test_job_upsert_is_idempotent_and_validates_before_persisting(self):
        args = {
            "company_name": "Sample Employer",
            "role_title": "Account Manager",
            "location": "Jeddah, Saudi Arabia",
            "job_url": "https://jobs.example.com/openings/42",
            "external_job_id": "42",
            "requirements_summary": "Verified public listing",
            "fit_status": "BORDERLINE",
        }
        job_id, created = upsert_job(self.conn, **args)
        same_id, created_again = upsert_job(self.conn, **args)
        self.assertEqual(job_id, same_id)
        self.assertTrue(created)
        self.assertFalse(created_again)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0], 1)
        same_url_id, changed_identity_created = upsert_job(
            self.conn, **{**args, "external_job_id": "42-revised", "role_title": "Senior Account Manager"}
        )
        self.assertEqual(same_url_id, job_id)
        self.assertFalse(changed_identity_created)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0], 1)
        with self.assertRaises(ValueError):
            upsert_job(self.conn, **{**args, "job_url": "http://insecure.example.com/job"})
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0], 1)

    def test_non_saudi_location_rejected_and_ambiguous_location_reviewed(self):
        self.assertEqual(self.evaluate(location="Dubai, UAE").decision, "REJECT")
        self.assertEqual(self.evaluate(location="Medina, Ohio, USA").decision, "REJECT")
        unknown = self.evaluate(location="Remote")
        self.assertEqual(unknown.decision, "PATH_B_REVIEW")
        self.assertEqual(self.evaluate(location="Riyadhistan").decision, "PATH_B_REVIEW")

    def test_saudization_alone_is_not_misclassified_as_saudi_only(self):
        result = self.evaluate(job_description="The employer supports Saudization targets.")
        self.assertEqual(result.decision, "PATH_A_AUTO")
        self.assertEqual(self.evaluate(job_description="Saudi nationals only").decision, "REJECT")
        self.assertEqual(self.evaluate(job_description="This position is for women only").decision, "REJECT")
        self.assertEqual(self.evaluate(job_description="للنساء فقط").decision, "REJECT")

    def test_exclusion_matching_is_company_scoped_not_ats_scoped(self):
        self.assertEqual(self.evaluate(company_name="Blocked Systems International").decision, "REJECT")
        # A blocked employer name in the ATS vendor field is not an employer exclusion.
        self.assertEqual(self.evaluate(ats_platform="Blocked Systems ATS").decision, "PATH_A_AUTO")
        self.assertEqual(self.evaluate(company_name="Stopped Group").decision, "REJECT")

    def test_same_company_role_is_permanently_blocked_even_after_60_days(self):
        self.add_application("Example Employer", "Key Account Manager", created_at="2020-01-01T00:00:00+00:00")
        result = self.evaluate()
        self.assertEqual(result.decision, "REJECT")
        self.assertTrue(any("permanently" in reason for reason in result.reasons))

    def test_different_role_cooldown_uses_submission_time_not_creation_time(self):
        now = datetime(2026, 12, 9, 12, tzinfo=timezone.utc)
        self.add_application(
            "Example Employer", "Business Development Manager",
            created_at="2026-12-08T00:00:00+00:00", submitted_at="2026-11-01T00:00:00+00:00",
        )
        self.assertEqual(self.evaluate(now=now).decision, "PATH_B_REVIEW")
        self.conn.execute("UPDATE applications SET submitted_at='2026-09-01T00:00:00+00:00'")
        self.assertEqual(self.evaluate(now=now).decision, "PATH_A_AUTO")

    def test_duplicate_external_id_or_url_is_rejected(self):
        self.add_application("Example Employer", "Sales Executive", external_id="job-77", job_url="https://careers.example.com/job-77")
        self.assertEqual(self.evaluate(external_job_id="job-77").decision, "REJECT")
        self.assertEqual(self.evaluate(job_url="https://careers.example.com/job-77").decision, "REJECT")

    def test_riyadh_day_boundary_counts_utc_submissions_correctly(self):
        self.add_application(
            "Old Employer", "Sales Executive", submitted_at="2026-12-08T21:05:00+00:00",
            created_at="2026-12-08T21:05:00+00:00",
        )
        riyadh_day = datetime(2026, 12, 9, 0, 10, tzinfo=ZoneInfo("Asia/Riyadh")).date()
        self.assertEqual(count_submissions_on_riyadh_date(self.conn, riyadh_day), 1)
        self.assertEqual(self.evaluate(now=datetime(2026, 12, 8, 21, 10, tzinfo=timezone.utc)).decision, "PATH_A_AUTO")

    def test_daily_limit_includes_reservations_and_requires_human_review(self):
        day = datetime.now(ZoneInfo("Asia/Riyadh")).date()
        for index in range(MAX_DAILY_APPLICATIONS):
            self.add_application(
                f"Employer {index}", "Sales Executive", status="INTERVIEW",
                submitted_at=datetime.now(timezone.utc).isoformat(),
            )
        self.assertEqual(self.evaluate().decision, "PATH_B_REVIEW")
        self.assertEqual(count_submissions_on_riyadh_date(self.conn, day), MAX_DAILY_APPLICATIONS)

    def test_confirmed_submission_counts_on_confirmation_day_not_reservation_day(self):
        app_id = self.add_application("Next Day Employer", "Account Manager", status="PENDING_REVIEW")
        day_one = datetime(2026, 12, 9, 20, 30, tzinfo=timezone.utc)  # 23:30 Riyadh
        day_two = datetime(2026, 12, 9, 21, 30, tzinfo=timezone.utc)  # 00:30 Riyadh next day
        ok, message = reserve_submission_slot(
            self.conn, app_id, "next-day-confirm-01", user_approved=True, now=day_one
        )
        self.assertTrue(ok, message)
        ok, message = record_submission_confirmation(
            self.conn, "next-day-confirm-01", "external confirmation", now=day_two
        )
        self.assertTrue(ok, message)
        self.assertEqual(count_submissions_on_riyadh_date(self.conn, day_one.astimezone(ZoneInfo("Asia/Riyadh")).date()), 0)
        self.assertEqual(count_submissions_on_riyadh_date(self.conn, day_two.astimezone(ZoneInfo("Asia/Riyadh")).date()), 1)

    def test_already_submitted_legacy_application_cannot_be_reserved_again(self):
        app_id = self.add_application(
            "Legacy Submitted Employer", "Account Manager",
            status="SUBMITTED", submitted_at="2026-12-09T12:00:00+00:00",
        )
        ok, message = reserve_submission_slot(
            self.conn, app_id, "legacy-submitted-01", user_approved=True
        )
        self.assertFalse(ok)
        self.assertIn("already has a recorded submission", message)

    def test_oracle_denylist_is_scoped_to_oracle_recruiting(self):
        allowed = self.evaluate(external_job_id="1053", ats_platform="Workday")
        blocked = self.evaluate(external_job_id="1053", ats_platform="Oracle Recruiting")
        self.assertEqual(allowed.decision, "PATH_A_AUTO")
        self.assertEqual(blocked.decision, "REJECT")

    def test_external_job_ids_are_scoped_to_employer_and_ats(self):
        self.add_application(
            "Different Employer", "Key Account Manager",
            external_id="shared-req-17",
        )
        different_employer = self.evaluate(
            external_job_id="shared-req-17", ats_platform="ATS"
        )
        self.assertEqual(different_employer.decision, "PATH_A_AUTO")
        self.add_application(
            "Example Employer", "Business Development Manager",
            external_id="same-employer-req-18",
        )
        same_employer_same_ats = self.evaluate(
            external_job_id="same-employer-req-18", ats_platform="ATS"
        )
        self.assertEqual(same_employer_same_ats.decision, "REJECT")

    def test_submission_reservation_requires_approval_and_is_idempotent(self):
        application_id = self.add_application("Approval Employer", "Account Manager", status="PENDING_REVIEW")
        denied, _ = reserve_submission_slot(self.conn, application_id, "request-0001", user_approved=False)
        self.assertFalse(denied)
        approved, message = reserve_submission_slot(self.conn, application_id, "request-0001", user_approved=True)
        self.assertTrue(approved, message)
        again, _ = reserve_submission_slot(self.conn, application_id, "request-0001", user_approved=True)
        self.assertTrue(again)

    def test_submission_reservation_serializes_concurrent_limit_checks(self):
        now = datetime(2026, 12, 9, 12, tzinfo=timezone.utc)
        ids = [self.add_application(f"Concurrent {i}", "Account Manager", status="PENDING_REVIEW") for i in range(16)]
        for i in range(MAX_DAILY_APPLICATIONS - 1):
            ok, _ = reserve_submission_slot(self.conn, ids[i], f"preseed-{i:04d}", user_approved=True, now=now)
            self.assertTrue(ok)

        def reserve(app_id, key):
            conn = init_db(self.db_path)
            try:
                return reserve_submission_slot(conn, app_id, key, user_approved=True, now=now)[0]
            finally:
                conn.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda item: reserve(*item), [(ids[14], "race-000014"), (ids[15], "race-000015")]))
        self.assertEqual(sum(results), 1)
        self.assertEqual(count_submissions_on_riyadh_date(self.conn, now.astimezone(ZoneInfo("Asia/Riyadh")).date()), MAX_DAILY_APPLICATIONS)

    def test_confirmation_requires_reservation_and_records_evidence_without_sending(self):
        app_id = self.add_application("Evidence Employer", "Account Manager", status="PENDING_REVIEW")
        self.assertFalse(record_submission_confirmation(self.conn, "missing-0001", "confirmation ref")[0])
        reserve_submission_slot(self.conn, app_id, "evidence-0001", user_approved=True)
        ok, _ = record_submission_confirmation(self.conn, "evidence-0001", "portal confirmation reference")
        self.assertTrue(ok)
        row = self.conn.execute("SELECT status, confirmation_evidence FROM applications WHERE id=?", (app_id,)).fetchone()
        self.assertEqual(row["status"], "SUBMITTED")
        self.assertEqual(row["confirmation_evidence"], "portal confirmation reference")

    def test_failed_or_cancelled_reservation_releases_the_slot(self):
        app_id = self.add_application("Release Employer", "Account Manager", status="PENDING_REVIEW")
        reserve_submission_slot(self.conn, app_id, "release-0001", user_approved=True)
        ok, _ = release_submission_slot(self.conn, "release-0001", failed=True)
        self.assertTrue(ok)
        self.assertEqual(self.conn.execute("SELECT status FROM application_submission_slots WHERE idempotency_key='release-0001'").fetchone()[0], "FAILED")

    def test_migration_adds_columns_and_preserves_legacy_rows(self):
        legacy = self.root / "legacy.db"
        raw = sqlite3.connect(legacy)
        raw.executescript("""
            CREATE TABLE employers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, updated_at TEXT);
            CREATE TABLE jobs (id INTEGER PRIMARY KEY, employer_id INTEGER, title TEXT, job_url TEXT);
            CREATE TABLE applications (id INTEGER PRIMARY KEY, job_id INTEGER, employer_id INTEGER, status TEXT);
            INSERT INTO employers VALUES (7, 'Legacy Co', '2024-01-01T00:00:00+00:00');
            INSERT INTO jobs VALUES (9, 7, 'Account Manager', 'https://legacy.example/jobs/9');
            INSERT INTO applications VALUES (11, 9, 7, 'CONFIRMED');
            PRAGMA user_version=1;
        """)
        raw.close()
        migrated = init_db(legacy)
        try:
            self.assertEqual(migrated.execute("PRAGMA user_version").fetchone()[0], 2)
            self.assertEqual(migrated.execute("SELECT id FROM employers WHERE name='Legacy Co'").fetchone()[0], 7)
            self.assertEqual(migrated.execute("SELECT id FROM jobs WHERE id=9").fetchone()[0], 9)
            self.assertEqual(migrated.execute("SELECT id, status FROM applications WHERE id=11").fetchone()["status"], "CONFIRMED")
            self.assertIn("sha256", {row["name"] for row in migrated.execute("PRAGMA table_info(cv_versions)")})
        finally:
            migrated.close()

    def test_linter_catches_claims_and_placeholders(self):
        ok, errors = lint_text_for_submission("Managed 55+ branches. [Insert Date]")
        self.assertFalse(ok)
        self.assertGreaterEqual(len(errors), 2)
        self.assertTrue(lint_text_for_submission("Managed a verified portfolio.")[0])

    def test_policy_matches_employers_roles_and_company_role_pairs(self):
        self.assertEqual(self.evaluate(company_name="Möven Hotels Riyadh").decision, "REJECT")
        self.assertEqual(self.evaluate(role_title="Client Advisor").decision, "REJECT")
        self.assertEqual(self.evaluate(company_name="Partial Stop", role_title="B2B Sales Executive").decision, "REJECT")
        self.assertNotEqual(self.evaluate(company_name="Partial Stop").decision, "REJECT")

    def test_missing_policy_never_grants_path_a(self):
        career.set_policy(career.ScreeningPolicy())
        result = self.evaluate()
        self.assertEqual(result.decision, "PATH_B_REVIEW")
        self.assertTrue(any("screening policy" in reason for reason in result.reasons))

    def test_policy_rejects_typos_and_bad_shapes(self):
        for raw in (
            [], {"permanent_excluded_employer": ["x"]}, {"bounced_domains": "x.example"},
            {"skip_role_keywords": [""]}, {"immediate_stop_company_roles": [["one"]]},
            {"prohibited_claim_patterns": [["(", "bad pattern"]]},
        ):
            with self.assertRaises(ValueError, msg=repr(raw)):
                career.parse_policy(raw)

    def test_policy_is_loaded_from_private_path(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "policy.json"
            path.write_text(json.dumps(TEST_POLICY), encoding="utf-8")
            career.set_policy(None)
            with mock.patch.dict(os.environ, {"CAREER_OPS_POLICY_PATH": str(path)}):
                self.assertEqual(career.get_policy().immediate_stop_oracle_ids, ("1053",))
                self.assertEqual(self.evaluate(company_name="Stopped Group").decision, "REJECT")

    def test_db_registered_stop_list_and_permanent_exclusions_are_enforced(self):
        upsert_employer(self.conn, "Dynamic Stop Corp LLC", stop_list=True, reason="Added to stop list")
        upsert_employer(self.conn, "Dynamic Perm Blocked Co", perm_excl=True, reason="Added to perm exclude")
        upsert_employer(self.conn, "ABC", stop_list=True, reason="Short stop-list name")
        stop_res = self.evaluate(company_name="Dynamic Stop Corp", role_title="B2B Sales Executive")
        self.assertEqual(stop_res.decision, "REJECT")
        perm_res = self.evaluate(company_name="Dynamic Perm Blocked", role_title="Key Account Manager")
        self.assertEqual(perm_res.decision, "REJECT")
        exact_short_res = self.evaluate(company_name="ABC LLC", role_title="B2B Sales Executive")
        self.assertEqual(exact_short_res.decision, "REJECT")
        unrelated_res = self.evaluate(company_name="Al ABC Logistics", role_title="B2B Sales Executive")
        self.assertEqual(unrelated_res.decision, "PATH_A_AUTO")

    def test_db_registered_blocked_domain_is_enforced_during_evaluation(self):
        upsert_blocked_domain(self.conn, "bounced-employer.example", "Hard bounce recorded")
        res = self.evaluate(email_target="careers@bounced-employer.example")
        self.assertEqual(res.decision, "PATH_B_REVIEW")
        self.assertTrue(any("registered bounced-domain blocklist" in r for r in res.reasons))


if __name__ == "__main__":
    unittest.main(verbosity=2)
