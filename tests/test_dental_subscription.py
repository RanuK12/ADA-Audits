"""Tests para dental_subscription.py — suscripciones recurrentes dentales."""
import json
import os
import tempfile

import pytest

import scripts.dental_subscription as ds


def _write_subs(path, subs):
    with open(path, "w") as f:
        for s in subs:
            f.write(json.dumps(s, ensure_ascii=False) + "\n")


def test_create_subscription_writes_jsonl():
    with tempfile.TemporaryDirectory() as tmp:
        ds.SUBSCRIPTIONS_FILE = os.path.join(tmp, "subs.jsonl")
        sub = ds.create_subscription("Clínica Dental", "info@clinic.com", 150, 3)
        assert sub["client_name"] == "Clínica Dental"
        assert sub["email"] == "info@clinic.com"
        assert sub["amount_usd"] == 150.0
        assert sub["frequency_months"] == 3
        assert sub["status"] == "active"
        assert "next_due" in sub
        assert "created_at" in sub

        with open(ds.SUBSCRIPTIONS_FILE) as f:
            line = f.readline()
        saved = json.loads(line)
        assert saved["client_name"] == "Clínica Dental"


def test_create_duplicate_active_raises():
    with tempfile.TemporaryDirectory() as tmp:
        ds.SUBSCRIPTIONS_FILE = os.path.join(tmp, "subs.jsonl")
        ds.create_subscription("Clínica Dental", "info@clinic.com", 150, 3)
        with pytest.raises(ValueError, match="Ya existe una suscripción activa"):
            ds.create_subscription("Clínica Dental", "otro@clinic.com", 200, 1)


def test_list_subscriptions():
    with tempfile.TemporaryDirectory() as tmp:
        ds.SUBSCRIPTIONS_FILE = os.path.join(tmp, "subs.jsonl")
        subs = [
            {"client_name": "Clínica A", "email": "a@a.com", "amount_usd": 100,
             "frequency_months": 1, "status": "active", "created_at": "2026-01-01",
             "next_due": "2026-02-01"},
            {"client_name": "Clínica B", "email": "b@b.com", "amount_usd": 200,
             "frequency_months": 2, "status": "cancelled", "created_at": "2026-01-01",
             "next_due": "2026-03-01"},
        ]
        _write_subs(ds.SUBSCRIPTIONS_FILE, subs)
        result = ds.list_subscriptions()
        assert len(result) == 2
        assert result[0]["client_name"] == "Clínica A"
        assert result[1]["status"] == "cancelled"


def test_cancel_subscription():
    with tempfile.TemporaryDirectory() as tmp:
        ds.SUBSCRIPTIONS_FILE = os.path.join(tmp, "subs.jsonl")
        subs = [
            {"client_name": "Clínica A", "email": "a@a.com", "amount_usd": 100,
             "frequency_months": 1, "status": "active", "created_at": "2026-01-01",
             "next_due": "2026-02-01"},
        ]
        _write_subs(ds.SUBSCRIPTIONS_FILE, subs)
        ds.cancel_subscription("Clínica A")
        result = ds.list_subscriptions()
        assert result[0]["status"] == "cancelled"
        assert "cancelled_at" in result[0]


def test_cancel_nonexistent_raises():
    with tempfile.TemporaryDirectory() as tmp:
        ds.SUBSCRIPTIONS_FILE = os.path.join(tmp, "subs.jsonl")
        with pytest.raises(ValueError, match="No se encontró suscripción activa"):
            ds.cancel_subscription("No Existe")
