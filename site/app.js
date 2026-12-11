'use strict';
(function () {
  const APP = 'Animapp';
  /* ---------- utilidades ---------- */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const store = {
    get(k, d) { try { const v = localStorage.getItem('ap.' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem('ap.' + k, JSON.stringify(v)); return true; } catch (_) { toast('No se pudo guardar en este navegador.'); return false; } },
    del(k) { try { localStorage.removeItem('ap.' + k); } catch (_) {} },
  };
  let toastTimer;
  function toast(text) {
    const t = document.getElementById('toast');
    t.textContent = text; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  }
  const norm = s => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
  const paras = t => String(t).split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
  const STAGES = [
    { title: 'Conocer', from: 1, to: 7 }, { title: 'Contemplar', from: 8, to: 14 },
    { title: 'Combatir', from: 15, to: 21 }, { title: 'Transformar', from: 22, to: 30 },
  ];

  /* ---------- estado ---------- */
  let sections = [], journeys = new Map(), sessions = new Map(), ownerOf = new Map();
  const state = {
    get completed() { return new Set(store.get('completed', [])); },
    get favorites() { return new Set(store.get('favorites', [])); },
    get active() { return store.get('active', { ids: [], primary: null }); },
  };
  function toggleSet(key, id) {
    const s = new Set(store.get(key, [])); const on = !s.has(id);
    on ? s.add(id) : s.delete(id); store.set(key, [...s]); return on;
  }
  function setActive(id, on, primary) {
    const a = state.active; let ids = a.ids.filter(x => x !== id);
    if (on) ids.push(id);
    let p = a.primary;
    if (primary) p = id;
    if (!ids.includes(p)) p = ids[0] || null;
    store.set('active', { ids, primary: p });
  }
  const nextSession = (j, done) => j.sessions.findIndex(s => !done.has(s.id));

  /* ---------- componentes ---------- */
  function progress(done, total) {
    const pct = total ? Math.round(100 * done / total) : 0;
    return h('div', null,
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuenow': done, 'aria-valuemin': 0, 'aria-valuemax': total },
        h('div', { style: 'width:' + pct + '%' })),
      h('div', { class: 'progress-label' }, `${done} de ${total} jornadas`));
  }
  function card(...kids) { return h('div', { class: 'card' }, ...kids); }
  function section(title, text) { return h('div', null, h('h2', null, title), ...paras(text).map(p => h('p', null, p))); }
  function passage(title, label, text, credit, note) {
    return h('div', { class: 'card passage' }, h('h3', null, title), h('div', { class: 'label' }, label),
      ...paras(text).map(p => h('p', null, p)), credit && h('p', { class: 'credit' }, credit), note && h('p', { class: 'credit' }, note));
  }
  function plainCard(title, label, note) {
    return card(h('h3', null, title), h('p', null, label), note && h('p', { class: 'muted' }, note));
  }
  function journeyCard(j, done, active) {
    return h('div', { class: 'card tap', role: 'link', tabindex: 0, onclick: () => go('itinerario/' + j.id),
      onkeydown: e => { if (e.key === 'Enter') go('itinerario/' + j.id); } },
      h('h3', null, j.title), h('div', { class: 'muted' }, j.section + (active ? ' · Activo' : '')), progress(done, j.sessions.length));
  }
  function backButton(label = 'Volver') { return h('button', { class: 'text', onclick: () => history.length > 1 ? history.back() : go('') }, label); }
  function dateText() {
    const s = new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  const GRATUIDAD = {
    headline: 'Animapp muestra solo una cara de la fe: la del camino, la práctica y el esfuerzo. La otra cara es la Teología de la Gratuidad.',
    short: 'No importa cuánto esfuerzo hagas, cuántas horas dediques ni cuántos textos leas: Dios te regala sus dones porque sí y porque quiere.',
    foot: 'Esta oración no compra nada: responde a un amor que ya te ha precedido. Dios te da sus dones gratis, porque quiere.',
  };

  /* ---------- vistas ---------- */
  const routes = {};
  function view(name, fn) { routes[name] = fn; }

  view('', () => {
    const done = state.completed, a = state.active;
    const j = journeys.get(a.primary);
    const out = [h('h1', null, APP), h('p', { class: 'muted' }, dateText())];
    if (!j) {
      out.push(card(h('p', { class: 'italic' }, '«No te dejes vencer por el mal; antes bien, vence al mal con el bien»'), h('p', { class: 'muted' }, 'Romanos 12, 21')));
      out.push(h('p', null, 'El combate espiritual empieza al acoger la gracia de Dios. Elige un itinerario de treinta días y dedica unos minutos a la oración cada jornada.'));
      out.push(h('button', { class: 'primary block', onclick: () => go('oracion') }, 'Elegir un itinerario'));
    } else {
      const n = j.sessions.filter(s => done.has(s.id)).length, idx = nextSession(j, done);
      out.push(h('h2', null, j.title), progress(n, j.sessions.length));
      if (idx >= 0) {
        const s = j.sessions[idx];
        out.push(card(h('div', { class: 'muted' }, `Hoy · Día ${idx + 1} de ${j.sessions.length}`), h('h2', { style: 'margin-top:6px' }, s.title),
          h('div', { class: 'muted' }, s.reference), h('p', { style: 'margin-top:8px' }, s.purpose),
          h('button', { class: 'primary block', onclick: () => go('sesion/' + s.id) }, n === 0 ? 'Comenzar oración' : 'Continuar oración')));
      } else {
        out.push(card(h('h2', null, 'Has completado este itinerario'), h('p', null, 'Da gracias a Dios por el camino recorrido. Puedes repasar cualquier jornada o elegir otro itinerario.'),
          h('button', { class: 'primary block', onclick: () => go('oracion') }, 'Elegir otro itinerario')));
      }
      out.push(h('button', { class: 'block', onclick: () => go('itinerario/' + j.id) }, 'Ver itinerario'));
    }
    out.push(h('div', { class: 'card gratuidad stack' }, h('h2', { style: 'margin:0' }, 'La otra cara de la fe'), h('p', null, GRATUIDAD.headline),
      h('p', { class: 'italic' }, GRATUIDAD.short), h('button', { class: 'block', onclick: () => go('gratuidad') }, 'Leer más')));
    return out;
  });

  view('gratuidad', () => {
    const g = (t, ...p) => card(h('h3', null, t), ...p);
    return [h('h1', null, 'La otra cara de la fe'), h('div', { class: 'stack' },
      h('p', null, GRATUIDAD.headline),
      g('Una cara: la respuesta', h('p', null, 'Los itinerarios, las lecturas, el examen y los propósitos ayudan a responder a Dios con la propia vida. Esa respuesta es real y cuenta: Dios quiere asociarnos a la obra de su gracia. Pero es respuesta, no precio: nunca es lo que nos hace merecer su amor.')),
      g('La otra cara: el don', h('p', null, 'La Teología de la Gratuidad recuerda que todo comienza en Dios, que toma siempre la iniciativa. No importa cuánto esfuerzo hagas, cuántas horas dediques ni cuántos textos leas: Dios te regala sus dones porque sí y porque quiere. No se compran ni se ganan con nuestras fuerzas; se reciben. Y hasta la capacidad de responder es ya un don suyo.')),
      g('Lo que dice la Escritura',
        h('p', null, '«Gratis lo recibisteis; dadlo gratis.» (Mt 10, 8)'),
        h('p', null, '«En esto consiste el amor: no en que hayamos amado a Dios, sino en que él nos amó.» (1 Jn 4, 10)'),
        h('p', null, '«La prueba de que Dios nos ama es que Cristo, siendo nosotros todavía pecadores, murió por nosotros.» (Rom 5, 8)'),
        h('p', null, '«Habéis sido salvados gratuitamente, mediante la fe. Es decir, que esto no viene de vosotros, sino que es un don de Dios; tampoco viene de las obras, para que nadie se gloríe. En efecto, hechura suya somos: creados en Cristo Jesús para que hagamos buenas obras, que de antemano dispuso Dios que practicáramos.» (Ef 2, 8-10)'),
        h('p', null, '«No me habéis elegido vosotros a mí; más bien os he elegido yo a vosotros.» (Jn 15, 16)'),
        h('p', { class: 'muted' }, 'Biblia de Jerusalén, 4.ª ed., 2009.')),
      g('Lo que dice la Iglesia',
        h('p', null, '«La gracia es el favor, el auxilio gratuito que Dios nos da para responder a su llamada.» (Catecismo de la Iglesia Católica, 1996)'),
        h('p', null, '«Puesto que la iniciativa en el orden de la gracia pertenece a Dios, nadie puede merecer la gracia primera, en el inicio de la conversión, del perdón y de la justificación.» (CIC, 2010)'),
        h('p', null, '«Los méritos de las obras buenas deben atribuirse a la gracia de Dios en primer lugar, y al fiel, seguidamente.» (CIC, 2008)')),
      g('Cómo usar Animapp con esto en mente', h('p', null, 'Reza, lee y propón sin llevar la cuenta de méritos: no hace falta ganarse el amor de Dios. Un día en que no llegues, Dios no deja de amarte ni de darse; vuelve a empezar con confianza, y acude a los sacramentos, donde él mismo sale a tu encuentro. Un día en que llegues, da gracias: también eso es regalo.')),
      h('p', { class: 'muted italic' }, 'Animapp es una ayuda y no sustituye a los sacramentos ni al acompañamiento espiritual. Este texto está pendiente de revisión por una persona con formación teológica.'),
      backButton())];
  });

  view('oracion', () => {
    const done = state.completed, act = new Set(state.active.ids);
    const box = h('div', { class: 'stack' });
    const search = h('input', { type: 'search', placeholder: 'Buscar itinerario', 'aria-label': 'Buscar itinerario' });
    const open = new Set(store.get('openSections', []));
    function draw() {
      box.replaceChildren();
      const q = norm(search.value.trim());
      const list = [...journeys.values()];
      if (!q) {
        const mine = list.filter(j => act.has(j.id));
        if (mine.length) box.append(h('h2', null, 'Tus itinerarios'), ...mine.map(j => journeyCard(j, j.sessions.filter(s => done.has(s.id)).length, true)));
      }
      let any = false;
      for (const sec of sections) {
        const js = sec.journeys.filter(j => !q || norm(j.title).includes(q) || norm(sec.name).includes(q));
        if (!js.length) continue; any = true;
        const expanded = !!q || open.has(sec.name);
        box.append(h('button', { class: 'section-toggle', 'aria-expanded': expanded, onclick: () => {
          expanded ? open.delete(sec.name) : open.add(sec.name); store.set('openSections', [...open]); draw(); } },
          h('span', null, sec.name), h('span', { class: 'badge' }, `${js.length} ${expanded ? '▴' : '▾'}`)));
        if (expanded) box.append(...js.map(j => journeyCard(j, j.sessions.filter(s => done.has(s.id)).length, act.has(j.id))));
      }
      if (q && !any) box.append(h('p', null, `Ningún itinerario coincide con «${search.value.trim()}».`));
    }
    search.addEventListener('input', draw); draw();
    return [h('h1', null, 'Oración'), h('div', { class: 'stack' }, search, box)];
  });

  view('itinerario', ([id]) => {
    const j = journeys.get(id);
    if (!j) return [h('h1', null, 'Itinerario no disponible'), backButton()];
    const done = state.completed, a = state.active;
    const isActive = a.ids.includes(id), isPrimary = a.primary === id;
    const n = j.sessions.filter(s => done.has(s.id)).length, idx = nextSession(j, done);
    const out = [h('h1', null, j.title), h('div', { class: 'stack' }, progress(n, j.sessions.length))];
    const st = out[1];
    if (idx >= 0) st.append(h('button', { class: 'primary block', onclick: () => go('sesion/' + j.sessions[idx].id) }, n === 0 ? 'Comenzar oración' : `Continuar oración · Día ${idx + 1}`));
    if (isPrimary) st.append(h('p', { class: 'muted' }, 'Es tu itinerario principal en Hoy.'));
    if (isActive && !isPrimary) st.append(h('button', { class: 'block', onclick: () => { setActive(id, true, true); render(); } }, 'Mostrar en Hoy'));
    st.append(h('button', { class: 'block', onclick: () => { setActive(id, !isActive, !isActive && !a.primary); render(); } },
      isActive ? 'Quitar como itinerario activo' : 'Elegir como itinerario activo'));
    st.append(h('button', { class: 'block', onclick: () => go('lecturas/' + id) }, 'Ver índice de lecturas'));
    const nextDay = idx + 1;
    for (const stage of STAGES) {
      const days = []; for (let d = stage.from; d <= stage.to; d++) days.push(d);
      const count = days.filter(d => j.sessions[d - 1] && done.has(j.sessions[d - 1].id)).length;
      const key = 'stage.' + id + stage.title;
      const body = h('div', { class: 'stack' });
      let openNow = sessionStorageGet(key, nextDay >= stage.from && nextDay <= stage.to);
      const toggle = h('button', { class: 'section-toggle', 'aria-expanded': openNow, onclick: () => { openNow = !openNow; sessionStorageSet(key, openNow); fill(); } });
      function fill() {
        toggle.replaceChildren(h('span', null, `${stage.title} · Días ${stage.from}–${stage.to}`), h('span', { class: 'badge' }, `${count}/${days.length} ${openNow ? '▴' : '▾'}`));
        toggle.setAttribute('aria-expanded', openNow);
        body.replaceChildren();
        if (!openNow) return;
        const g = (j.guides || []).find(x => x.stage === stage.title);
        if (g) {
          body.append(h('details', null, h('summary', null, `Guía de ${stage.title}`), h('div', { class: 'stack' },
            h('p', null, g.introduction), section('Objetivo', g.objective), section('Preguntas para la etapa', (g.questions || []).join('\n\n')),
            section('Propósito de la etapa', g.purpose), section('Santo de referencia', g.saint), section('Virtud principal', g.virtue))));
        }
        for (const d of days) {
          const s = j.sessions[d - 1]; if (!s) continue;
          const mark = done.has(s.id) ? '✓ ' : d === nextDay ? '▶ ' : '';
          body.append(h('button', { class: 'link', onclick: () => go('sesion/' + s.id) }, `${mark}Día ${d} · ${s.title}`));
        }
      }
      fill(); st.append(h('hr'), toggle, body);
    }
    st.append(backButton());
    return out;
  });

  view('lecturas', ([id]) => {
    const j = journeys.get(id);
    if (!j) return [h('h1', null, 'Índice de lecturas'), h('p', null, 'Itinerario no disponible.'), backButton()];
    return [h('h1', null, 'Índice de lecturas'), h('h2', { style: 'margin-top:0' }, j.title),
      h('div', { class: 'stack' }, j.sessions.map((s, i) => h('div', { class: 'card tap', onclick: () => go('sesion/' + s.id) },
        h('h3', null, `Día ${i + 1} · ${s.title}`), h('div', null, s.reference), s.reading && h('div', { class: 'muted' }, s.reading)))),
      backButton('Volver al itinerario')];
  });

  function srcDetails(title, src) {
    if (!src) return null;
    let o = src; if (typeof o === 'string') { try { o = JSON.parse(o.replace(/'/g, '"')); } catch (_) { return card(h('h3', null, title), h('p', { class: 'muted' }, o)); } }
    return card(h('h3', null, title), h('p', { class: 'muted' }, [o.file, o.edition, o.pdfPages && 'PDF págs. ' + o.pdfPages.join(', ')].filter(Boolean).join(' · ')));
  }
  view('sesion', ([id]) => {
    const s = sessions.get(id);
    if (!s) return [h('h1', null, 'Meditación no disponible'), backButton()];
    const j = ownerOf.get(id), pos = j ? j.sessions.findIndex(x => x.id === id) : -1;
    const done = state.completed, finished = done.has(id), fav = state.favorites.has(id);
    const prev = j && pos > 0 ? j.sessions[pos - 1] : null, next = j && pos >= 0 ? j.sessions[pos + 1] : null;
    const out = [h('h1', null, s.title)], st = h('div', { class: 'stack' });
    if (j) st.append(h('div', { class: 'muted' }, `${j.title} · Día ${pos + 1} de ${j.sessions.length}`), progress(j.sessions.filter(x => done.has(x.id)).length, j.sessions.length));
    st.append(s.biblicalText ? passage('Palabra de Dios', s.reference, s.biblicalText, 'Biblia de Jerusalén, 4.ª ed. (2009)') : plainCard('Referencias bíblicas', s.reference));
    if (s.reading) st.append(s.readingText ? passage('Lectura de autor', s.reading, s.readingText, null, s.readingNote) : plainCard('Lectura de autor', s.reading, s.readingNote));
    st.append(section('Meditación', s.meditation), card(h('h3', null, 'Oración'), h('p', { class: 'italic' }, s.prayer)),
      section('Propósito para hoy', s.purpose), section('Examen', s.examination), h('p', { class: 'muted italic' }, GRATUIDAD.foot));
    if (s.biblicalSource || s.readingSource) {
      const d = h('details', null, h('summary', null, 'Fuentes y páginas'), h('div', { class: 'stack' }, srcDetails('Fuente bíblica', s.biblicalSource), srcDetails('Fuente de la lectura', s.readingSource)));
      st.append(d);
    }
    st.append(h('button', { class: 'primary block', onclick: () => {
      const on = toggleSet('completed', id);
      if (on) { toast('Jornada completada. Que Dios bendiga tu día.'); }
      render();
    } }, finished ? 'Desmarcar como completada' : 'Marcar como completada'));
    st.append(h('div', { class: 'row' },
      h('button', { disabled: !prev, onclick: () => prev && go('sesion/' + prev.id, true) }, '‹ Día anterior'),
      h('button', { disabled: !next, onclick: () => next && go('sesion/' + next.id, true) }, 'Día siguiente ›')));
    st.append(h('button', { class: 'block', onclick: () => { toggleSet('favorites', id); render(); } }, fav ? 'Quitar de guardadas' : 'Guardar meditación'), backButton());
    out.push(st); return out;
  });
  function sessionStorageGet(k, d) { try { const v = sessionStorage.getItem('ap.' + k); return v == null ? d : v === '1'; } catch (_) { return d; } }
  function sessionStorageSet(k, v) { try { sessionStorage.setItem('ap.' + k, v ? '1' : '0'); } catch (_) {} }

  view('camino', () => {
    const done = state.completed, fin = [...sessions.values()].filter(s => done.has(s.id));
    const out = [h('h1', null, 'Mi camino')], st = h('div', { class: 'stack' });
    st.append(h('p', null, fin.length ? `Has completado ${fin.length} ${fin.length === 1 ? 'jornada' : 'jornadas'} de oración.` : 'Aún no has completado ninguna jornada. Empieza hoy: cada día cuenta.'));
    const act = [...journeys.values()].filter(j => state.active.ids.includes(j.id));
    if (act.length) st.append(h('h2', { style: 'margin:6px 0 0' }, 'Itinerarios activos'), ...act.map(j => journeyCard(j, j.sessions.filter(s => done.has(s.id)).length, true)));
    st.append(h('button', { class: 'primary block', onclick: () => go('diario') }, 'Abrir diario espiritual'),
      h('button', { class: 'block', onclick: () => go('plan') }, 'Plan de vida'),
      h('button', { class: 'block', onclick: () => go('confesion') }, 'Preparar la confesión'));
    const favs = [...sessions.values()].filter(s => state.favorites.has(s.id));
    if (favs.length) st.append(h('h2', { style: 'margin:6px 0 0' }, 'Meditaciones guardadas'), ...favs.map(s => h('button', { class: 'link', onclick: () => go('sesion/' + s.id) }, s.title)));
    if (fin.length) st.append(h('h2', { style: 'margin:6px 0 0' }, 'Jornadas completadas'), ...fin.map(s => h('button', { class: 'link', onclick: () => go('sesion/' + s.id) }, '✓ ' + s.title)));
    out.push(st); return out;
  });

  view('confesion', () => {
    const sec = (t, x) => section(t, x);
    return [h('h1', null, 'Preparar la confesión'), h('div', { class: 'stack' },
      h('p', null, 'Busca unos minutos de calma. Pide al Espíritu Santo luz para reconocer lo que necesitas presentar a Dios y confianza para acoger su misericordia.'),
      sec('Mi relación con Dios', '¿He hecho sitio a Dios en la oración, en el descanso y en las decisiones que más importan? ¿Cómo he vivido la Eucaristía?'),
      sec('Mi relación con los demás', '¿A quién he tratado con impaciencia, indiferencia o dureza? ¿Qué daño concreto puedo reparar?'),
      sec('Mi vida cotidiana', '¿He sido fiel a mis compromisos, honrado en mis palabras y justo en el uso de lo que se me ha confiado?'),
      sec('Un paso de conversión', 'Reconoce con sencillez lo que recuerdas. Pide perdón y piensa en un paso concreto que puedas dar con la ayuda de Dios.'),
      sec('Oración', 'Señor Jesús, ilumina mi conciencia. Dame un corazón sincero para pedir perdón y esperanza para empezar de nuevo.'),
      h('p', null, 'En la confesión puedes pedir al sacerdote que te ayude con aquello que te cuesta expresar.'), backButton())];
  });

  view('diario', ([sub]) => {
    const entries = store.get('journal', []);
    if (sub === 'nuevo' || (sub && sub.startsWith('e'))) {
      const id = sub === 'nuevo' ? null : sub.slice(1), cur = entries.find(e => e.id === id);
      const ta = h('textarea', { 'aria-label': 'Entrada del diario', placeholder: 'Escribe con sinceridad delante de Dios…' }, cur ? cur.text : '');
      return [h('h1', null, cur ? 'Editar entrada' : 'Nueva entrada'), h('div', { class: 'stack' }, ta,
        h('button', { class: 'primary block', onclick: () => {
          const text = ta.value.trim(); if (!text) return toast('Escribe algo primero.');
          const list = store.get('journal', []);
          if (cur) { const e = list.find(x => x.id === id); e.text = text; e.edited = Date.now(); } else list.unshift({ id: String(Date.now()), date: Date.now(), text });
          store.set('journal', list); go('diario', true);
        } }, 'Guardar'),
        cur && h('button', { class: 'danger block', onclick: () => { if (confirm('¿Eliminar esta entrada del diario?')) { store.set('journal', store.get('journal', []).filter(x => x.id !== id)); go('diario', true); } } }, 'Eliminar'),
        backButton('Cancelar'))];
    }
    return [h('h1', null, 'Diario espiritual'), h('div', { class: 'stack' },
      h('p', { class: 'hint' }, 'Tus notas se guardan solo en este navegador de este dispositivo; no se envían a ningún servidor. Si borras los datos del navegador, se perderán.'),
      h('button', { class: 'primary block', onclick: () => go('diario/nuevo') }, 'Nueva entrada'),
      entries.length ? entries.map(e => h('div', { class: 'card tap', onclick: () => go('diario/e' + e.id) },
        h('div', { class: 'muted' }, new Date(e.date).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })),
        h('p', { style: 'white-space:pre-wrap;margin:4px 0 0' }, e.text.length > 280 ? e.text.slice(0, 280) + '…' : e.text))) : h('p', null, 'Todavía no hay entradas.'),
      backButton())];
  });

  const PRACTICES = ['Oración de la mañana', 'Meditación', 'Lectura espiritual', 'Santo Rosario', 'Ángelus', 'Examen de conciencia', 'Eucaristía', 'Adoración eucarística', 'Confesión', 'Obras de misericordia', 'Visita al Santísimo', 'Lectura del Evangelio', 'Acción de gracias'];
  const DAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  view('plan', ([sub]) => {
    const plan = store.get('plan', []);
    if (sub === 'nuevo' || (sub && sub.startsWith('e'))) {
      const i = sub === 'nuevo' ? -1 : +sub.slice(1), cur = plan[i] || { practice: PRACTICES[0], time: '07:00', days: [0, 1, 2, 3, 4, 5, 6] };
      const sel = h('select', null, PRACTICES.map(p => h('option', { value: p, selected: p === cur.practice }, p)));
      const time = h('input', { type: 'time', value: cur.time });
      const boxes = DAYS.map((d, k) => h('input', { type: 'checkbox', checked: cur.days.includes(k) }));
      return [h('h1', null, i < 0 ? 'Añadir práctica' : 'Editar práctica'), h('div', { class: 'stack' },
        h('div', { class: 'field' }, h('label', null, 'Práctica'), sel), h('div', { class: 'field' }, h('label', null, 'Hora'), time),
        h('div', { class: 'field' }, h('label', null, 'Días'), h('div', { class: 'days' }, DAYS.map((d, k) => h('label', null, boxes[k], d)))),
        h('button', { class: 'primary block', onclick: () => {
          const days = boxes.map((b, k) => b.checked ? k : -1).filter(k => k >= 0);
          if (!days.length || !time.value) return toast('Elige hora y al menos un día.');
          const list = store.get('plan', []), e = { practice: sel.value, time: time.value, days };
          i < 0 ? list.push(e) : (list[i] = e);
          list.sort((a, b) => a.time.localeCompare(b.time)); store.set('plan', list); go('plan', true);
        } }, 'Guardar'),
        i >= 0 && h('button', { class: 'danger block', onclick: () => { const l = store.get('plan', []); l.splice(i, 1); store.set('plan', l); go('plan', true); } }, 'Eliminar'),
        backButton('Cancelar'))];
    }
    return [h('h1', null, 'Plan de vida'), h('div', { class: 'stack' },
      h('p', { class: 'hint' }, 'Tu plan se guarda en este dispositivo. En iPhone la versión web no puede enviar recordatorios automáticos; puedes crear alarmas en la app Reloj con estos horarios.'),
      plan.length ? plan.map((e, k) => h('div', { class: 'card tap', onclick: () => go('plan/e' + k) },
        h('h3', null, e.practice), h('div', { class: 'muted' }, `${e.time} · ${e.days.length === 7 ? 'Todos los días' : e.days.map(d => DAYS[d]).join(', ')}`)))
        : h('p', null, 'Elige las prácticas que encajen en tu semana y añade horarios a tu ritmo.'),
      h('button', { class: 'primary block', onclick: () => go('plan/nuevo') }, 'Añadir práctica'), backButton())];
  });

  view('ajustes', () => {
    const theme = store.get('theme', 'auto');
    const sel = h('select', { 'aria-label': 'Apariencia', onchange: e => { store.set('theme', e.target.value); applyTheme(); } },
      [['auto', 'Según el dispositivo'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([v, t]) => h('option', { value: v, selected: v === theme }, t)));
    return [h('h1', null, 'Ajustes'), h('div', { class: 'stack' },
      h('div', { class: 'field' }, h('label', null, 'Apariencia'), sel),
      h('h2', null, 'Instalar en el iPhone'),
      h('p', null, 'Abre esta página en Safari, pulsa el botón Compartir y elige «Añadir a pantalla de inicio». Se abrirá como una app y funcionará sin conexión (excepto Mi comunidad).'),
      h('h2', null, 'Tus datos'),
      h('p', { class: 'hint' }, 'El progreso, el diario y el plan se guardan solo en este navegador. Puedes llevártelos a otro dispositivo con una copia.'),
      h('button', { class: 'block', onclick: exportData }, 'Exportar copia'),
      h('label', { class: 'btn block', style: 'cursor:pointer' }, 'Importar copia', h('input', { type: 'file', accept: 'application/json', style: 'display:none', onchange: importData })),
      h('button', { class: 'danger block', onclick: () => { if (confirm('Se borrarán el progreso, el diario y el plan de este dispositivo. ¿Continuar?')) { clearLocal(); toast('Datos locales borrados.'); render(); } } }, 'Borrar datos locales'),
      h('h2', null, 'Acerca de'),
      h('p', { class: 'muted' }, `${APP} (versión web). Los textos bíblicos proceden de la Biblia de Jerusalén, 4.ª ed. (2009), y las lecturas de las obras citadas en cada jornada. Esta versión es de uso personal.`),
      h('button', { class: 'block', onclick: () => go('gratuidad') }, 'La otra cara de la fe'))];
  });
  const LOCAL_KEYS = ['completed', 'favorites', 'active', 'journal', 'plan', 'openSections'];
  function exportData() {
    const data = { app: 'animapp-web', exported: new Date().toISOString() };
    LOCAL_KEYS.forEach(k => data[k] = store.get(k, null));
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })), download: 'animapp-copia.json' });
    document.body.append(a); a.click(); a.remove();
  }
  function importData(e) {
    const f = e.target.files[0]; if (!f) return;
    f.text().then(t => { const d = JSON.parse(t); if (d.app !== 'animapp-web') throw 0;
      LOCAL_KEYS.forEach(k => { if (d[k] != null) store.set(k, d[k]); }); toast('Copia importada.'); render(); })
      .catch(() => toast('Ese archivo no es una copia de Animapp.'));
  }
  function clearLocal() { LOCAL_KEYS.forEach(k => store.del(k)); }

  /* ---------- navegación ---------- */
  const TABS = [
    ['', 'Hoy', 'M12 3 2 12h3v8h5v-6h4v6h5v-8h3z'],
    ['oracion', 'Oración', 'M12 2a3 3 0 0 0-3 3v3H6v3h3v9h6v-9h3V8h-3V5a3 3 0 0 0-3-3z'],
    ['comunidad', 'Comunidad', 'M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3zM8 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.700-3.500-7-3.500z'],
    ['camino', 'Mi camino', 'M12 2C8 2 5 5 5 9c0 5 7 13 7 13s7-8 7-13c0-4-3-7-7-7zm0 9.500A2.500 2.500 0 1 1 12 6.500a2.500 2.500 0 0 1 0 5z'],
    ['ajustes', 'Ajustes', 'M19.400 13a7.500 7.500 0 0 0 0-2l2.100-1.600-2-3.500-2.500 1a7 7 0 0 0-1.700-1L15 3h-4l-.4 2.900a7 7 0 0 0-1.700 1l-2.500-1-2 3.500L6.600 11a7.500 7.500 0 0 0 0 2l-2.100 1.600 2 3.500 2.500-1a7 7 0 0 0 1.700 1L11 21h4l.4-2.900a7 7 0 0 0 1.700-1l2.500 1 2-3.500zM13 15.500a3.500 3.500 0 1 1 0-7 3.500 3.500 0 0 1 0 7z'],
  ];
  function drawTabs(route) {
    const nav = document.getElementById('tabs'); nav.replaceChildren();
    for (const [r, label, d] of TABS) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); svg.append(p);
      const a = h('a', { href: '#/' + r }, svg, label);
      if (r === route || (r === 'comunidad' && route === 'comunidad') ) a.setAttribute('aria-current', 'page');
      nav.append(a);
    }
  }
  function go(path, replace) {
    const url = '#/' + path;
    if (replace) { location.replace(url); } else location.hash = url;
  }
  function parse() {
    const parts = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('/').filter(Boolean);
    return [parts[0] || '', parts.slice(1)];
  }
  const TAB_OF = { sesion: 'oracion', itinerario: 'oracion', lecturas: 'oracion', diario: 'camino', plan: 'camino', confesion: 'camino', gratuidad: '' };
  function render() {
    const [name, args] = parse();
    const fn = routes[name] || routes[''];
    const main = document.getElementById('view');
    const y = window.scrollY;
    let nodes;
    try { nodes = fn(args); } catch (e) { console.error(e); nodes = [h('h1', null, 'Algo ha fallado'), h('p', null, 'No se pudo mostrar esta pantalla.')]; }
    main.replaceChildren(...[].concat(nodes).flat());
    drawTabs(name in TAB_OF ? TAB_OF[name] : name);
    if (render.last === location.hash) window.scrollTo(0, y); else window.scrollTo(0, 0);
    render.last = location.hash;
  }
  function applyTheme() {
    const t = store.get('theme', 'auto'), r = document.documentElement;
    t === 'auto' ? r.removeAttribute('data-theme') : r.setAttribute('data-theme', t);
  }

  async function boot() {
    applyTheme();
    try {
      const res = await fetch('data/all.json'); if (!res.ok) throw new Error(res.status);
      sections = await res.json();
    } catch (e) {
      document.getElementById('view').replaceChildren(h('h1', null, APP), h('p', null, 'No se pudieron cargar los contenidos. Comprueba la conexión y vuelve a abrir la app.'));
      return;
    }
    for (const sec of sections) for (const j of sec.journeys) {
      j.section = sec.name; journeys.set(j.id, j);
      for (const s of j.sessions) { sessions.set(s.id, s); ownerOf.set(s.id, j); }
    }
    window.addEventListener('hashchange', render);
    render();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.Animapp = { h, store, toast, go, view, render, backButton, card, section };
  boot();
})();
