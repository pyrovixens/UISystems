# IUP Sistema · Gestión Operativa, Inventarios y Control

Sistema web full-stack para gestión de cuarteles, unidades/vehículos, inventarios por cajonera, chequeos y cuadraturas, fallas con medidas sugeridas, escalamiento a Supervisor, personal, dotaciones, vestimenta, roles/permisos, importación/exportación Excel y actas en PDF.

Soporta **SQLite local** por defecto y **Supabase (PostgreSQL)** automáticamente al definir `DATABASE_URL`.

## Requisitos
- Node.js 22.5+ (recomendado **Node 24**).
- Opcional: cuenta en **Supabase** (PostgreSQL) para persistencia en la nube.

## Instalación y ejecución local
```bash
npm run install:all

# Producción local (UI + API en http://localhost:5001)
npm run prod

# Si frontend/dist ya está compilado:
npm start

# Desarrollo (2 terminales)
npm run dev:backend      # API en http://localhost:5001
npm run dev:frontend     # UI en http://localhost:5173 (proxy a :5001)
```

Al primer inicio se crea la base local `backend/data/postura.db` con datos iniciales.
**Usuario inicial:** `admin` / `admin123` (cámbielo en *Mi perfil*).

---

## Conectar con Supabase (PostgreSQL)

1. Cree un proyecto en [Supabase](https://supabase.com).
2. En **Project Settings → Database → Connect**, copie la cadena de conexión **Session pooler** (puerto `5432`, IPv4 compatible):
   ```env
   DATABASE_URL=postgresql://postgres.[PROJECT-REF]:[PASSWORD]@aws-0-[REGION].pooler.supabase.com:5432/postgres
   DB_SSL=true
   ```
3. Pegue `DATABASE_URL` en su archivo `.env` (basado en `.env.example`).
4. **Esquema SQL**:
   - Al iniciar el servidor con `DATABASE_URL`, las tablas, índices y políticas RLS de `supabase/schema.sql` se aplican automáticamente.
   - También puede ejecutar manualmente `supabase/schema.sql` en el **SQL Editor** de Supabase si prefiere crear el esquema antes.
5. **Migrar sus datos locales existentes a Supabase** (opcional):
   ```bash
   npm run migrate:supabase
   ```
   Esto copia todas las tablas de `backend/data/postura.db` a Supabase preservando IDs y sincronizando las secuencias `BIGSERIAL`. Si el destino ya tiene datos y desea sobrescribirlo, use `npm run migrate:supabase -- --force`.
6. Verifique en `GET http://localhost:5001/api/health` que responda `"db_engine": "postgres"`.

> **Seguridad RLS:** `supabase/schema.sql` habilita *Row Level Security* en todas las tablas para bloquear acceso público directo desde las APIs de PostgREST (`anon` / `authenticated`), manteniendo el acceso controlado exclusivamente desde el backend con JWT y sesiones en servidor.

---

## Subir a GitHub

El archivo `.gitignore` protege automáticamente `.env`, `backend/data/`, `backend/backups/`, `node_modules/` y `frontend/dist/` para que nunca se suban secretos ni bases de datos locales.

```bash
# 1. Revisar archivos listos para versionar
git status

# 2. Crear el primer commit
git add .
git commit -m "chore: preparar IUP Sistema para GitHub y Supabase"

# 3. Vincular con su repositorio en GitHub y subir
git remote add origin https://github.com/<TU-USUARIO>/<TU-REPO>.git
git push -u origin main
```

El repositorio incluye integración continua en `.github/workflows/ci.yml` (compila el frontend y ejecuta `npm test` en Node 24 en cada *push* o *Pull Request* a `main`).

---

## Producción con Docker
```bash
docker compose up -d --build
# Disponible en http://localhost:5001 (healthcheck en /api/health)
```
Si `DATABASE_URL` está configurado en `.env`, el contenedor se conecta automáticamente a Supabase; si no, utiliza el volumen local SQLite.

## Respaldos y pruebas
- Respaldo local SQLite (con rotación según `BACKUP_KEEP`): `npm run backup`
- Pruebas automatizadas: `npm test`
- Salud del servicio: `GET http://localhost:5001/api/health`
