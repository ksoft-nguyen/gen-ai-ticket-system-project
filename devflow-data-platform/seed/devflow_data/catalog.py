import json
import os
from typing import Any

import psycopg

from devflow_data.validators import root

RELEASE = "data-v0.1.0"


def inventory(connection: psycopg.Connection[Any]) -> dict[str, Any]:
    connection.execute("SET search_path = pg_catalog, public")
    schemas = ["business", "ai", "knowledge"]
    queries = {
        "columns": """SELECT n.nspname, c.relname, a.attname, format_type(a.atttypid,a.atttypmod), a.attnotnull,
            pg_get_expr(d.adbin,d.adrelid) FROM pg_attribute a
            JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
            LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
            WHERE n.nspname=ANY(%s) AND c.relkind IN ('r','v') AND c.relname <> '_prisma_migrations'
            AND a.attnum>0 AND NOT a.attisdropped ORDER BY 1,2,a.attnum""",
        "constraints": """SELECT n.nspname,c.relname,co.conname,pg_get_constraintdef(co.oid)
            FROM pg_constraint co JOIN pg_class c ON c.oid=co.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname=ANY(%s) AND c.relname <> '_prisma_migrations' ORDER BY 1,2,3""",
        "indexes": """SELECT schemaname,tablename,indexname,indexdef FROM pg_indexes
            WHERE schemaname=ANY(%s) AND tablename <> '_prisma_migrations' ORDER BY 1,2,3""",
        "triggers": """SELECT n.nspname,c.relname,t.tgname,pg_get_triggerdef(t.oid) FROM pg_trigger t
            JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname=ANY(%s) AND NOT t.tgisinternal ORDER BY 1,2,3""",
        "functions": """SELECT n.nspname,p.proname,pg_get_functiondef(p.oid) FROM pg_proc p
            JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=ANY(%s) ORDER BY 1,2""",
        "views": "SELECT schemaname,viewname,definition FROM pg_views WHERE schemaname=ANY(%s) ORDER BY 1,2",
    }
    return {
        key: [list(row) for row in connection.execute(query, (schemas,)).fetchall()]
        for key, query in queries.items()
    }


def connection_url() -> str:
    return (
        os.environ.get("MIGRATION_DATABASE_URL")
        or os.environ.get("DATA_DATABASE_URL")
        or os.environ["BOOTSTRAP_DATABASE_URL"]
    )


def assert_inventory(baseline: bool = False) -> None:
    path = (
        root()
        / "schemas/relational"
        / ("baseline-inventory.json" if baseline else "current-inventory.json")
    )
    expected = json.loads(path.read_text())
    with psycopg.connect(connection_url()) as connection:
        if inventory(connection) != expected:
            raise ValueError("Database schema drift: inventory differs from the reviewed snapshot")


def require_release(connection: psycopg.Connection[Any], expected: str = RELEASE) -> None:
    rows = connection.execute(
        "SELECT release FROM db_migration.schema_releases ORDER BY applied_at DESC, release DESC LIMIT 1"
    ).fetchall()
    if rows != [(expected,)]:
        raise ValueError("Database data-release is incompatible with this artifact")
