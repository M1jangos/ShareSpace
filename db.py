#!/usr/bin/env python3
import json
import os
import secrets
import sqlite3
import sys
from datetime import datetime, timezone

DB_PATH = os.environ.get("ESPACIOSYNC_DB", os.path.join(os.path.dirname(__file__), "espaciosync.db"))

def now_iso():
    return datetime.now(timezone.utc).isoformat()

def get_conn():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn

def init_db(conn):
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        owner_name TEXT NOT NULL DEFAULT 'Propietario',
        collab_status TEXT NOT NULL DEFAULT 'active',
        is_trashed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS share_links (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE,
        permission TEXT NOT NULL DEFAULT 'editor',
        revoked INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL DEFAULT 'Propietario',
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        start_iso TEXT NOT NULL,
        end_iso TEXT NOT NULL,
        all_day INTEGER NOT NULL DEFAULT 0,
        recurrence TEXT NOT NULL DEFAULT 'none',
        color TEXT NOT NULL DEFAULT '#1a73e8',
        category TEXT NOT NULL DEFAULT 'Reunión',
        description TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        assignees_json TEXT NOT NULL DEFAULT '[]',
        links_json TEXT NOT NULL DEFAULT '[]',
        reminder_minutes INTEGER DEFAULT 15,
        version INTEGER NOT NULL DEFAULT 1,
        updated_by TEXT NOT NULL DEFAULT 'Sistema',
        updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sheets (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        row_count INTEGER NOT NULL DEFAULT 30,
        col_count INTEGER NOT NULL DEFAULT 14,
        col_widths_json TEXT NOT NULL DEFAULT '{}',
        row_heights_json TEXT NOT NULL DEFAULT '{}',
        merges_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS cells (
        sheet_id TEXT NOT NULL REFERENCES sheets(id) ON DELETE CASCADE,
        cell_key TEXT NOT NULL,
        value TEXT NOT NULL DEFAULT '',
        formula TEXT,
        format_json TEXT NOT NULL DEFAULT '{}',
        version INTEGER NOT NULL DEFAULT 1,
        updated_by TEXT NOT NULL DEFAULT 'Sistema',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (sheet_id, cell_key)
    );

    CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'En progreso',
        team_json TEXT NOT NULL DEFAULT '[]',
        linked_calendar_id TEXT,
        linked_sheet_id TEXT
    );

    CREATE TABLE IF NOT EXISTS history (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        user_name TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    """)
    conn.commit()
    seed_if_empty(conn)

def seed_if_empty(conn):
    cur = conn.execute("SELECT COUNT(*) as c FROM documents")
    if cur.fetchone()["c"] > 0:
        return
    t = now_iso()
    cal_id = "cal-principal"
    cal_shared_id = "cal-equipo"
    sheet_id = "sheet-presupuesto"
    proj_id = "proj-lanzamiento"

    conn.execute("INSERT INTO documents VALUES (?, 'calendar', 'Mi Calendario Principal', 'Ana García', 'active', 0, ?, ?)", (cal_id, t, t))
    conn.execute("INSERT INTO documents VALUES (?, 'calendar', 'Calendario de Socios Q4', 'Carlos Mendoza', 'active', 0, ?, ?)", (cal_shared_id, t, t))
    conn.execute("INSERT INTO documents VALUES (?, 'spreadsheet', 'Control Financiero y KPIs 2026', 'Ana García', 'active', 0, ?, ?)", (sheet_id, t, t))
    conn.execute("INSERT INTO documents VALUES (?, 'project', 'Lanzamiento Plataforma SaaS', 'Ana García', 'active', 0, ?, ?)", (proj_id, t, t))

    # Default share links (Anyone with the link can edit)
    conn.execute("INSERT INTO share_links VALUES (?, ?, 'demo-cal-edit', 'editor', 0, 'Ana García', ?)", ("sl-1", cal_id, t))
    conn.execute("INSERT INTO share_links VALUES (?, ?, 'demo-equipo-edit', 'editor', 0, 'Carlos Mendoza', ?)", ("sl-2", cal_shared_id, t))
    conn.execute("INSERT INTO share_links VALUES (?, ?, 'demo-sheet-edit', 'editor', 0, 'Ana García', ?)", ("sl-3", sheet_id, t))
    conn.execute("INSERT INTO share_links VALUES (?, ?, 'demo-proj-edit', 'editor', 0, 'Ana García', ?)", ("sl-4", proj_id, t))

    # Seed events around current date (2026-12-14)
    events_seed = [
        ("evt-1", cal_id, "Reunión semanal de socios", "2026-12-14T10:00:00", "2026-12-14T11:30:00", 0, "weekly", "#1a73e8", "Reunión", "Revisión de métricas y roadmap Q1.", "Sala Virtual / Meet", '["Ana García","Carlos Mendoza"]', '["https://meet.ejemplo.com/socios"]', 15),
        ("evt-2", cal_id, "Entrega de propuesta comercial", "2026-12-15T15:00:00", "2026-12-15T16:00:00", 0, "none", "#d93025", "Entrega", "Enviar PDF final al cliente corporativo.", "Oficina Central", '["Ana García"]', '[]', 30),
        ("evt-3", cal_shared_id, "Cierre fiscal mensual", "2026-12-18T09:00:00", "2026-12-18T18:00:00", 1, "monthly", "#0f9d58", "Hito", "Conciliación bancaria y reportes.", "Remoto", '["Carlos Mendoza","Sofía Ruiz"]', '[]', 60),
        ("evt-4", cal_shared_id, "Sprint Review & Demo", "2026-12-16T12:00:00", "2026-12-16T13:00:00", 0, "weekly", "#f29900", "Reunión", "Demostración de avances de producto.", "Zoom", '["Ana García","Sofía Ruiz"]', '[]', 15),
    ]
    for e in events_seed:
        conn.execute("INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'Sistema',?)", (*e, t))

    # Seed spreadsheet tabs and cells
    tab1 = "tab-resumen"
    tab2 = "tab-gastos"
    conn.execute("INSERT INTO sheets VALUES (?, ?, 'Resumen Q4', 0, 30, 14, '{}', '{}', '[]')", (tab1, sheet_id))
    conn.execute("INSERT INTO sheets VALUES (?, ?, 'Gastos Operativos', 1, 30, 14, '{}', '{}', '[]')", (tab2, sheet_id))

    cells_seed = [
        (tab1, "A1", "Concepto", None, '{"bold":true,"bg":"#e8f0fe","color":"#1a73e8","align":"left"}'),
        (tab1, "B1", "Octubre", None, '{"bold":true,"bg":"#e8f0fe","color":"#1a73e8","align":"right"}'),
        (tab1, "C1", "Noviembre", None, '{"bold":true,"bg":"#e8f0fe","color":"#1a73e8","align":"right"}'),
        (tab1, "D1", "Diciembre", None, '{"bold":true,"bg":"#e8f0fe","color":"#1a73e8","align":"right"}'),
        (tab1, "E1", "Total", None, '{"bold":true,"bg":"#d2e3fc","color":"#174ea6","align":"right"}'),
        (tab1, "F1", "Estado", None, '{"bold":true,"bg":"#e8f0fe","color":"#1a73e8","align":"center"}'),

        (tab1, "A2", "Suscripciones SaaS", None, '{"align":"left"}'),
        (tab1, "B2", "12500", None, '{"numFmt":"currency","align":"right"}'),
        (tab1, "C2", "14800", None, '{"numFmt":"currency","align":"right"}'),
        (tab1, "D2", "18200", None, '{"numFmt":"currency","align":"right"}'),
        (tab1, "E2", "", "=SUM(B2:D2)", '{"bold":true,"numFmt":"currency","align":"right"}'),
        (tab1, "F2", "", '=IF(E2>40000,"Meta Cumplida","En Proceso")', '{"align":"center","color":"#0f9d58","bold":true}'),

        (tab1, "A3", "Consultoría", None, '{"align":"left"}'),
        (tab1, "B3", "6400", None, '{"numFmt":"currency","align":"right"}'),
        (tab1, "C3", "7100", None, '{"numFmt":"currency","align":"right"}'),
        (tab1, "D3", "8500", None, '{"numFmt":"currency","align":"right"}'),
        (tab1, "E3", "", "=SUM(B3:D3)", '{"bold":true,"numFmt":"currency","align":"right"}'),
        (tab1, "F3", "", '=IF(E3>25000,"Meta Cumplida","En Proceso")', '{"align":"center","color":"#f29900","bold":true}'),

        (tab1, "A4", "Total Ingresos", None, '{"bold":true,"bg":"#f1f3f4"}'),
        (tab1, "B4", "", "=SUM(B2:B3)", '{"bold":true,"bg":"#f1f3f4","numFmt":"currency","align":"right"}'),
        (tab1, "C4", "", "=SUM(C2:C3)", '{"bold":true,"bg":"#f1f3f4","numFmt":"currency","align":"right"}'),
        (tab1, "D4", "", "=SUM(D2:D3)", '{"bold":true,"bg":"#f1f3f4","numFmt":"currency","align":"right"}'),
        (tab1, "E4", "", "=SUM(E2:E3)", '{"bold":true,"bg":"#e6f4ea","color":"#137333","numFmt":"currency","align":"right"}'),
        (tab1, "F4", "", "=AVERAGE(B4:D4)", '{"bold":true,"bg":"#f1f3f4","numFmt":"currency","align":"right"}'),
    ]
    for c in cells_seed:
        conn.execute("INSERT INTO cells VALUES (?,?,?,?,?,1,'Sistema',?)", (*c, t))

    conn.execute("INSERT INTO projects VALUES (?, ?, 'Coordinación integral de lanzamiento comercial, finanzas y agenda.', 'En progreso', ?, ?, ?)",
                 ("p-1", proj_id, '["Ana García","Carlos Mendoza","Sofía Ruiz"]', cal_shared_id, sheet_id))
    conn.execute("INSERT INTO history VALUES (?, ?, 'document', ?, 'create', 'Espacio de trabajo inicializado', 'Sistema', ?)",
                 ("h-1", sheet_id, sheet_id, t))
    conn.commit()

def add_history(conn, doc_id, entity_type, entity_id, action, summary, user_name):
    hid = "hist-" + secrets.token_hex(6)
    conn.execute("INSERT INTO history VALUES (?,?,?,?,?,?,?,?)", (hid, doc_id, entity_type, entity_id, action, summary, user_name, now_iso()))

def check_token_permission(conn, token, doc_id=None):
    if not token:
        return None
    row = conn.execute("SELECT * FROM share_links WHERE token = ? AND revoked = 0", (token,)).fetchone()
    if not row:
        return None
    if doc_id and row["document_id"] != doc_id:
        return None
    return dict(row)

def handle_request(conn, req):
    action = req.get("action")
    payload = req.get("payload", {})
    token = req.get("token")
    user_name = payload.get("userName") or req.get("userName") or "Invitado"

    if action == "bootstrap":
        # If token is provided, scope to that shared document unless it's admin/full workspace
        if token:
            sl = check_token_permission(conn, token)
            if not sl:
                return {"ok": False, "error": "Enlace inválido o revocado", "code": 403}
            doc_id = sl["document_id"]
            docs = [dict(r) for r in conn.execute("SELECT * FROM documents WHERE id = ? AND is_trashed = 0", (doc_id,)).fetchall()]
            events = [dict(r) for r in conn.execute("SELECT * FROM events WHERE document_id = ?", (doc_id,)).fetchall()]
            sheets = [dict(r) for r in conn.execute("SELECT * FROM sheets WHERE document_id = ? ORDER BY position", (doc_id,)).fetchall()]
            sheet_ids = [s["id"] for s in sheets]
            cells = []
            if sheet_ids:
                placeholders = ",".join("?" for _ in sheet_ids)
                cells = [dict(r) for r in conn.execute(f"SELECT * FROM cells WHERE sheet_id IN ({placeholders})", sheet_ids).fetchall()]
            projects = [dict(r) for r in conn.execute("SELECT * FROM projects WHERE document_id = ?", (doc_id,)).fetchall()]
            history = [dict(r) for r in conn.execute("SELECT * FROM history WHERE document_id = ? ORDER BY created_at DESC LIMIT 80", (doc_id,)).fetchall()]
            share_links = [dict(r) for r in conn.execute("SELECT * FROM share_links WHERE document_id = ?", (doc_id,)).fetchall()] if sl["permission"] == "admin" else [sl]
            return {"ok": True, "data": {"documents": docs, "events": events, "sheets": sheets, "cells": cells, "projects": projects, "history": history, "shareLinks": share_links, "activePermission": sl["permission"], "scopedDocId": doc_id}}
        else:
            docs = [dict(r) for r in conn.execute("SELECT * FROM documents ORDER BY updated_at DESC").fetchall()]
            events = [dict(r) for r in conn.execute("SELECT * FROM events").fetchall()]
            sheets = [dict(r) for r in conn.execute("SELECT * FROM sheets ORDER BY position").fetchall()]
            cells = [dict(r) for r in conn.execute("SELECT * FROM cells").fetchall()]
            projects = [dict(r) for r in conn.execute("SELECT * FROM projects").fetchall()]
            history = [dict(r) for r in conn.execute("SELECT * FROM history ORDER BY created_at DESC LIMIT 120").fetchall()]
            share_links = [dict(r) for r in conn.execute("SELECT * FROM share_links").fetchall()]
            return {"ok": True, "data": {"documents": docs, "events": events, "sheets": sheets, "cells": cells, "projects": projects, "history": history, "shareLinks": share_links, "activePermission": "admin", "scopedDocId": None}}

    # Permission check helper for mutations
    def require_edit(doc_id):
        if not token:
            return "admin"
        sl = check_token_permission(conn, token, doc_id)
        if not sl:
            return None
        if sl["permission"] in ("admin", "editor"):
            return sl["permission"]
        return False

    if action == "create_document":
        if token:
            return {"ok": False, "error": "Solo el administrador del espacio puede crear nuevos documentos raíz", "code": 403}
        doc_id = payload.get("id") or ("doc-" + secrets.token_hex(5))
        dtype = payload.get("type", "spreadsheet")
        title = payload.get("title", "Nuevo Documento")
        t = now_iso()
        conn.execute("INSERT INTO documents VALUES (?,?,?,?, 'active', 0, ?, ?)", (doc_id, dtype, title, user_name, t, t))
        tok = secrets.token_hex(12)
        conn.execute("INSERT INTO share_links VALUES (?,?,?,'editor',0,?,?)", ("sl-" + secrets.token_hex(5), doc_id, tok, user_name, t))
        if dtype == "spreadsheet":
            tab_id = "tab-" + secrets.token_hex(5)
            conn.execute("INSERT INTO sheets VALUES (?, ?, 'Hoja 1', 0, 30, 14, '{}', '{}', '[]')", (tab_id, doc_id))
        elif dtype == "project":
            conn.execute("INSERT INTO projects VALUES (?,?,?,?,?,?,?)", ("proj-" + secrets.token_hex(5), doc_id, payload.get("description", ""), "En progreso", json.dumps([user_name]), None, None))
        add_history(conn, doc_id, "document", doc_id, "create", f"Creó {title}", user_name)
        conn.commit()
        return {"ok": True, "docId": doc_id, "token": tok}

    if action == "trash_document":
        doc_id = payload["id"]
        perm = require_edit(doc_id)
        if perm is None or perm is False:
            return {"ok": False, "error": "Sin permisos de edición", "code": 403}
        is_trashed = 1 if payload.get("trashed", True) else 0
        conn.execute("UPDATE documents SET is_trashed = ?, updated_at = ? WHERE id = ?", (is_trashed, now_iso(), doc_id))
        add_history(conn, doc_id, "document", doc_id, "trash" if is_trashed else "restore", "Movió a papelera" if is_trashed else "Restauró de papelera", user_name)
        conn.commit()
        return {"ok": True}

    if action == "delete_document_forever":
        if token:
            return {"ok": False, "error": "No autorizado", "code": 403}
        conn.execute("DELETE FROM documents WHERE id = ?", (payload["id"],))
        conn.commit()
        return {"ok": True}

    if action == "create_share_link":
        doc_id = payload["document_id"]
        if token:
            sl = check_token_permission(conn, token, doc_id)
            if not sl or sl["permission"] != "admin":
                return {"ok": False, "error": "Solo administradores pueden crear enlaces", "code": 403}
        link_id = "sl-" + secrets.token_hex(5)
        tok = secrets.token_hex(12)
        perm = payload.get("permission", "editor")
        t = now_iso()
        conn.execute("INSERT INTO share_links VALUES (?,?,?,?,0,?,?)", (link_id, doc_id, tok, perm, user_name, t))
        add_history(conn, doc_id, "share", link_id, "share", f"Generó enlace ({perm})", user_name)
        conn.commit()
        return {"ok": True, "link": {"id": link_id, "document_id": doc_id, "token": tok, "permission": perm, "revoked": 0, "created_by": user_name, "created_at": t}}

    if action == "revoke_share_link":
        link_id = payload["id"]
        row = conn.execute("SELECT document_id FROM share_links WHERE id = ?", (link_id,)).fetchone()
        if not row:
            return {"ok": False, "error": "Enlace no encontrado", "code": 404}
        if token:
            sl = check_token_permission(conn, token, row["document_id"])
            if not sl or sl["permission"] != "admin":
                return {"ok": False, "error": "Solo administradores pueden revocar enlaces", "code": 403}
        conn.execute("UPDATE share_links SET revoked = 1 WHERE id = ?", (link_id,))
        add_history(conn, row["document_id"], "share", link_id, "revoke", "Revocó enlace compartido", user_name)
        conn.commit()
        return {"ok": True}

    if action == "upsert_event":
        ev = payload["event"]
        doc_id = ev["document_id"]
        perm = require_edit(doc_id)
        if not perm:
            return {"ok": False, "error": "Permiso de solo lectura o enlace inválido", "code": 403}
        ev_id = ev.get("id") or ("evt-" + secrets.token_hex(5))
        existing = conn.execute("SELECT version FROM events WHERE id = ?", (ev_id,)).fetchone()
        t = now_iso()
        if existing:
            client_ver = ev.get("version")
            if client_ver is not None and int(client_ver) < existing["version"]:
                # Optimistic concurrency check: return conflict or merge notice
                return {"ok": False, "error": "Conflicto de versión: otro usuario modificó este evento", "code": 409, "serverVersion": existing["version"]}
            new_ver = existing["version"] + 1
            conn.execute("""
                UPDATE events SET title=?, start_iso=?, end_iso=?, all_day=?, recurrence=?, color=?, category=?,
                description=?, location=?, assignees_json=?, links_json=?, reminder_minutes=?, version=?, updated_by=?, updated_at=?
                WHERE id=?
            """, (
                ev["title"], ev["start_iso"], ev["end_iso"], 1 if ev.get("all_day") else 0,
                ev.get("recurrence", "none"), ev.get("color", "#1a73e8"), ev.get("category", "Reunión"),
                ev.get("description", ""), ev.get("location", ""),
                json.dumps(ev.get("assignees", [])), json.dumps(ev.get("links", [])),
                ev.get("reminder_minutes", 15), new_ver, user_name, t, ev_id
            ))
            add_history(conn, doc_id, "event", ev_id, "update", f"Actualizó evento '{ev['title']}'", user_name)
        else:
            new_ver = 1
            conn.execute("""
                INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """, (
                ev_id, doc_id, ev["title"], ev["start_iso"], ev["end_iso"], 1 if ev.get("all_day") else 0,
                ev.get("recurrence", "none"), ev.get("color", "#1a73e8"), ev.get("category", "Reunión"),
                ev.get("description", ""), ev.get("location", ""),
                json.dumps(ev.get("assignees", [])), json.dumps(ev.get("links", [])),
                ev.get("reminder_minutes", 15), new_ver, user_name, t
            ))
            add_history(conn, doc_id, "event", ev_id, "create", f"Creó evento '{ev['title']}'", user_name)
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (t, doc_id))
        conn.commit()
        saved = dict(conn.execute("SELECT * FROM events WHERE id = ?", (ev_id,)).fetchone())
        return {"ok": True, "event": saved, "document_id": doc_id}

    if action == "delete_event":
        ev_id = payload["id"]
        row = conn.execute("SELECT document_id, title FROM events WHERE id = ?", (ev_id,)).fetchone()
        if not row:
            return {"ok": False, "error": "Evento no encontrado", "code": 404}
        perm = require_edit(row["document_id"])
        if not perm:
            return {"ok": False, "error": "Sin permisos de edición", "code": 403}
        conn.execute("DELETE FROM events WHERE id = ?", (ev_id,))
        add_history(conn, row["document_id"], "event", ev_id, "delete", f"Eliminó evento '{row['title']}'", user_name)
        conn.commit()
        return {"ok": True, "id": ev_id, "document_id": row["document_id"]}

    if action == "upsert_cells":
        sheet_id = payload["sheet_id"]
        sheet = conn.execute("SELECT document_id FROM sheets WHERE id = ?", (sheet_id,)).fetchone()
        if not sheet:
            return {"ok": False, "error": "Hoja no encontrada", "code": 404}
        doc_id = sheet["document_id"]
        perm = require_edit(doc_id)
        if not perm:
            return {"ok": False, "error": "Permiso de solo lectura o enlace inválido", "code": 403}
        updates = payload.get("cells", [])
        t = now_iso()
        saved_cells = []
        for c in updates:
            key = c["cell_key"]
            val = str(c.get("value", ""))
            formula = c.get("formula")
            fmt = json.dumps(c.get("format", {}))
            existing = conn.execute("SELECT version FROM cells WHERE sheet_id=? AND cell_key=?", (sheet_id, key)).fetchone()
            ver = (existing["version"] + 1) if existing else 1
            conn.execute("""
                INSERT INTO cells (sheet_id, cell_key, value, formula, format_json, version, updated_by, updated_at)
                VALUES (?,?,?,?,?,?,?,?)
                ON CONFLICT(sheet_id, cell_key) DO UPDATE SET
                value=excluded.value, formula=excluded.formula, format_json=excluded.format_json,
                version=excluded.version, updated_by=excluded.updated_by, updated_at=excluded.updated_at
            """, (sheet_id, key, val, formula, fmt, ver, user_name, t))
            saved_cells.append({"sheet_id": sheet_id, "cell_key": key, "value": val, "formula": formula, "format_json": fmt, "version": ver, "updated_by": user_name, "updated_at": t})
        if updates:
            keys_str = ", ".join(u["cell_key"] for u in updates[:4])
            if len(updates) > 4:
                keys_str += f" (+{len(updates)-4})"
            add_history(conn, doc_id, "cell", sheet_id, "update", f"Editó celda(s) {keys_str}", user_name)
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (t, doc_id))
        conn.commit()
        return {"ok": True, "sheet_id": sheet_id, "document_id": doc_id, "cells": saved_cells}

    if action == "upsert_sheet_meta":
        sheet = payload["sheet"]
        doc_id = sheet["document_id"]
        perm = require_edit(doc_id)
        if not perm:
            return {"ok": False, "error": "Sin permisos de edición", "code": 403}
        sid = sheet.get("id") or ("tab-" + secrets.token_hex(5))
        existing = conn.execute("SELECT id FROM sheets WHERE id=?", (sid,)).fetchone()
        if existing:
            conn.execute("""
                UPDATE sheets SET name=?, position=?, row_count=?, col_count=?, col_widths_json=?, row_heights_json=?, merges_json=?
                WHERE id=?
            """, (
                sheet["name"], sheet.get("position", 0), sheet.get("row_count", 30), sheet.get("col_count", 14),
                json.dumps(sheet.get("col_widths", {})), json.dumps(sheet.get("row_heights", {})),
                json.dumps(sheet.get("merges", [])), sid
            ))
        else:
            conn.execute("INSERT INTO sheets VALUES (?,?,?,?,?,?,?,?,?)", (
                sid, doc_id, sheet["name"], sheet.get("position", 0), sheet.get("row_count", 30), sheet.get("col_count", 14),
                json.dumps(sheet.get("col_widths", {})), json.dumps(sheet.get("row_heights", {})),
                json.dumps(sheet.get("merges", []))
            ))
        conn.commit()
        return {"ok": True, "sheet": dict(conn.execute("SELECT * FROM sheets WHERE id=?", (sid,)).fetchone()), "document_id": doc_id}

    return {"ok": False, "error": f"Acción desconocida: {action}", "code": 400}

def main():
    conn = get_conn()
    init_db(conn)
    # Signal ready
    sys.stdout.write(json.dumps({"ready": True}) + "\n")
    sys.stdout.flush()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            req_id = req.get("_reqId")
            res = handle_request(conn, req)
            res["_reqId"] = req_id
        except Exception as e:
            res = {"_reqId": req.get("_reqId") if isinstance(req, dict) else None, "ok": False, "error": str(e), "code": 500}
        sys.stdout.write(json.dumps(res) + "\n")
        sys.stdout.flush()

if __name__ == "__main__":
    main()
