FROM ghcr.io/astral-sh/uv:0.11.8 AS uv
FROM python:3.13.13-slim-bookworm AS build
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /data/seed
COPY seed/pyproject.toml seed/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY seed/devflow_data ./devflow_data
RUN uv sync --frozen --no-dev --no-editable
FROM python:3.13.13-slim-bookworm
WORKDIR /data
COPY --from=build /data/seed/.venv /data/seed/.venv
COPY datasets ./datasets
COPY schemas ./schemas
COPY releases ./releases
COPY liquibase ./liquibase
COPY tests ./tests
ENV PATH="/data/seed/.venv/bin:$PATH" DEVFLOW_DATA_ROOT=/data PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN useradd --uid 10001 --create-home datauser
USER datauser
ENTRYPOINT ["devflow-data"]
