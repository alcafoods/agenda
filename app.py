import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
from datetime import date, timedelta
from functools import wraps
from pathlib import Path

from flask import Flask, abort, g, jsonify, render_template, request, session
from werkzeug.security import check_password_hash, generate_password_hash


ROOT = Path(__file__).resolve().parent
DEFAULT_CATEGORIES = (
    ("Trabalho", "#6487f5"),
    ("Pessoal", "#e7a24b"),
    ("Estudo", "#a57be7"),
    ("Urgente", "#e87575"),
)
STATUSES = {"pending", "completed", "done"}
ACCENT_COLORS = {"blue", "green", "violet", "amber", "rose"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    preferences TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, name)
);
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reference_date TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    time TEXT,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS notes_user_date ON notes(user_id, reference_date);
CREATE INDEX IF NOT EXISTS notes_user_status_date ON notes(user_id, status, reference_date);
"""

DEFAULT_PREFERENCES = {
    "diary_title": "Meu diário",
    "theme": "light",
    "accent": "blue",
    "week_start": 0,
    "date_format": "dd/mm/yyyy",
    "time_format": "24h",
}


def create_app(test_config=None):
    app = Flask(__name__)
    database_path = os.environ.get("DATABASE_PATH", str(ROOT / "instance" / "agenda.sqlite3"))
    app.config.update(
        SECRET_KEY=os.environ.get("SECRET_KEY") or secrets.token_hex(32),
        DATABASE=database_path,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "").lower() == "true",
        PERMANENT_SESSION_LIFETIME=timedelta(days=30),
        JSON_SORT_KEYS=False,
    )
    if test_config:
        app.config.update(test_config)

    database_lock = threading.Lock()

    @app.before_request
    def initialize_database():
        if app.extensions.get("diary_database_initialized"):
            return
        with database_lock:
            if app.extensions.get("diary_database_initialized"):
                return
            Path(app.config["DATABASE"]).parent.mkdir(parents=True, exist_ok=True)
            db = sqlite3.connect(app.config["DATABASE"], timeout=5)
            try:
                db.executescript(SCHEMA)
            finally:
                db.close()
            app.extensions["diary_database_initialized"] = True

    @app.teardown_appcontext
    def close_db(_error=None):
        db = g.pop("db", None)
        if db is not None:
            db.close()

    @app.get("/")
    def index():
        return render_template("index.html")

    @app.get("/api/csrf")
    def csrf_token():
        if "csrf_token" not in session:
            session["csrf_token"] = secrets.token_urlsafe(32)
        return jsonify({"csrf_token": session["csrf_token"]})

    @app.post("/api/auth/register")
    def register():
        require_csrf()
        data = json_body()
        name = required_text(data, "name", 1, 60)
        email = required_text(data, "email", 3, 254).lower()
        password = required_text(data, "password", 8, 128)
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            return error("Informe um e-mail válido.", 400)
        try:
            cursor = get_db().execute(
                "INSERT INTO users (name, email, password_hash, preferences) VALUES (?, ?, ?, ?)",
                (name, email, generate_password_hash(password), json.dumps(DEFAULT_PREFERENCES)),
            )
            user_id = cursor.lastrowid
            get_db().executemany(
                "INSERT INTO categories (user_id, name, color) VALUES (?, ?, ?)",
                [(user_id, category, color) for category, color in DEFAULT_CATEGORIES],
            )
            get_db().commit()
        except sqlite3.IntegrityError:
            get_db().rollback()
            return error("Este e-mail já está cadastrado.", 409)
        start_session(user_id, True)
        return jsonify({"user": public_user(user_id)}), 201

    @app.post("/api/auth/login")
    def login():
        require_csrf()
        data = json_body()
        email = required_text(data, "email", 3, 254).lower()
        password = required_text(data, "password", 1, 128)
        user = get_db().execute(
            "SELECT id, password_hash FROM users WHERE email = ?", (email,)
        ).fetchone()
        if user is None or not check_password_hash(user["password_hash"], password):
            return error("E-mail ou senha incorretos.", 401)
        start_session(user["id"], bool(data.get("remember")))
        return jsonify({"user": public_user(user["id"])})

    @app.post("/api/auth/logout")
    def logout():
        require_csrf()
        current_user_id()
        session.clear()
        session["csrf_token"] = secrets.token_urlsafe(32)
        return jsonify({"ok": True, "csrf_token": session["csrf_token"]})

    @app.get("/api/me")
    def me():
        user_id = current_user_id()
        if user_id is None:
            return jsonify({"authenticated": False})
        return jsonify({"authenticated": True, "user": public_user(user_id),
                        "csrf_token": session["csrf_token"]})

    @app.get("/api/notes")
    def list_notes():
        user_id = require_user()
        clauses = ["n.user_id = ?"]
        params = [user_id]
        start = request.args.get("from")
        end = request.args.get("to")
        if start:
            if not valid_date(start):
                return error("Data inicial inválida.")
            clauses.append("n.reference_date >= ?")
            params.append(start)
        if end:
            if not valid_date(end):
                return error("Data final inválida.")
            clauses.append("n.reference_date <= ?")
            params.append(end)
        query = request.args.get("q", "").strip()
        if len(query) > 200:
            return error("A busca deve ter até 200 caracteres.")
        if query:
            clauses.append("(n.title LIKE ? ESCAPE '\\' OR n.content LIKE ? ESCAPE '\\')")
            escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            params.extend((f"%{escaped}%", f"%{escaped}%"))
        category_id = request.args.get("category_id")
        if category_id:
            if not category_id.isdigit():
                return error("Categoria inválida.")
            clauses.append("n.category_id = ?")
            params.append(int(category_id))
        status = request.args.get("status")
        if status:
            if status not in STATUSES:
                return error("Status inválido.")
            clauses.append("n.status = ?")
            params.append(status)
        rows = get_db().execute(
            "SELECT n.*, c.name AS category_name, c.color AS category_color "
            "FROM notes n LEFT JOIN categories c ON c.id = n.category_id "
            "WHERE " + " AND ".join(clauses) +
            " ORDER BY n.reference_date, n.time IS NULL, n.time, n.id",
            params,
        ).fetchall()
        return jsonify({"notes": [note_dict(row) for row in rows]})

    @app.post("/api/notes")
    def create_note():
        require_csrf()
        user_id = require_user()
        data, validation_error = validate_note(json_body(), user_id)
        if validation_error:
            return validation_error
        cursor = get_db().execute(
            "INSERT INTO notes (user_id, reference_date, title, content, time, category_id, status) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (user_id, data["reference_date"], data["title"], data["content"],
             data["time"], data["category_id"], data["status"]),
        )
        get_db().commit()
        row = get_db().execute(
            "SELECT n.*, c.name AS category_name, c.color AS category_color "
            "FROM notes n LEFT JOIN categories c ON c.id = n.category_id "
            "WHERE n.id = ? AND n.user_id = ?", (cursor.lastrowid, user_id)
        ).fetchone()
        return jsonify({"note": note_dict(row)}), 201

    @app.put("/api/notes/<int:note_id>")
    def update_note(note_id):
        require_csrf()
        user_id = require_user()
        existing = get_db().execute(
            "SELECT id FROM notes WHERE id = ? AND user_id = ?", (note_id, user_id)
        ).fetchone()
        if existing is None:
            return error("Registro não encontrado.", 404)
        data, validation_error = validate_note(json_body(), user_id)
        if validation_error:
            return validation_error
        get_db().execute(
            "UPDATE notes SET reference_date = ?, title = ?, content = ?, time = ?, "
            "category_id = ?, status = ?, updated_at = CURRENT_TIMESTAMP "
            "WHERE id = ? AND user_id = ?",
            (data["reference_date"], data["title"], data["content"], data["time"],
             data["category_id"], data["status"], note_id, user_id),
        )
        get_db().commit()
        row = get_db().execute(
            "SELECT n.*, c.name AS category_name, c.color AS category_color "
            "FROM notes n LEFT JOIN categories c ON c.id = n.category_id "
            "WHERE n.id = ? AND n.user_id = ?", (note_id, user_id)
        ).fetchone()
        return jsonify({"note": note_dict(row)})

    @app.delete("/api/notes/<int:note_id>")
    def delete_note(note_id):
        require_csrf()
        user_id = require_user()
        cursor = get_db().execute(
            "DELETE FROM notes WHERE id = ? AND user_id = ?", (note_id, user_id)
        )
        get_db().commit()
        if cursor.rowcount == 0:
            return error("Registro não encontrado.", 404)
        return jsonify({"ok": True})

    @app.get("/api/categories")
    def list_categories():
        user_id = require_user()
        rows = get_db().execute(
            "SELECT id, name, color FROM categories WHERE user_id = ? ORDER BY id", (user_id,)
        ).fetchall()
        return jsonify({"categories": [dict(row) for row in rows]})

    @app.post("/api/categories")
    def create_category():
        require_csrf()
        user_id = require_user()
        data = json_body()
        name = required_text(data, "name", 1, 30)
        color = data.get("color", "")
        if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            return error("Escolha uma cor hexadecimal válida.")
        try:
            cursor = get_db().execute(
                "INSERT INTO categories (user_id, name, color) VALUES (?, ?, ?)",
                (user_id, name, color.lower()),
            )
            get_db().commit()
        except sqlite3.IntegrityError:
            get_db().rollback()
            return error("Já existe uma etiqueta com esse nome.", 409)
        return jsonify({"category": {"id": cursor.lastrowid, "name": name, "color": color.lower()}}), 201

    @app.put("/api/categories/<int:category_id>")
    def update_category(category_id):
        require_csrf()
        user_id = require_user()
        data = json_body()
        name = required_text(data, "name", 1, 30)
        color = data.get("color", "")
        if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            return error("Escolha uma cor hexadecimal válida.")
        try:
            cursor = get_db().execute(
                "UPDATE categories SET name = ?, color = ? WHERE id = ? AND user_id = ?",
                (name, color.lower(), category_id, user_id),
            )
            get_db().commit()
        except sqlite3.IntegrityError:
            get_db().rollback()
            return error("Já existe uma etiqueta com esse nome.", 409)
        if cursor.rowcount == 0:
            return error("Etiqueta não encontrada.", 404)
        return jsonify({"category": {"id": category_id, "name": name, "color": color.lower()}})

    @app.delete("/api/categories/<int:category_id>")
    def delete_category(category_id):
        require_csrf()
        user_id = require_user()
        cursor = get_db().execute(
            "DELETE FROM categories WHERE id = ? AND user_id = ?", (category_id, user_id)
        )
        get_db().commit()
        if cursor.rowcount == 0:
            return error("Etiqueta não encontrada.", 404)
        return jsonify({"ok": True})

    @app.put("/api/preferences")
    def update_preferences():
        require_csrf()
        user_id = require_user()
        data = json_body()
        name = required_text(data, "name", 1, 60)
        diary_title = required_text(data, "diary_title", 1, 60)
        theme = data.get("theme")
        accent = data.get("accent")
        week_start = data.get("week_start")
        date_format = data.get("date_format")
        time_format = data.get("time_format")
        if not isinstance(theme, str) or theme not in {"light", "dark", "auto"}:
            return error("Tema inválido.")
        if not isinstance(accent, str) or accent not in ACCENT_COLORS:
            return error("Cor de destaque inválida.")
        if not isinstance(week_start, int) or isinstance(week_start, bool) or week_start not in (0, 1):
            return error("Início da semana inválido.")
        if not isinstance(date_format, str) or date_format not in {"dd/mm/yyyy", "mm/dd/yyyy", "yyyy-mm-dd"}:
            return error("Formato de data inválido.")
        if not isinstance(time_format, str) or time_format not in {"24h", "12h"}:
            return error("Formato de hora inválido.")
        preferences = {
            "diary_title": diary_title,
            "theme": theme,
            "accent": accent,
            "week_start": week_start,
            "date_format": date_format,
            "time_format": time_format,
        }
        get_db().execute(
            "UPDATE users SET name = ?, preferences = ? WHERE id = ?",
            (name, json.dumps(preferences), user_id),
        )
        get_db().commit()
        return jsonify({"user": public_user(user_id)})

    @app.errorhandler(404)
    def not_found(_error):
        if request.path.startswith("/api/"):
            return error("Recurso não encontrado.", 404)
        return "Página não encontrada.", 404

    @app.errorhandler(400)
    @app.errorhandler(401)
    @app.errorhandler(403)
    def api_error(exc):
        messages = {400: "Solicitação inválida.", 401: "Sessão não autenticada.",
                    403: "Token de segurança inválido ou expirado."}
        if request.path.startswith("/api/"):
            return error(messages.get(exc.code, "Solicitação inválida."), exc.code)
        return messages.get(exc.code, "Solicitação inválida."), exc.code

    @app.errorhandler(ValueError)
    def invalid_value(exc):
        return error(str(exc))

    return app


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(current_app_database())
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
        g.db.execute("PRAGMA busy_timeout = 5000")
    return g.db


def current_app_database():
    from flask import current_app
    return current_app.config["DATABASE"]


def json_body():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def required_text(data, key, minimum, maximum):
    value = data.get(key)
    if not isinstance(value, str):
        raise ValueError(f"O campo {key} é obrigatório.")
    value = value.strip()
    if not minimum <= len(value) <= maximum:
        raise ValueError(f"O campo {key} deve ter entre {minimum} e {maximum} caracteres.")
    return value


def error(message, status=400):
    return jsonify({"error": message}), status


def require_csrf():
    expected = session.get("csrf_token", "")
    supplied = request.headers.get("X-CSRF-Token", "")
    if not expected or not supplied or not hmac.compare_digest(expected, supplied):
        abort(403)


def current_user_id():
    user_id = session.get("user_id")
    return user_id if isinstance(user_id, int) else None


def require_user():
    user_id = current_user_id()
    if user_id is None:
        abort(401)
    return user_id


def start_session(user_id, remember):
    session.clear()
    session["user_id"] = user_id
    session["csrf_token"] = secrets.token_urlsafe(32)
    session.permanent = remember


def public_user(user_id):
    row = get_db().execute(
        "SELECT id, name, email, preferences FROM users WHERE id = ?", (user_id,)
    ).fetchone()
    preferences = DEFAULT_PREFERENCES.copy()
    preferences.update(json.loads(row["preferences"] or "{}"))
    return {"id": row["id"], "name": row["name"], "email": row["email"],
            "preferences": preferences}


def valid_date(value):
    try:
        date.fromisoformat(value)
        return True
    except (TypeError, ValueError):
        return False


def validate_note(data, user_id):
    try:
        reference_date = required_text(data, "reference_date", 10, 10)
        if not valid_date(reference_date):
            return None, error("A data do registro é inválida.")
        title = required_text(data, "title", 1, 140)
        content = data.get("content", "")
        if not isinstance(content, str) or len(content) > 12000:
            return None, error("A descrição deve ter até 12.000 caracteres.")
        time_value = data.get("time") or None
        if time_value is not None:
            if not isinstance(time_value, str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", time_value):
                return None, error("Informe um horário válido.")
        status = data.get("status", "pending")
        if not isinstance(status, str) or status not in STATUSES:
            return None, error("Status inválido.")
        category_id = data.get("category_id")
        if category_id in ("", None):
            category_id = None
        elif not isinstance(category_id, int) or isinstance(category_id, bool):
            return None, error("Etiqueta inválida.")
        elif get_db().execute(
            "SELECT id FROM categories WHERE id = ? AND user_id = ?", (category_id, user_id)
        ).fetchone() is None:
            return None, error("Etiqueta inválida.")
        return {
            "reference_date": reference_date, "title": title, "content": content,
            "time": time_value, "category_id": category_id, "status": status,
        }, None
    except ValueError as exc:
        return None, error(str(exc))


def note_dict(row):
    return {
        "id": row["id"],
        "reference_date": row["reference_date"],
        "title": row["title"],
        "content": row["content"],
        "time": row["time"],
        "category_id": row["category_id"],
        "category_name": row["category_name"],
        "category_color": row["category_color"],
        "status": row["status"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


app = create_app()


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "5000")), debug=False)
