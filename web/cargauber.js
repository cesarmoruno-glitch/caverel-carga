// Caverel Flotas · carga sin Altoro (cargauber.js, compartido: navegador en «Carga diaria» y carga automática diaria en GitHub Actions).
// uberRelleno: completa con los datos de Uber de cada noche los días que le faltan al CSV / histórico guardado.
// guardarResultado: sube lo calculado por la ingesta (actual.json, mapas de calor, histórico mensual, códigos, última carga).
(function (root) {
  const fmt = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '';
  // ---------- Altoro no ha llegado: los días que faltan (hasta ayer) se construyen con los datos de Uber de cada noche
  // (uber_dia: facturación, viajes, cancelaciones, km de viaje y facturación por hora; uber_horas: horas conectado;
  // sherlog_km: km del GPS de cada coche, repartidos entre sus conductores según los km de viaje).
  // Las filas del CSV de los últimos días se guardan aparte: el último día del CSV (que llega a medias) se cambia por el de Uber.
  function uberRelleno(cfg, hastaFijo, sb, hoyISO) {   // hastaFijo: último día completo conocido (histórico guardado); hoyISO: hoy en Madrid
    const isoF = s => { s = String(s || ''); let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return m[0]; m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null; };
    const mas = (d, k) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };
    const HOY = hoyISO, AYER = mas(HOY, -1), CORTE = mas(HOY, -45), APRENDE = mas(HOY, -60);
    const recientes = [], empDe = new Map(), conNombre = new Set();
    const add = ing => o => {
      const f = isoF(o.fecha), id = String(o.conductorId || '').trim().toLowerCase();
      if (o.conductorNombre && String(o.conductorNombre).trim()) conNombre.add(id);
      if (f && f >= APRENDE && o.empresaNombre && !id.startsWith('00000000')) { const q = empDe.get(id); if (!q || f >= q.f) empDe.set(id, { f, emp: o.empresaNombre }); }
      if (f && f >= CORTE) { recientes.push(o); return; } ing.add(o);
    };
    const todas = async (q) => { const out = []; for (let p = 0; ; p += 1000) { const { data, error } = await q().range(p, p + 999); if (error) throw error; out.push(...(data || [])); if (!data || data.length < 1000) break; } return out; };
    const normM = m => { const x = String(m || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), k = /^(\d{4})([A-Z]{3})$/.exec(x); return k ? k[1] + '-' + k[2] : (x || ''); };
    const foldT = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\b(S ?L ?U?|SLU|SL|SA|SAU|SOCIEDAD LIMITADA)\b/g, ' ').split(/\s+/).filter(w => w.length > 1);
    async function terminar(ing) {
      let maxF = ''; recientes.forEach(o => { const f = isoF(o.fecha); if (f > maxF) maxF = f; });
      const ultCompleto = hastaFijo || (maxF ? mas(maxF, -1) : mas(CORTE, -1));
      if (ultCompleto >= AYER) { recientes.forEach(ing.add);
        // histórico guardado completo hasta ayer: marca del día siguiente para que el último día cuente como completo (si no, la ingesta lo toma como «a medias»)
        if (hastaFijo) ing.add({ fecha: mas(ultCompleto, 1) + ' 00:00:00', conductorId: '00000000-0000-0000-0000-000000000000', empresaNombre: '' });
        return { dias: [], filas: 0, fact: 0 }; }
      const a = mas(ultCompleto, 1);
      const [ud, uh] = await Promise.all([
        todas(() => sb.from('uber_dia').select('dia,org,flota,conductor,matricula,viajes,canc_cli,canc_cond,facturacion,km,por_hora').gte('dia', a).lte('dia', AYER).order('dia')),
        todas(() => sb.from('uber_horas').select('dia,org,flota,conductor,online').gte('dia', a).lte('dia', AYER).order('dia'))]);
      // solo días seguidos con datos de Uber
      const conDatos = new Set(ud.map(x => x.dia)), dias = []; for (let d = a; d <= AYER; d = mas(d, 1)) { if (!conDatos.has(d)) break; dias.push(d); }
      if (!dias.length) { recientes.forEach(ing.add); return { dias: [], filas: 0, fact: 0, aviso: `Uber aún no tiene datos del ${fmt(a)}: se ha cargado solo el CSV.` }; }
      const fin = dias[dias.length - 1];
      recientes.forEach(o => { const f = isoF(o.fecha); if (f && f <= ultCompleto) ing.add(o); });   // el día a medias del CSV se cambia por el de Uber
      // empresa del CSV de cada flota de Uber: donde facturaban sus conductores; si no, por el nombre
      const crudas = [...new Set(Object.values(cfg.gestores || {}).flat())], ren = cfg.renombrar || {};
      const votos = new Map(); ud.forEach(x => { const e = empDe.get(String(x.conductor).toLowerCase()); if (!e) return; const v = votos.get(x.org) || new Map(); v.set(e.emp, (v.get(e.emp) || 0) + 1); votos.set(x.org, v); });
      const empOrg = new Map();
      const porNombre = fl => { const t = foldT(fl); let best = '', bs = 0; crudas.forEach(c => { const u = foldT(c); if (!u.length || !t.length) return; const k = t.filter(w => u.includes(w)).length / Math.min(t.length, u.length); if (k > bs) { bs = k; best = c; } }); return bs >= 0.6 ? best : ''; };
      [...new Set(ud.map(x => x.org).concat(uh.map(x => x.org)))].forEach(org => { const v = votos.get(org), fl = (ud.find(x => x.org === org) || uh.find(x => x.org === org) || {}).flota || '';
        const top = v ? [...v.entries()].sort((p, q) => q[1] - p[1])[0][0] : ''; empOrg.set(org, top || porNombre(fl) || fl); });
      // km de Sherlog por coche y día
      let km = new Map(), sinKm = 0;
      try { const k = await todas(() => sb.from('sherlog_km').select('dia,matricula,km').gte('dia', a).lte('dia', fin)); k.forEach(x => { if (x.km != null && x.km >= 0 && x.km < 2000) km.set(x.dia + '|' + normM(x.matricula), +x.km); }); } catch (e) { console.warn('sherlog_km', e); }
      // filas al estilo Altoro
      const filas = new Map(); // dia|org|conductor|mat
      ud.forEach(x => { if (!dias.includes(x.dia)) return; const k = [x.dia, x.org, String(x.conductor).toLowerCase(), normM(x.matricula)].join('|'); const o = filas.get(k) || { dia: x.dia, org: x.org, id: String(x.conductor).toLowerCase(), mat: normM(x.matricula), imp: 0, ok: 0, cc: 0, cl: 0, kmv: 0, h: 0, ph: Array(24).fill(0) };
        o.imp += +x.facturacion || 0; o.ok += x.viajes || 0; o.cc += x.canc_cond || 0; o.cl += x.canc_cli || 0; o.kmv += +x.km || 0; (x.por_hora || []).forEach((v, i) => { if (i < 24) o.ph[i] += +v || 0; }); filas.set(k, o); });
      uh.forEach(x => { if (!dias.includes(x.dia)) return; const id = String(x.conductor).toLowerCase(), mias = [...filas.values()].filter(o => o.dia === x.dia && o.org === x.org && o.id === id);
        if (mias.length) mias.sort((p, q) => q.ok - p.ok)[0].h += +x.online || 0;
        else if (+x.online > 0) filas.set([x.dia, x.org, id, ''].join('|'), { dia: x.dia, org: x.org, id, mat: '', imp: 0, ok: 0, cc: 0, cl: 0, kmv: 0, h: +x.online, ph: Array(24).fill(0) }); });
      // km del GPS: los del coche ese día, repartidos entre sus filas por km de viaje
      const porCoche = new Map(); filas.forEach(o => { if (!o.mat) return; const k = o.dia + '|' + o.mat; (porCoche.get(k) || porCoche.set(k, []).get(k)).push(o); });
      porCoche.forEach((l, k) => { const t = km.get(k); if (t == null) { sinKm++; return; } const tot = l.reduce((s2, o) => s2 + o.kmv, 0); l.forEach(o => { o.kmg = tot > 0 ? t * o.kmv / tot : t / l.length; }); });
      // nombres: los que guarda la carga de Uber (los conductores nuevos no dependen del CSV de Altoro)
      const nombres = new Map(), ids = [...new Set([...filas.values()].map(o => o.id))];
      const leerNombres = async () => { try { for (let i = 0; i < ids.length; i += 200) { const { data } = await sb.from('uber_nombres').select('conductor,nombre').in('conductor', ids.slice(i, i + 200)); (data || []).forEach(x => nombres.set(x.conductor, x.nombre)); } } catch (e) { console.warn('uber_nombres', e); } };
      await leerNombres();
      // conductores nuevos sin nombre: se piden a la función de Uber (lee los informes de las últimas noches) y se vuelve a mirar
      let sinNombre = ids.filter(i => !nombres.has(i) && !conNombre.has(i));
      if (sinNombre.length) { try { await sb.functions.invoke('uber', { body: { accion: 'nombres', dias: 3 } }); await leerNombres(); } catch (e) { console.warn('nombres de Uber', e); } sinNombre = ids.filter(i => !nombres.has(i) && !conNombre.has(i)); }
      let fact = 0;
      filas.forEach(o => { fact += o.imp; const r = { fecha: o.dia + ' 00:00:00', conductorId: o.id, conductorNombre: nombres.get(o.id) || '', empresaNombre: empOrg.get(o.org) || '', matricula: o.mat,
        viajeImporte: o.imp, horasOnline: o.h, tipoEventoViajeCompleto: o.ok, tipoEventoViajeCanceladoConductor: o.cc, tipoEventoViajeCanceladoCliente: o.cl,
        desplazamientoDistanciaMetros: Math.round((o.kmg != null ? o.kmg : o.kmv) * 1000), viajeMetros: Math.round(o.kmv * 1000), desplazamientoVelocidadMax: 0, eventoBolt: 0 };
        o.ph.forEach((v, i) => { r['viajeImporteIntervaloHora_' + String(i).padStart(2, '0')] = v; }); ing.add(r); });
      // marca: el «último día a medias» es el siguiente, así el último día completo es el de Uber
      ing.add({ fecha: mas(fin, 1) + ' 00:00:00', conductorId: '00000000-0000-0000-0000-000000000000', empresaNombre: '' });
      return { dias, filas: filas.size, fact, sinKm, ultAltoro: ultCompleto, sinNombre: sinNombre.length };
    }
    return { add, terminar };
  }


  // ctx: { sb, subir(nombre, obj), guardarDoc(col, id, data), cfg, por, rell, msg(texto), hw: async () => {} }
  async function guardarResultado(r, ctx) {
    const { data, codigos, heatSemanas, historico, diaComp, otras, orden } = r, msg = ctx.msg || (() => {}), rell = ctx.rell;
    msg('Guardando…');
    await ctx.subir('actual.json', data);
    if (ctx.hw) await ctx.hw();
    // el orden de las empresas queda fijado: cada empresa conserva su número aunque se añadan otras
    try { if (orden && JSON.stringify(ctx.cfg.orden || []) !== JSON.stringify(orden)) await ctx.guardarDoc('sistema', 'flotas', { ...ctx.cfg, orden }); } catch (e) { console.error(e); }
    if (heatSemanas) await ctx.subir('heat_semanas.json', heatSemanas);
    if (diaComp) await ctx.subir('diacomp.json', diaComp);
    if (historico) {   // meses fuera de la ventana diaria: los que falten y el último (que va creciendo)
      const { data: ya } = await ctx.sb.storage.from('datos').list('diario', { limit: 100 });
      const hay = new Set((ya || []).map(x => x.name.replace(/\.json$/, ''))), meses = Object.keys(historico).sort(), ultimo = meses[meses.length - 1];
      for (const m of meses) if (!hay.has(m) || m === ultimo) { msg(`Guardando el histórico (${m})…`); await ctx.subir(`diario/${m}.json`, { mes: m, filas: historico[m] }); }
    }
    await ctx.guardarDoc('sistema', 'codigos', { map: codigos });
    try { await ctx.guardarDoc('sistema', 'empresas_csv', { fin_dia: data.carga.fin_dia, lista: (otras || []).slice(0, 200), cuando: new Date().toISOString() }); } catch (e) { console.error(e); }
    await ctx.guardarDoc('sistema', 'ultima_carga', { fin_dia: data.carga.fin_dia, filas: data.carga.rows, nuevas: data.carga.nuevas, conductoresNuevos: data.carga.conductoresNuevos,
      alarmas: data.alerts.length, por: ctx.por, cuando: new Date().toISOString(), ...(rell && rell.dias.length ? { conUber: rell.dias } : {}) });
  }
  root.CargaUber = { uberRelleno, guardarResultado, fmt };
})(typeof window !== 'undefined' ? window : globalThis);
