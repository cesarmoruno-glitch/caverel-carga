// Caverel Flotas · procesado del CSV diario (InformeCaverel.csv) en el navegador.
// Reproduce lo que hacía build.py: agrega por mes, por día (últimas 9 semanas), mapas de calor,
// conductores (una persona = un mismo nombre de cuenta Uber), códigos estables y alarmas.
// Uso: const ing = crearIngesta(config, codigos); ing.add(fila) por cada fila; const {data, codigos} = ing.finish({mb});
(function (root) {
  const HI = Array.from({ length: 24 }, (_, i) => 'viajeImporteIntervaloHora_' + String(i).padStart(2, '0'));
  const NUM = ['viajeImporte', 'horasOnline', 'tipoEventoViajeCompleto', 'tipoEventoViajeCanceladoConductor', 'tipoEventoViajeCanceladoCliente',
    'desplazamientoDistanciaMetros', 'viajeMetros', 'desplazamientoVelocidadMax', 'eventoBolt'];
  const n = v => { if (v === undefined || v === null || v === '') return 0; const x = +v; return isFinite(x) ? x : 0; };
  const r2 = x => Math.round(x * 100) / 100, r1 = x => Math.round(x * 10) / 10;
  // Altoro ha usado dos formatos de fecha: «MM/DD/AAAA hh:mm:ss» y «AAAA-MM-DD hh:mm:ss»
  const iso = s => { s = s || ''; let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]}`; m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null; };
  const stamp = s => { s = s || ''; let m = /^(\d{4})-(\d{2})-(\d{2})[ T]?(\d{1,2}:\d{2}(:\d{2})?)?/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]} ${(m[4] || '').padStart(8, '0')}`; m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s*(\d{1,2}:\d{2}(:\d{2})?)?/.exec(s); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')} ${(m[4] || '').padStart(8, '0')}` : null; };
  const addDays = (d, k) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };
  const wday = d => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; // lunes = 0
  const ddmm = d => d.slice(8, 10) + '/' + d.slice(5, 7);
  const fold = s => String(s).normalize('NFD').replace(/[^\x00-\x7f]/g, '').toUpperCase().split(/\s+/).filter(Boolean).join(' ');
  const tc = s => String(s).trim().split(/\s+/).map(w => w.slice(0, 1).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  const NA = new Set(['', 'N/A', 'NA', 'n/a', 'null', 'NULL', 'NaN', 'nan', '#N/A', 'None', '<NA>', '-NaN', '-nan', '#NA', '1.#IND', '1.#QNAN', '-1.#IND', '-1.#QNAN', '#N/A N/A']);
  const txt = v => { const s = (v === undefined || v === null) ? '' : String(v).trim(); return NA.has(s) ? '' : s; };
  const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const fx0 = x => Math.round(x).toString();
  const fx1 = x => (Math.round(x * 10) / 10).toFixed(1);

  function prettyf(c, special) {
    if (special[c]) return special[c];
    const x = c.trim().replace(/,?\s*(S\.?L\.?U?\.?|SL|SLU|SOCIEDAD LIMITADA)$/, '').trim().replace(/^[ ,.]+|[ ,.]+$/g, '');
    return x.split(/\s+/).map(w => ['XVII', 'JHR', 'PYR', 'VTC', 'SL'].includes(w) ? w : w.slice(0, 1).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  }

  function crearIngesta(cfg, codigosPrevios) {
    const GEST = cfg.gestores, COCHES = cfg.coches, OLD = cfg.orden || [], SPECIAL = cfg.nombres || {}, REN = cfg.renombrar || {};
    const allc = Object.values(GEST).flat();
    const comps = OLD.filter(c => allc.includes(c)).concat(allc.filter(c => !OLD.includes(c)).sort(cmp));
    const compIdx = new Map(comps.map((c, i) => [c, i]));
    const cg = {}; Object.entries(GEST).forEach(([g, cs]) => cs.forEach(c => cg[c] = g));
    // estado global
    let rows = 0, ghostAll = 0, fin = 0, vel = 0, dist = 0, maxF = '';
    const diasAll = new Set(), porDia = new Map();
    const nm = new Map();       // conductorId -> [fecha, nombre] (último nombre, todas las empresas)
    const R = [];               // filas de las 63 empresas: [f, id, comp, mat, ...valores, ...heat]
    const otras = new Map();    // empresas del CSV que no están en sistema/flotas: nombre -> {filas, imp, ult, cond}
    function add(o) {
      const f = iso(o.fecha); if (!f) return;
      rows++; diasAll.add(f); porDia.set(f, (porDia.get(f) || 0) + 1); if (f > maxF) maxF = f;
      const id = String(o.conductorId || '').trim().toLowerCase(); // Altoro ha pasado a mandar los UUID en mayúsculas
      if (id.startsWith('00000000')) ghostAll++;
      if (n(o.desplazamientoVelocidadMax) > 200) vel++;
      if (n(o.desplazamientoDistanciaMetros) > 1500000) dist++;
      const t1 = stamp(o.minFechaInicioEvento), t2 = stamp(o.maxFechaFinalEvento); if (t1 && t2 && t2 < t1) fin++;
      const nombre = txt(o.conductorNombre);
      if (nombre) { const p = nm.get(id); if (!p || f >= p[0]) nm.set(id, [f, nombre]); }
      let emp = o.empresaNombre || ''; if (REN[emp]) emp = REN[emp];
      const ci = compIdx.get(emp);
      if (ci === undefined && emp && !id.startsWith('00000000')) { const x = otras.get(emp) || { filas: 0, imp: 0, ult: '', prim: f, cond: new Set() }; x.filas++; x.imp += n(o[NUM[0]]); if (f > x.ult) x.ult = f; if (f < x.prim) x.prim = f; x.cond.add(id); otras.set(emp, x); }
      if (ci === undefined || id.startsWith('00000000')) return;
      const mat = txt(o.matricula) ? txt(o.matricula).split(',')[0].trim() : 'SIN-MAT';
      const v = NUM.map(k => n(o[k]));
      const h = HI.map(k => n(o[k]));
      R.push([f, id, ci, mat, ...v, (o.viajeMetros && n(o.viajeMetros) > 0 && n(o.desplazamientoDistanciaMetros) === 0) ? 1 : 0, h]);
    }
    // índices de las columnas en R
    const F = 0, ID = 1, CI = 2, MAT = 3, IMP = 4, HOR = 5, OK = 6, CCON = 7, CCLI = 8, KG = 9, KV = 10, VMAX = 11, BO = 12, NOGPS = 13, HEAT = 14;

    function finish(meta) {
      meta = meta || {};
      if (!maxF) throw new Error('No reconozco las fechas del archivo (columna «fecha»). ¿Es el informe de Altoro?');
      const END = addDays(maxF, -1);           // el último día del fichero llega a medias
      const E = k => addDays(END, -k);
      const d = R.filter(r => r[F] <= END);
      // códigos estables
      const code = Object.assign({}, codigosPrevios || {});
      const ids = [...new Set(d.map(r => r[ID]))].sort(cmp);
      const used = new Set(Object.values(code).map(c => +c.slice(2)));
      const pool = []; for (let k = 1000; k < 10000; k++) if (!used.has(k)) pool.push(k);
      for (let k = pool.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [pool[k], pool[j]] = [pool[j], pool[k]]; }
      const nuevos = [];
      ids.forEach(i => { if (!code[i]) { code[i] = 'C-' + pool.pop(); nuevos.push(i); } });
      // personas
      const last = new Map(); d.forEach(r => { const x = last.get(r[ID]); if (!x || r[F] > x) last.set(r[ID], r[F]); });
      const key = i => { const p = nm.get(i); return p && p[1] ? fold(p[1]) || ('ID:' + i) : 'ID:' + i; };
      const pkey = new Map(ids.map(i => [i, key(i)]));
      const persons = [...new Set(pkey.values())].sort(cmp);
      const pIdx = new Map(persons.map((k, j) => [k, j]));
      const drvIdx = new Map(ids.map(i => [i, pIdx.get(pkey.get(i))]));
      const pids = new Map(); ids.forEach(i => { const k = pkey.get(i); if (!pids.has(k)) pids.set(k, []); pids.get(k).push(i); });
      const pcode = new Map(), alias = {};
      pids.forEach((lst, k) => {
        const s = lst.slice().sort((a, b) => cmp(last.get(a), last.get(b)));
        const main = code[s[s.length - 1]]; pcode.set(k, main);
        s.slice(0, -1).forEach(i => alias[code[i]] = main);
      });
      const mats = [...new Set(d.map(r => r[MAT]))].sort(cmp); const matIdx = new Map(mats.map((m, j) => [m, j]));
      const months = [...new Set(d.map(r => r[F].slice(0, 7)))].sort(cmp); const mIdx = new Map(months.map((m, j) => [m, j]));
      // filas compactas: [f, di, ci, vi, ...]
      const X = d.map(r => ({ f: r[F], di: drvIdx.get(r[ID]), ci: r[CI], vi: matIdx.get(r[MAT]), r }));
      // mensual por conductor-empresa-coche
      const M = new Map();
      X.forEach(x => {
        const k = mIdx.get(x.f.slice(0, 7)) + '|' + x.di + '|' + x.ci + '|' + x.vi; let a = M.get(k);
        if (!a) { a = { m: mIdx.get(x.f.slice(0, 7)), di: x.di, ci: x.ci, vi: x.vi, imp: 0, h: 0, ok: 0, ca: 0, dias: new Set(), kg: 0, kv: 0, bo: 0, cc: 0 }; M.set(k, a); }
        const r = x.r; a.imp += r[IMP]; a.h += r[HOR]; a.ok += r[OK]; a.ca += r[CCON] + r[CCLI]; a.dias.add(x.f); a.kg += r[KG]; a.kv += r[KV]; a.bo += r[BO]; a.cc += r[CCON];
      });
      const monthly = [...M.values()].sort((a, b) => a.m - b.m || a.di - b.di || a.ci - b.ci || a.vi - b.vi)
        .map(a => [a.m, a.di, a.ci, a.vi, r2(a.imp), r2(a.h), Math.round(a.ok), Math.round(a.ca), a.dias.size, r1(a.kg / 1000), r1(a.kv / 1000), Math.round(a.bo), Math.round(a.cc)]);
      // diario: desde el lunes de hace 8 semanas
      const start8 = addDays(END, -wday(END) - 56);                      // últimas 8 semanas (mapas de calor, turno)
      const mesAnt = (() => { const y = +END.slice(0, 4), m = +END.slice(5, 7); return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`; })();
      const start = mesAnt < start8 ? mesAnt : start8;                     // el diario incluye siempre el mes anterior completo
      const days = []; for (let x = start; x <= END; x = addDays(x, 1)) days.push(x);
      const dayIdx = new Map(days.map((x, j) => [x, j]));
      const W = X.filter(x => x.f >= start);
      const daily = W.map(x => { const r = x.r; return [dayIdx.get(x.f), x.di, x.ci, x.vi, r2(r[IMP]), r2(r[HOR]), Math.round(r[OK]), Math.round(r[CCON] + r[CCLI]), r1(r[KG] / 1000), r1(r[KV] / 1000), Math.trunc(r[VMAX]), Math.round(r[CCON])]; });
      // mapas de calor (importe por día de la semana y hora)
      const heatC = {}, heatD = {}, ts = new Map();
      const heatDW = {}; // por conductor y semana natural (clave = lunes ISO): {slot: €} solo con las horas que facturó
      W.forEach(x => {
        if (x.f < start8) return;
        const w = wday(x.f), h = x.r[HEAT];
        const lunes = addDays(x.f, -w), hw = (heatDW[x.di] || (heatDW[x.di] = {}))[lunes] || (heatDW[x.di][lunes] = {});
        for (let k = 0; k < 24; k++) if (h[k]) hw[w * 24 + k] = (hw[w * 24 + k] || 0) + h[k];
        const hc = heatC[x.ci] || (heatC[x.ci] = new Array(168).fill(0)), hd = heatD[x.di] || (heatD[x.di] = new Array(168).fill(0));
        let a = 0, b = 0;
        for (let k = 0; k < 24; k++) { hc[w * 24 + k] += h[k]; hd[w * 24 + k] += h[k]; b += h[k]; if (k >= 6 && k < 18) a += h[k]; }
        const t = ts.get(x.di) || [0, 0, 0, 0, 0, 0]; t[0] += a; t[1] += b;
        if (x.f >= addDays(END, -13)) { t[2] += a; t[3] += b; } else { t[4] += a; t[5] += b; } // últimas 2 semanas / 6 anteriores
        ts.set(x.di, t);
      });
      const roundH = o => { Object.keys(o).forEach(k => o[k] = o[k].map(v => Math.round(v))); return o; };
      roundH(heatC); roundH(heatD);
      Object.values(heatDW).forEach(sem => Object.values(sem).forEach(o => Object.keys(o).forEach(k => { o[k] = Math.round(o[k]); if (!o[k]) delete o[k]; })));
      // conductores
      const firsts = new Map(), first = new Map(), lastDC = new Map(), lastVi = new Map(), lastViDC = new Map();
      const sumDC = new Map();
      X.forEach(x => {
        if (!firsts.has(x.di) || x.f < firsts.get(x.di)) firsts.set(x.di, x.f);
        const k = x.di + '|' + x.ci;
        if (!first.has(k) || x.f < first.get(k)) first.set(k, x.f);
        if (!lastDC.has(k) || x.f > lastDC.get(k)) lastDC.set(k, x.f);
        lastVi.set(x.di, x.vi); lastViDC.set(k, x.vi);
      });
      const pname = new Map();
      ids.slice().sort((a, b) => cmp(last.get(a), last.get(b))).forEach(i => { const p = nm.get(i); if (p) pname.set(pkey.get(i), p[1]); });
      const drivers = persons.map((k, j) => {
        const t = ts.get(j);
        // Turno: día si al menos la mitad de lo facturado es entre las 06:00 y las 18:00; si no, noche
        const tur = (a, b) => b > 0 ? (a / b >= 0.5 ? 'D' : 'N') : null;
        return { c: pcode.get(k), first: firsts.get(j), tn: t ? tur(t[0], t[1]) : null, tn2: t && t[3] >= 150 ? tur(t[2], t[3]) : null, tnPrev: t && t[5] >= 300 ? tur(t[4], t[5]) : null,
          n: pname.has(k) ? tc(pname.get(k)) : null, ids: pids.get(k).length };
      });
      // ---- alarmas
      const alerts = [];
      const grp = (rowsX, keyf) => { const m = new Map(); rowsX.forEach(x => { const k = keyf(x); let a = m.get(k); if (!a) { a = { dias: new Set(), imp: 0, h: 0, ok: 0, ca: 0, x }; m.set(k, a); } a.dias.add(x.f); a.imp += x.r[IMP]; a.h += x.r[HOR]; a.ok += x.r[OK]; a.ca += x.r[CCON] + x.r[CCLI]; }); return m; };
      const sortDC = keys => keys.sort((a, b) => { const [a1, a2] = a.split('|').map(Number), [b1, b2] = b.split('|').map(Number); return a1 - b1 || a2 - b2; });
      const L7 = X.filter(x => x.f >= E(6)), P28 = X.filter(x => x.f >= E(34) && x.f < E(6)), L4 = X.filter(x => x.f >= E(3));
      const all = grp(X, x => x.di + '|' + x.ci);
      sortDC([...first.keys()]).forEach(k => {
        const fs = first.get(k); if (fs < E(6)) return;
        const [di, ci] = k.split('|').map(Number); const s = all.get(k);
        alerts.push({ t: 'nuevo', sev: 'media', d: di, ci, v: lastViDC.get(k), fecha: fs, txt: `Empezó a facturar en esta empresa el ${ddmm(fs)}. Falta confirmar el alta en Airtable.`, dato: `${fx0(s.imp)} € en ${s.dias.size} día${s.dias.size !== 1 ? 's' : ''}` });
      });
      const p = grp(P28, x => x.di + '|' + x.ci), l7 = grp(L7, x => x.di + '|' + x.ci);
      const act4 = new Set(L4.map(x => x.di + '|' + x.ci)), act4d = new Set(L4.map(x => x.di));
      sortDC([...p.keys()]).forEach(k => {
        const r = p.get(k); const [di, ci] = k.split('|').map(Number);
        if (r.dias.size >= 12 && !act4.has(k) && !act4d.has(di)) {
          const ld = lastDC.get(k);
          alerts.push({ t: 'inactivo', sev: 'alta', d: di, ci, v: lastVi.get(di), fecha: ld, txt: `Sin actividad desde el ${ddmm(ld)}. Trabajó ${r.dias.size} días en las 4 semanas anteriores.`, dato: `Media previa ${fx0(r.imp / r.dias.size)} €/día` });
        }
      });
      sortDC([...l7.keys()]).forEach(k => {
        const r = l7.get(k), q = p.get(k); if (!q) return; const [di, ci] = k.split('|').map(Number);
        if (r.h >= 15 && q.h >= 40) {
          const eh = r.imp / r.h, ep = q.imp / q.h;
          if (eh < 0.8 * ep && eh >= 8 && ep <= 60)
            alerts.push({ t: 'caida', sev: eh < 0.7 * ep ? 'alta' : 'media', d: di, ci, v: lastVi.get(di), fecha: E(0), txt: `€/hora de la última semana: ${fx1(eh).replace('.', ',')} €, frente a ${fx1(ep).replace('.', ',')} € de las 4 semanas anteriores (${fx0((eh / ep - 1) * 100)} %).`, dato: `${fx0(r.h)} h en 7 días` });
        }
      });
      sortDC([...l7.keys()]).forEach(k => {
        const r = l7.get(k), tot = r.ok + r.ca; const [di, ci] = k.split('|').map(Number);
        if (tot >= 40 && r.ca / tot > 0.22)
          alerts.push({ t: 'cancel', sev: 'media', d: di, ci, v: lastVi.get(di), fecha: E(0), txt: `${fx0(r.ca / tot * 100)} % de cancelaciones en la última semana (${Math.round(r.ca)} de ${Math.round(tot)} solicitudes).`, dato: 'Media de la flota: ~13 %' });
      });
      const gps = new Map(); L7.forEach(x => { const k = x.vi + '|' + x.ci; if (!gps.has(k)) gps.set(k, new Set()); if (x.r[NOGPS]) gps.get(k).add(x.f); });
      sortDC([...gps.keys()]).forEach(k => {
        const nd = gps.get(k).size; const [vi, ci] = k.split('|').map(Number);
        if (nd >= 3) alerts.push({ t: 'gps', sev: 'media', d: null, ci, v: vi, fecha: E(0), txt: `Sherlog no registra kilómetros en ${nd} de los últimos 7 días, aunque el coche ha hecho viajes.`, dato: 'Revisar localizador' });
      });
      const vs = new Map(); L7.forEach(x => { if (x.r[VMAX] >= 165) { const k = x.di + '|' + x.ci + '|' + x.vi; vs.set(k, Math.max(vs.get(k) || 0, x.r[VMAX])); } });
      [...vs.keys()].sort((a, b) => { const A = a.split('|').map(Number), B = b.split('|').map(Number); return A[0] - B[0] || A[1] - B[1] || A[2] - B[2]; }).forEach(k => {
        const [di, ci, vi] = k.split('|').map(Number); const mx = Math.trunc(vs.get(k));
        alerts.push({ t: 'vel', sev: mx >= 185 ? 'alta' : 'media', d: di, ci, v: vi, fecha: E(0), txt: `Velocidad máxima registrada de ${mx} km/h en la última semana.`, dato: 'Dato de Sherlog' });
      });
      drivers.forEach((x, di) => {
        if (!x.tn2 || !x.tnPrev || x.tn2 === x.tnPrev) return;
        const k = [...lastDC.keys()].filter(kk => kk.startsWith(di + '|')).sort((a, b) => cmp(lastDC.get(b), lastDC.get(a)))[0]; if (!k) return;
        if (lastDC.get(k) < E(6)) return;
        const ci = +k.split('|')[1], nom = t => t === 'D' ? 'día' : 'noche';
        alerts.push({ t: 'turno', sev: 'media', d: di, ci, v: lastViDC.get(k), fecha: E(0), txt: `Ha pasado de turno de ${nom(x.tnPrev)} a ${nom(x.tn2)}: en las dos últimas semanas factura sobre todo de ${x.tn2 === 'D' ? '06:00 a 18:00' : '18:00 a 06:00'}.`, dato: 'Revisa su coche y su turno en la Plantilla' });
      });
      alerts.forEach(a => a.id = `a${a.t}-${a.ci}-${a.d !== null ? a.d : 'v' + a.v}-${a.fecha.replace(/-/g, '')}`);
      // ---- histórico: diario de los meses del año en curso que quedan fuera de la ventana (un archivo por mes, con claves estables)
      const prettyComps = comps.map(c => prettyf(c, SPECIAL));
      const anio = END.slice(0, 4) + '-01-01', historico = {};
      X.forEach(x => { if (x.f >= start || x.f < anio) return; const mes = x.f.slice(0, 7), r = x.r;
        (historico[mes] || (historico[mes] = [])).push([+x.f.slice(8, 10), pcode.get(persons[x.di]), prettyComps[x.ci], mats[x.vi], r2(r[IMP]), r2(r[HOR]), Math.round(r[OK]), Math.round(r[CCON] + r[CCLI]), r1(r[KG] / 1000), r1(r[KV] / 1000), Math.trunc(r[VMAX]), Math.round(r[CCON])]); });
      // ---- comparativa con el año anterior: facturación y horas por empresa y día desde el 1 de enero del año pasado
      const dcDesde = (+END.slice(0, 4) - 1) + '-01-01', dcN = Math.round((Date.parse(END) - Date.parse(dcDesde)) / 864e5) + 1;
      const dcImp = comps.map(() => new Array(dcN).fill(0)), dcH = comps.map(() => new Array(dcN).fill(0)), dcOk = comps.map(() => new Array(dcN).fill(0));
      X.forEach(x => { if (x.f < dcDesde) return; const k = Math.round((Date.parse(x.f) - Date.parse(dcDesde)) / 864e5); dcImp[x.ci][k] += x.r[IMP]; dcH[x.ci][k] += x.r[HOR]; dcOk[x.ci][k] += x.r[OK]; });
      const diaComp = { desde: dcDesde, hasta: END, imp: dcImp.map(a => a.map(v => Math.round(v))), h: dcH.map(a => a.map(v => Math.round(v * 10) / 10)), ok: dcOk.map(a => a.map(v => Math.round(v))) };
      const data = {
        gestores: GEST, comps: comps.map(c => prettyf(c, SPECIAL)), compGest: comps.map(c => cg[c]), coches: comps.map(c => COCHES[c] || 0), alias, months, days,
        drivers, mats, monthly, daily, heatC, heatD, alerts,
        carga: { rows, dias: diasAll.size, ghost: ghostAll, fin, vel, dist, nuevas: porDia.get(END) || 0, mb: meta.mb || 0, fin_dia: END, cargado: new Date().toISOString(), conductoresNuevos: nuevos.length }
      };
      return { data, orden: comps.slice(), heatSemanas: { fin_dia: END, d: heatDW }, historico, diaComp, codigos: code, faltan: allc.filter(c => !R.some(r => comps[r[CI]] === c)),
        // empresas que salen en el CSV y no están en la lista de flotas (las nuevas, como Lojacarve), con su actividad
        otras: [...otras.entries()].map(([nombre, x]) => ({ nombre, filas: x.filas, imp: Math.round(x.imp), prim: x.prim, ult: x.ult, conductores: x.cond.size })).sort((a, b) => a.ult < b.ult ? 1 : -1) };
    }
    return { add, finish };
  }
  root.crearIngesta = crearIngesta;
  root.prettyfComp = prettyf; // 30/11 · para reaplicar el reparto de sistema/flotas sin esperar a la carga
  if (typeof module !== 'undefined') module.exports = { crearIngesta };
})(typeof window !== 'undefined' ? window : globalThis);
