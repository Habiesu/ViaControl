import React, { useState, useEffect, useMemo } from 'react';
import Modal from '../components/Modal.jsx';
import DatePicker from '../components/DatePicker.jsx';
import { formatUSD, getTodayString } from '../utils/helpers.js';

const { ipcRenderer } = window.require('electron');

const CATEGORIAS = ['Filtros', 'Aceites y lubricantes', 'Cauchos', 'Baterías', 'Correas', 'Iluminación', 'Frenos', 'Otros'];
const UNIDADES = ['pieza', 'litro', 'galón', 'juego', 'caja'];
const TIPOS_SERVICIO = ['Cambio de aceite', 'Cambio de filtros', 'Cambio de aceite y filtros', 'Engrase', 'Revisión general', 'Reparación'];
const fmtCant = (n) => Number(n || 0).toLocaleString('es-VE', { maximumFractionDigits: 2 });

function etiquetaGandola(placa, gandolas) {
  const g = (gandolas || []).find(x => x.placa === placa);
  const modelo = (g?.modelo || '').trim();
  const base = /^\d+$/.test(placa || '') ? `Unidad N° ${placa}` : placa;
  return modelo && modelo.toLowerCase() !== String(placa).toLowerCase() ? `${base} · ${modelo}` : base;
}

function Kpi({ icono, color, etiqueta, valor, ayuda }) {
  return (
    <div className="kpi-card">
      <div className={`kpi-icon-box kpi-icon-${color}`}><span className="material-symbols-outlined">{icono}</span></div>
      <div className="kpi-data"><span className="kpi-label">{etiqueta}</span><span className="kpi-value">{valor}</span>{ayuda && <span className="kpi-helper">{ayuda}</span>}</div>
    </div>
  );
}

/* ─── Ventanas ─────────────────────────────────────────────────────────────── */

function ArticuloModal({ articulo, onClose, onGuardado, showToast }) {
  const [f, setF] = useState({ nombre: '', categoria: 'Filtros', unidad: 'pieza', minimo: '', notas: '', ...articulo });
  const guardar = async (e) => {
    e.preventDefault();
    const res = await ipcRenderer.invoke('inventario:guardarArticulo', f);
    if (!res.ok) return showToast(res.error, 'error');
    showToast(f.id ? 'Artículo actualizado' : 'Artículo creado');
    onGuardado(f.nombre.trim());
  };
  return (
    <Modal onClose={onClose} cerrarAlClicFuera labelledBy="art-titulo">
      <form onSubmit={guardar} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <h2 id="art-titulo" style={{ fontSize: '18px' }}>{f.id ? 'Editar artículo' : 'Nuevo artículo'}</h2>
        <div className="form-group"><label className="form-label" htmlFor="art-nombre">Nombre *</label>
          <input id="art-nombre" className="form-input" value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} placeholder="Ej: Filtro de aceite Fleetguard LF3000" required data-autofocus /></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
          <div className="form-group"><label className="form-label" htmlFor="art-cat">Categoría</label>
            <input id="art-cat" className="form-input" list="art-cats" value={f.categoria || ''} onChange={e => setF({ ...f, categoria: e.target.value })} />
            <datalist id="art-cats">{CATEGORIAS.map(c => <option key={c} value={c} />)}</datalist></div>
          <div className="form-group"><label className="form-label" htmlFor="art-unidad">Unidad</label>
            <select id="art-unidad" className="form-select" value={f.unidad} onChange={e => setF({ ...f, unidad: e.target.value })}>{UNIDADES.map(u => <option key={u}>{u}</option>)}</select></div>
          <div className="form-group"><label className="form-label" htmlFor="art-min">Mínimo en almacén</label>
            <input id="art-min" type="number" min="0" step="any" className="form-input mono" value={f.minimo} onChange={e => setF({ ...f, minimo: e.target.value })} placeholder="0" /></div>
        </div>
        <div className="form-group"><label className="form-label" htmlFor="art-notas">Notas</label>
          <input id="art-notas" className="form-input" value={f.notas || ''} onChange={e => setF({ ...f, notas: e.target.value })} placeholder="Opcional: marca, referencia, para qué gandolas sirve…" /></div>
        <p style={{ fontSize: '12px', color: 'var(--on-surface-variant)' }}>Cuando haya menos del mínimo, el artículo aparece marcado para reponer.</p>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

function CompraModal({ articulos, agentes, onClose, onGuardado, onNuevoArticulo, showToast }) {
  const [f, setF] = useState({ fecha: getTodayString(), id_agente: '', proveedor: '', factura: '', nota: '' });
  const [lineas, setLineas] = useState([{ articulo_uuid: '', cantidad: '', costo_unitario: '' }]);
  const [guardando, setGuardando] = useState(false);
  const total = lineas.reduce((s, l) => s + (Number(l.cantidad) || 0) * (Number(l.costo_unitario) || 0), 0);
  const cambiar = (i, campo, v) => setLineas(lineas.map((l, j) => j === i ? { ...l, [campo]: v } : l));

  const guardar = async (e) => {
    e.preventDefault();
    setGuardando(true);
    const res = await ipcRenderer.invoke('inventario:registrarCompra', { ...f, lineas });
    setGuardando(false);
    if (!res.ok) return showToast(res.error, 'error');
    const ag = agentes.find(a => String(a.id) === String(f.id_agente));
    showToast(`Compra registrada por ${formatUSD(res.total)}` + (ag ? `; descontada del saldo de ${ag.nombre}` : ''));
    onGuardado();
  };

  return (
    <Modal onClose={guardando ? undefined : onClose} labelledBy="compra-titulo" style={{ maxWidth: '760px' }}>
      <form onSubmit={guardar} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <h2 id="compra-titulo" style={{ fontSize: '18px' }}>Registrar compra al almacén</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px' }}>
          <div className="form-group"><label className="form-label">Fecha *</label>
            <DatePicker value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} required /></div>
          <div className="form-group"><label className="form-label" htmlFor="compra-agente">Pagado por</label>
            <select id="compra-agente" className="form-select" value={f.id_agente} onChange={e => setF({ ...f, id_agente: e.target.value })} data-autofocus>
              <option value="">La empresa (sin agente)</option>
              {agentes.map(a => <option key={a.id} value={a.id}>{a.nombre}</option>)}
            </select></div>
          <div className="form-group"><label className="form-label" htmlFor="compra-prov">Proveedor</label>
            <input id="compra-prov" className="form-input" value={f.proveedor} onChange={e => setF({ ...f, proveedor: e.target.value })} placeholder="Opcional" /></div>
          <div className="form-group"><label className="form-label" htmlFor="compra-fact">N.º de factura</label>
            <input id="compra-fact" className="form-input mono" value={f.factura} onChange={e => setF({ ...f, factura: e.target.value })} placeholder="Opcional" /></div>
        </div>

        <div>
          <div className="form-label" style={{ marginBottom: '6px' }}>Artículos comprados *</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {lineas.map((l, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 3fr) minmax(70px, 1fr) minmax(90px, 1fr) auto auto', gap: '8px', alignItems: 'center' }}>
                <select className="form-select" aria-label="Artículo" value={l.articulo_uuid} onChange={e => cambiar(i, 'articulo_uuid', e.target.value)} required>
                  <option value="">-- Artículo --</option>
                  {articulos.map(a => <option key={a.uuid} value={a.uuid}>{a.nombre}</option>)}
                </select>
                <input className="form-input mono" type="number" min="0" step="any" aria-label="Cantidad" placeholder="Cant." value={l.cantidad} onChange={e => cambiar(i, 'cantidad', e.target.value)} required />
                <input className="form-input mono" type="number" min="0" step="0.01" aria-label="Costo unitario en dólares" placeholder="$ c/u" value={l.costo_unitario} onChange={e => cambiar(i, 'costo_unitario', e.target.value)} required />
                <span className="mono" style={{ minWidth: '80px', textAlign: 'right', fontWeight: 600 }}>{formatUSD((Number(l.cantidad) || 0) * (Number(l.costo_unitario) || 0))}</span>
                <button type="button" className="btn btn-secondary btn-sm" aria-label="Quitar artículo" disabled={lineas.length === 1}
                  onClick={() => setLineas(lineas.filter((_, j) => j !== i))}><span className="material-symbols-outlined" style={{ fontSize: '16px' }}>close</span></button>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLineas([...lineas, { articulo_uuid: '', cantidad: '', costo_unitario: '' }])}>
              <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>add</span> Otro artículo</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onNuevoArticulo}>
              <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>post_add</span> Crear artículo nuevo</button>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', borderTop: '1px solid var(--outline-variant)', paddingTop: '12px' }}>
          <span style={{ fontSize: '13px', color: 'var(--on-surface-variant)', maxWidth: '46ch' }}>
            {f.id_agente ? 'El total se descuenta del saldo del agente.' : 'Sin agente: no afecta ningún saldo.'} No cuenta como gasto de ninguna gandola hasta que la pieza se use en un servicio.
          </span>
          <span style={{ fontSize: '18px', fontWeight: 700 }}>Total: <span className="mono">{formatUSD(total)}</span></span>
        </div>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={guardando}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Registrar compra'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ServicioModal({ articulos, gandolas, onClose, onGuardado, showToast }) {
  const [f, setF] = useState({ fecha: getTodayString(), id_gandola: '', tipo: 'Cambio de aceite y filtros', kilometraje: '', costo_adicional: '', descripcion: '' });
  const [piezas, setPiezas] = useState([{ articulo_uuid: '', cantidad: '1' }]);
  const [guardando, setGuardando] = useState(false);
  const porUuid = useMemo(() => Object.fromEntries(articulos.map(a => [a.uuid, a])), [articulos]);
  const costoPiezas = piezas.reduce((s, p) => s + (Number(p.cantidad) || 0) * (porUuid[p.articulo_uuid]?.costo_promedio || 0), 0);
  const total = costoPiezas + (Number(f.costo_adicional) || 0);
  const cambiar = (i, campo, v) => setPiezas(piezas.map((p, j) => j === i ? { ...p, [campo]: v } : p));

  const guardar = async (e) => {
    e.preventDefault();
    setGuardando(true);
    const res = await ipcRenderer.invoke('inventario:registrarServicio', { ...f, piezas });
    setGuardando(false);
    if (!res.ok) return showToast(res.error, 'error');
    showToast(`Servicio registrado: ${formatUSD(res.total)} cargados a la gandola` +
      (res.sinExistencia?.length ? `. Ojo: no había existencia suficiente de ${res.sinExistencia.join(', ')}` : ''), res.sinExistencia?.length ? 'error' : 'success');
    onGuardado();
  };

  return (
    <Modal onClose={guardando ? undefined : onClose} labelledBy="serv-titulo" style={{ maxWidth: '720px' }}>
      <form onSubmit={guardar} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <h2 id="serv-titulo" style={{ fontSize: '18px' }}>Registrar servicio a una gandola</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px' }}>
          <div className="form-group"><label className="form-label">Fecha *</label>
            <DatePicker value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} required /></div>
          <div className="form-group"><label className="form-label" htmlFor="serv-gandola">Gandola *</label>
            <select id="serv-gandola" className="form-select" value={f.id_gandola} onChange={e => setF({ ...f, id_gandola: e.target.value })} required data-autofocus>
              <option value="">-- Seleccionar --</option>
              {gandolas.map(g => <option key={g.id} value={g.placa}>{etiquetaGandola(g.placa, gandolas)}</option>)}
            </select></div>
          <div className="form-group"><label className="form-label" htmlFor="serv-tipo">Servicio *</label>
            <input id="serv-tipo" className="form-input" list="serv-tipos" value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })} required />
            <datalist id="serv-tipos">{TIPOS_SERVICIO.map(t => <option key={t} value={t} />)}</datalist></div>
          <div className="form-group"><label className="form-label" htmlFor="serv-km">Kilometraje</label>
            <input id="serv-km" type="number" min="0" step="1" className="form-input mono" value={f.kilometraje} onChange={e => setF({ ...f, kilometraje: e.target.value })} placeholder="Opcional" /></div>
        </div>

        <div>
          <div className="form-label" style={{ marginBottom: '6px' }}>Piezas del almacén usadas</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {piezas.map((p, i) => {
              const art = porUuid[p.articulo_uuid];
              const falta = art && Number(p.cantidad) > art.existencia;
              return (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 3fr) minmax(70px, 1fr) auto', gap: '8px', alignItems: 'center' }}>
                  <select className="form-select" aria-label="Pieza" value={p.articulo_uuid} onChange={e => cambiar(i, 'articulo_uuid', e.target.value)}>
                    <option value="">-- Pieza --</option>
                    {articulos.map(a => <option key={a.uuid} value={a.uuid}>{a.nombre} ({fmtCant(a.existencia)} en almacén)</option>)}
                  </select>
                  <input className="form-input mono" type="number" min="0" step="any" aria-label="Cantidad usada" value={p.cantidad} onChange={e => cambiar(i, 'cantidad', e.target.value)}
                    style={falta ? { borderColor: 'var(--error)' } : undefined} />
                  <button type="button" className="btn btn-secondary btn-sm" aria-label="Quitar pieza" onClick={() => setPiezas(piezas.length === 1 ? [{ articulo_uuid: '', cantidad: '1' }] : piezas.filter((_, j) => j !== i))}>
                    <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>close</span></button>
                  {falta && <span role="alert" style={{ gridColumn: '1 / -1', fontSize: '12px', color: 'var(--error)' }}>Solo hay {fmtCant(art.existencia)} {art.unidad} en el almacén; se registrará igual y quedará en negativo.</span>}
                </div>
              );
            })}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: '8px' }} onClick={() => setPiezas([...piezas, { articulo_uuid: '', cantidad: '1' }])}>
            <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>add</span> Otra pieza</button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
          <div className="form-group"><label className="form-label" htmlFor="serv-adic">Mano de obra u otros costos ($)</label>
            <input id="serv-adic" type="number" min="0" step="0.01" className="form-input mono" value={f.costo_adicional} onChange={e => setF({ ...f, costo_adicional: e.target.value })} placeholder="Opcional" /></div>
          <div className="form-group"><label className="form-label" htmlFor="serv-desc">Observaciones</label>
            <input id="serv-desc" className="form-input" value={f.descripcion} onChange={e => setF({ ...f, descripcion: e.target.value })} placeholder="Opcional" /></div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', borderTop: '1px solid var(--outline-variant)', paddingTop: '12px' }}>
          <span style={{ fontSize: '13px', color: 'var(--on-surface-variant)', maxWidth: '46ch' }}>Las piezas salen del almacén a su costo promedio y el total se carga como gasto de taller de la gandola.</span>
          <span style={{ fontSize: '18px', fontWeight: 700 }}>Total: <span className="mono">{formatUSD(total)}</span></span>
        </div>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={guardando}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Registrar servicio'}</button>
        </div>
      </form>
    </Modal>
  );
}

function AjusteModal({ articulo, onClose, onGuardado, showToast }) {
  const [real, setReal] = useState(String(Math.max(articulo.existencia, 0)));
  const [nota, setNota] = useState('');
  const dif = (Number(real) || 0) - articulo.existencia;
  const guardar = async (e) => {
    e.preventDefault();
    const res = await ipcRenderer.invoke('inventario:ajustar', { articulo_uuid: articulo.uuid, cantidad_real: real, fecha: getTodayString(), nota });
    if (!res.ok) return showToast(res.error, 'error');
    showToast(res.diferencia === 0 ? 'Sin diferencias: no se registró ajuste' : `Ajuste registrado (${res.diferencia > 0 ? '+' : ''}${fmtCant(res.diferencia)} ${articulo.unidad})`);
    onGuardado();
  };
  return (
    <Modal onClose={onClose} cerrarAlClicFuera labelledBy="aj-titulo">
      <form onSubmit={guardar} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <h2 id="aj-titulo" style={{ fontSize: '18px' }}>Cuadrar existencia: {articulo.nombre}</h2>
        <p style={{ fontSize: '14px', color: 'var(--on-surface-variant)' }}>Según el sistema hay <b>{fmtCant(articulo.existencia)} {articulo.unidad}</b>. Escribe lo que contaste en el almacén y se registrará la diferencia.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
          <div className="form-group"><label className="form-label" htmlFor="aj-real">Cantidad contada *</label>
            <input id="aj-real" type="number" min="0" step="any" className="form-input mono" value={real} onChange={e => setReal(e.target.value)} required data-autofocus /></div>
          <div className="form-group"><label className="form-label" htmlFor="aj-nota">Motivo</label>
            <input id="aj-nota" className="form-input" value={nota} onChange={e => setNota(e.target.value)} placeholder="Conteo físico, pérdida, daño…" /></div>
        </div>
        {dif !== 0 && <p style={{ fontSize: '14px', fontWeight: 600, color: dif < 0 ? 'var(--error)' : 'var(--primary)' }}>Diferencia: {dif > 0 ? '+' : ''}{fmtCant(dif)} {articulo.unidad}</p>}
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary">Registrar ajuste</button>
        </div>
      </form>
    </Modal>
  );
}

function HistorialModal({ articulo, gandolas, onClose }) {
  const [movs, setMovs] = useState(null);
  useEffect(() => { ipcRenderer.invoke('inventario:historial', articulo.uuid).then(r => setMovs(r.ok ? r.data : [])); }, [articulo.uuid]);
  const describir = (m) => m.tipo === 'entrada' ? `Compra${m.agente ? ` · pagó ${m.agente}` : ''}${m.proveedor ? ` · ${m.proveedor}` : ''}`
    : m.tipo === 'salida' ? `Servicio a ${etiquetaGandola(m.id_gandola, gandolas)}${m.nota ? ` · ${m.nota}` : ''}` : `Ajuste · ${m.nota || 'Conteo físico'}`;
  return (
    <Modal onClose={onClose} cerrarAlClicFuera labelledBy="hist-titulo" style={{ maxWidth: '720px' }}>
      <div className="modal-header"><div id="hist-titulo" style={{ fontWeight: 700, fontSize: '16px' }}>Historial: {articulo.nombre}</div>
        <button className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Cerrar">✕</button></div>
      <div className="table-container" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
        <table className="data-table"><thead><tr><th>Fecha</th><th>Movimiento</th><th style={{ textAlign: 'right' }}>Cantidad</th><th style={{ textAlign: 'right' }}>Queda</th></tr></thead>
          <tbody>
            {movs === null && <tr><td colSpan="4">Cargando…</td></tr>}
            {movs?.length === 0 && <tr><td colSpan="4">Sin movimientos todavía.</td></tr>}
            {movs?.map(m => (
              <tr key={m.id}><td className="mono" style={{ whiteSpace: 'nowrap' }}>{m.fecha}</td><td>{describir(m)}</td>
                <td className="mono" style={{ textAlign: 'right', whiteSpace: 'nowrap', color: m.cantidad < 0 ? 'var(--error)' : 'var(--primary)' }}>{m.cantidad > 0 ? '+' : ''}{fmtCant(m.cantidad)}</td>
                <td className="mono" style={{ textAlign: 'right' }}>{fmtCant(m.saldo)}</td></tr>
            ))}
          </tbody></table>
      </div>
    </Modal>
  );
}

function ConfirmarModal({ titulo, texto, onConfirmar, onClose }) {
  return (
    <Modal onClose={onClose} labelledBy="conf-titulo" style={{ padding: '24px', gap: '14px', maxWidth: '460px' }}>
      <h2 id="conf-titulo" style={{ fontSize: '18px', color: 'var(--error)' }}>{titulo}</h2>
      <p style={{ fontSize: '14px', lineHeight: 1.5, color: 'var(--on-surface-variant)' }}>{texto}</p>
      <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
        <button className="btn btn-secondary" onClick={onClose} data-autofocus>Cancelar</button>
        <button className="btn btn-danger-solid" onClick={onConfirmar}><span className="material-symbols-outlined" style={{ fontSize: '18px' }}>delete</span> Eliminar</button>
      </div>
    </Modal>
  );
}

/* ─── Vista ────────────────────────────────────────────────────────────────── */

export default function InventarioView({ catalogos, showToast }) {
  const gandolas = catalogos.gandolas || [];
  const [pestana, setPestana] = useState('existencias');
  const [articulos, setArticulos] = useState([]);
  const [compras, setCompras] = useState([]);
  const [servicios, setServicios] = useState([]);
  const [agentes, setAgentes] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [filtroGandola, setFiltroGandola] = useState('');
  const [modal, setModal] = useState(null); // { tipo, datos }
  const [articuloModal, setArticuloModal] = useState(null); // por separado: se puede abrir encima de la compra

  const cargar = async () => {
    const [a, c, s, ag] = await Promise.all([
      ipcRenderer.invoke('inventario:articulos'), ipcRenderer.invoke('inventario:compras'),
      ipcRenderer.invoke('inventario:servicios'), ipcRenderer.invoke('saldos:obtenerAgentes')
    ]);
    if (a.ok) setArticulos(a.data); else showToast(a.error, 'error');
    if (c.ok) setCompras(c.data);
    if (s.ok) setServicios(s.data);
    if (ag?.ok) setAgentes(ag.data || []);
  };
  useEffect(() => { cargar(); }, []);

  const cerrar = () => setModal(null);
  const trasGuardar = () => { setModal(null); cargar(); };

  const filtrados = articulos.filter(a => !busqueda || `${a.nombre} ${a.categoria || ''}`.toLowerCase().includes(busqueda.toLowerCase()));
  const bajoMinimo = articulos.filter(a => a.existencia <= (a.minimo || 0) && (a.minimo > 0 || a.existencia <= 0));
  const valorTotal = articulos.reduce((s, a) => s + a.valor, 0);
  const mesActual = getTodayString().slice(0, 7);
  const serviciosMes = servicios.filter(s => s.fecha.startsWith(mesActual));
  const serviciosFiltrados = servicios.filter(s => !filtroGandola || s.id_gandola === filtroGandola);

  const eliminar = async (canal, id, mensaje) => {
    const res = await ipcRenderer.invoke(canal, id);
    if (!res.ok) return showToast(res.error, 'error');
    showToast(mensaje);
    trasGuardar();
  };

  const estado = (a) => a.existencia <= 0 ? <span className="badge badge-rose">Sin existencia</span>
    : a.minimo > 0 && a.existencia <= a.minimo ? <span className="badge badge-amber">Reponer</span>
    : <span className="badge badge-emerald">Disponible</span>;

  return (
    <div>
      <div className="kpi-grid">
        <Kpi icono="inventory_2" color="blue" etiqueta="Artículos" valor={articulos.length} ayuda="En el catálogo" />
        <Kpi icono="payments" color="emerald" etiqueta="Valor en almacén" valor={formatUSD(valorTotal)} ayuda="A costo promedio" />
        <Kpi icono="warning" color="amber" etiqueta="Por reponer" valor={bajoMinimo.length} ayuda="En o bajo el mínimo" />
        <Kpi icono="build" color="purple" etiqueta="Servicios este mes" valor={serviciosMes.length} ayuda={formatUSD(serviciosMes.reduce((s, x) => s + (x.costo_total || 0), 0))} />
      </div>

      <div className="card" style={{ marginBottom: '16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
          {[['existencias', 'inventory_2', 'Existencias'], ['compras', 'shopping_cart', `Compras (${compras.length})`], ['servicios', 'build', `Servicios (${servicios.length})`]].map(([id, icono, texto]) => (
            <button key={id} className={`btn btn-sm ${pestana === id ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setPestana(id)} aria-pressed={pestana === id}>
              <span className="material-symbols-outlined" style={{ fontSize: '17px' }}>{icono}</span> {texto}
            </button>
          ))}
          <div style={{ marginLeft: 'auto', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button className="btn btn-secondary btn-sm" onClick={() => setModal({ tipo: 'compra' })} disabled={!articulos.length} title={articulos.length ? '' : 'Primero crea un artículo'}>
              <span className="material-symbols-outlined" style={{ fontSize: '17px' }}>add_shopping_cart</span> Registrar compra</button>
            <button className="btn btn-primary btn-sm" onClick={() => setModal({ tipo: 'servicio' })}>
              <span className="material-symbols-outlined" style={{ fontSize: '17px' }}>build</span> Registrar servicio</button>
          </div>
        </div>
      </div>

      {pestana === 'existencias' && (
        <div className="card">
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
            <input className="form-input" style={{ flex: '1 1 240px' }} placeholder="Buscar artículo o categoría…" value={busqueda} onChange={e => setBusqueda(e.target.value)} aria-label="Buscar artículo" />
            <button className="btn btn-secondary" onClick={() => setArticuloModal({})}><span className="material-symbols-outlined" style={{ fontSize: '17px' }}>post_add</span> Nuevo artículo</button>
          </div>
          <div className="table-container" style={{ maxHeight: '520px', overflowY: 'auto' }}>
            <table className="data-table">
              <thead><tr><th>Artículo</th><th style={{ textAlign: 'right' }}>Existencia</th><th style={{ textAlign: 'right' }}>Mínimo</th><th style={{ textAlign: 'right' }}>Costo prom.</th><th style={{ textAlign: 'right' }}>Valor</th><th>Estado</th><th style={{ textAlign: 'right' }}>Acciones</th></tr></thead>
              <tbody>
                {!filtrados.length && <tr><td colSpan="7" style={{ textAlign: 'center', padding: '28px', color: 'var(--on-surface-variant)' }}>
                  {articulos.length ? 'Ningún artículo coincide con la búsqueda.' : 'Aún no hay artículos. Crea el primero (por ejemplo «Filtro de aceite») y luego registra la compra.'}</td></tr>}
                {filtrados.map(a => (
                  <tr key={a.id}>
                    <td><div style={{ fontWeight: 600 }}>{a.nombre}</div><div style={{ fontSize: '12px', color: 'var(--on-surface-variant)' }}>{a.categoria || 'Sin categoría'}</div></td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{fmtCant(a.existencia)} <span style={{ fontWeight: 400, fontSize: '12px' }}>{a.unidad}</span></td>
                    <td className="mono" style={{ textAlign: 'right' }}>{fmtCant(a.minimo)}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{formatUSD(a.costo_promedio)}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{formatUSD(a.valor)}</td>
                    <td>{estado(a)}</td>
                    <td><div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                      <button className="btn btn-secondary btn-sm" title="Historial de movimientos" aria-label={`Historial de ${a.nombre}`} onClick={() => setModal({ tipo: 'historial', datos: a })}><span className="material-symbols-outlined" style={{ fontSize: '16px' }}>history</span></button>
                      <button className="btn btn-secondary btn-sm" title="Cuadrar con conteo físico" aria-label={`Cuadrar existencia de ${a.nombre}`} onClick={() => setModal({ tipo: 'ajuste', datos: a })}><span className="material-symbols-outlined" style={{ fontSize: '16px' }}>fact_check</span></button>
                      <button className="btn btn-secondary btn-sm" title="Editar" aria-label={`Editar ${a.nombre}`} onClick={() => setArticuloModal(a)}><span className="material-symbols-outlined" style={{ fontSize: '16px' }}>edit</span></button>
                      <button className="btn btn-secondary btn-sm" style={{ color: 'var(--tertiary)' }} title="Eliminar" aria-label={`Eliminar ${a.nombre}`}
                        onClick={() => setModal({ tipo: 'confirmar', datos: { titulo: `¿Eliminar «${a.nombre}»?`, texto: a.existencia ? `Todavía hay ${fmtCant(a.existencia)} ${a.unidad} registrados. Sus compras y servicios anteriores se conservan.` : 'Sus compras y servicios anteriores se conservan.', accion: () => eliminar('inventario:eliminarArticulo', a.id, 'Artículo eliminado') } })}>
                        <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>delete</span></button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {pestana === 'compras' && (
        <div className="table-container" style={{ maxHeight: '560px', overflowY: 'auto' }}>
          <table className="data-table">
            <thead><tr><th>Fecha</th><th>Pagó</th><th>Proveedor</th><th>Artículos</th><th style={{ textAlign: 'right' }}>Total</th><th></th></tr></thead>
            <tbody>
              {!compras.length && <tr><td colSpan="6" style={{ textAlign: 'center', padding: '28px', color: 'var(--on-surface-variant)' }}>Aún no hay compras registradas.</td></tr>}
              {compras.map(c => (
                <tr key={c.gasto_uuid || c.fecha}>
                  <td className="mono" style={{ whiteSpace: 'nowrap' }}>{c.fecha}</td>
                  <td>{c.agente || <span style={{ color: 'var(--on-surface-variant)' }}>La empresa</span>}</td>
                  <td>{c.proveedor || '—'}{c.factura && <div className="mono" style={{ fontSize: '12px', color: 'var(--on-surface-variant)' }}>Fact. {c.factura}</div>}</td>
                  <td style={{ fontSize: '13px' }}>{c.lineas.map((l, i) => <div key={i}>{fmtCant(l.cantidad)} × {l.articulo} <span className="mono" style={{ color: 'var(--on-surface-variant)' }}>@ {formatUSD(l.costo_unitario)}</span></div>)}</td>
                  <td className="mono" style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatUSD(c.total)}</td>
                  <td style={{ textAlign: 'right' }}>{c.gasto_uuid && (
                    <button className="btn btn-secondary btn-sm" style={{ color: 'var(--tertiary)' }} aria-label="Eliminar compra" title="Eliminar compra"
                      onClick={() => setModal({ tipo: 'confirmar', datos: { titulo: '¿Eliminar esta compra?', texto: `Se quitan sus artículos del almacén${c.agente ? ` y se devuelve ${formatUSD(c.total)} al saldo de ${c.agente}` : ''}. No se puede deshacer.`, accion: () => eliminar('inventario:eliminarCompra', c.gasto_uuid, 'Compra eliminada') } })}>
                      <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>delete</span></button>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pestana === 'servicios' && (
        <div>
          <div style={{ display: 'flex', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' }}>
            <select className="form-select" style={{ maxWidth: '280px' }} value={filtroGandola} onChange={e => setFiltroGandola(e.target.value)} aria-label="Filtrar por gandola">
              <option value="">Todas las gandolas</option>
              {gandolas.map(g => <option key={g.id} value={g.placa}>{etiquetaGandola(g.placa, gandolas)}</option>)}
            </select>
          </div>
          <div className="table-container" style={{ maxHeight: '520px', overflowY: 'auto' }}>
            <table className="data-table">
              <thead><tr><th>Fecha</th><th>Gandola</th><th>Servicio</th><th style={{ textAlign: 'right' }}>Kilometraje</th><th>Piezas usadas</th><th style={{ textAlign: 'right' }}>Costo</th><th></th></tr></thead>
              <tbody>
                {!serviciosFiltrados.length && <tr><td colSpan="7" style={{ textAlign: 'center', padding: '28px', color: 'var(--on-surface-variant)' }}>Aún no hay servicios registrados{filtroGandola ? ' para esta gandola' : ''}.</td></tr>}
                {serviciosFiltrados.map(s => (
                  <tr key={s.id}>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>{s.fecha}</td>
                    <td style={{ fontWeight: 600 }}>{etiquetaGandola(s.id_gandola, gandolas)}</td>
                    <td>{s.tipo}{s.descripcion && <div style={{ fontSize: '12px', color: 'var(--on-surface-variant)' }}>{s.descripcion}</div>}</td>
                    <td className="mono" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{s.kilometraje != null ? `${fmtCant(s.kilometraje)} km` : '—'}</td>
                    <td style={{ fontSize: '13px' }}>{s.piezas.length ? s.piezas.map((p, i) => <div key={i}>{fmtCant(p.cantidad)} × {p.articulo}</div>) : '—'}
                      {s.costo_adicional > 0 && <div style={{ color: 'var(--on-surface-variant)' }}>+ otros {formatUSD(s.costo_adicional)}</div>}</td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatUSD(s.costo_total)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-secondary btn-sm" style={{ color: 'var(--tertiary)' }} aria-label="Eliminar servicio" title="Eliminar servicio"
                        onClick={() => setModal({ tipo: 'confirmar', datos: { titulo: '¿Eliminar este servicio?', texto: 'Las piezas vuelven al almacén y se quita el gasto de la gandola. No se puede deshacer.', accion: () => eliminar('inventario:eliminarServicio', s.uuid, 'Servicio eliminado') } })}>
                        <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>delete</span></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modal?.tipo === 'compra' && <CompraModal articulos={articulos} agentes={agentes} onClose={cerrar} onGuardado={trasGuardar} onNuevoArticulo={() => setArticuloModal({})} showToast={showToast} />}
      {modal?.tipo === 'servicio' && <ServicioModal articulos={articulos} gandolas={gandolas} onClose={cerrar} onGuardado={trasGuardar} showToast={showToast} />}
      {modal?.tipo === 'ajuste' && <AjusteModal articulo={modal.datos} onClose={cerrar} onGuardado={trasGuardar} showToast={showToast} />}
      {modal?.tipo === 'historial' && <HistorialModal articulo={modal.datos} gandolas={gandolas} onClose={cerrar} />}
      {modal?.tipo === 'confirmar' && <ConfirmarModal {...modal.datos} onConfirmar={modal.datos.accion} onClose={cerrar} />}
      {articuloModal && <ArticuloModal articulo={articuloModal} onClose={() => setArticuloModal(null)} onGuardado={() => { setArticuloModal(null); cargar(); }} showToast={showToast} />}
    </div>
  );
}
