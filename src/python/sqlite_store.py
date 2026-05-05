import json
import sqlite3
import sys
from pathlib import Path


def ensure_db(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        PRAGMA journal_mode=WAL;

        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            message_count INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL,
            model TEXT,
            FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            kind TEXT NOT NULL,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            attempts INTEGER NOT NULL,
            max_attempts INTEGER NOT NULL,
            input_json TEXT NOT NULL,
            output TEXT,
            error TEXT
        );

        CREATE TABLE IF NOT EXISTS task_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            level TEXT NOT NULL,
            message TEXT NOT NULL,
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS imports (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            path TEXT NOT NULL,
            size INTEGER NOT NULL,
            mime_type TEXT NOT NULL,
            imported_at TEXT NOT NULL
        );
        """
    )


def list_sessions(conn: sqlite3.Connection):
    rows = conn.execute(
        "SELECT id, title, updated_at, message_count FROM sessions ORDER BY updated_at DESC"
    ).fetchall()
    return [
        {
            "id": row[0],
            "title": row[1],
            "updatedAt": row[2],
            "messageCount": row[3],
        }
        for row in rows
    ]


def get_session(conn: sqlite3.Connection, session_id: str):
    row = conn.execute(
        "SELECT id, title, updated_at, message_count FROM sessions WHERE id = ?",
        (session_id,),
    ).fetchone()
    if not row:
        return None

    messages = conn.execute(
        "SELECT id, role, content, created_at, model FROM messages WHERE session_id = ? ORDER BY created_at ASC",
        (session_id,),
    ).fetchall()
    return {
        "id": row[0],
        "title": row[1],
        "updatedAt": row[2],
        "messageCount": row[3],
        "messages": [
            {
                "id": msg[0],
                "role": msg[1],
                "content": msg[2],
                "createdAt": msg[3],
                "model": msg[4],
            }
            for msg in messages
        ],
    }


def create_session(conn: sqlite3.Connection, session):
    conn.execute(
        """
        INSERT INTO sessions (id, title, updated_at, message_count)
        VALUES (?, ?, ?, ?)
        """,
        (session["id"], session["title"], session["updatedAt"], session["messageCount"]),
    )
    conn.commit()
    return session


def append_messages(conn: sqlite3.Connection, session_id: str, messages, title: str, updated_at: str):
    for message in messages:
        conn.execute(
            """
            INSERT OR REPLACE INTO messages (id, session_id, role, content, created_at, model)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                message["id"],
                session_id,
                message["role"],
                message["content"],
                message["createdAt"],
                message.get("model"),
            ),
        )

    count = conn.execute(
        "SELECT COUNT(*) FROM messages WHERE session_id = ?",
        (session_id,),
    ).fetchone()[0]
    conn.execute(
        """
        INSERT INTO sessions (id, title, updated_at, message_count)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            updated_at = excluded.updated_at,
            message_count = excluded.message_count
        """,
        (session_id, title, updated_at, count),
    )
    conn.commit()
    return get_session(conn, session_id)


def replace_session_messages(conn: sqlite3.Connection, session):
    conn.execute("DELETE FROM messages WHERE session_id = ?", (session["id"],))
    for message in session["messages"]:
        conn.execute(
            """
            INSERT INTO messages (id, session_id, role, content, created_at, model)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                message["id"],
                session["id"],
                message["role"],
                message["content"],
                message["createdAt"],
                message.get("model"),
            ),
        )

    conn.execute(
        """
        INSERT INTO sessions (id, title, updated_at, message_count)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            updated_at = excluded.updated_at,
            message_count = excluded.message_count
        """,
        (
            session["id"],
            session["title"],
            session["updatedAt"],
            session["messageCount"],
        ),
    )
    conn.commit()
    return get_session(conn, session["id"])


def list_tasks(conn: sqlite3.Connection):
    rows = conn.execute(
        """
        SELECT id, title, kind, status, created_at, updated_at, attempts, max_attempts, input_json, output, error
        FROM tasks
        ORDER BY updated_at DESC
        """
    ).fetchall()
    tasks = []
    for row in rows:
        logs = conn.execute(
            "SELECT timestamp, level, message FROM task_logs WHERE task_id = ? ORDER BY id ASC",
            (row[0],),
        ).fetchall()
        tasks.append(
            {
                "id": row[0],
                "title": row[1],
                "kind": row[2],
                "status": row[3],
                "createdAt": row[4],
                "updatedAt": row[5],
                "attempts": row[6],
                "maxAttempts": row[7],
                "input": json.loads(row[8]),
                "output": row[9],
                "error": row[10],
                "logs": [
                    {"timestamp": log[0], "level": log[1], "message": log[2]}
                    for log in logs
                ],
            }
        )
    return tasks


def upsert_task(conn: sqlite3.Connection, task):
    conn.execute(
        """
        INSERT INTO tasks (id, title, kind, status, created_at, updated_at, attempts, max_attempts, input_json, output, error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            kind = excluded.kind,
            status = excluded.status,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at,
            attempts = excluded.attempts,
            max_attempts = excluded.max_attempts,
            input_json = excluded.input_json,
            output = excluded.output,
            error = excluded.error
        """,
        (
            task["id"],
            task["title"],
            task["kind"],
            task["status"],
            task["createdAt"],
            task["updatedAt"],
            task["attempts"],
            task["maxAttempts"],
            json.dumps(task["input"]),
            task.get("output"),
            task.get("error"),
        ),
    )
    conn.execute("DELETE FROM task_logs WHERE task_id = ?", (task["id"],))
    for log in task.get("logs", []):
        conn.execute(
            "INSERT INTO task_logs (task_id, timestamp, level, message) VALUES (?, ?, ?, ?)",
            (task["id"], log["timestamp"], log["level"], log["message"]),
        )
    conn.commit()
    return task


def list_imports(conn: sqlite3.Connection):
    rows = conn.execute(
        "SELECT id, name, path, size, mime_type, imported_at FROM imports ORDER BY imported_at DESC"
    ).fetchall()
    return [
        {
            "id": row[0],
            "name": row[1],
            "path": row[2],
            "size": row[3],
            "mimeType": row[4],
            "importedAt": row[5],
        }
        for row in rows
    ]


def replace_imports(conn: sqlite3.Connection, files):
    conn.execute("DELETE FROM imports")
    for item in files:
        conn.execute(
            """
            INSERT INTO imports (id, name, path, size, mime_type, imported_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                item["id"],
                item["name"],
                item["path"],
                item["size"],
                item["mimeType"],
                item["importedAt"],
            ),
        )
    conn.commit()
    return list_imports(conn)


def reset_all(conn: sqlite3.Connection):
    conn.executescript(
        """
        DELETE FROM messages;
        DELETE FROM sessions;
        DELETE FROM task_logs;
        DELETE FROM tasks;
        DELETE FROM imports;
        """
    )
    conn.commit()
    return {"ok": True}


def main() -> int:
    payload = json.loads(sys.stdin.read() or "{}")
    db_path = Path(payload["path"])
    db_path.parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(str(db_path))
    try:
        ensure_db(conn)
        operation = payload.get("operation")

        if operation == "list_sessions":
            print(json.dumps({"sessions": list_sessions(conn)}))
            return 0
        if operation == "get_session":
            print(json.dumps({"session": get_session(conn, payload["sessionId"])}))
            return 0
        if operation == "create_session":
            print(json.dumps({"session": create_session(conn, payload["session"])}))
            return 0
        if operation == "append_messages":
            print(
                json.dumps(
                    {
                        "session": append_messages(
                            conn,
                            payload["sessionId"],
                            payload["messages"],
                            payload["title"],
                            payload["updatedAt"],
                        )
                    }
                )
            )
            return 0
        if operation == "replace_session_messages":
            print(json.dumps({"session": replace_session_messages(conn, payload["session"])}))
            return 0
        if operation == "list_tasks":
            print(json.dumps({"tasks": list_tasks(conn)}))
            return 0
        if operation == "upsert_task":
            print(json.dumps({"task": upsert_task(conn, payload["task"])}))
            return 0
        if operation == "list_imports":
            print(json.dumps({"files": list_imports(conn)}))
            return 0
        if operation == "replace_imports":
            print(json.dumps({"files": replace_imports(conn, payload["files"])}))
            return 0
        if operation == "reset_all":
            print(json.dumps(reset_all(conn)))
            return 0

        raise SystemExit(f"Unsupported operation: {operation}")
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
