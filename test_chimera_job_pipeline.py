import tempfile
import unittest
from pathlib import Path

import career_ops_engine as career
from chimera_job_pipeline import BatchConflictError, ingest_and_triage_jobs


class ChimeraJobPipelineTests(unittest.TestCase):
    def setUp(self):
        career.set_policy(career.parse_policy({"permanent_excluded_employers": ["excluded employer"]}))
        self.addCleanup(career.set_policy, None)
        self.temp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp.name) / "career.sqlite"

    def tearDown(self):
        self.temp.cleanup()

    def test_ingestion_is_idempotent_and_never_persists_rejected_listing(self):
        listings = [
            {
                "company_name": "Example Employer",
                "role_title": "Account Manager",
                "location": "Riyadh, Saudi Arabia",
                "job_url": "https://jobs.example.com/openings/42",
                "external_job_id": "42",
                "job_description": "B2B account management",
            },
            {
                "company_name": "Excluded Employer",
                "role_title": "Account Manager",
                "location": "Riyadh, Saudi Arabia",
                "job_url": "https://jobs.example.com/openings/rejected",
            },
        ]
        first = ingest_and_triage_jobs(self.db_path, listings, "batch-2026-001")
        replay = ingest_and_triage_jobs(self.db_path, listings, "batch-2026-001")
        self.assertEqual(first, replay)
        self.assertEqual(first["counts"]["REJECT"], 1)
        self.assertEqual(first["results"][0]["persistence"], "UPSERTED")
        self.assertEqual(first["results"][1]["persistence"], "NOT_STORED")
        conn = career.init_db(self.db_path)
        try:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM ingestion_batches WHERE status='COMPLETE'").fetchone()[0], 1)
        finally:
            conn.close()

    def test_batch_key_cannot_be_reused_for_different_input(self):
        base = [{
            "company_name": "Example Employer",
            "role_title": "Account Manager",
            "location": "Jeddah, Saudi Arabia",
            "job_url": "https://jobs.example.com/1",
        }]
        ingest_and_triage_jobs(self.db_path, base, "batch-2026-002")
        changed = [{**base[0], "role_title": "Sales Executive"}]
        with self.assertRaises(BatchConflictError):
            ingest_and_triage_jobs(self.db_path, changed, "batch-2026-002")

    def test_invalid_published_range_is_reviewed_but_not_stored(self):
        listing = [{
            "company_name": "Example Employer",
            "role_title": "Account Manager",
            "location": "Jeddah, Saudi Arabia",
            "job_url": "https://jobs.example.com/3",
            "published_salary_min": 12_000,
            "published_salary_max": 8_000,
        }]
        result = ingest_and_triage_jobs(self.db_path, listing, "batch-2026-003")
        self.assertEqual(result["counts"]["PATH_B_REVIEW"], 1)
        self.assertEqual(result["results"][0]["persistence"], "NOT_STORED_VALIDATION_FAILED")
        conn = career.init_db(self.db_path)
        try:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0], 0)
        finally:
            conn.close()

    def test_unsupported_fields_and_oversized_batches_are_rejected(self):
        with self.assertRaises(ValueError):
            ingest_and_triage_jobs(self.db_path, [{"company_name": "x", "phone": "+966..."}], "batch-2026-004")
        with self.assertRaises(ValueError):
            ingest_and_triage_jobs(
                self.db_path,
                [{"company_name": "x", "job_description": "x" * (2 * 1024 * 1024)}],
                "batch-2026-005",
            )


if __name__ == "__main__":
    unittest.main()
