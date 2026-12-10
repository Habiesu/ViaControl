-- ==============================================================================
-- ViaControl · Inventario (almacén de repuestos y consumibles)
-- Ejecutar UNA vez en Supabase → SQL Editor. Es seguro repetirlo (usa IF NOT EXISTS).
-- Mismo modelo que supabase_schema.sql: cada fila pertenece a un usuario y RLS
-- solo deja ver y modificar las propias.
-- Mientras no se ejecute, la app funciona igual y guarda el inventario solo en
-- cada computadora; al ejecutarlo, la próxima sincronización lo sube.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.articulos (
  uuid UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  local_id BIGINT,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  categoria TEXT,
  unidad TEXT DEFAULT 'pieza',
  minimo NUMERIC DEFAULT 0,
  activo INTEGER DEFAULT 1,
  notas TEXT,
  creado_en TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.movimientos_inventario (
  uuid UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  local_id BIGINT,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  fecha TEXT NOT NULL,
  articulo_uuid UUID NOT NULL,
  tipo TEXT NOT NULL,                 -- entrada | salida | ajuste
  cantidad NUMERIC NOT NULL,          -- con signo: entrada +, salida -, ajuste ±
  costo_unitario NUMERIC DEFAULT 0,
  id_gandola TEXT,
  servicio_uuid UUID,
  gasto_uuid UUID,
  id_agente BIGINT,
  agente_uuid UUID,
  proveedor TEXT,
  factura TEXT,
  nota TEXT,
  creado_en TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.servicios (
  uuid UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  local_id BIGINT,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  fecha TEXT NOT NULL,
  id_gandola TEXT NOT NULL,
  tipo TEXT NOT NULL,
  kilometraje NUMERIC,                -- opcional
  descripcion TEXT,
  costo_adicional NUMERIC DEFAULT 0,
  costo_total NUMERIC DEFAULT 0,
  gasto_uuid UUID,
  creado_en TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

-- updated_at automático y RLS por usuario (igual que el resto de tablas)
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT unnest(ARRAY['articulos', 'movimientos_inventario', 'servicios'])
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()', t, t);

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_policy', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_policy', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_policy', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_policy', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING ((SELECT auth.uid()) = user_id)', t || '_select_policy', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK ((SELECT auth.uid()) = user_id)', t || '_insert_policy', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)', t || '_update_policy', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING ((SELECT auth.uid()) = user_id)', t || '_delete_policy', t);

    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
  END LOOP;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_articulos_user_updated ON public.articulos(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_movinv_user_updated ON public.movimientos_inventario(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_servicios_user_updated ON public.servicios(user_id, updated_at);
