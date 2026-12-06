"""Swagger documents the real HTTP routes and preserves the service boundary."""

from pathlib import Path

from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.config.settings import Settings
from app.main import create_app

TOKEN = "synthetic-swagger-service-token"


def test_swagger_covers_routes_models_and_authentication(tmp_path: Path) -> None:
    app = create_app(Settings(internal_service_token=TOKEN, artifact_root=tmp_path))
    with TestClient(app) as client:
        ui = client.get("/docs")
        assert ui.status_code == 200 and "SwaggerUIBundle" in ui.text
        document = client.get("/openapi.json").json()
        assert TOKEN not in str(document)
        assert document["components"]["securitySchemes"]["internalBearer"]["scheme"] == "bearer"
        for route in app.routes:
            if not isinstance(route, APIRoute) or not route.include_in_schema:
                continue
            for method in route.methods:
                operation = document["paths"][route.path][method.lower()]
                assert operation["summary"] and operation["tags"]
                if "/health/" in route.path:
                    assert "security" not in operation
                else:
                    assert operation["security"] == [{"internalBearer": []}]
                    assert "401" in operation["responses"]
                success = "202" if "202" in operation["responses"] else "200"
                response = operation["responses"][success]["content"]["application/json"]["schema"]
                assert "$ref" in response or "anyOf" in response or response.get("type") == "object"
        headers = {"Authorization": f"Bearer {TOKEN}"}
        assert client.get("/health/ready").status_code == 200
        denied = client.get("/internal/v1/capabilities")
        assert denied.status_code == 401 and denied.headers["www-authenticate"] == "Bearer"
        assert client.get("/internal/v1/capabilities", headers=headers).status_code == 200
        path = document["paths"]["/internal/v1/ai/runs"]["post"]
        body = path["requestBody"]["content"]["application/json"]["examples"]["synthetic"]["value"]
        result = client.post("/internal/v1/ai/runs", headers=headers, json=body)
        assert result.status_code == 200 and result.json()["status"] == "REVIEW_REQUIRED"
        invalid = client.post("/internal/v1/ai/runs", headers=headers, json={})
        assert invalid.status_code == 422 and invalid.json() == {
            "detail": "Invalid request contract"
        }
        error_schema = document["paths"]["/internal/v1/ai/runs"]["post"]["responses"]["422"]
        assert error_schema["content"]["application/json"]["schema"]["$ref"].endswith("/ApiError")
