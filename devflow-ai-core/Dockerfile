FROM python:3.13.13-slim-bookworm@sha256:355bfa66770995d7e9a0da4b3473b44d0cb451f6b56f5615ad9c39e3c4eca03f AS build
WORKDIR /app
RUN python -m venv /opt/venv
COPY requirements.txt ./
RUN /opt/venv/bin/python -m pip install --no-cache-dir -r requirements.txt

FROM python:3.13.13-slim-bookworm@sha256:355bfa66770995d7e9a0da4b3473b44d0cb451f6b56f5615ad9c39e3c4eca03f AS runtime
WORKDIR /app
ENV PATH="/opt/venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    DEVFLOW_AI_CONFIG_DIR=/app/app/config DEVFLOW_AI_ARTIFACT_ROOT=/tmp/devflow-artifacts
COPY --from=build /opt/venv /opt/venv
COPY app ./app
RUN useradd --uid 10001 --create-home appuser
USER 10001:10001
EXPOSE 8000

FROM runtime AS ai-worker
CMD ["python", "-m", "app.workers.triage_worker"]

FROM runtime AS sdlc-worker
CMD ["python", "-m", "app.workers.workflow_worker"]

FROM runtime AS ingestion
CMD ["python", "-m", "app.workers.ingestion_worker"]

FROM runtime AS api
CMD ["python", "-m", "uvicorn", "app.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
