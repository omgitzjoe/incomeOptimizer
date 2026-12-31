"""Ordered cloud migration fixture shared by integration and recovery tests.

The base schema and historical migrations remain separate: running them in
order exercises upgrades and preserves support for older deployed databases.
Public runtime is opt-in for tests that cover the public deployment.
"""
CLOUD_SCHEMA = (
    "schema",
    "cloud_auth",
    "preview_consent",
    "benefits_household_state",
    "benefits_review_dismissals",
    "ledger_record_updates",
    "entry_reminders",
    "income_sources",
    "sunday_reminder_check",
    "household_person_archive",
    "profile_member_names",
    "expense_tags",
    "expected_entry_matching",
    "sunday_rolling_lookback",
    "mileage_vehicle_labels",
    "weekly_mileage_totals",
    "income_source_backfill",
    "expense_source_backfill",
    "canonical_saved_sources",
    "private_household_ownership",
    "record_request_receipts",
    "account_deletion_requests",
)
