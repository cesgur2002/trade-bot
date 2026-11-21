"""Minimal webui server: static files + config read/write + strategies for freqtrade."""
import json
import os
import subprocess
import urllib.request
import urllib.error
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(BASE, ".."))

# Load .env (KEY=VALUE lines) if present
def _load_env(path):
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())

_load_env(os.path.join(ROOT, ".env"))
_load_env(os.path.join(BASE, ".env"))

WEBUI_TOKEN = os.environ.get("WEBUI_TOKEN", "")
FT_API = os.environ.get("FT_API", "http://127.0.0.1:8080")
FT_USER = os.environ.get("FT_USER", "freqtrader")
FT_PASS = os.environ.get("FT_PASS", "ChangeMePlease123!")
CONFIG_PATH = os.path.join(BASE, "..", "user_data", "config.json")
STRATEGIES_PATH = os.path.join(BASE, "..", "user_data", "strategies")
STRATEGIES_PATH = os.path.abspath(STRATEGIES_PATH)
TEMPLATES_PATH = os.path.join(BASE, "..", "freqtrade", "templates")
TEMPLATES_PATH = os.path.abspath(TEMPLATES_PATH)

# Only these keys may be edited through the UI.
EDITABLE = {
    "max_open_trades",
    "stake_currency",
    "stake_amount",
    "tradable_balance_ratio",
    "fiat_display_currency",
    "timeframe",
    "dry_run",
    "dry_run_wallet",
    "cancel_open_orders_on_exit",
    "process_only_new_candles",
    "initial_state",
    "bot_name",
    "strategy",
}
EDITABLE_EXCHANGE = {"pair_whitelist", "pair_blacklist", "name"}
EDITABLE_TELEGRAM = {"enabled", "token", "chat_id"}
EDITABLE_API = {"enabled", "listen_ip_address", "listen_port", "username", "password"}


def read_config():
    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def write_config(cfg):
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=4, ensure_ascii=False)
        f.write("\n")


def list_strategies():
    if not os.path.exists(STRATEGIES_PATH):
        return []
    files = []
    for f in os.listdir(STRATEGIES_PATH):
        if f.endswith(".py") and not f.startswith("_"):
            files.append(f)
    return sorted(files)


def list_templates():
    if not os.path.exists(TEMPLATES_PATH):
        return []
    files = []
    for f in os.listdir(TEMPLATES_PATH):
        if f.endswith(".py") and not f.startswith("_"):
            files.append(f)
    return sorted(files)


def read_template(name):
    path = os.path.join(TEMPLATES_PATH, name)
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def copy_template_to_strategy(template_name, strategy_name):
    """Copy a template from freqtrade/templates/ to user_data/strategies/ with a new name."""
    if not os.path.exists(STRATEGIES_PATH):
        os.makedirs(STRATEGIES_PATH, exist_ok=True)
    content = read_template(template_name)
    # Replace class name if possible
    import re
    original_class = template_name.replace(".py", "")
    new_class = strategy_name
    content = re.sub(rf"class {original_class}\(", f"class {new_class}(", content)
    path = os.path.join(STRATEGIES_PATH, strategy_name + ".py")
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)
    return {"ok": True, "name": strategy_name}


def read_strategy(name):
    path = os.path.join(STRATEGIES_PATH, name)
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def write_strategy(name, content):
    path = os.path.join(STRATEGIES_PATH, name)
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)


def create_strategy(name, template="full"):
    cmd = [".venv/Scripts/python", "-m", "freqtrade", "new-strategy", "-s", name, "--template", template, "--userdir", "../user_data"]
    result = subprocess.run(cmd, cwd=BASE, capture_output=True, text=True)
    if result.returncode != 0:
        raise Exception(result.stderr)
    return {"ok": True, "name": name}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE, **kwargs)

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def _authed(self):
        if not WEBUI_TOKEN:
            return True
        return self.headers.get("X-Webui-Token") == WEBUI_TOKEN

    def _proxy_ft(self):
        # Proxy /ft/api/v1/... -> FT_API/api/v1/... with basic auth
        target = FT_API + self.path[3:]
        length = int(self.headers.get("Content-Length", 0) or 0)
        body = self.rfile.read(length) if length else None
        req = urllib.request.Request(target, data=body, method=self.command)
        import base64
        req.add_header("Authorization", "Basic " + base64.b64encode(f"{FT_USER}:{FT_PASS}".encode()).decode())
        if self.headers.get("Content-Type"):
            req.add_header("Content-Type", self.headers["Content-Type"])
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read()
                self.send_response(r.status)
                self.send_header("Content-Type", r.headers.get("Content-Type", "application/json"))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            data = e.read()
            self.send_response(e.code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as e:
            self._json({"error": str(e)}, 502)

    def do_GET(self):
        if self.path.startswith("/ft/"):
            if not self._authed():
                self._json({"error": "unauthorized"}, 401)
                return
            self._proxy_ft()
            return
        if self.path.startswith("/api/") and not self._authed():
            self._json({"error": "unauthorized"}, 401)
            return
        if self.path == "/api/config":
            try:
                self._json(read_config())
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        if self.path == "/api/strategies":
            try:
                self._json({"strategies": list_strategies()})
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        if self.path == "/api/templates":
            try:
                self._json({"templates": list_templates()})
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        if self.path.startswith("/api/strategy/"):
            name = self.path.split("/")[-1]
            try:
                self._json({"name": name, "content": read_strategy(name)})
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        # fallback to static file serving
        super().do_GET()

    def do_POST(self):
        if self.path.startswith("/ft/"):
            if not self._authed():
                self._json({"error": "unauthorized"}, 401)
                return
            self._proxy_ft()
            return
        if self.path.startswith("/api/") and not self._authed():
            self._json({"error": "unauthorized"}, 401)
            return
        if self.path == "/api/config":
            try:
                length = int(self.headers.get("Content-Length", 0))
                payload = json.loads(self.rfile.read(length) or b"{}")
                cfg = read_config()

                for k in EDITABLE:
                    if k in payload:
                        cfg[k] = payload[k]

                if "exchange" in payload and isinstance(payload["exchange"], dict):
                    for k in EDITABLE_EXCHANGE:
                        if k in payload["exchange"]:
                            cfg.setdefault("exchange", {})[k] = payload["exchange"][k]

                if "telegram" in payload and isinstance(payload["telegram"], dict):
                    for k in EDITABLE_TELEGRAM:
                        if k in payload["telegram"]:
                            cfg.setdefault("telegram", {})[k] = payload["telegram"][k]

                if "api_server" in payload and isinstance(payload["api_server"], dict):
                    for k in EDITABLE_API:
                        if k in payload["api_server"]:
                            cfg.setdefault("api_server", {})[k] = payload["api_server"][k]

                write_config(cfg)
                self._json({"ok": True})
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        if self.path == "/api/strategy/save":
            try:
                length = int(self.headers.get("Content-Length", 0))
                payload = json.loads(self.rfile.read(length) or b"{}")
                name = payload.get("name")
                content = payload.get("content")
                if not name or content is None:
                    raise Exception("name and content required")
                write_strategy(name, content)
                self._json({"ok": True})
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        if self.path == "/api/strategy/create":
            try:
                length = int(self.headers.get("Content-Length", 0))
                payload = json.loads(self.rfile.read(length) or b"{}")
                name = payload.get("name")
                template = payload.get("template", "full")
                if not name:
                    raise Exception("name required")
                result = create_strategy(name, template)
                self._json(result)
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        if self.path == "/api/template/copy":
            try:
                length = int(self.headers.get("Content-Length", 0))
                payload = json.loads(self.rfile.read(length) or b"{}")
                template = payload.get("template")
                name = payload.get("name")
                if not template or not name:
                    raise Exception("template and name required")
                result = copy_template_to_strategy(template, name)
                self._json(result)
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        if self.path == "/api/ai/optimize":
            try:
                length = int(self.headers.get("Content-Length", 0))
                payload = json.loads(self.rfile.read(length) or b"{}")
                # Placeholder for AI integration
                # To enable: add OPENAI_API_KEY or ANTHROPIC_API_KEY env var
                # and implement the call here with strategy code + backtest results
                self._json({
                    "suggestion": "AI integration requires API key. Edit server.py and add your OPENAI_API_KEY or ANTHROPIC_API_KEY.",
                    "hint": "We'll analyze your strategy code + backtest results and suggest parameter/indicator improvements."
                })
            except Exception as e:
                self._json({"error": str(e)}, 500)
            return
        self._json({"error": "not found"}, 404)

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    port = int(os.environ.get("WEBUI_PORT", "8081"))
    print(f"Serving webui on http://127.0.0.1:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
