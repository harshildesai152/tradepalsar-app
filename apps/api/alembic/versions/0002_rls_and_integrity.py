"""Row-level security policies, immutability triggers, platform tenant.

Revision ID: 0002
Revises: 0001
"""
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

FUNCTIONS = """
CREATE OR REPLACE FUNCTION app_bypass() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('app.bypass', true), '') = 'on' $$;

CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_client_tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.client_tenant', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_can_tenant(t uuid) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT app_bypass() OR coalesce(
     t = ANY (string_to_array(nullif(current_setting('app.tenant_ids', true), ''), ',')::uuid[]), false) $$;

CREATE OR REPLACE FUNCTION app_block_change() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege'; END $$;
"""

MY_CONVS = "(SELECT cm.conversation_id FROM conversation_members cm WHERE cm.user_id = app_user_id() AND cm.removed_at IS NULL)"
MY_SIGNALS = "(SELECT r.signal_id FROM signal_recipients r WHERE r.user_id = app_user_id())"

# table -> list of (policy name, command, USING, WITH CHECK)
POLICIES = {
    "tenants": [("p_all", "ALL", "app_can_tenant(id) OR id = app_client_tenant()", "app_bypass() OR app_can_tenant(id)")],
    "tenant_members": [("p_all", "ALL",
        "app_can_tenant(tenant_id) OR user_id = app_user_id() OR (tenant_id = app_client_tenant() AND role IN ('owner','staff'))",
        "app_can_tenant(tenant_id)")],
    "client_profiles": [("p_all", "ALL", "app_can_tenant(tenant_id) OR user_id = app_user_id()", "app_can_tenant(tenant_id)")],
    "invitations": [("p_all", "ALL", "app_can_tenant(tenant_id)", "app_can_tenant(tenant_id)")],
    "client_groups": [("p_all", "ALL",
        "app_can_tenant(tenant_id) OR id IN (SELECT gm.group_id FROM group_members gm WHERE gm.user_id = app_user_id())",
        "app_can_tenant(tenant_id)")],
    "group_members": [("p_all", "ALL", "app_can_tenant(tenant_id) OR user_id = app_user_id()", "app_can_tenant(tenant_id)")],
    "publisher_authorizations": [("p_all", "ALL", "app_can_tenant(tenant_id)", "app_can_tenant(tenant_id)")],
    "subscriptions": [("p_all", "ALL", "app_can_tenant(tenant_id)", "app_can_tenant(tenant_id)")],
    "signals": [("p_all", "ALL", f"app_can_tenant(tenant_id) OR id IN {MY_SIGNALS}", "app_can_tenant(tenant_id)")],
    "signal_versions": [("p_all", "ALL", f"app_can_tenant(tenant_id) OR signal_id IN {MY_SIGNALS}", "app_can_tenant(tenant_id)")],
    "signal_audiences": [("p_all", "ALL", "app_can_tenant(tenant_id)", "app_can_tenant(tenant_id)")],
    "signal_outcomes": [("p_all", "ALL", f"app_can_tenant(tenant_id) OR signal_id IN {MY_SIGNALS}", "app_can_tenant(tenant_id)")],
    "signal_events": [
        ("p_select", "SELECT", "app_can_tenant(tenant_id)", None),
        ("p_insert", "INSERT", None,
         f"app_can_tenant(tenant_id) OR (event_type = 'ACKNOWLEDGED' AND actor_id = app_user_id() AND signal_id IN {MY_SIGNALS})"),
    ],
    "signal_recipients": [("p_all", "ALL", "app_can_tenant(tenant_id) OR user_id = app_user_id()", "app_can_tenant(tenant_id) OR user_id = app_user_id()")],
    # Members may update their conversation row (last_message_at); creation stays broker/system only
    # because a new conversation has no members yet.
    "conversations": [("p_all", "ALL", f"app_can_tenant(tenant_id) OR id IN {MY_CONVS}",
                       f"app_can_tenant(tenant_id) OR id IN {MY_CONVS}")],
    "conversation_members": [("p_all", "ALL", "app_can_tenant(tenant_id) OR user_id = app_user_id()",
                              "app_can_tenant(tenant_id) OR user_id = app_user_id()")],
    "messages": [("p_all", "ALL", f"app_can_tenant(tenant_id) OR conversation_id IN {MY_CONVS}",
                  f"app_can_tenant(tenant_id) OR (sender_id = app_user_id() AND conversation_id IN {MY_CONVS})")],
    "message_attachments": [("p_all", "ALL", f"app_can_tenant(tenant_id) OR conversation_id IN {MY_CONVS}",
                             f"app_can_tenant(tenant_id) OR (uploader_id = app_user_id() AND conversation_id IN {MY_CONVS})")],
    "attachment_blobs": [("p_all", "ALL", "app_can_tenant(tenant_id) OR attachment_id IN (SELECT id FROM message_attachments)",
                          "app_can_tenant(tenant_id) OR attachment_id IN (SELECT id FROM message_attachments)")],
    "notifications": [("p_all", "ALL", "app_bypass() OR user_id = app_user_id()", "app_bypass() OR user_id = app_user_id()")],
    "notification_preferences": [("p_all", "ALL", "app_bypass() OR user_id = app_user_id()", "app_bypass() OR user_id = app_user_id()")],
    "push_devices": [("p_all", "ALL", "app_bypass() OR user_id = app_user_id()", "app_bypass() OR user_id = app_user_id()")],
    "notification_deliveries": [("p_all", "ALL", "app_bypass() OR user_id = app_user_id()", "app_bypass()")],
    "announcements": [("p_all", "ALL",
        "app_can_tenant(tenant_id) OR id IN (SELECT ar.announcement_id FROM announcement_recipients ar WHERE ar.user_id = app_user_id())",
        "app_can_tenant(tenant_id)")],
    "announcement_recipients": [("p_all", "ALL", "app_can_tenant(tenant_id) OR user_id = app_user_id()",
                                 "app_can_tenant(tenant_id) OR user_id = app_user_id()")],
    "audit_logs": [("p_select", "SELECT", "app_bypass() OR (tenant_id IS NOT NULL AND app_can_tenant(tenant_id))", None),
                   ("p_insert", "INSERT", None, "true")],
    "consents": [("p_all", "ALL", "app_bypass() OR user_id = app_user_id() OR (tenant_id IS NOT NULL AND app_can_tenant(tenant_id))",
                  "app_bypass() OR user_id = app_user_id()")],
    "support_tickets": [("p_all", "ALL", "app_can_tenant(tenant_id) OR user_id = app_user_id()",
                         "app_can_tenant(tenant_id) OR user_id = app_user_id()")],
}

IMMUTABLE = {
    "signal_versions": "UPDATE OR DELETE",
    "signal_events": "UPDATE OR DELETE",
    "signal_outcomes": "UPDATE OR DELETE",
    "audit_logs": "UPDATE OR DELETE",
    "messages": "DELETE",
    "consents": "UPDATE OR DELETE",
}


def upgrade() -> None:
    for stmt in FUNCTIONS.strip().split("\n\n"):  # asyncpg runs one statement per call
        op.execute(stmt)
    for table, policies in POLICIES.items():
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        for name, cmd, using, check in policies:
            sql = f"CREATE POLICY {table}_{name} ON {table} FOR {cmd}"
            if using:
                sql += f" USING ({using})"
            if check:
                sql += f" WITH CHECK ({check})"
            op.execute(sql)
    for table, ops in IMMUTABLE.items():
        op.execute(f"CREATE TRIGGER {table}_immutable BEFORE {ops} ON {table} FOR EACH ROW EXECUTE FUNCTION app_block_change()")
    # The platform tenant owns admin-published signals and announcements.
    op.execute("SELECT set_config('app.bypass', 'on', true)")
    op.execute(
        "INSERT INTO tenants (id, kind, name, slug, status, publishing_mode, plan, max_clients, subscription_status, created_at) "
        "VALUES ('00000000-0000-0000-0000-000000000001', 'platform', 'Trade Pulsar', 'trade-pulsar', 'active', 'live', "
        "'platform', 0, 'active', now()) ON CONFLICT (id) DO NOTHING"
    )


def downgrade() -> None:
    for table in IMMUTABLE:
        op.execute(f"DROP TRIGGER IF EXISTS {table}_immutable ON {table}")
    for table, policies in POLICIES.items():
        for name, *_ in policies:
            op.execute(f"DROP POLICY IF EXISTS {table}_{name} ON {table}")
        op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
    op.execute("SELECT set_config('app.bypass', 'on', true)")
    op.execute("DELETE FROM tenants WHERE id = '00000000-0000-0000-0000-000000000001'")
    for fn in ("app_block_change", "app_can_tenant", "app_client_tenant", "app_user_id", "app_bypass"):
        op.execute(f"DROP FUNCTION IF EXISTS {fn} CASCADE")
