# EspacioSync — Plataforma Colaborativa de Calendario y Hojas de Cálculo

Aplicación web Full Stack inspirada en la experiencia de Google Workspace, con calendario funcional, hojas de cálculo con fórmulas, enlaces compartidos con control de permisos y sincronización en tiempo real.

## Requisitos
- **Node.js** 18+
- **Python** 3.10+ (incluye `sqlite3` nativo, sin dependencias externas requeridas)

## Ejecución local inmediata (Sin `npm install`)
```bash
node server.js
```
Abre `http://localhost:3000` en dos pestañas o navegadores diferentes.
- Para probar acceso directo mediante enlace compartido de edición:
  - Calendario: `http://localhost:3000/?token=demo-cal-edit`
  - Hoja de cálculo: `http://localhost:3000/?token=demo-sheet-edit`

## Prueba automatizada de colaboración en tiempo real
```bash
node test_collab.js
```
Verifica conexión simultánea por WebSocket de dos socios, sincronización instantánea de celdas y eventos, y persistencia en SQLite tras reinicio.

## Despliegue con Supabase (PostgreSQL + Realtime + RLS)
El archivo `supabase/schema.sql` incluye el esquema completo de tablas, publicación `supabase_realtime` y políticas de seguridad Row Level Security (RLS) basadas en tokens `x-share-token`.
