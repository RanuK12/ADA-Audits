#!/usr/bin/env python3
"""Gestión de suscripción recurrente para clientes dentales.

Almacena cada suscripción en un archivo JSON plano (una línea por suscripción)
dentro de data/subscriptions/. Permite crear, listar y cancelar suscripciones.

Uso:
    python3 dental_subscription.py create <cliente> <email> <monto_usd> <frecuencia_meses>
    python3 dental_subscription.py list
    python3 dental_subscription.py cancel <cliente>
"""
import json
import os
import sys
from datetime import datetime, timedelta, timezone

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data", "subscriptions")
SUBSCRIPTIONS_FILE = os.path.join(DATA_DIR, "subscriptions.jsonl")


def _ensure_dir():
    os.makedirs(DATA_DIR, exist_ok=True)


def _load_all():
    if not os.path.exists(SUBSCRIPTIONS_FILE):
        return []
    with open(SUBSCRIPTIONS_FILE) as f:
        return [json.loads(line) for line in f if line.strip()]


def _save_all(subs):
    _ensure_dir()
    with open(SUBSCRIPTIONS_FILE, "w") as f:
        for s in subs:
            f.write(json.dumps(s, ensure_ascii=False) + "\n")


def create_subscription(client_name, email, amount_usd, frequency_months):
    """Crea una suscripción recurrente. Devuelve el dict creado."""
    subs = _load_all()
    for s in subs:
        if s["client_name"].lower() == client_name.lower() and s["status"] == "active":
            raise ValueError(f"Ya existe una suscripción activa para '{client_name}'")

    now = datetime.now(timezone.utc)
    next_due = now + timedelta(days=30 * frequency_months)

    sub = {
        "client_name": client_name,
        "email": email,
        "amount_usd": float(amount_usd),
        "frequency_months": int(frequency_months),
        "status": "active",
        "created_at": now.isoformat(),
        "next_due": next_due.isoformat(),
    }
    subs.append(sub)
    _save_all(subs)
    return sub


def list_subscriptions():
    return _load_all()


def cancel_subscription(client_name):
    subs = _load_all()
    found = False
    for s in subs:
        if s["client_name"].lower() == client_name.lower() and s["status"] == "active":
            s["status"] = "cancelled"
            s["cancelled_at"] = datetime.now(timezone.utc).isoformat()
            found = True
    if not found:
        raise ValueError(f"No se encontró suscripción activa para '{client_name}'")
    _save_all(subs)
    return found


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)

    cmd = sys.argv[1]

    if cmd == "create":
        if len(sys.argv) != 6:
            print("Uso: dental_subscription.py create <cliente> <email> <monto_usd> <frecuencia_meses>")
            sys.exit(1)
        _, _, client_name, email, amount_usd, frequency_months = sys.argv
        try:
            sub = create_subscription(client_name, email, amount_usd, frequency_months)
            print(json.dumps(sub, indent=2, ensure_ascii=False))
        except ValueError as e:
            print(f"Error: {e}", file=sys.stderr)
            sys.exit(1)

    elif cmd == "list":
        subs = list_subscriptions()
        if not subs:
            print("No hay suscripciones.")
            return
        for s in subs:
            print(f"{s['client_name']} | {s['email']} | ${s['amount_usd']}/"
                  f"{s['frequency_months']}meses | {s['status']} | próxima: {s['next_due'][:10]}")

    elif cmd == "cancel":
        if len(sys.argv) != 3:
            print("Uso: dental_subscription.py cancel <cliente>")
            sys.exit(1)
        _, _, client_name = sys.argv
        try:
            cancel_subscription(client_name)
            print(f"Suscripción de '{client_name}' cancelada.")
        except ValueError as e:
            print(f"Error: {e}", file=sys.stderr)
            sys.exit(1)

    else:
        print(f"Comando desconocido: {cmd}")
        print(__doc__)
        sys.exit(1)


if __name__ == "__main__":
    main()
