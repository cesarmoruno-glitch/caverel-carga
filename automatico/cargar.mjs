// Caverel Flotas · carga diaria automática SIN Altoro (GitHub Actions, cada mañana).
// Histórico guardado (datos/historico.csv.gz, el último CSV de Altoro que se cargó) + días de Uber hasta ayer → mismos cálculos
// que «Actualizar con Uber» en Carga diaria (web/ingesta.js y web/cargauber.js, los mismos archivos que usa la web).
// Si ya está al día, o Uber aún no tiene ayer, no hace nada (se vuelve a intentar en la siguiente hora programada).
// Secretos (GitHub → Settings → Secrets and variables → Actions): SUPABASE_URL y SUPABASE_SERVICE_KEY. Nunca en el código.
import { createClient } from '@supabase/supabase-js';
import Papa from 'papaparse';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
globalThis.window = globalThis;
for (const f of ['web/ingesta.js', 'web/cargauber.js']) vm.runInThisContext(readFileSync(raiz + f, 'utf8'), { filename: f });

const URL_ = process.env.SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_KEY, FORZAR = process.env.FORZAR === '1';
if (!URL_ || !KEY) { console.error('Faltan los secretos SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }
const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
const madrid = d => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(d);
const HOY = madrid(new Date()), AYER = madrid(new Date(Date.now() - 864e5));
const doc = async id => { const { data, error } = await sb.from('docs').select('data').eq('col', 'sistema').eq('id', id).maybeSingle(); if (error) throw error; return data ? data.data : null; };
const guardarDoc = async (col, id, data) => { const { error } = await sb.from('docs').upsert({ col, id, data }); if (error) throw error; };
const subir = async (nombre, obj) => { const { error } = await sb.storage.from('datos').upload(nombre, new Blob([JSON.stringify(obj)], { type: 'application/json' }), { upsert: true, cacheControl: '0', contentType: 'application/json' }); if (error) throw error; };
const anotar = async (o) => { try { await guardarDoc('sistema', 'carga_auto', { ...o, cuando: new Date().toISOString() }); } catch (e) { console.error(e); } console.log(JSON.stringify(o)); };

try {
  const [flotas, codigos, historico, ultima] = await Promise.all([doc('flotas'), doc('codigos'), doc('historico'), doc('ultima_carga')]);
  if (!flotas) throw new Error('Falta sistema/flotas');
  if (!historico) throw new Error('No hay histórico guardado: carga una vez el último CSV de Altoro en Carga diaria');
  if (ultima && ultima.fin_dia >= AYER && !FORZAR) { await anotar({ ok: true, nada: `ya al día (hasta el ${ultima.fin_dia})` }); process.exit(0); }
  const { count } = await sb.from('uber_dia').select('dia', { count: 'exact', head: true }).eq('dia', AYER);
  if (!count && !FORZAR) { await anotar({ ok: true, nada: `Uber aún no tiene el ${AYER}; se reintenta en la próxima hora` }); process.exit(0); }

  const { data: gz, error: e1 } = await sb.storage.from('datos').download('historico.csv.gz'); if (e1) throw e1;
  const txt = gunzipSync(Buffer.from(await gz.arrayBuffer())).toString('utf8');
  const ing = globalThis.crearIngesta(flotas, (codigos || {}).map || {});
  const UB = globalThis.CargaUber.uberRelleno(flotas, historico.hasta, sb, HOY), add = UB.add(ing);
  Papa.parse(txt, { header: true, skipEmptyLines: true, step: r => add(r.data) });
  const rell = await UB.terminar(ing);
  const r = ing.finish({ mb: +(txt.length / 1048576).toFixed(1) });
  if (!r.data.days.length || r.data.drivers.length < 50) throw new Error('Resultado vacío: no se guarda nada');
  if (ultima && r.data.carga.fin_dia <= ultima.fin_dia && !FORZAR) { await anotar({ ok: true, nada: `sin días nuevos (Uber hasta el ${r.data.carga.fin_dia})` }); process.exit(0); }
  await globalThis.CargaUber.guardarResultado(r, { sb, subir, guardarDoc, cfg: flotas, rell, por: 'automático (sin Altoro)', msg: t => console.log(t) });
  await anotar({ ok: true, fin_dia: r.data.carga.fin_dia, conUber: rell.dias, filasUber: rell.filas, facturacionUber: Math.round(rell.fact), sinKm: rell.sinKm || 0, alarmas: r.data.alerts.length, aviso: rell.aviso || null });
} catch (e) {
  await anotar({ ok: false, error: String(e && e.message || e).slice(0, 500) });
  process.exit(1);
}
