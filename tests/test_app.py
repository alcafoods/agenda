import tempfile
import unittest
from pathlib import Path

from app import create_app


class DiaryApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.app = create_app({
            "TESTING": True,
            "SECRET_KEY": "test-key-not-for-production",
            "DATABASE": str(Path(self.temp_dir.name) / "test.sqlite3"),
        })
        self.client = self.app.test_client()
        self.csrf = self.client.get("/api/csrf").json["csrf_token"]

    def tearDown(self):
        self.temp_dir.cleanup()

    def headers(self, token=None):
        return {"X-CSRF-Token": token or self.csrf}

    def test_homepage_serves_login_and_initializes_the_database(self):
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn(b"Que bom ter voc", response.data)
        self.assertTrue(Path(self.app.config["DATABASE"]).exists())

    def register(self, client=None, name="Ana", email="ana@example.com"):
        client = client or self.client
        token = client.get("/api/csrf").json["csrf_token"]
        response = client.post(
            "/api/auth/register",
            json={"name": name, "email": email, "password": "senha-segura-123"},
            headers={"X-CSRF-Token": token},
        )
        if response.status_code == 201:
            session = client.get("/api/me").json
            if client is self.client:
                self.csrf = session["csrf_token"]
        return response

    def test_api_requires_authentication_and_csrf(self):
        self.assertEqual(self.client.get("/api/notes").status_code, 401)
        self.assertFalse(self.client.get("/api/me").json["authenticated"])
        response = self.client.post("/api/auth/register", json={
            "name": "Ana", "email": "ana@example.com", "password": "senha-segura-123"
        })
        self.assertEqual(response.status_code, 403)

    def test_invalid_preferences_are_rejected_without_internal_errors(self):
        self.assertEqual(self.register().status_code, 201)
        response = self.client.put("/api/preferences", json={
            "name": "Ana", "diary_title": "Meu diário", "theme": [],
            "accent": "blue", "week_start": 0, "date_format": "dd/mm/yyyy", "time_format": "24h"
        }, headers=self.headers())
        self.assertEqual(response.status_code, 400)
        self.assertIn("error", response.json)

    def test_logout_rotates_csrf_token_and_allows_a_fresh_login(self):
        self.assertEqual(self.register().status_code, 201)
        logout = self.client.post("/api/auth/logout", json={}, headers=self.headers())
        self.assertEqual(logout.status_code, 200)
        self.assertNotEqual(logout.json["csrf_token"], self.csrf)
        self.csrf = logout.json["csrf_token"]
        login = self.client.post("/api/auth/login", json={
            "email": "ana@example.com", "password": "senha-segura-123"
        }, headers=self.headers())
        self.assertEqual(login.status_code, 200)
        self.assertTrue(self.client.get("/api/me").json["authenticated"])

    def test_user_can_create_search_update_and_delete_a_note(self):
        self.assertEqual(self.register().status_code, 201)
        category = self.client.get("/api/categories").json["categories"][0]
        payload = {
            "reference_date": "2026-12-14",
            "title": "Leitura importante",
            "content": "Terminei o primeiro capítulo.",
            "time": "18:30",
            "category_id": category["id"],
            "status": "done",
        }
        created = self.client.post("/api/notes", json=payload, headers=self.headers())
        self.assertEqual(created.status_code, 201)
        note_id = created.json["note"]["id"]
        self.assertEqual(created.json["note"]["category_name"], category["name"])
        self.assertEqual(self.client.get("/api/notes?q=capítulo").json["notes"][0]["id"], note_id)

        payload["title"] = "Capítulo revisado"
        updated = self.client.put(f"/api/notes/{note_id}", json=payload, headers=self.headers())
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json["note"]["title"], "Capítulo revisado")

        deleted = self.client.delete(f"/api/notes/{note_id}", headers=self.headers())
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(self.client.get("/api/notes").json["notes"], [])

    def test_notes_are_private_to_the_authenticated_user(self):
        self.assertEqual(self.register().status_code, 201)
        created = self.client.post("/api/notes", json={
            "reference_date": "2026-12-15", "title": "Privado", "content": "Somente da Ana."
        }, headers=self.headers())
        note_id = created.json["note"]["id"]

        other_client = self.app.test_client()
        self.assertEqual(self.register(other_client, "Bia", "bia@example.com").status_code, 201)
        self.assertEqual(other_client.get("/api/notes").json["notes"], [])
        self.assertEqual(other_client.put(f"/api/notes/{note_id}", json={
            "reference_date": "2026-12-15", "title": "Acesso indevido"
        }, headers=self.headers(
            other_client.get("/api/csrf").json["csrf_token"]
        )).status_code, 404)

    def test_preferences_and_custom_categories_persist(self):
        self.assertEqual(self.register().status_code, 201)
        preferences = {
            "name": "Ana Maria", "diary_title": "Meu cantinho", "theme": "dark",
            "accent": "violet", "week_start": 1, "date_format": "yyyy-mm-dd", "time_format": "12h"
        }
        response = self.client.put("/api/preferences", json=preferences, headers=self.headers())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["user"]["preferences"]["theme"], "dark")
        self.assertEqual(response.json["user"]["name"], "Ana Maria")

        category = self.client.post("/api/categories", json={
            "name": "Família", "color": "#12ab34"
        }, headers=self.headers())
        self.assertEqual(category.status_code, 201)
        self.assertIn("Família", [item["name"] for item in self.client.get("/api/categories").json["categories"]])


if __name__ == "__main__":
    unittest.main()
