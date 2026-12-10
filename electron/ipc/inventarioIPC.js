const { ipcMain } = require('electron');
const crypto = require('crypto');
const { dbAll, dbRun, dbGet, dbTransaction } = require('../db/database');

/*
 * Almacén de repuestos y consumibles.
 * - Las existencias son la suma de Movimientos_Inventario.cantidad (entrada +, salida -, ajuste ±): nunca un número editable,
 *   así dos computadoras sin conexión suman sus operaciones al sincronizar.
 * - Compra (la paga un agente): crea un Gasto_Extra tipo 'Compra_Inventario' sin gandola → resta del saldo del agente,
 *   no entra en Rentabilidad ni en el listado de Gastos de Taller.
 * - Servicio a una gandola: descuenta las piezas al costo promedio y crea el Gasto_Extra 'Gasto_Empresa' de esa gandola.
 * - No se editan movimientos: una compra o servicio erróneo se elimina entero y se vuelve a registrar.
 */

const TIPO_COMPRA = 'Compra_Inventario';
const pendiente = "sync_status = CASE WHEN sync_status = 'pending_insert' THEN 'pending_insert' ELSE 'pending_update' END";
const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const redondear = (n) => Math.round(n * 100) / 100;

async function costoPromedio(articuloUuid) {
  const r = await dbGet(
    `SELECT SUM(cantidad * costo_unitario) AS valor, SUM(cantidad) AS cant FROM Movimientos_Inventario
     WHERE articulo_uuid = ? AND tipo = 'entrada' AND deleted_at IS NULL`, [articuloUuid]);
  return r && r.cant > 0 ? r.valor / r.cant : 0;
}

async function insertarMovimiento(m, now) {
  await dbRun(
    `INSERT INTO Movimientos_Inventario (uuid, fecha, articulo_uuid, tipo, cantidad, costo_unitario, id_gandola, servicio_uuid,
       gasto_uuid, id_agente, proveedor, factura, nota, updated_at, sync_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_insert')`,
    [crypto.randomUUID(), m.fecha, m.articulo_uuid, m.tipo, m.cantidad, m.costo_unitario || 0, m.id_gandola || null,
      m.servicio_uuid || null, m.gasto_uuid || null, m.id_agente || null, m.proveedor || null, m.factura || null, m.nota || null, now]);
}

async function insertarGasto(g, now) {
  const uuid = crypto.randomUUID();
  await dbRun(
    `INSERT INTO Gastos_Extra (uuid, fecha, id_gandola, id_propietario, id_agente, categoria, tipo, descripcion, monto, updated_at, sync_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_insert')`,
    [uuid, g.fecha, g.id_gandola || null, g.id_propietario || null, g.id_agente || null, g.categoria, g.tipo, g.descripcion, g.monto, now]);
  return uuid;
}

async function borrar(tabla, where, params, now) {
  await dbRun(`UPDATE ${tabla} SET deleted_at = ?, updated_at = ?, sync_status = 'pending_delete' WHERE ${where} AND deleted_at IS NULL`,
    [now, now, ...params]);
}

function registerInventarioIPC() {
  // Artículos con existencia, costo promedio y valor
  ipcMain.handle('inventario:articulos', async () => {
    try {
      const data = await dbAll(`
        SELECT a.*,
          COALESCE((SELECT SUM(m.cantidad) FROM Movimientos_Inventario m WHERE m.articulo_uuid = a.uuid AND m.deleted_at IS NULL), 0) AS existencia,
          COALESCE((SELECT SUM(m.cantidad * m.costo_unitario) / NULLIF(SUM(m.cantidad), 0) FROM Movimientos_Inventario m
                    WHERE m.articulo_uuid = a.uuid AND m.tipo = 'entrada' AND m.deleted_at IS NULL), 0) AS costo_promedio
        FROM Articulos a WHERE a.deleted_at IS NULL ORDER BY a.nombre COLLATE NOCASE`);
      return { ok: true, data: data.map(a => ({ ...a, valor: redondear(Math.max(a.existencia, 0) * a.costo_promedio) })) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('inventario:guardarArticulo', async (event, a) => {
    try {
      const nombre = (a?.nombre || '').trim();
      if (!nombre) throw new Error('El nombre del artículo es obligatorio.');
      const now = new Date().toISOString();
      const params = [nombre, (a.categoria || '').trim() || null, (a.unidad || 'pieza').trim(), Math.max(num(a.minimo), 0), (a.notas || '').trim() || null, now];
      if (a.id) {
        await dbRun(`UPDATE Articulos SET nombre = ?, categoria = ?, unidad = ?, minimo = ?, notas = ?, updated_at = ?, ${pendiente} WHERE id = ?`, [...params, a.id]);
        return { ok: true };
      }
      const dup = await dbGet("SELECT id FROM Articulos WHERE lower(trim(nombre)) = lower(?) AND deleted_at IS NULL", [nombre]);
      if (dup) throw new Error(`Ya existe un artículo llamado «${nombre}».`);
      await dbRun(`INSERT INTO Articulos (uuid, nombre, categoria, unidad, minimo, notas, updated_at, sync_status) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_insert')`,
        [crypto.randomUUID(), ...params]);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('inventario:eliminarArticulo', async (event, id) => {
    try {
      await borrar('Articulos', 'id = ?', [id], new Date().toISOString());
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  // Compra de uno o varios artículos, pagada por un agente (opcional)
  ipcMain.handle('inventario:registrarCompra', async (event, c) => {
    try {
      const lineas = (c?.lineas || []).map(l => ({ articulo_uuid: l.articulo_uuid, cantidad: num(l.cantidad), costo_unitario: num(l.costo_unitario) }))
        .filter(l => l.articulo_uuid && l.cantidad > 0);
      if (!c?.fecha) throw new Error('La fecha es obligatoria.');
      if (!lineas.length) throw new Error('Agrega al menos un artículo con cantidad mayor a 0.');
      if (lineas.some(l => l.costo_unitario < 0)) throw new Error('El costo no puede ser negativo.');
      const total = redondear(lineas.reduce((s, l) => s + l.cantidad * l.costo_unitario, 0));
      if (total <= 0) throw new Error('El total de la compra debe ser mayor a 0.');

      await dbTransaction(async () => {
        const now = new Date().toISOString();
        const nombres = [];
        for (const l of lineas) {
          const art = await dbGet('SELECT nombre, unidad FROM Articulos WHERE uuid = ? AND deleted_at IS NULL', [l.articulo_uuid]);
          if (!art) throw new Error('Un artículo de la compra ya no existe.');
          nombres.push(`${l.cantidad} ${art.nombre}`);
        }
        const proveedor = (c.proveedor || '').trim();
        const gastoUuid = await insertarGasto({
          fecha: c.fecha, id_agente: c.id_agente ? Number(c.id_agente) : null, categoria: 'Compra de inventario', tipo: TIPO_COMPRA,
          descripcion: `Compra de inventario${proveedor ? ` a ${proveedor}` : ''}: ${nombres.join(', ')}`, monto: total
        }, now);
        for (const l of lineas) {
          await insertarMovimiento({ ...l, fecha: c.fecha, tipo: 'entrada', gasto_uuid: gastoUuid, id_agente: c.id_agente ? Number(c.id_agente) : null,
            proveedor: proveedor || null, factura: (c.factura || '').trim() || null, nota: (c.nota || '').trim() || null }, now);
        }
      });
      return { ok: true, total };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  // Compras agrupadas por su gasto
  ipcMain.handle('inventario:compras', async () => {
    try {
      const filas = await dbAll(`
        SELECT m.gasto_uuid, m.fecha, m.proveedor, m.factura, m.cantidad, m.costo_unitario, a.nombre AS articulo, a.unidad,
               g.monto AS total, g.id_agente, ag.nombre AS agente
        FROM Movimientos_Inventario m
        LEFT JOIN Articulos a ON a.uuid = m.articulo_uuid
        LEFT JOIN Gastos_Extra g ON g.uuid = m.gasto_uuid
        LEFT JOIN Agentes ag ON ag.id = g.id_agente
        WHERE m.tipo = 'entrada' AND m.deleted_at IS NULL
        ORDER BY m.fecha DESC, m.id DESC`);
      const porCompra = new Map();
      for (const f of filas) {
        const clave = f.gasto_uuid || `sin-gasto-${f.fecha}`;
        if (!porCompra.has(clave)) porCompra.set(clave, { gasto_uuid: f.gasto_uuid, fecha: f.fecha, proveedor: f.proveedor, factura: f.factura, agente: f.agente, total: 0, lineas: [] });
        const c = porCompra.get(clave);
        c.lineas.push({ articulo: f.articulo || '(artículo eliminado)', unidad: f.unidad, cantidad: f.cantidad, costo_unitario: f.costo_unitario });
        c.total = redondear(c.total + f.cantidad * f.costo_unitario);
      }
      return { ok: true, data: [...porCompra.values()] };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('inventario:eliminarCompra', async (event, gastoUuid) => {
    try {
      if (!gastoUuid) throw new Error('Compra no identificada.');
      await dbTransaction(async () => {
        const now = new Date().toISOString();
        await borrar('Movimientos_Inventario', 'gasto_uuid = ?', [gastoUuid], now);
        await borrar('Gastos_Extra', 'uuid = ?', [gastoUuid], now);
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  // Servicio de mantenimiento a una gandola: descuenta piezas al costo promedio y genera el gasto de la unidad
  ipcMain.handle('inventario:registrarServicio', async (event, s) => {
    try {
      if (!s?.fecha) throw new Error('La fecha es obligatoria.');
      if (!s.id_gandola) throw new Error('Elige la gandola.');
      const tipo = (s.tipo || '').trim();
      if (!tipo) throw new Error('Indica qué servicio se hizo.');
      const km = s.kilometraje === '' || s.kilometraje == null ? null : num(s.kilometraje);
      if (km !== null && km < 0) throw new Error('El kilometraje no puede ser negativo.');
      const piezas = (s.piezas || []).map(p => ({ articulo_uuid: p.articulo_uuid, cantidad: num(p.cantidad) })).filter(p => p.articulo_uuid && p.cantidad > 0);
      const adicional = Math.max(num(s.costo_adicional), 0);
      if (!piezas.length && adicional <= 0) throw new Error('Agrega al menos una pieza del almacén o un costo adicional.');

      const resultado = await dbTransaction(async () => {
        const now = new Date().toISOString();
        const servicioUuid = crypto.randomUUID();
        const detalle = [];
        let costoPiezas = 0;
        const sinExistencia = [];
        for (const p of piezas) {
          const art = await dbGet('SELECT nombre, unidad FROM Articulos WHERE uuid = ? AND deleted_at IS NULL', [p.articulo_uuid]);
          if (!art) throw new Error('Una pieza del servicio ya no existe en el almacén.');
          const existencia = (await dbGet('SELECT COALESCE(SUM(cantidad), 0) AS e FROM Movimientos_Inventario WHERE articulo_uuid = ? AND deleted_at IS NULL', [p.articulo_uuid])).e;
          if (existencia < p.cantidad) sinExistencia.push(art.nombre); // se permite: con varias PC sin conexión, bloquear impediría anotar lo ya hecho
          const costo = await costoPromedio(p.articulo_uuid);
          costoPiezas += p.cantidad * costo;
          detalle.push(`${art.nombre} x${p.cantidad}`);
          await insertarMovimiento({ fecha: s.fecha, articulo_uuid: p.articulo_uuid, tipo: 'salida', cantidad: -p.cantidad, costo_unitario: costo,
            id_gandola: s.id_gandola, servicio_uuid: servicioUuid, nota: tipo }, now);
        }
        const total = redondear(costoPiezas + adicional);
        let gastoUuid = null;
        if (total > 0) {
          const gandola = await dbGet('SELECT id_propietario FROM Gandolas WHERE placa = ?', [s.id_gandola]);
          gastoUuid = await insertarGasto({
            fecha: s.fecha, id_gandola: s.id_gandola, id_propietario: gandola?.id_propietario || null, categoria: 'Mantenimiento / Taller',
            tipo: 'Gasto_Empresa', descripcion: `Servicio: ${tipo}${detalle.length ? ` (${detalle.join(', ')})` : ''}${km !== null ? ` · ${km} km` : ''}`, monto: total
          }, now);
        }
        await dbRun(
          `INSERT INTO Servicios (uuid, fecha, id_gandola, tipo, kilometraje, descripcion, costo_adicional, costo_total, gasto_uuid, updated_at, sync_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_insert')`,
          [servicioUuid, s.fecha, s.id_gandola, tipo, km, (s.descripcion || '').trim() || null, adicional, total, gastoUuid, now]);
        return { total, sinExistencia };
      });
      return { ok: true, ...resultado };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('inventario:servicios', async () => {
    try {
      const servicios = await dbAll('SELECT * FROM Servicios WHERE deleted_at IS NULL ORDER BY fecha DESC, id DESC');
      const piezas = await dbAll(`
        SELECT m.servicio_uuid, -m.cantidad AS cantidad, m.costo_unitario, a.nombre AS articulo, a.unidad
        FROM Movimientos_Inventario m LEFT JOIN Articulos a ON a.uuid = m.articulo_uuid
        WHERE m.tipo = 'salida' AND m.servicio_uuid IS NOT NULL AND m.deleted_at IS NULL`);
      const porServicio = new Map();
      for (const p of piezas) {
        if (!porServicio.has(p.servicio_uuid)) porServicio.set(p.servicio_uuid, []);
        porServicio.get(p.servicio_uuid).push({ ...p, articulo: p.articulo || '(artículo eliminado)' });
      }
      return { ok: true, data: servicios.map(s => ({ ...s, piezas: porServicio.get(s.uuid) || [] })) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('inventario:eliminarServicio', async (event, servicioUuid) => {
    try {
      await dbTransaction(async () => {
        const now = new Date().toISOString();
        const s = await dbGet('SELECT gasto_uuid FROM Servicios WHERE uuid = ? AND deleted_at IS NULL', [servicioUuid]);
        if (!s) throw new Error('El servicio ya no existe.');
        await borrar('Movimientos_Inventario', 'servicio_uuid = ?', [servicioUuid], now);
        if (s.gasto_uuid) await borrar('Gastos_Extra', 'uuid = ?', [s.gasto_uuid], now);
        await borrar('Servicios', 'uuid = ?', [servicioUuid], now);
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  // Conteo físico: registra la diferencia entre lo contado y lo que dice el sistema
  ipcMain.handle('inventario:ajustar', async (event, { articulo_uuid, cantidad_real, fecha, nota }) => {
    try {
      const real = num(cantidad_real);
      if (real < 0) throw new Error('La cantidad contada no puede ser negativa.');
      const existencia = (await dbGet('SELECT COALESCE(SUM(cantidad), 0) AS e FROM Movimientos_Inventario WHERE articulo_uuid = ? AND deleted_at IS NULL', [articulo_uuid])).e;
      const diferencia = redondear(real - existencia);
      if (diferencia === 0) return { ok: true, diferencia: 0 };
      await insertarMovimiento({ fecha, articulo_uuid, tipo: 'ajuste', cantidad: diferencia, costo_unitario: await costoPromedio(articulo_uuid),
        nota: (nota || '').trim() || 'Conteo físico' }, new Date().toISOString());
      return { ok: true, diferencia };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  // Historial (kárdex) de un artículo con la existencia acumulada
  ipcMain.handle('inventario:historial', async (event, articuloUuid) => {
    try {
      const movs = await dbAll(`
        SELECT m.*, ag.nombre AS agente FROM Movimientos_Inventario m
        LEFT JOIN Agentes ag ON ag.id = m.id_agente
        WHERE m.articulo_uuid = ? AND m.deleted_at IS NULL ORDER BY m.fecha ASC, m.id ASC`, [articuloUuid]);
      let saldo = 0;
      const data = movs.map(m => { saldo = redondear(saldo + m.cantidad); return { ...m, saldo }; }).reverse();
      return { ok: true, data };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
}

module.exports = { registerInventarioIPC };
