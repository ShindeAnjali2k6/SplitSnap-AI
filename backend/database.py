"""SQLite group repository. Payment records represent transfers already made elsewhere."""
import json
import sqlite3
import os
from contextlib import closing, contextmanager
from pathlib import Path
from .engine import balances, settlement_plan, calculate

DEFAULT_DB = Path(__file__).resolve().parent.parent / "splitsnap.db"


class Store:
    def __init__(self, path=None):
        self.path = str(path or os.getenv("DATABASE_PATH") or DEFAULT_DB)

    @contextmanager
    def connection(self, write=False):
        with closing(sqlite3.connect(self.path, timeout=5)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            with db:
                if write: db.execute("BEGIN IMMEDIATE")
                yield db

    def initialize(self):
        with self.connection() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS groups(id INTEGER PRIMARY KEY, title TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE IF NOT EXISTS members(id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES groups(id), name TEXT NOT NULL, UNIQUE(group_id,name COLLATE NOCASE));
                CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES groups(id), title TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
                CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES groups(id), from_id INTEGER NOT NULL REFERENCES members(id), to_id INTEGER NOT NULL REFERENCES members(id), amount_paise INTEGER NOT NULL CHECK(amount_paise>0), created_at TEXT DEFAULT CURRENT_TIMESTAMP);
            """)

    def create(self, title, names, demo=False):
        with self.connection(True) as db:
            group_id = db.execute("INSERT INTO groups(title,demo) VALUES (?,?)",(title, int(demo))).lastrowid
            ids = []
            for name in names:
                ids.append(db.execute("INSERT INTO members(group_id,name) VALUES (?,?)",(group_id,name)).lastrowid)
            if demo:
                a,b,c = ids
                for name,total,paid in [("Guesthouse booking",120000,{a:100000,b:20000}),("Local transport",80000,{b:20000,c:60000})]:
                    # Exactly the deliberately uneven total of 1000/400/600.
                    data = calculate({"total_paise":total,"paid":paid,"method":"equal","split_members":ids},ids)
                    db.execute("INSERT INTO expenses(group_id,title,data) VALUES (?,?,?)",(group_id,name,json.dumps(data)))
            return group_id

    def list(self):
        with self.connection() as db:
            return [dict(r) for r in db.execute("SELECT id,title,demo FROM groups ORDER BY id DESC")]

    def _group(self, db, group_id):
        row = db.execute("SELECT * FROM groups WHERE id=?",(group_id,)).fetchone()
        if row is None: raise KeyError("Group not found.")
        members = [dict(r) for r in db.execute("SELECT id,name FROM members WHERE group_id=? ORDER BY id",(group_id,))]
        expenses = [{"id":r["id"],"title":r["title"],"created_at":r["created_at"],**json.loads(r["data"])}
                    for r in db.execute("SELECT * FROM expenses WHERE group_id=? ORDER BY id DESC",(group_id,))]
        payments = [dict(r) for r in db.execute("SELECT id,from_id,to_id,amount_paise,created_at FROM payments WHERE group_id=? ORDER BY id DESC",(group_id,))]
        rows = balances([m["id"] for m in members],expenses,payments)
        return {**dict(row),"members":members,"expenses":expenses,"payments":payments,"balances":rows,
                "total_paise":sum(e["total_paise"] for e in expenses),
                "outstanding_paise":sum(max(row["balance_paise"],0) for row in rows),
                "settlements":settlement_plan(rows)}

    def get(self, group_id):
        with self.connection() as db:
            return self._group(db,group_id)

    def add_member(self, group_id, name):
        with self.connection(True) as db:
            group = self._group(db,group_id)
            if len(group["members"]) >= 12: raise ValueError("A group may have up to 12 members.")
            if name.casefold() in {m["name"].casefold() for m in group["members"]}: raise ValueError("Use distinct member names.")
            db.execute("INSERT INTO members(group_id,name) VALUES (?,?)",(group_id,name))
            return self._group(db,group_id)

    def preview(self, group_id, draft):
        group = self.get(group_id)
        return calculate(draft,[m["id"] for m in group["members"]])

    def add_expense(self, group_id, draft):
        with self.connection(True) as db:
            group = self._group(db,group_id)
            data = calculate(draft,[m["id"] for m in group["members"]])
            db.execute("INSERT INTO expenses(group_id,title,data) VALUES (?,?,?)",
                       (group_id,draft["title"],json.dumps(data)))
            return self._group(db,group_id)

    def delete_expense(self, group_id, expense_id):
        with self.connection(True) as db:
            group = self._group(db,group_id)
            if group["payments"]:
                raise ValueError("Undo recorded settlements before changing the expense ledger.")
            if not db.execute("DELETE FROM expenses WHERE group_id=? AND id=?",(group_id,expense_id)).rowcount: raise KeyError("Expense not found.")
            return self._group(db,group_id)

    def record_payment(self, group_id, payment):
        with self.connection(True) as db:
            group = self._group(db,group_id)
            values = {row["member_id"]:row["balance_paise"] for row in group["balances"]}
            a,b,amount = payment["from_id"],payment["to_id"],payment["amount_paise"]
            if a==b or a not in values or b not in values or amount<=0 or amount>min(-values[a],values[b]):
                raise ValueError("Payment no longer matches current debtor/creditor balances. Refresh and check the amount.")
            db.execute("INSERT INTO payments(group_id,from_id,to_id,amount_paise) VALUES (?,?,?,?)",(group_id,a,b,amount))
            return self._group(db,group_id)

    def delete_payment(self, group_id, payment_id):
        with self.connection(True) as db:
            group = self._group(db,group_id)
            # Undo in reverse order so subsequent payment checks stay meaningful.
            if not group["payments"] or group["payments"][0]["id"] != payment_id: raise ValueError("Undo the latest recorded payment first.")
            db.execute("DELETE FROM payments WHERE group_id=? AND id=?",(group_id,payment_id))
            return self._group(db,group_id)
