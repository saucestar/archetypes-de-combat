"""Déploie Amano sur Cloudflare par l'API, avec la présence « en ligne » (Durable Object + cron chaque minute).

Garde les variables et secrets déjà configurés dans le tableau de bord (DISCORD_PUBLIC_KEY, DISCORD_APP_ID,
DISCORD_TOKEN, mémoire KV…). Jeton d'API Cloudflare avec le modèle « Modifier les Cloudflare Workers » :
    CF_API_TOKEN=... python3 worker/deploy_api.py
Facultatif : AMANO_OWNER=<ton ID Discord> pour autoriser la modération (ban, expulsion, timeout) à ce compte seulement.
"""
import json, os, sys, urllib.request, urllib.error, uuid
from pathlib import Path

API = "https://api.cloudflare.com/client/v4"
NAME = os.environ.get("CF_WORKER_NAME", "amano")
CODE = (Path(__file__).parent / "amano-worker.js").read_bytes()


def call(method, path, body=None, ctype="application/json"):
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    req = urllib.request.Request(API + path, data=data, method=method, headers={
        "Authorization": "Bearer " + os.environ.get("CF_API_TOKEN", "placeholder"), "Content-Type": ctype})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        return json.loads(e.read() or b"{}") | {"_status": e.code}


def upload(account, with_migration):
    meta = {
        "main_module": "amano-worker.js",
        "compatibility_date": "2026-11-01",
        "bindings": [{"type": "durable_object_namespace", "name": "GATEWAY", "class_name": "AmanoGateway"}],
        "keep_bindings": ["plain_text", "secret_text", "kv_namespace"],
    }
    if os.environ.get("AMANO_OWNER"):       # ID Discord de la personne qui peut demander ban / expulsion / timeout
        meta["bindings"].append({"type": "plain_text", "name": "AMANO_OWNER", "text": os.environ["AMANO_OWNER"]})
    if with_migration:
        meta["migrations"] = {"new_tag": "v1", "new_sqlite_classes": ["AmanoGateway"]}
    b = "----amano" + uuid.uuid4().hex
    parts = [
        f'--{b}\r\nContent-Disposition: form-data; name="metadata"; filename="metadata.json"\r\nContent-Type: application/json\r\n\r\n'.encode() + json.dumps(meta).encode(),
        f'--{b}\r\nContent-Disposition: form-data; name="amano-worker.js"; filename="amano-worker.js"\r\nContent-Type: application/javascript+module\r\n\r\n'.encode() + CODE,
    ]
    body = b"\r\n".join(parts) + f"\r\n--{b}--\r\n".encode()
    return call("PUT", f"/accounts/{account}/workers/scripts/{NAME}", body, f"multipart/form-data; boundary={b}")


def main():
    acc = call("GET", "/accounts")
    if not acc.get("success") or not acc.get("result"):
        sys.exit(f"Jeton Cloudflare refusé ou sans compte : {acc.get('errors')}")
    account = acc["result"][0]["id"]
    print("Compte :", acc["result"][0]["name"])
    r = upload(account, True)
    if not r.get("success") and "migration" in json.dumps(r.get("errors", [])).lower():
        r = upload(account, False)            # migration déjà appliquée lors d'un déploiement précédent
    if not r.get("success"):
        sys.exit(f"Déploiement refusé : {r.get('errors')}")
    print("✅ Code déployé (Durable Object AmanoGateway)")
    s = call("PUT", f"/accounts/{account}/workers/scripts/{NAME}/schedules", [{"cron": "* * * * *"}])
    print("✅ Cron chaque minute" if s.get("success") else f"❌ Cron : {s.get('errors')}")
    sub = call("GET", f"/accounts/{account}/workers/subdomain")
    if sub.get("success"):
        print(f"Adresse : https://{NAME}.{sub['result']['subdomain']}.workers.dev  (état de la présence : /gateway)")


if __name__ == "__main__":
    main()
