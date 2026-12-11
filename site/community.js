'use strict';
(function () {
  const { h, store, toast, go, view, render, card } = window.Animapp;
  const CFG = window.ANIMAPP_CONFIG || {};
  const KEY = CFG.firebaseApiKey, PROJECT = CFG.firebaseProject;
  const HANDLE = /^[a-z0-9_]{3,24}$/;
  const SEG = /^[A-Za-z0-9_-]{1,128}$/;
  const seg = s => { if (!SEG.test(s)) throw new Error('Identificador no válido'); return s; };
  const docs = `projects/${PROJECT}/databases/(default)/documents`;

  /* ---------- cuenta (Firebase Authentication por REST) ---------- */
  class ServiceError extends Error { constructor(reason, status) { super(reason); this.reason = reason; this.status = status; } }
  async function authPost(action, payload) {
    let res;
    try { res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); }
    catch (_) { throw new ServiceError('NETWORK'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ServiceError(String((data.error && data.error.message) || 'UNAVAILABLE').split(' :')[0], res.status);
    return data;
  }
  let account = null; // {uid,email,name,verified,idToken,refreshToken,exp}
  function saveSession() { account ? store.set('session', { refreshToken: account.refreshToken }) : store.del('session'); }
  async function refresh(force) {
    if (!account) return;
    if (!force && account.exp - Date.now() > 60000) return;
    let res;
    try { res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(account.refreshToken)}` }); }
    catch (_) { throw new ServiceError('NETWORK'); }
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { account = null; saveSession(); throw new ServiceError('SESSION_EXPIRED'); }
    account.idToken = d.id_token; account.refreshToken = d.refresh_token; account.exp = Date.now() + (+d.expires_in || 3600) * 1000;
    saveSession();
  }
  async function lookup(tokens) {
    const d = await authPost('lookup', { idToken: tokens.idToken });
    const u = d.users[0];
    return { uid: u.localId, email: u.email, name: u.displayName || '', verified: !!u.emailVerified,
      idToken: tokens.idToken, refreshToken: tokens.refreshToken, exp: Date.now() + (+tokens.expiresIn || 3600) * 1000 };
  }
  async function signIn(email, password) {
    const d = await authPost('signInWithPassword', { email, password, returnSecureToken: true });
    account = await lookup(d); saveSession();
  }
  async function createAccount(email, password, name) {
    const d = await authPost('signUp', { email, password, displayName: name, returnSecureToken: true });
    account = { uid: d.localId, email: d.email || email, name, verified: false, idToken: d.idToken, refreshToken: d.refreshToken, exp: Date.now() + (+d.expiresIn || 3600) * 1000 };
    saveSession();
    await authPost('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: account.idToken });
  }
  async function restore() {
    const s = store.get('session', null);
    if (!s || !s.refreshToken) return;
    account = { refreshToken: s.refreshToken, exp: 0, idToken: '' };
    try {
      await refresh(true);
      const d = await authPost('lookup', { idToken: account.idToken }); const u = d.users[0];
      Object.assign(account, { uid: u.localId, email: u.email, name: u.displayName || '', verified: !!u.emailVerified });
    } catch (e) { if (e.reason === 'SESSION_EXPIRED' || e.status === 400) { account = null; saveSession(); } else if (!account.uid) account = null; }
  }
  const AUTH_ERRORS = {
    EMAIL_EXISTS: 'Ya existe una cuenta con ese correo.', INVALID_LOGIN_CREDENTIALS: 'Correo o contraseña incorrectos.',
    INVALID_PASSWORD: 'Correo o contraseña incorrectos.', EMAIL_NOT_FOUND: 'Correo o contraseña incorrectos.',
    INVALID_EMAIL: 'El correo no es válido.', WEAK_PASSWORD: 'La contraseña es demasiado débil (mínimo 8 caracteres).',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'Demasiados intentos. Espera un rato y vuelve a probar.', USER_DISABLED: 'Esta cuenta está desactivada.',
    NETWORK: 'No hay conexión con el servicio de cuentas.', SESSION_EXPIRED: 'La sesión ha caducado. Inicia sesión de nuevo.',
    CREDENTIAL_TOO_OLD_LOGIN_AGAIN: 'Vuelve a iniciar sesión para hacer esto.', TOKEN_EXPIRED: 'La sesión ha caducado. Inicia sesión de nuevo.',
  };
  const authMsg = e => e instanceof ServiceError ? (AUTH_ERRORS[e.reason] || `No se pudo completar la operación (${e.reason}).`) : 'No se pudo completar la operación.';

  /* ---------- Firestore por REST ---------- */
  async function fs(method, path, body) {
    await refresh();
    let res;
    try {
      res = await fetch(`https://firestore.googleapis.com/v1/${path}`, { method,
        headers: Object.assign({ Authorization: 'Bearer ' + account.idToken }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    } catch (_) { throw new ServiceError('NETWORK'); }
    if (res.status === 404 && method === 'GET') return null;
    if (!res.ok) throw new ServiceError('FIRESTORE_' + res.status, res.status);
    return res.json();
  }
  const get = p => fs('GET', `${docs}/${p}`);
  const list = async p => { const d = await get(p); return (d && d.documents) || []; };
  async function commit(...writes) { const r = await fs('POST', `${docs}:commit`, { writes }); if (!r) throw new ServiceError('NO_CONFIRMATION'); }
  const S = v => ({ stringValue: v });
  const doc = (path, fields, exists) => ({ update: { name: `${docs}/${path}`, fields }, currentDocument: { exists } });
  const stamp = (w, f) => Object.assign(w, { updateTransforms: [{ fieldPath: f, setToServerValue: 'REQUEST_TIME' }] });
  const del = path => ({ delete: `${docs}/${path}` });
  const field = (d, n) => d.fields[n].stringValue;
  const idOf = d => d.name.split('/').pop();
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));

  const C = {
    async own(uid) { const d = await get(`profiles/${seg(uid)}`); return d ? { handle: field(d, 'handle'), name: field(d, 'displayName'), bio: field(d, 'bio') } : null; },
    async find(handle) {
      const a = await get(`handles/${handle}`); if (!a) return null;
      const uid = a.fields.uid.stringValue, p = await C.own(uid); return p ? { uid, profile: p } : null;
    },
    profileFields: p => ({ handle: S(p.handle), displayName: S(p.name), bio: S(p.bio) }),
    async create(uid, p) { await commit(doc(`profiles/${seg(uid)}`, C.profileFields(p), false), doc(`handles/${p.handle}`, { uid: S(uid) }, false)); },
    async update(uid, p) { await commit(doc(`profiles/${seg(uid)}`, C.profileFields(p), true)); },
    async remove(uid, handle) { await commit(del(`profiles/${seg(uid)}`), del(`handles/${handle}`)); },
    thread: (r, s) => `requests/${seg(r)}/incoming/${seg(s)}`,
    async relationship(me, peer) {
      const a = await get(C.thread(me, peer)), b = await get(C.thread(peer, me));
      const own = a && { recipient: me, sender: peer, status: field(a, 'status') }, theirs = b && { recipient: peer, sender: me, status: field(b, 'status') };
      const all = [own, theirs].filter(Boolean);
      return all.find(x => x.status === 'accepted') || all.find(x => x.status === 'pending') || own || theirs || null;
    },
    async incoming(uid) { return (await list(`requests/${seg(uid)}/incoming?pageSize=40`)).map(d => ({ recipient: uid, sender: idOf(d), status: field(d, 'status') })); },
    async setStatus(f, status, exists = true) { await commit(stamp(doc(C.thread(f.recipient, f.sender), { status: S(status) }, exists), 'updatedAt')); },
    async messages(f) {
      return (await list(C.thread(f.recipient, f.sender) + '/messages?pageSize=40&orderBy=sentAt%20desc')).reverse().map(d => ({ id: idOf(d), sender: field(d, 'sender'), text: field(d, 'text') }));
    },
    async send(f, uid, text) {
      const t = text.trim(); if (!t || t.length > 2000) throw new Error('Mensaje no válido');
      await commit(stamp(doc(C.thread(f.recipient, f.sender) + '/messages/' + uuid(), { sender: S(uid), text: S(t) }, false), 'sentAt'));
    },
    async report(f, uid, m, reason) {
      await commit(stamp(doc(`reports/${seg(uid)}-${seg(m.id)}`, { reporter: S(uid), recipient: S(f.recipient), sender: S(f.sender), messageId: S(m.id), text: S(m.text), reason: S(reason) }, false), 'createdAt'));
    },
    block: (u, p) => commit(stamp(doc(`blocks/${seg(u)}/users/${seg(p)}`, {}, false), 'blockedAt')),
    unblock: (u, p) => commit(del(`blocks/${seg(u)}/users/${seg(p)}`)),
    async isBlocked(u, p) { return !!(await get(`blocks/${seg(u)}/users/${seg(p)}`)); },
    async groups(uid) {
      const idx = await list(`groupMemberships/${seg(uid)}/groups?pageSize=40`), out = [];
      for (const d of idx) { const g = await get(`groups/${seg(idOf(d))}`); if (g) out.push({ id: idOf(d), title: field(g, 'title'), owner: field(g, 'owner') }); }
      return out;
    },
    async groupInvites(uid) { return (await list(`groupInvites/${seg(uid)}/incoming?pageSize=40`)).map(d => ({ id: idOf(d), title: field(d, 'title') })); },
    memberPath: (u, g) => `groups/${seg(g)}/members/${seg(u)}`, idxPath: (u, g) => `groupMemberships/${seg(u)}/groups/${seg(g)}`,
    invPath: (u, g) => `groupInvites/${seg(u)}/incoming/${seg(g)}`,
    member(u, g, role) { return stamp(doc(C.memberPath(u, g), { role: S(role) }, false), 'joinedAt'); },
    index(u, g) { return stamp(doc(C.idxPath(u, g), {}, false), 'joinedAt'); },
    async createGroup(uid, title) {
      const t = title.trim(); if (!t || t.length > 80) throw new Error('Título no válido');
      const id = uuid();
      await commit(stamp(doc(`groups/${id}`, { title: S(t), owner: S(uid) }, false), 'createdAt'), C.member(uid, id, 'owner'), C.index(uid, id));
    },
    inviteToGroup: (g, uid) => commit(stamp(doc(C.invPath(uid, g.id), { title: S(g.title) }, false), 'invitedAt')),
    accept: (uid, id) => commit(C.member(uid, id, 'member'), C.index(uid, id), del(C.invPath(uid, id))),
    decline: (uid, id) => commit(del(C.invPath(uid, id))),
    leave: (uid, id) => commit(del(C.memberPath(uid, id)), del(C.idxPath(uid, id))),
    async gmessages(id) { return (await list(`groups/${seg(id)}/messages?pageSize=40&orderBy=sentAt%20desc`)).reverse().map(d => ({ id: idOf(d), sender: field(d, 'sender'), text: field(d, 'text') })); },
    async gsend(id, uid, text) {
      const t = text.trim(); if (!t || t.length > 2000) throw new Error('Mensaje no válido');
      await commit(stamp(doc(`groups/${seg(id)}/messages/${uuid()}`, { sender: S(uid), text: S(t) }, false), 'sentAt'));
    },
    async notices(id) { return (await list(`groups/${seg(id)}/notices?pageSize=40&orderBy=createdAt%20desc`)).map(d => ({ id: idOf(d), author: field(d, 'author'), kind: field(d, 'kind'), text: field(d, 'text') })); },
    async publish(id, uid, kind, text) {
      const t = text.trim(); if (!t || t.length > 1200) throw new Error('Texto no válido');
      await commit(stamp(doc(`groups/${seg(id)}/notices/${uuid()}`, { author: S(uid), kind: S(kind), text: S(t) }, false), 'createdAt'));
    },
    removeNotice: (g, id) => commit(del(`groups/${seg(g)}/notices/${seg(id)}`)),
    async events(id) {
      return (await list(`groups/${seg(id)}/events?pageSize=40&orderBy=startsAt%20desc`)).map(d => {
        const f = d.fields, o = n => (f[n] && f[n].stringValue) || '';
        return { id: idOf(d), title: o('title'), details: o('details'), location: o('location'), organizer: o('organizer'),
          startsAt: new Date(f.startsAt.timestampValue), cancelled: !!f.cancelled.booleanValue };
      });
    },
    async createEvent(g, e) {
      if (!e.title.trim() || e.title.length > 80 || e.details.length > 600 || e.location.length > 150 || e.organizer.length > 80 || !(e.startsAt > new Date())) throw new Error('Datos no válidos');
      const f = { title: S(e.title.trim()), details: S(e.details.trim()), location: S(e.location.trim()), organizer: S(e.organizer.trim()),
        startsAt: { timestampValue: e.startsAt.toISOString() }, cancelled: { booleanValue: false } };
      await commit(stamp(doc(`groups/${seg(g)}/events/${uuid()}`, f, false), 'createdAt'));
    },
    cancelEvent(g, id) {
      const w = doc(`groups/${seg(g)}/events/${seg(id)}`, { cancelled: { booleanValue: true } }, true);
      w.updateMask = { fieldPaths: ['cancelled'] }; return commit(w);
    },
    attPath: (g, e, u) => `groups/${seg(g)}/events/${seg(e)}/attendance/${seg(u)}`,
    async attendance(g, e, u) { const d = await get(C.attPath(g, e, u)); if (!d) return null; return (d.fields.status && d.fields.status.stringValue) || 'going'; },
    async setAttendance(g, e, u, v) {
      if (!v) return commit(del(C.attPath(g, e, u)));
      const w = doc(C.attPath(g, e, u), { status: S(v) }, false); delete w.currentDocument; await commit(stamp(w, 'confirmedAt'));
    },
  };
  const FS_ERRORS = { FIRESTORE_403: 'No tienes permiso para hacer esto (¿correo sin verificar o sin conexión aceptada?).', FIRESTORE_409: 'Esa operación ya existe o chocó con otra (por ejemplo, el alias ya está en uso).', FIRESTORE_400: 'El servicio rechazó los datos.', FIRESTORE_401: 'La sesión ha caducado. Inicia sesión de nuevo.' };
  const errText = e => e instanceof ServiceError ? (FS_ERRORS[e.reason] || AUTH_ERRORS[e.reason] || `Error del servicio (${e.reason}).`) : (e && e.message) || 'No se pudo completar la operación.';

  /* ---------- interfaz ---------- */
  function statusBox() {
    const box = h('div', { role: 'status' });
    box.set = (t, err) => { box.replaceChildren(t ? h('div', { class: 'status' + (err ? ' err' : '') }, t) : ''); };
    return box;
  }
  function busyRunner(root, status) {
    let busy = false;
    return async (fn, okMsg) => {
      if (busy) return; busy = true; root.querySelectorAll('button').forEach(b => b.disabled = true); status.set('Procesando…');
      try { await fn(); if (okMsg) toast(okMsg); status.set(''); }
      catch (e) { status.set(errText(e), true); }
      finally { busy = false; root.querySelectorAll('button').forEach(b => b.disabled = false); }
    };
  }
  function input(label, props) {
    const el = h(props && props.rows ? 'textarea' : 'input', Object.assign({ 'aria-label': label }, props));
    return { el, wrap: h('div', { class: 'field' }, h('label', null, label), el) };
  }

  let ready = null;
  const ensure = () => ready || (ready = restore());

  view('comunidad', ([sub, arg]) => {
    const root = h('div', { class: 'stack' }), out = [h('h1', null, 'Mi comunidad'), root];
    ensure().then(() => { if (!root.isConnected && !document.body.contains(root)) return; paint(root, sub, arg); });
    root.append(h('p', { class: 'loading' }, 'Cargando…'));
    return out;
  });

  function paint(root, sub, arg) {
    root.replaceChildren();
    const intro = h('p', null, 'Reza en compañía: crea tu perfil, conecta con otras personas, forma grupos privados y comparte intenciones de oración y encuentros.');
    if (!account) return paintAuth(root, intro);
    if (sub === 'grupo' && arg) return paintGroup(root, arg);
    if (sub === 'chat' && arg) return paintChat(root, arg);
    paintHome(root, intro);
  }

  function paintAuth(root, intro) {
    let mode = 'in';
    const status = statusBox();
    function draw() {
      root.replaceChildren(intro);
      const name = input('Nombre', { autocomplete: 'name', maxlength: 100 });
      const email = input('Correo electrónico', { type: 'email', autocomplete: 'email', maxlength: 254, autocapitalize: 'off' });
      const pass = input('Contraseña', { type: 'password', autocomplete: mode === 'new' ? 'new-password' : 'current-password', maxlength: 128 });
      const run = busyRunner(root, status);
      root.append(mode === 'new' && name.wrap, email.wrap, mode !== 'reset' && pass.wrap,
        h('button', { class: 'primary block', onclick: () => run(async () => {
          const e = email.el.value.trim(); if (!e.includes('@')) throw new Error('Escribe un correo válido.');
          if (mode === 'in') { if (!pass.el.value) throw new Error('Escribe la contraseña.'); await signIn(e, pass.el.value); render(); }
          else if (mode === 'new') {
            if (!name.el.value.trim()) throw new Error('Escribe tu nombre.'); if (pass.el.value.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
            await createAccount(e, pass.el.value, name.el.value.trim()); render(); toast('Se ha enviado un correo de verificación.');
          } else {
            try { await authPost('sendOobCode', { requestType: 'PASSWORD_RESET', email: e }); } catch (x) { if (!(x instanceof ServiceError) || x.reason !== 'EMAIL_NOT_FOUND') throw x; }
            status.set('Si existe una cuenta con ese correo, recibirás las instrucciones.');
          }
        }) }, { in: 'Iniciar sesión', new: 'Crear cuenta', reset: 'Enviar recuperación' }[mode]),
        ...['in', 'new', 'reset'].filter(m => m !== mode).map(m => h('button', { class: 'text', onclick: () => { mode = m; draw(); } }, { in: 'Volver al inicio de sesión', new: 'Crear cuenta', reset: 'Recuperar contraseña' }[m])),
        status);
      // los errores de validación (Error) se muestran con su mensaje
    }
    draw();
  }

  function paintHome(root, intro) {
    const status = statusBox(), run = busyRunner(root, status);
    root.append(intro, h('p', null, h('strong', null, account.name || account.email), h('br'), h('span', { class: 'muted' }, account.email + ' · ' + (account.verified ? 'correo verificado' : 'correo pendiente de verificación'))));
    if (!account.verified) {
      root.append(h('button', { class: 'primary block', onclick: () => run(async () => { await authPost('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: account.idToken }); status.set('Se ha enviado un correo de verificación.'); }) }, 'Enviar verificación'),
        h('button', { class: 'block', onclick: () => run(async () => {
          await refresh(true); const d = await authPost('lookup', { idToken: account.idToken });
          if (d.users[0].emailVerified) { account.verified = true; await refresh(true); render(); toast('Correo verificado.'); } else status.set('El correo todavía está pendiente de verificación.');
        }) }, 'Comprobar verificación'));
    } else paintVerified(root, status, run);
    root.append(h('hr'), h('button', { class: 'text', onclick: () => { account = null; saveSession(); render(); } }, 'Cerrar sesión'),
      h('button', { class: 'text', onclick: () => run(async () => {
        if (!confirm('Se eliminará tu cuenta de Animapp y tu perfil comunitario. El diario y el progreso de este dispositivo seguirán aquí. ¿Continuar?')) return;
        try { const p = await C.own(account.uid); if (p) await C.remove(account.uid, p.handle); } catch (_) {}
        await authPost('delete', { idToken: account.idToken }); account = null; saveSession(); render(); toast('Cuenta eliminada.');
      }) }, 'Eliminar cuenta'), status);
  }

  function paintVerified(root, status, run) {
    const mine = h('div', { class: 'stack' }), people = h('div', { class: 'stack' }), groupsBox = h('div', { class: 'stack' });
    root.append(mine, h('h2', null, 'Grupos privados'), groupsBox, h('h2', null, 'Personas'), people);
    // perfil
    run(async () => {
      const p = await C.own(account.uid); drawProfile(mine, p, status, run);
      await drawGroups(groupsBox, status, run); await drawPeople(people, status, run);
    });
  }

  function drawProfile(box, p, status, run) {
    box.replaceChildren(h('h2', null, 'Perfil comunitario'));
    const handle = input('Alias', { value: p ? p.handle : '', maxlength: 24, disabled: !!p, autocapitalize: 'off' });
    const name = input('Nombre público', { value: p ? p.name : (account.name || ''), maxlength: 80 });
    const bio = input('Biografía pública', { value: p ? p.bio : '', maxlength: 300, rows: 3 }); bio.el.value = p ? p.bio : '';
    box.append(handle.wrap, p ? null : h('p', { class: 'hint' }, 'De 3 a 24 letras minúsculas, cifras o guiones bajos. No se puede cambiar después.'), name.wrap, bio.wrap,
      h('button', { class: 'primary block', onclick: () => run(async () => {
        const prof = { handle: (p ? p.handle : handle.el.value.trim()), name: name.el.value.trim(), bio: bio.el.value.trim() };
        if (!HANDLE.test(prof.handle)) throw new Error('El alias debe tener de 3 a 24 letras minúsculas, cifras o guiones bajos.');
        if (!prof.name) throw new Error('Escribe tu nombre público.');
        p ? await C.update(account.uid, prof) : await C.create(account.uid, prof);
        drawProfile(box, prof, status, run);
      }, 'Perfil guardado.') }, 'Guardar perfil'));
  }

  async function drawGroups(box, status, run) {
    box.replaceChildren();
    const [gs, inv] = await Promise.all([C.groups(account.uid), C.groupInvites(account.uid)]);
    if (inv.length) box.append(h('h3', null, 'Invitaciones'), ...inv.map(i => card(h('strong', null, i.title),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('button', { class: 'primary', onclick: () => run(async () => { await C.accept(account.uid, i.id); await drawGroups(box, status, run); }) }, 'Aceptar'),
        h('button', { onclick: () => run(async () => { await C.decline(account.uid, i.id); await drawGroups(box, status, run); }) }, 'Rechazar')))));
    box.append(...(gs.length ? gs.map(g => h('div', { class: 'card tap', onclick: () => go('comunidad/grupo/' + g.id) }, h('h3', null, g.title), h('div', { class: 'muted' }, g.owner === account.uid ? 'Eres el propietario' : 'Miembro'))) : [h('p', null, 'Todavía no perteneces a ningún grupo.')]));
    const title = input('Nombre del nuevo grupo', { maxlength: 80 });
    box.append(title.wrap, h('button', { class: 'block', onclick: () => run(async () => { await C.createGroup(account.uid, title.el.value); await drawGroups(box, status, run); }, 'Grupo creado.') }, 'Crear grupo'));
  }

  async function drawPeople(box, status, run) {
    box.replaceChildren();
    const q = input('Buscar por alias exacto', { maxlength: 24, autocapitalize: 'off' });
    const found = h('div', { class: 'stack' });
    box.append(q.wrap, h('button', { class: 'block', onclick: () => run(async () => {
      const handle = q.el.value.trim().replace(/^@/, '').toLowerCase(); if (!HANDLE.test(handle)) throw new Error('Escribe un alias válido.');
      const c = await C.find(handle); found.replaceChildren();
      if (!c) { found.append(h('p', null, 'No se encontró ese alias.')); return; }
      found.append(card(h('strong', null, '@' + c.profile.handle + ' · ' + c.profile.name), c.profile.bio && h('p', { class: 'muted' }, c.profile.bio),
        h('button', { class: 'primary block', style: 'margin-top:8px', onclick: () => go('comunidad/chat/' + c.uid) }, 'Abrir conversación')));
    }) }, 'Buscar'), found);
    const inc = (await C.incoming(account.uid)).filter(i => i.status === 'pending' || i.status === 'accepted');
    box.append(h('h3', null, 'Solicitudes y conversaciones'));
    if (!inc.length) box.append(h('p', null, 'No hay solicitudes recibidas.'));
    for (const i of inc) {
      const p = await C.own(i.sender).catch(() => null); if (!p) continue;
      box.append(h('button', { class: 'link', onclick: () => go('comunidad/chat/' + i.sender) }, `@${p.handle} · ${i.status === 'pending' ? 'Pendiente' : 'Aceptada'}`));
    }
  }

  function paintChat(root, peer) {
    const status = statusBox(), run = busyRunner(root, status), body = h('div', { class: 'stack' });
    root.append(h('button', { class: 'text', onclick: () => go('comunidad') }, '‹ Mi comunidad'), body, status);
    run(async () => {
      const person = await C.own(peer); if (!person) throw new Error('No se encontró a esa persona.');
      async function draw() {
        const [rel, blocked] = await Promise.all([C.relationship(account.uid, peer), C.isBlocked(account.uid, peer)]);
        body.replaceChildren(h('h2', { style: 'margin-top:0' }, '@' + person.handle), h('p', { class: 'muted' }, person.name));
        if (blocked) { body.append(h('p', null, 'Has bloqueado a esta persona.'), h('button', { onclick: () => run(async () => { await C.unblock(account.uid, peer); await draw(); }) }, 'Desbloquear')); return; }
        if (peer === account.uid) { body.append(h('p', null, 'Este eres tú.')); return; }
        if (!rel) body.append(h('button', { class: 'primary block', onclick: () => run(async () => { await C.invite(account.uid, peer); await draw(); }) }, 'Enviar solicitud'));
        else if (rel.status === 'pending') {
          const toMe = rel.recipient === account.uid;
          body.append(h('p', null, toMe ? 'Solicitud recibida' : 'Solicitud enviada'),
            toMe && h('button', { class: 'primary block', onclick: () => run(async () => { await C.setStatus(rel, 'accepted'); await draw(); }) }, 'Aceptar solicitud'),
            h('button', { class: 'block', onclick: () => run(async () => { await C.setStatus(rel, toMe ? 'declined' : 'cancelled'); await draw(); }) }, toMe ? 'Rechazar' : 'Cancelar solicitud'));
        } else if (rel.status === 'accepted') {
          const msgs = await C.messages(rel); const chat = h('div', { class: 'chat' });
          msgs.forEach(m => chat.append(h('div', { class: 'msg' + (m.sender === account.uid ? ' me' : '') }, h('small', null, m.sender === account.uid ? 'Tú' : person.name), m.text,
            m.sender !== account.uid && h('div', null, h('button', { class: 'text', style: 'min-height:32px;font-size:13px;padding:2px 4px', onclick: () => {
              const r = prompt('Motivo de la denuncia: acoso, spam u otro', 'acoso'); if (!r) return;
              run(async () => { await C.report(rel, account.uid, m, /spam/i.test(r) ? 'spam' : /acoso|insult/i.test(r) ? 'abuse' : 'other'); }, 'Denuncia registrada.');
            } }, 'Denunciar')))));
          const t = input('Mensaje privado', { rows: 3, maxlength: 2000 });
          body.append(h('p', { class: 'muted' }, 'Conexión aceptada'), msgs.length ? chat : h('p', null, 'Todavía no hay mensajes.'), t.wrap,
            h('button', { class: 'primary block', onclick: () => run(async () => { await C.send(rel, account.uid, t.el.value); await draw(); }) }, 'Enviar mensaje'),
            h('button', { class: 'block', onclick: () => run(draw) }, 'Actualizar mensajes'));
        } else body.append(h('p', null, 'Solicitud cerrada'));
        if (!blocked) body.append(h('button', { class: 'text', onclick: () => { if (confirm('¿Bloquear a @' + person.handle + '? Se cerrará el acceso a los mensajes mientras el bloqueo esté activo.')) run(async () => { await C.block(account.uid, peer); await draw(); }); } }, 'Bloquear'));
      }
      await draw();
    });
  }

  function paintGroup(root, gid) {
    const status = statusBox(), run = busyRunner(root, status), body = h('div', { class: 'stack' });
    root.append(h('button', { class: 'text', onclick: () => go('comunidad') }, '‹ Mi comunidad'), body, status);
    run(async () => {
      const g = (await C.groups(account.uid)).find(x => x.id === gid); if (!g) throw new Error('No perteneces a este grupo.');
      const owner = g.owner === account.uid, names = {};
      const nameOf = async uid => { if (uid === account.uid) return 'Tú'; if (!(uid in names)) { const p = await C.own(uid).catch(() => null); names[uid] = p ? '@' + p.handle : 'Miembro'; } return names[uid]; };
      async function draw() {
        const [msgs, notices, events] = await Promise.all([C.gmessages(gid), C.notices(gid), C.events(gid)]);
        body.replaceChildren(h('h2', { style: 'margin-top:0' }, g.title), h('button', { class: 'block', onclick: () => run(draw) }, 'Actualizar'));
        // avisos
        body.append(h('h3', null, 'Publicaciones e intenciones'));
        if (!notices.length) body.append(h('p', null, 'Todavía no hay publicaciones.'));
        for (const n of notices) body.append(card(h('div', { class: 'muted' }, (n.kind === 'intention' ? 'Intención de oración' : 'Publicación') + ' · ' + await nameOf(n.author)), h('p', { style: 'white-space:pre-wrap;margin:4px 0 0' }, n.text),
          (owner || n.author === account.uid) && h('button', { class: 'text', onclick: () => run(async () => { await C.removeNotice(gid, n.id); await draw(); }) }, 'Retirar')));
        const nt = input(owner ? 'Nueva publicación o intención' : 'Compartir una intención de oración', { rows: 3, maxlength: 1200 });
        body.append(nt.wrap, h('div', { class: 'row' },
          owner && h('button', { onclick: () => run(async () => { await C.publish(gid, account.uid, 'announcement', nt.el.value); await draw(); }) }, 'Publicar'),
          h('button', { onclick: () => run(async () => { await C.publish(gid, account.uid, 'intention', nt.el.value); await draw(); }) }, 'Compartir intención')));
        // calendario
        body.append(h('h3', null, 'Calendario'));
        if (!events.length) body.append(h('p', null, 'No hay encuentros convocados.'));
        for (const e of events) {
          const mine = await C.attendance(gid, e.id, account.uid).catch(() => null);
          body.append(card(h('strong', null, e.title + (e.cancelled ? ' (cancelado)' : '')),
            h('div', { class: 'muted' }, e.startsAt.toLocaleString('es-ES', { dateStyle: 'full', timeStyle: 'short' }) + (e.location ? ' · ' + e.location : '') + (e.organizer ? ' · Responsable: ' + e.organizer : '')),
            e.details && h('p', { style: 'white-space:pre-wrap' }, e.details),
            !e.cancelled && h('div', { class: 'row', style: 'margin-top:8px' }, [['going', 'Asistiré'], ['maybe', 'Quizá'], ['declined', 'No asistiré']].map(([v, t]) =>
              h('button', { class: mine === v ? 'primary' : '', style: 'padding:8px 6px', onclick: () => run(async () => { await C.setAttendance(gid, e.id, account.uid, mine === v ? null : v); await draw(); }) }, t))),
            owner && !e.cancelled && h('button', { class: 'text', onclick: () => { if (confirm('¿Cancelar este encuentro?')) run(async () => { await C.cancelEvent(gid, e.id); await draw(); }); } }, 'Cancelar encuentro')));
        }
        if (owner) {
          const t = input('Nombre del encuentro', { maxlength: 80 }), when = input('Fecha y hora', { type: 'datetime-local' }), loc = input('Lugar', { maxlength: 150 }),
            who = input('Responsable', { maxlength: 80 }), det = input('Detalles', { rows: 3, maxlength: 600 });
          body.append(h('details', null, h('summary', null, 'Convocar un encuentro'), h('div', { class: 'stack' }, t.wrap, when.wrap, loc.wrap, who.wrap, det.wrap,
            h('button', { class: 'primary block', onclick: () => run(async () => {
              if (!when.el.value) throw new Error('Elige fecha y hora.');
              await C.createEvent(gid, { title: t.el.value, details: det.el.value, location: loc.el.value, organizer: who.el.value, startsAt: new Date(when.el.value) }); await draw();
            }, 'Encuentro convocado.') }, 'Convocar'))));
        }
        // chat
        body.append(h('h3', null, 'Mensajes'));
        const chat = h('div', { class: 'chat' });
        for (const m of msgs) chat.append(h('div', { class: 'msg' + (m.sender === account.uid ? ' me' : '') }, h('small', null, await nameOf(m.sender)), m.text));
        const mt = input('Mensaje al grupo', { rows: 3, maxlength: 2000 });
        body.append(msgs.length ? chat : h('p', null, 'Todavía no hay mensajes.'), mt.wrap,
          h('button', { class: 'primary block', onclick: () => run(async () => { await C.gsend(gid, account.uid, mt.el.value); await draw(); }) }, 'Enviar'));
        // invitar / salir
        if (owner) {
          const a = input('Invitar por alias', { maxlength: 24, autocapitalize: 'off' });
          body.append(h('hr'), a.wrap, h('button', { class: 'block', onclick: () => run(async () => {
            const handle = a.el.value.trim().replace(/^@/, '').toLowerCase(); if (!HANDLE.test(handle)) throw new Error('Escribe un alias válido.');
            const c = await C.find(handle); if (!c) throw new Error('No se encontró ese alias.'); await C.inviteToGroup(g, c.uid);
          }, 'Invitación enviada.') }, 'Invitar'));
        }
        body.append(h('hr'), h('button', { class: 'danger block', onclick: () => { if (confirm('¿Abandonar este grupo?')) run(async () => { await C.leave(account.uid, gid); go('comunidad'); }); } }, 'Abandonar el grupo'));
      }
      await draw();
    });
  }
  ensure();
})();
