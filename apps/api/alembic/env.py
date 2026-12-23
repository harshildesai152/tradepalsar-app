"""Alembic env: async engine, address from app settings (DATABASE_URL).

The database may belong to another application as well. Everything here stays in DB_SCHEMA:
the search path holds only that schema, so a migration can neither see nor touch other tables.
"""
import asyncio
from logging.config import fileConfig
import secrets

from alembic import context
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app import models  # noqa: F401  (registers tables)
from app.config import get_settings
from app.db import Base

config = context.config
if config.config_file_name:
    fileConfig(config.config_file_name)
target_metadata = Base.metadata
SCHEMA, ROLE = get_settings().db_schema, get_settings().db_role


def _enter_schema(connection):
    ask = lambda sql, **p: connection.execute(text(sql), p).scalar()  # noqa: E731
    ask("SELECT pg_advisory_xact_lock(hashtext(:k))", k=f"alembic:{SCHEMA}")  # one migration at a time
    if not ask("SELECT to_regnamespace(:s) IS NOT NULL", s=SCHEMA):
        connection.execute(text(f'CREATE SCHEMA "{SCHEMA}"'))
    ask("SELECT set_config('search_path', :s, true)", s=SCHEMA)
    connection.dialect.default_schema_name = SCHEMA  # what "no schema" means when comparing models


def _grant_role(connection):
    """The role the app works as: no login, no way round row-level security, rights only in our schema."""
    if not ROLE:
        return
    ask = lambda sql, **p: connection.execute(text(sql), p).scalar()  # noqa: E731
    run = lambda sql: connection.exec_driver_sql(sql)  # noqa: E731
    if not ask("SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = :r)", r=ROLE):
        # Some hosts insist on a password for every role. Nobody needs this one: it cannot log in.
        run(f"CREATE ROLE \"{ROLE}\" NOLOGIN PASSWORD '{secrets.token_urlsafe(36)}'")
    if ask("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = :r", r=ROLE):
        raise RuntimeError(f"The role {ROLE} can skip row-level security. Choose another DB_ROLE.")
    member = "SET" if ask("SELECT current_setting('server_version_num')::int") >= 160000 else "MEMBER"
    if not ask("SELECT pg_has_role(current_user, :r, :m)", r=ROLE, m=member):
        run(f'GRANT "{ROLE}" TO CURRENT_USER')
    run(f'GRANT USAGE ON SCHEMA "{SCHEMA}" TO "{ROLE}"')
    run(f'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "{SCHEMA}" TO "{ROLE}"')
    run(f'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "{SCHEMA}" TO "{ROLE}"')
    run(f'REVOKE INSERT, UPDATE, DELETE ON "{SCHEMA}".alembic_version FROM "{ROLE}"')


def _run(connection):
    _enter_schema(connection)
    context.configure(connection=connection, target_metadata=target_metadata, compare_type=True,
                      version_table_schema=SCHEMA)
    with context.begin_transaction():
        context.run_migrations()
    _grant_role(connection)


async def run_migrations_online():
    engine = create_async_engine(get_settings().database_url)
    async with engine.begin() as conn:  # schema, tables and rights: all or nothing
        await conn.run_sync(_run)
    await engine.dispose()


if context.is_offline_mode():
    raise SystemExit("Offline SQL is not supported: the migrations look at the database they run on.")
asyncio.run(run_migrations_online())
