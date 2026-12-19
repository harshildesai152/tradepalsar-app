"""Create the first Trade Pulsar platform administrator.

Usage (password read from the terminal, never from argv):
    python -m app.cli.create_admin --email admin@example.com --name "Ops Admin"
The admin must enrol two-factor authentication at first sign-in.
"""
from __future__ import annotations

import argparse
import asyncio
import getpass
import os
import sys

from sqlalchemy import select

from app import models as m
from app.db import RLSContext, reset_engine, session_for
from app.security import hash_password, password_problems


async def main(email: str, name: str, password: str) -> None:
    async with session_for(RLSContext.system()) as s:
        if (await s.execute(select(m.User).where(m.User.email == email))).scalar_one_or_none():
            sys.exit(f"{email} already exists")
        s.add(m.User(email=email, full_name=name, password_hash=hash_password(password), platform_role="admin"))
        s.add(m.AuditLog(action="admin.created", actor_email="cli", target_type="user", data={"email": email}))
        await s.commit()
    await reset_engine()
    print(f"Created platform admin {email}. Sign in and set up two-factor authentication.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--email", required=True)
    ap.add_argument("--name", required=True)
    a = ap.parse_args()
    pw = os.environ.get("ADMIN_PASSWORD") or getpass.getpass("Password: ")
    if (err := password_problems(pw)):
        sys.exit(err)
    asyncio.run(main(a.email.lower().strip(), a.name.strip(), pw))
