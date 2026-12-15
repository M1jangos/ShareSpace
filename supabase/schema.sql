-- EspacioSync: Esquema PostgreSQL / Supabase con Realtime y Políticas RLS
-- Ejecuta este script en el SQL Editor de tu proyecto Supabase

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Documentos principales (Calendarios, Hojas de cálculo, Proyectos)
CREATE TABLE IF NOT EXISTS documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL CHECK (type IN ('calendar', 'spreadsheet', 'project')),
  title TEXT NOT NULL,
  owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  owner_name TEXT NOT NULL DEFAULT 'Propietario',
  collab_status TEXT NOT NULL DEFAULT 'active' CHECK (collab_status IN ('active', 'private', 'archived')),
  is_trashed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Enlaces compartidos con tokens seguros y control de permisos
CREATE TABLE IF NOT EXISTS share_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(24), 'hex'),
  permission TEXT NOT NULL DEFAULT 'editor' CHECK (permission IN ('admin', 'editor', 'reader')),
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT NOT NULL DEFAULT 'Propietario',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Eventos de Calendario
CREATE TABLE IF NOT EXISTS calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  start_iso TIMESTAMPTZ NOT NULL,
  end_iso TIMESTAMPTZ NOT NULL,
  all_day BOOLEAN NOT NULL DEFAULT FALSE,
  recurrence TEXT NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  color TEXT NOT NULL DEFAULT '#1a73e8',
  category TEXT NOT NULL DEFAULT 'Reunión',
  description TEXT DEFAULT '',
  location TEXT DEFAULT '',
  assignees JSONB NOT NULL DEFAULT '[]'::jsonb,
  links JSONB NOT NULL DEFAULT '[]'::jsonb,
  reminder_minutes INTEGER DEFAULT 15,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL DEFAULT 'Sistema',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Pestañas de Hojas de Cálculo
CREATE TABLE IF NOT EXISTS spreadsheet_tabs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Hoja 1',
  position INTEGER NOT NULL DEFAULT 0,
  col_widths JSONB NOT NULL DEFAULT '{}'::jsonb,
  row_heights JSONB NOT NULL DEFAULT '{}'::jsonb,
  merges JSONB NOT NULL DEFAULT '[]'::jsonb
);

-- 5. Celdas de Hojas de Cálculo
CREATE TABLE IF NOT EXISTS spreadsheet_cells (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tab_id UUID NOT NULL REFERENCES spreadsheet_tabs(id) ON DELETE CASCADE,
  cell_key TEXT NOT NULL,
  raw_value TEXT NOT NULL DEFAULT '',
  formula TEXT DEFAULT NULL,
  format JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL DEFAULT 'Sistema',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tab_id, cell_key)
);

-- 6. Proyectos
CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'En progreso',
  team JSONB NOT NULL DEFAULT '[]'::jsonb,
  linked_calendar_id UUID REFERENCES documents(id) ON DELETE SET NULL,
  linked_sheet_id UUID REFERENCES documents(id) ON DELETE SET NULL
);

-- 7. Historial de cambios y auditoría
CREATE TABLE IF NOT EXISTS change_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  user_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER PUBLICATION supabase_realtime ADD TABLE documents, calendar_events, spreadsheet_tabs, spreadsheet_cells, change_history;

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE spreadsheet_tabs ENABLE ROW LEVEL SECURITY;
ALTER TABLE spreadsheet_cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE change_history ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION current_share_permission(doc_uuid UUID)
RETURNS TEXT AS $$
DECLARE
  tok TEXT;
  perm TEXT;
BEGIN
  tok := current_setting('request.headers', true)::json->>'x-share-token';
  IF tok IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT permission INTO perm
  FROM share_links
  WHERE document_id = doc_uuid AND token = tok AND revoked = FALSE
  LIMIT 1;
  RETURN perm;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE POLICY "Acceso lectura documentos por propietario o token"
  ON documents FOR SELECT
  USING (auth.uid() = owner_id OR current_share_permission(id) IS NOT NULL);

CREATE POLICY "Edicion documentos por propietario o token admin/editor"
  ON documents FOR UPDATE
  USING (auth.uid() = owner_id OR current_share_permission(id) IN ('admin', 'editor'));

CREATE POLICY "Lectura eventos"
  ON calendar_events FOR SELECT
  USING (current_share_permission(document_id) IS NOT NULL OR EXISTS (SELECT 1 FROM documents d WHERE d.id = document_id AND d.owner_id = auth.uid()));

CREATE POLICY "Escritura eventos"
  ON calendar_events FOR ALL
  USING (current_share_permission(document_id) IN ('admin', 'editor') OR EXISTS (SELECT 1 FROM documents d WHERE d.id = document_id AND d.owner_id = auth.uid()));

CREATE POLICY "Lectura celdas"
  ON spreadsheet_cells FOR SELECT
  USING (EXISTS (SELECT 1 FROM spreadsheet_tabs t WHERE t.id = tab_id AND (current_share_permission(t.document_id) IS NOT NULL OR EXISTS (SELECT 1 FROM documents d WHERE d.id = t.document_id AND d.owner_id = auth.uid()))));

CREATE POLICY "Escritura celdas"
  ON spreadsheet_cells FOR ALL
  USING (EXISTS (SELECT 1 FROM spreadsheet_tabs t WHERE t.id = tab_id AND (current_share_permission(t.document_id) IN ('admin', 'editor') OR EXISTS (SELECT 1 FROM documents d WHERE d.id = t.document_id AND d.owner_id = auth.uid()))));
