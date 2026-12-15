const crypto = require('crypto');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_KEY || '';

async function sbFetch(path, { method = 'GET', body = null, prefer = 'return=representation' } = {}) {
  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
  };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(data?.message || data?.error || `Supabase HTTP ${res.status}`);
  return data;
}

function mapEventOut(e) {
  return {
    ...e,
    all_day: e.all_day ? 1 : 0,
    assignees_json: JSON.stringify(e.assignees || []),
    links_json: JSON.stringify(e.links || []),
  };
}

function mapTabOut(t) {
  return {
    ...t,
    col_widths_json: JSON.stringify(t.col_widths || {}),
    row_heights_json: JSON.stringify(t.row_heights || {}),
    merges_json: JSON.stringify(t.merges || []),
  };
}

function mapCellOut(c) {
  return {
    sheet_id: c.tab_id,
    cell_key: c.cell_key,
    value: c.raw_value ?? '',
    formula: c.formula ?? null,
    format_json: JSON.stringify(c.format || {}),
    version: c.version || 1,
    updated_by: c.updated_by || 'Sistema',
    updated_at: c.updated_at,
  };
}

function mapProjectOut(p) {
  return {
    ...p,
    team_json: JSON.stringify(p.team || []),
  };
}

async function seedIfEmpty() {
  const existing = await sbFetch('documents?select=id&limit=1', { prefer: null });
  if (existing && existing.length > 0) return;

  const calId = crypto.randomUUID();
  const calSharedId = crypto.randomUUID();
  const sheetId = crypto.randomUUID();
  const projId = crypto.randomUUID();

  await sbFetch('documents', {
    method: 'POST',
    body: [
      { id: calId, type: 'calendar', title: 'Mi Calendario Principal', owner_name: 'Ana García', collab_status: 'active', is_trashed: false },
      { id: calSharedId, type: 'calendar', title: 'Calendario de Socios Q4', owner_name: 'Carlos Mendoza', collab_status: 'active', is_trashed: false },
      { id: sheetId, type: 'spreadsheet', title: 'Control Financiero y KPIs 2026', owner_name: 'Ana García', collab_status: 'active', is_trashed: false },
      { id: projId, type: 'project', title: 'Lanzamiento Plataforma SaaS', owner_name: 'Ana García', collab_status: 'active', is_trashed: false },
    ],
  });

  await sbFetch('share_links', {
    method: 'POST',
    body: [
      { document_id: calId, token: 'demo-cal-edit', permission: 'editor', revoked: false, created_by: 'Ana García' },
      { document_id: calSharedId, token: 'demo-equipo-edit', permission: 'editor', revoked: false, created_by: 'Carlos Mendoza' },
      { document_id: sheetId, token: 'demo-sheet-edit', permission: 'editor', revoked: false, created_by: 'Ana García' },
      { document_id: projId, token: 'demo-proj-edit', permission: 'editor', revoked: false, created_by: 'Ana García' },
    ],
  });

  await sbFetch('calendar_events', {
    method: 'POST',
    body: [
      { document_id: calId, title: 'Reunión semanal de socios', start_iso: '2026-12-14T10:00:00', end_iso: '2026-12-14T11:30:00', all_day: false, recurrence: 'weekly', color: '#1a73e8', category: 'Reunión', description: 'Revisión de métricas y roadmap Q1.', location: 'Sala Virtual / Meet', assignees: ['Ana García', 'Carlos Mendoza'], links: ['https://meet.ejemplo.com/socios'], reminder_minutes: 15 },
      { document_id: calId, title: 'Entrega de propuesta comercial', start_iso: '2026-12-15T15:00:00', end_iso: '2026-12-15T16:00:00', all_day: false, recurrence: 'none', color: '#d93025', category: 'Entrega', description: 'Enviar PDF final al cliente corporativo.', location: 'Oficina Central', assignees: ['Ana García'], links: [], reminder_minutes: 30 },
      { document_id: calSharedId, title: 'Cierre fiscal mensual', start_iso: '2026-12-18T09:00:00', end_iso: '2026-12-18T18:00:00', all_day: true, recurrence: 'monthly', color: '#0f9d58', category: 'Hito', description: 'Conciliación bancaria y reportes.', location: 'Remoto', assignees: ['Carlos Mendoza', 'Sofía Ruiz'], links: [], reminder_minutes: 60 },
    ],
  });

  const tab1Id = crypto.randomUUID();
  await sbFetch('spreadsheet_tabs', {
    method: 'POST',
    body: [
      { id: tab1Id, document_id: sheetId, name: 'Resumen Q4', position: 0, col_widths: { 0: 170, 1: 110, 2: 110, 3: 110, 4: 120, 5: 135 }, row_heights: {}, merges: [] },
      { document_id: sheetId, name: 'Gastos Operativos', position: 1, col_widths: {}, row_heights: {}, merges: [] },
    ],
  });

  await sbFetch('spreadsheet_cells', {
    method: 'POST',
    body: [
      { tab_id: tab1Id, cell_key: 'A1', raw_value: 'Concepto', format: { bold: true, bg: '#e8f0fe', color: '#1a73e8', align: 'left' } },
      { tab_id: tab1Id, cell_key: 'B1', raw_value: 'Octubre', format: { bold: true, bg: '#e8f0fe', color: '#1a73e8', align: 'right' } },
      { tab_id: tab1Id, cell_key: 'C1', raw_value: 'Noviembre', format: { bold: true, bg: '#e8f0fe', color: '#1a73e8', align: 'right' } },
      { tab_id: tab1Id, cell_key: 'D1', raw_value: 'Diciembre', format: { bold: true, bg: '#e8f0fe', color: '#1a73e8', align: 'right' } },
      { tab_id: tab1Id, cell_key: 'E1', raw_value: 'Total', format: { bold: true, bg: '#d2e3fc', color: '#174ea6', align: 'right' } },
      { tab_id: tab1Id, cell_key: 'A2', raw_value: 'Suscripciones SaaS', format: { align: 'left' } },
      { tab_id: tab1Id, cell_key: 'B2', raw_value: '12500', format: { numFmt: 'currency', align: 'right' } },
      { tab_id: tab1Id, cell_key: 'C2', raw_value: '14800', format: { numFmt: 'currency', align: 'right' } },
      { tab_id: tab1Id, cell_key: 'D2', raw_value: '18200', format: { numFmt: 'currency', align: 'right' } },
      { tab_id: tab1Id, cell_key: 'E2', raw_value: '', formula: '=SUM(B2:D2)', format: { bold: true, numFmt: 'currency', align: 'right' } },
    ],
  });

  const proj2Id = crypto.randomUUID();
  const proj3Id = crypto.randomUUID();
  await sbFetch('documents', {
    method: 'POST',
    body: [
      { id: proj2Id, type: 'project', title: 'Rediseño de Marca 2027', owner_name: 'Carlos Mendoza', collab_status: 'active', is_trashed: false },
      { id: proj3Id, type: 'project', title: 'Migración a la Nube', owner_name: 'Ana García', collab_status: 'active', is_trashed: false },
    ],
  });
  await sbFetch('projects', {
    method: 'POST',
    body: [
      {
        document_id: projId,
        description: 'Coordinación integral de lanzamiento comercial y agenda.',
        status: 'En curso',
        team: { estimated_date: '2026-12-28', completed_date: null, steps: [{ id: 'st-1', title: 'Definir lista de socios beta', done: true }, { id: 'st-2', title: 'Configurar dominio y SSL', done: false }, { id: 'st-3', title: 'Enviar invitaciones de lanzamiento', done: false }] },
        linked_calendar_id: calSharedId,
      },
      {
        document_id: proj2Id,
        description: 'Actualizar identidad visual y materiales de presentación.',
        status: 'Sin empezar',
        team: { estimated_date: '2027-01-15', completed_date: null, steps: [] },
      },
      {
        document_id: proj3Id,
        description: 'Traslado de base de datos y servidor en tiempo real.',
        status: 'Finalizado',
        team: { estimated_date: '2026-12-10', completed_date: '2026-12-12', steps: [{ id: 'st-4', title: 'Respaldo completo', done: true }, { id: 'st-5', title: 'Pruebas de conexión', done: true }] },
      },
    ],
  });
}

async function checkToken(token, docId = null) {
  if (!token) return null;
  const rows = await sbFetch(`share_links?token=eq.${encodeURIComponent(token)}&revoked=eq.false&limit=1`, { prefer: null });
  if (!rows || !rows.length) return null;
  const sl = rows[0];
  if (docId && sl.document_id !== docId) return null;
  return sl;
}

async function addHistory(document_id, entity_type, entity_id, action, summary, user_name) {
  await sbFetch('change_history', {
    method: 'POST',
    body: { document_id, entity_type, entity_id: String(entity_id), action, summary, user_name },
  }).catch(() => {});
}

async function dbCallSupabase(req) {
  try {
    await seedIfEmpty();
    const { action, payload = {}, token } = req;
    const userName = payload.userName || req.userName || 'Invitado';

    if (action === 'bootstrap') {
      if (token) {
        const sl = await checkToken(token);
        if (!sl) return { ok: false, error: 'Enlace inválido o revocado', code: 403 };
        const docId = sl.document_id;
        const [docs, events, sheets, projects, history, links] = await Promise.all([
          sbFetch(`documents?id=eq.${docId}&is_trashed=eq.false`, { prefer: null }),
          sbFetch(`calendar_events?document_id=eq.${docId}`, { prefer: null }),
          sbFetch(`spreadsheet_tabs?document_id=eq.${docId}&order=position.asc`, { prefer: null }),
          sbFetch(`projects?document_id=eq.${docId}`, { prefer: null }),
          sbFetch(`change_history?document_id=eq.${docId}&order=created_at.desc&limit=80`, { prefer: null }),
          sl.permission === 'admin' ? sbFetch(`share_links?document_id=eq.${docId}`, { prefer: null }) : Promise.resolve([sl]),
        ]);
        const tabIds = sheets.map((s) => s.id);
        const cells = tabIds.length ? await sbFetch(`spreadsheet_cells?tab_id=in.(${tabIds.join(',')})`, { prefer: null }) : [];
        return {
          ok: true,
          data: {
            documents: docs.map((d) => ({ ...d, is_trashed: d.is_trashed ? 1 : 0 })),
            events: events.map(mapEventOut),
            sheets: sheets.map((s) => ({ ...mapTabOut(s), row_count: s.row_count || 30, col_count: s.col_count || 14 })),
            cells: cells.map(mapCellOut),
            projects: projects.map(mapProjectOut),
            history,
            shareLinks: links.map((l) => ({ ...l, revoked: l.revoked ? 1 : 0 })),
            activePermission: sl.permission,
            scopedDocId: docId,
          },
        };
      }
      const [docs, events, sheets, cells, projects, history, links] = await Promise.all([
        sbFetch('documents?order=updated_at.desc', { prefer: null }),
        sbFetch('calendar_events', { prefer: null }),
        sbFetch('spreadsheet_tabs?order=position.asc', { prefer: null }),
        sbFetch('spreadsheet_cells', { prefer: null }),
        sbFetch('projects', { prefer: null }),
        sbFetch('change_history?order=created_at.desc&limit=120', { prefer: null }),
        sbFetch('share_links', { prefer: null }),
      ]);
      return {
        ok: true,
        data: {
          documents: docs.map((d) => ({ ...d, is_trashed: d.is_trashed ? 1 : 0 })),
          events: events.map(mapEventOut),
          sheets: sheets.map((s) => ({ ...mapTabOut(s), row_count: s.row_count || 30, col_count: s.col_count || 14 })),
          cells: cells.map(mapCellOut),
          projects: projects.map(mapProjectOut),
          history,
          shareLinks: links.map((l) => ({ ...l, revoked: l.revoked ? 1 : 0 })),
          activePermission: 'admin',
          scopedDocId: null,
        },
      };
    }

    const requireEdit = async (docId) => {
      if (!token) return 'admin';
      const sl = await checkToken(token, docId);
      if (!sl) return null;
      return sl.permission === 'admin' || sl.permission === 'editor' ? sl.permission : false;
    };

    if (action === 'create_document') {
      if (token) return { ok: false, error: 'Solo administradores pueden crear documentos raíz', code: 403 };
      const docId = crypto.randomUUID();
      const [doc] = await sbFetch('documents', { method: 'POST', body: { id: docId, type: payload.type, title: payload.title, owner_name: userName, collab_status: 'active', is_trashed: false } });
      const tok = crypto.randomBytes(12).toString('hex');
      await sbFetch('share_links', { method: 'POST', body: { document_id: docId, token: tok, permission: 'editor', revoked: false, created_by: userName } });
      if (payload.type === 'spreadsheet') {
        await sbFetch('spreadsheet_tabs', { method: 'POST', body: { document_id: docId, name: 'Hoja 1', position: 0, col_widths: {}, row_heights: {}, merges: [] } });
      } else if (payload.type === 'project') {
        await sbFetch('projects', { method: 'POST', body: { document_id: docId, description: payload.description || '', status: 'En progreso', team: [userName] } });
      }
      await addHistory(docId, 'document', docId, 'create', `Creó ${payload.title}`, userName);
      return { ok: true, docId: doc.id, token: tok };
    }

    if (action === 'trash_document') {
      await sbFetch(`documents?id=eq.${payload.id}`, { method: 'PATCH', body: { is_trashed: !!payload.trashed, updated_at: new Date().toISOString() } });
      return { ok: true };
    }

    if (action === 'delete_document_forever') {
      await sbFetch(`documents?id=eq.${payload.id}`, { method: 'DELETE', prefer: null });
      return { ok: true };
    }

    if (action === 'create_share_link') {
      const tok = crypto.randomBytes(12).toString('hex');
      const [link] = await sbFetch('share_links', { method: 'POST', body: { document_id: payload.document_id, token: tok, permission: payload.permission || 'editor', revoked: false, created_by: userName } });
      return { ok: true, link: { ...link, revoked: 0 } };
    }

    if (action === 'revoke_share_link') {
      await sbFetch(`share_links?id=eq.${payload.id}`, { method: 'PATCH', body: { revoked: true } });
      return { ok: true };
    }

    if (action === 'upsert_event') {
      const ev = payload.event;
      if (!(await requireEdit(ev.document_id))) return { ok: false, error: 'Sin permisos de edición', code: 403 };
      const body = {
        document_id: ev.document_id,
        title: ev.title,
        start_iso: ev.start_iso,
        end_iso: ev.end_iso,
        all_day: !!ev.all_day,
        recurrence: ev.recurrence || 'none',
        color: ev.color || '#1a73e8',
        category: ev.category || 'Reunión',
        description: ev.description || '',
        location: ev.location || '',
        assignees: ev.assignees || [],
        links: ev.links || [],
        reminder_minutes: ev.reminder_minutes ?? 15,
        updated_by: userName,
        updated_at: new Date().toISOString(),
      };
      let saved;
      if (ev.id) {
        [saved] = await sbFetch(`calendar_events?id=eq.${ev.id}`, { method: 'PATCH', body });
      } else {
        [saved] = await sbFetch('calendar_events', { method: 'POST', body });
      }
      await addHistory(ev.document_id, 'event', saved.id, ev.id ? 'update' : 'create', `${ev.id ? 'Actualizó' : 'Creó'} evento '${saved.title}'`, userName);
      return { ok: true, event: mapEventOut(saved), document_id: ev.document_id };
    }

    if (action === 'delete_event') {
      await sbFetch(`calendar_events?id=eq.${payload.id}`, { method: 'DELETE', prefer: null });
      return { ok: true, id: payload.id };
    }

    if (action === 'upsert_cells') {
      const tabs = await sbFetch(`spreadsheet_tabs?id=eq.${payload.sheet_id}&limit=1`, { prefer: null });
      if (!tabs.length) return { ok: false, error: 'Hoja no encontrada', code: 404 };
      const docId = tabs[0].document_id;
      if (!(await requireEdit(docId))) return { ok: false, error: 'Sin permisos de edición', code: 403 };
      const rows = (payload.cells || []).map((c) => ({
        tab_id: payload.sheet_id,
        cell_key: c.cell_key,
        raw_value: String(c.value ?? ''),
        formula: c.formula || null,
        format: c.format || {},
        updated_by: userName,
        updated_at: new Date().toISOString(),
      }));
      const saved = await sbFetch('spreadsheet_cells?on_conflict=tab_id,cell_key', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: rows,
      });
      await addHistory(docId, 'cell', payload.sheet_id, 'update', `Editó ${rows.map((r) => r.cell_key).slice(0, 3).join(', ')}`, userName);
      return { ok: true, sheet_id: payload.sheet_id, document_id: docId, cells: saved.map(mapCellOut) };
    }

    if (action === 'upsert_sheet_meta') {
      const sh = payload.sheet;
      if (!(await requireEdit(sh.document_id))) return { ok: false, error: 'Sin permisos', code: 403 };
      const body = { document_id: sh.document_id, name: sh.name, position: sh.position ?? 0, col_widths: sh.col_widths || {}, row_heights: sh.row_heights || {}, merges: sh.merges || [] };
      let saved;
      if (sh.id) [saved] = await sbFetch(`spreadsheet_tabs?id=eq.${sh.id}`, { method: 'PATCH', body });
      else [saved] = await sbFetch('spreadsheet_tabs', { method: 'POST', body });
      return { ok: true, sheet: { ...mapTabOut(saved), row_count: 30, col_count: 14 }, document_id: sh.document_id };
    }

    if (action === 'upsert_project_item') {
      const p = payload.project;
      let docId = p.document_id;
      let docRow;
      if (docId) {
        if (!(await requireEdit(docId))) return { ok: false, error: 'Sin permisos de edición', code: 403 };
        [docRow] = await sbFetch(`documents?id=eq.${docId}`, { method: 'PATCH', body: { title: p.title, updated_at: new Date().toISOString() } });
      } else {
        docId = crypto.randomUUID();
        [docRow] = await sbFetch('documents', { method: 'POST', body: { id: docId, type: 'project', title: p.title, owner_name: userName, collab_status: 'active', is_trashed: false } });
        const tok = crypto.randomBytes(12).toString('hex');
        await sbFetch('share_links', { method: 'POST', body: { document_id: docId, token: tok, permission: 'editor', revoked: false, created_by: userName } });
      }
      const meta = { estimated_date: p.estimated_date || null, completed_date: p.completed_date || null, steps: p.steps || [] };
      const existingProj = await sbFetch(`projects?document_id=eq.${docId}&limit=1`, { prefer: null });
      let projRow;
      if (existingProj.length) {
        [projRow] = await sbFetch(`projects?document_id=eq.${docId}`, { method: 'PATCH', body: { description: p.description || '', status: p.status || 'Sin empezar', team: meta } });
      } else {
        [projRow] = await sbFetch('projects', { method: 'POST', body: { document_id: docId, description: p.description || '', status: p.status || 'Sin empezar', team: meta } });
      }
      await addHistory(docId, 'project', docId, 'update', `Actualizó proyecto '${p.title}'`, userName);
      return { ok: true, document: { ...docRow, is_trashed: docRow.is_trashed ? 1 : 0 }, project: mapProjectOut(projRow), document_id: docId };
    }

    if (action === 'delete_project_item') {
      if (!(await requireEdit(payload.document_id))) return { ok: false, error: 'Sin permisos', code: 403 };
      await sbFetch(`documents?id=eq.${payload.document_id}`, { method: 'DELETE', prefer: null });
      return { ok: true, document_id: payload.document_id };
    }

    return { ok: false, error: 'Acción desconocida', code: 400 };
  } catch (e) {
    return { ok: false, error: e.message, code: 500 };
  }
}

module.exports = { dbCallSupabase };
