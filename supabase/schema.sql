-- ============================================================================
-- IUP Sistema · Esquema PostgreSQL para Supabase
-- Puede ejecutarse directamente en Supabase SQL Editor o automáticamente al
-- iniciar el backend con DATABASE_URL configurado.
-- ============================================================================

CREATE TABLE IF NOT EXISTS roles (
  id BIGSERIAL PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE,
  descripcion TEXT,
  sistema INTEGER DEFAULT 0,
  ramas_json TEXT,
  acceso_global INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS permisos (
  rol_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  modulo TEXT NOT NULL,
  leer INTEGER DEFAULT 0,
  escribir INTEGER DEFAULT 0,
  modificar INTEGER DEFAULT 0,
  borrar INTEGER DEFAULT 0,
  PRIMARY KEY (rol_id, modulo)
);

CREATE TABLE IF NOT EXISTS cuarteles (
  id BIGSERIAL PRIMARY KEY,
  codigo TEXT UNIQUE,
  nombre TEXT NOT NULL,
  direccion TEXT,
  telefono TEXT
);

CREATE TABLE IF NOT EXISTS personal (
  id BIGSERIAL PRIMARY KEY,
  rut TEXT UNIQUE,
  nombre TEXT NOT NULL,
  apellido TEXT,
  cargo TEXT,
  rango TEXT,
  cuartel_id BIGINT REFERENCES cuarteles(id) ON DELETE SET NULL,
  telefono TEXT,
  email TEXT,
  activo INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS usuarios (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  nombre TEXT,
  rol_id BIGINT REFERENCES roles(id) ON DELETE SET NULL,
  personal_id BIGINT REFERENCES personal(id) ON DELETE SET NULL,
  cuartel_id BIGINT REFERENCES cuarteles(id) ON DELETE SET NULL,
  activo INTEGER DEFAULT 1,
  ultimo_acceso TEXT,
  intentos_fallidos INTEGER DEFAULT 0,
  bloqueado_hasta TEXT
);

CREATE TABLE IF NOT EXISTS unidades (
  id BIGSERIAL PRIMARY KEY,
  cuartel_id BIGINT REFERENCES cuarteles(id) ON DELETE SET NULL,
  codigo TEXT UNIQUE,
  nombre TEXT NOT NULL,
  tipo TEXT DEFAULT 'vehiculo',
  patente TEXT,
  estado TEXT DEFAULT 'operativa',
  observaciones TEXT
);

CREATE TABLE IF NOT EXISTS implementos (
  id BIGSERIAL PRIMARY KEY,
  codigo TEXT UNIQUE,
  nombre TEXT NOT NULL,
  categoria TEXT DEFAULT 'herramienta',
  descripcion TEXT,
  vida_util_meses INTEGER,
  extras_json TEXT
);

CREATE TABLE IF NOT EXISTS inventario (
  id BIGSERIAL PRIMARY KEY,
  unidad_id BIGINT NOT NULL REFERENCES unidades(id) ON DELETE CASCADE,
  implemento_id BIGINT NOT NULL REFERENCES implementos(id) ON DELETE CASCADE,
  cantidad_esperada INTEGER DEFAULT 1,
  cantidad_actual INTEGER DEFAULT 1,
  numero_serie TEXT,
  estado TEXT DEFAULT 'bueno',
  fecha_vencimiento TEXT,
  ubicacion TEXT,
  extras_json TEXT
);

CREATE TABLE IF NOT EXISTS dotaciones (
  id BIGSERIAL PRIMARY KEY,
  unidad_id BIGINT REFERENCES unidades(id) ON DELETE SET NULL,
  personal_id BIGINT NOT NULL REFERENCES personal(id) ON DELETE CASCADE,
  cuartel_id BIGINT REFERENCES cuarteles(id) ON DELETE SET NULL,
  clave TEXT,
  turno TEXT,
  funcion TEXT,
  estado_faena TEXT DEFAULT 'En turno',
  fecha_inicio TEXT,
  fecha_fin TEXT
);

CREATE TABLE IF NOT EXISTS prenda_tipos (
  id BIGSERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  parent_id BIGINT REFERENCES prenda_tipos(id) ON DELETE CASCADE,
  orden INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS prendas (
  id BIGSERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  tipo TEXT,
  sublinea TEXT,
  marca TEXT,
  modelo TEXT,
  descripcion TEXT,
  vida_util_meses INTEGER
);

CREATE TABLE IF NOT EXISTS vestimenta (
  id BIGSERIAL PRIMARY KEY,
  personal_id BIGINT NOT NULL REFERENCES personal(id) ON DELETE CASCADE,
  prenda_id BIGINT NOT NULL REFERENCES prendas(id) ON DELETE CASCADE,
  talla TEXT,
  modelo TEXT,
  cantidad INTEGER DEFAULT 1,
  fecha_entrega TEXT,
  fecha_vencimiento TEXT,
  estado TEXT DEFAULT 'bueno'
);

CREATE TABLE IF NOT EXISTS chequeos (
  id BIGSERIAL PRIMARY KEY,
  unidad_id BIGINT NOT NULL REFERENCES unidades(id) ON DELETE CASCADE,
  usuario_id BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  tipo TEXT DEFAULT 'chequeo',
  fecha TEXT,
  resultado TEXT,
  observaciones TEXT
);

CREATE TABLE IF NOT EXISTS chequeo_detalle (
  id BIGSERIAL PRIMARY KEY,
  chequeo_id BIGINT NOT NULL REFERENCES chequeos(id) ON DELETE CASCADE,
  inventario_id BIGINT REFERENCES inventario(id) ON DELETE SET NULL,
  implemento TEXT,
  cantidad_esperada INTEGER,
  cantidad_contada INTEGER,
  estado TEXT,
  observacion TEXT,
  ubicacion_anterior TEXT,
  ubicacion_nueva TEXT
);

CREATE TABLE IF NOT EXISTS reglas_medidas (
  id BIGSERIAL PRIMARY KEY,
  categoria TEXT NOT NULL DEFAULT '*',
  severidad TEXT NOT NULL DEFAULT '*',
  medida TEXT NOT NULL,
  estado_unidad TEXT
);

CREATE TABLE IF NOT EXISTS fallas (
  id BIGSERIAL PRIMARY KEY,
  unidad_id BIGINT NOT NULL REFERENCES unidades(id) ON DELETE CASCADE,
  inventario_id BIGINT REFERENCES inventario(id) ON DELETE SET NULL,
  chequeo_id BIGINT REFERENCES chequeos(id) ON DELETE SET NULL,
  categoria TEXT DEFAULT 'otro',
  severidad TEXT DEFAULT 'media',
  titulo TEXT NOT NULL,
  descripcion TEXT,
  medida_sugerida TEXT,
  estado TEXT DEFAULT 'abierta',
  reportado_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha TEXT,
  fecha_cierre TEXT,
  resolucion TEXT
);

CREATE TABLE IF NOT EXISTS auditoria (
  id BIGSERIAL PRIMARY KEY,
  usuario_id BIGINT,
  username TEXT,
  accion TEXT,
  modulo TEXT,
  registro_id BIGINT,
  detalle TEXT,
  fecha TEXT
);

CREATE TABLE IF NOT EXISTS revisiones (
  id BIGSERIAL PRIMARY KEY,
  tipo TEXT NOT NULL,
  prioridad TEXT DEFAULT 'media',
  unidad_id BIGINT REFERENCES unidades(id) ON DELETE SET NULL,
  referencia_modulo TEXT,
  referencia_id BIGINT,
  titulo TEXT NOT NULL,
  resumen TEXT,
  detalle_json TEXT,
  reportado_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  reportado_nombre TEXT,
  reportado_rol TEXT,
  fecha TEXT,
  estado TEXT DEFAULT 'pendiente',
  revisado_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha_revision TEXT,
  comentario_supervisor TEXT
);

CREATE TABLE IF NOT EXISTS notificaciones (
  id BIGSERIAL PRIMARY KEY,
  usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  revision_id BIGINT REFERENCES revisiones(id) ON DELETE SET NULL,
  titulo TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  estado_anterior TEXT,
  estado_nuevo TEXT,
  leida INTEGER DEFAULT 0,
  fecha TEXT
);

CREATE TABLE IF NOT EXISTS inventario_campos (
  id BIGSERIAL PRIMARY KEY,
  ambito TEXT NOT NULL,
  clave TEXT NOT NULL,
  etiqueta TEXT NOT NULL,
  tipo TEXT DEFAULT 'text',
  opciones TEXT,
  visible INTEGER DEFAULT 1,
  orden INTEGER DEFAULT 0,
  sistema INTEGER DEFAULT 0,
  UNIQUE(ambito, clave)
);

CREATE TABLE IF NOT EXISTS sesiones (
  jti TEXT PRIMARY KEY,
  usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  ip TEXT,
  user_agent TEXT,
  creada TEXT,
  ultima_actividad BIGINT NOT NULL,
  revocada INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS inventario_epp (
  id BIGSERIAL PRIMARY KEY,
  prenda_id BIGINT NOT NULL REFERENCES prendas(id) ON DELETE CASCADE,
  talla TEXT NOT NULL DEFAULT '',
  stock_bodega INTEGER NOT NULL DEFAULT 0 CHECK (stock_bodega >= 0),
  stock_minimo INTEGER NOT NULL DEFAULT 0 CHECK (stock_minimo >= 0),
  ubicacion TEXT,
  observaciones TEXT,
  actualizado TEXT,
  UNIQUE(prenda_id, talla)
);

CREATE TABLE IF NOT EXISTS epp_movimientos (
  id BIGSERIAL PRIMARY KEY,
  inventario_epp_id BIGINT REFERENCES inventario_epp(id) ON DELETE SET NULL,
  prenda_id BIGINT NOT NULL REFERENCES prendas(id) ON DELETE CASCADE,
  talla TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL,
  cantidad INTEGER NOT NULL,
  stock_anterior INTEGER NOT NULL DEFAULT 0,
  stock_nuevo INTEGER NOT NULL DEFAULT 0,
  personal_id BIGINT REFERENCES personal(id) ON DELETE SET NULL,
  vestimenta_id BIGINT REFERENCES vestimenta(id) ON DELETE SET NULL,
  usuario_id BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  motivo TEXT,
  fecha TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS epp_cuadraturas (
  id BIGSERIAL PRIMARY KEY,
  usuario_id BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha TEXT NOT NULL,
  resultado TEXT DEFAULT 'conforme',
  total_items INTEGER DEFAULT 0,
  items_con_diferencia INTEGER DEFAULT 0,
  total_bodega_esperado INTEGER DEFAULT 0,
  total_bodega_contado INTEGER DEFAULT 0,
  total_entregado_personal INTEGER DEFAULT 0,
  observaciones TEXT
);

CREATE TABLE IF NOT EXISTS epp_cuadratura_detalle (
  id BIGSERIAL PRIMARY KEY,
  cuadratura_id BIGINT NOT NULL REFERENCES epp_cuadraturas(id) ON DELETE CASCADE,
  inventario_epp_id BIGINT REFERENCES inventario_epp(id) ON DELETE SET NULL,
  prenda_id BIGINT REFERENCES prendas(id) ON DELETE SET NULL,
  prenda TEXT NOT NULL,
  tipo_linea TEXT,
  talla TEXT NOT NULL DEFAULT '',
  stock_esperado INTEGER NOT NULL DEFAULT 0,
  stock_contado INTEGER NOT NULL DEFAULT 0,
  diferencia INTEGER NOT NULL DEFAULT 0,
  entregado_personal INTEGER NOT NULL DEFAULT 0,
  observacion TEXT
);

CREATE TABLE IF NOT EXISTS epp_entregas (
  id BIGSERIAL PRIMARY KEY,
  personal_id BIGINT NOT NULL REFERENCES personal(id) ON DELETE CASCADE,
  entregado_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  entregado_nombre TEXT,
  entregado_rol TEXT,
  fecha_entrega TEXT NOT NULL,
  observaciones TEXT,
  estado TEXT NOT NULL DEFAULT 'pendiente_firma',
  firma_nombre TEXT,
  firma_rut TEXT,
  firma_imagen TEXT,
  firmado_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha_firma TEXT,
  observacion_revision TEXT,
  revisado_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  revisado_nombre TEXT,
  fecha_revision TEXT,
  comentario_personal TEXT
);

CREATE TABLE IF NOT EXISTS epp_entrega_items (
  id BIGSERIAL PRIMARY KEY,
  entrega_id BIGINT NOT NULL REFERENCES epp_entregas(id) ON DELETE CASCADE,
  vestimenta_id BIGINT REFERENCES vestimenta(id) ON DELETE SET NULL,
  prenda_id BIGINT REFERENCES prendas(id) ON DELETE SET NULL,
  prenda TEXT NOT NULL,
  linea TEXT,
  marca TEXT,
  talla TEXT,
  modelo TEXT,
  cantidad INTEGER NOT NULL DEFAULT 1 CHECK (cantidad >= 1),
  fecha_vencimiento TEXT,
  estado_item TEXT DEFAULT 'nuevo'
);

CREATE TABLE IF NOT EXISTS empresa_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  nombre TEXT NOT NULL DEFAULT 'IUP Sistema',
  subtitulo TEXT DEFAULT 'Sistema de Gestión de Posturas',
  logo_data TEXT,
  logo_escala_web INTEGER NOT NULL DEFAULT 100 CHECK (logo_escala_web BETWEEN 50 AND 220),
  logo_escala_pdf INTEGER NOT NULL DEFAULT 100 CHECK (logo_escala_pdf BETWEEN 50 AND 220),
  actualizado TEXT
);

CREATE TABLE IF NOT EXISTS inventario_categorias (
  id BIGSERIAL PRIMARY KEY,
  clave TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  descripcion TEXT,
  orden INTEGER NOT NULL DEFAULT 0,
  sistema INTEGER NOT NULL DEFAULT 0
);

-- Índices recomendados para rendimiento operativo y claves foráneas
CREATE INDEX IF NOT EXISTS idx_personal_cuartel ON personal(cuartel_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_rol ON usuarios(rol_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_personal ON usuarios(personal_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_cuartel ON usuarios(cuartel_id);
CREATE INDEX IF NOT EXISTS idx_unidades_cuartel ON unidades(cuartel_id);
CREATE INDEX IF NOT EXISTS idx_inventario_unidad ON inventario(unidad_id);
CREATE INDEX IF NOT EXISTS idx_inventario_implemento ON inventario(implemento_id);
CREATE INDEX IF NOT EXISTS idx_inventario_ubicacion ON inventario(ubicacion);
CREATE INDEX IF NOT EXISTS idx_dotaciones_unidad ON dotaciones(unidad_id);
CREATE INDEX IF NOT EXISTS idx_dotaciones_personal ON dotaciones(personal_id);
CREATE INDEX IF NOT EXISTS idx_dotaciones_cuartel ON dotaciones(cuartel_id);
CREATE INDEX IF NOT EXISTS idx_prenda_tipos_parent ON prenda_tipos(parent_id);
CREATE INDEX IF NOT EXISTS idx_vestimenta_personal ON vestimenta(personal_id);
CREATE INDEX IF NOT EXISTS idx_vestimenta_prenda ON vestimenta(prenda_id);
CREATE INDEX IF NOT EXISTS idx_chequeos_unidad ON chequeos(unidad_id);
CREATE INDEX IF NOT EXISTS idx_chequeos_usuario ON chequeos(usuario_id);
CREATE INDEX IF NOT EXISTS idx_chequeo_detalle_chequeo ON chequeo_detalle(chequeo_id);
CREATE INDEX IF NOT EXISTS idx_chequeo_detalle_inventario ON chequeo_detalle(inventario_id);
CREATE INDEX IF NOT EXISTS idx_fallas_unidad_estado ON fallas(unidad_id, estado);
CREATE INDEX IF NOT EXISTS idx_fallas_inventario ON fallas(inventario_id);
CREATE INDEX IF NOT EXISTS idx_fallas_chequeo ON fallas(chequeo_id);
CREATE INDEX IF NOT EXISTS idx_fallas_reportado ON fallas(reportado_por);
CREATE INDEX IF NOT EXISTS idx_revisiones_estado ON revisiones(estado);
CREATE INDEX IF NOT EXISTS idx_revisiones_ref ON revisiones(referencia_modulo, referencia_id, estado);
CREATE INDEX IF NOT EXISTS idx_revisiones_unidad ON revisiones(unidad_id);
CREATE INDEX IF NOT EXISTS idx_revisiones_reportado ON revisiones(reportado_por);
CREATE INDEX IF NOT EXISTS idx_revisiones_revisado ON revisiones(revisado_por);
CREATE INDEX IF NOT EXISTS idx_notificaciones_usuario ON notificaciones(usuario_id, leida);
CREATE INDEX IF NOT EXISTS idx_notificaciones_revision ON notificaciones(revision_id);
CREATE INDEX IF NOT EXISTS idx_sesiones_usuario ON sesiones(usuario_id);
CREATE INDEX IF NOT EXISTS idx_inventario_epp_prenda ON inventario_epp(prenda_id);
CREATE INDEX IF NOT EXISTS idx_epp_movimientos_inv ON epp_movimientos(inventario_epp_id);
CREATE INDEX IF NOT EXISTS idx_epp_movimientos_prenda ON epp_movimientos(prenda_id);
CREATE INDEX IF NOT EXISTS idx_epp_movimientos_personal ON epp_movimientos(personal_id);
CREATE INDEX IF NOT EXISTS idx_epp_movimientos_vestimenta ON epp_movimientos(vestimenta_id);
CREATE INDEX IF NOT EXISTS idx_epp_movimientos_usuario ON epp_movimientos(usuario_id);
CREATE INDEX IF NOT EXISTS idx_epp_movimientos_fecha ON epp_movimientos(fecha DESC);
CREATE INDEX IF NOT EXISTS idx_epp_cuadraturas_usuario ON epp_cuadraturas(usuario_id);
CREATE INDEX IF NOT EXISTS idx_epp_cuadraturas_fecha ON epp_cuadraturas(fecha DESC);
CREATE INDEX IF NOT EXISTS idx_epp_cuadratura_det_cuad ON epp_cuadratura_detalle(cuadratura_id);
CREATE INDEX IF NOT EXISTS idx_epp_cuadratura_det_inv ON epp_cuadratura_detalle(inventario_epp_id);
CREATE INDEX IF NOT EXISTS idx_epp_cuadratura_det_prenda ON epp_cuadratura_detalle(prenda_id);
CREATE INDEX IF NOT EXISTS idx_epp_entregas_personal ON epp_entregas(personal_id);
CREATE INDEX IF NOT EXISTS idx_epp_entregas_emisor ON epp_entregas(entregado_por);
CREATE INDEX IF NOT EXISTS idx_epp_entregas_firmado ON epp_entregas(firmado_por);
CREATE INDEX IF NOT EXISTS idx_epp_entregas_revisado ON epp_entregas(revisado_por);
CREATE INDEX IF NOT EXISTS idx_epp_entregas_estado ON epp_entregas(estado);
CREATE INDEX IF NOT EXISTS idx_epp_entrega_items_entrega ON epp_entrega_items(entrega_id);
CREATE INDEX IF NOT EXISTS idx_epp_entrega_items_vestimenta ON epp_entrega_items(vestimenta_id);
CREATE INDEX IF NOT EXISTS idx_epp_entrega_items_prenda ON epp_entrega_items(prenda_id);
CREATE INDEX IF NOT EXISTS idx_inventario_categorias_orden ON inventario_categorias(orden, id);

-- Seguridad Supabase: activar Row Level Security en todas las tablas para bloquear
-- acceso directo vía llave pública anon/PostgREST (el backend conecta vía DATABASE_URL)
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE permisos ENABLE ROW LEVEL SECURITY;
ALTER TABLE cuarteles ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal ENABLE ROW LEVEL SECURITY;
ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE unidades ENABLE ROW LEVEL SECURITY;
ALTER TABLE implementos ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventario ENABLE ROW LEVEL SECURITY;
ALTER TABLE dotaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE prenda_tipos ENABLE ROW LEVEL SECURITY;
ALTER TABLE prendas ENABLE ROW LEVEL SECURITY;
ALTER TABLE vestimenta ENABLE ROW LEVEL SECURITY;
ALTER TABLE chequeos ENABLE ROW LEVEL SECURITY;
ALTER TABLE chequeo_detalle ENABLE ROW LEVEL SECURITY;
ALTER TABLE reglas_medidas ENABLE ROW LEVEL SECURITY;
ALTER TABLE fallas ENABLE ROW LEVEL SECURITY;
ALTER TABLE auditoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE revisiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE notificaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventario_campos ENABLE ROW LEVEL SECURITY;
ALTER TABLE sesiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventario_epp ENABLE ROW LEVEL SECURITY;
ALTER TABLE epp_movimientos ENABLE ROW LEVEL SECURITY;
ALTER TABLE epp_cuadraturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE epp_cuadratura_detalle ENABLE ROW LEVEL SECURITY;
ALTER TABLE epp_entregas ENABLE ROW LEVEL SECURITY;
ALTER TABLE epp_entrega_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE empresa_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventario_categorias ENABLE ROW LEVEL SECURITY;
