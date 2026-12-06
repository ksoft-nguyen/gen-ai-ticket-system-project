import os

import psycopg
from psycopg import sql

from devflow_data.validators import environment

ROLES = {
    "devflow_migrator": "LIQUIBASE_MIGRATION_PASSWORD",
    "business_user": "BUSINESS_DB_PASSWORD",
    "ai_user": "AI_DB_PASSWORD",
    "knowledge_user": "KNOWLEDGE_DB_PASSWORD",
    "devflow_seed": "SEED_DB_PASSWORD",
    "devflow_introspector": "INTROSPECTOR_DB_PASSWORD",
    "devflow_readonly_eval": "EVAL_DB_PASSWORD",
}


def bootstrap(target: str, adopt: bool) -> None:
    environment(target, reset=adopt)
    if adopt:
        import json

        from devflow_data.catalog import inventory
        from devflow_data.validators import root

        with psycopg.connect(os.environ["BOOTSTRAP_DATABASE_URL"]) as connection:
            expected = json.loads(
                (root() / "schemas/relational/baseline-inventory.json").read_text()
            )
            if inventory(connection) != expected:
                raise ValueError("Legacy schema parity must be proven before ownership adoption")
    passwords = [os.environ[key] for key in ROLES.values()]
    if any(len(value) < 24 for value in passwords) or len(set(passwords)) != len(passwords):
        raise ValueError("Bootstrap credentials must be distinct and at least 24 characters")
    with psycopg.connect(os.environ["BOOTSTRAP_DATABASE_URL"]) as connection:
        database = connection.info.dbname
        connection.execute(
            sql.SQL("REVOKE CREATE, TEMP ON DATABASE {} FROM PUBLIC").format(
                sql.Identifier(database)
            )
        )
        connection.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC")
        for name, variable in ROLES.items():
            exists = connection.execute(
                "SELECT 1 FROM pg_roles WHERE rolname = %s", (name,)
            ).fetchone()
            if not exists:
                connection.execute(
                    sql.SQL(
                        "CREATE ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT"
                    ).format(sql.Identifier(name))
                )
            connection.execute(
                sql.SQL("ALTER ROLE {} PASSWORD {}").format(
                    sql.Identifier(name), sql.Literal(os.environ[variable])
                )
            )
            connection.execute(
                sql.SQL("REVOKE ALL ON DATABASE {} FROM {}").format(
                    sql.Identifier(database), sql.Identifier(name)
                )
            )
            connection.execute(
                sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(
                    sql.Identifier(database), sql.Identifier(name)
                )
            )
        connection.execute(
            sql.SQL("GRANT CREATE, TEMP ON DATABASE {} TO devflow_migrator").format(
                sql.Identifier(database)
            )
        )
        connection.execute(
            "CREATE SCHEMA IF NOT EXISTS db_migration AUTHORIZATION devflow_migrator"
        )
        connection.execute("CREATE SCHEMA IF NOT EXISTS extensions")
        connection.execute("CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions")
        connection.execute("GRANT USAGE ON SCHEMA extensions TO devflow_migrator WITH GRANT OPTION")
        connection.execute(
            "GRANT USAGE ON SCHEMA extensions TO knowledge_user, devflow_seed, devflow_readonly_eval"
        )
        connection.execute("ALTER ROLE business_user SET search_path TO business, pg_catalog")
        connection.execute("ALTER ROLE ai_user SET search_path TO ai, pg_catalog")
        if adopt:
            # Called only by the parity-checked, backed-up local adoption runbook.
            for namespace in ("business", "ai"):
                connection.execute(
                    sql.SQL("ALTER SCHEMA {} OWNER TO devflow_migrator").format(
                        sql.Identifier(namespace)
                    )
                )
                tables = connection.execute(
                    "SELECT tablename FROM pg_tables WHERE schemaname = %s", (namespace,)
                ).fetchall()
                for (table,) in tables:
                    connection.execute(
                        sql.SQL("ALTER TABLE {}.{} OWNER TO devflow_migrator").format(
                            sql.Identifier(namespace), sql.Identifier(table)
                        )
                    )
                functions = connection.execute(
                    "SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = %s",
                    (namespace,),
                ).fetchall()
                for (function,) in functions:
                    # regprocedure text is server-owned catalog output, not user input.
                    connection.execute(
                        sql.SQL("ALTER FUNCTION {} OWNER TO devflow_migrator").format(
                            sql.SQL(function)
                        )
                    )
        for namespace in ("business", "ai", "knowledge"):
            if connection.execute(
                "SELECT 1 FROM pg_namespace WHERE nspname=%s", (namespace,)
            ).fetchone():
                connection.execute(
                    sql.SQL(
                        "REVOKE CREATE ON SCHEMA {} FROM business_user, ai_user, knowledge_user, devflow_seed, devflow_introspector, devflow_readonly_eval"
                    ).format(sql.Identifier(namespace))
                )
        # Subsequent non-privileged migration applies the reviewed object-level grants.
