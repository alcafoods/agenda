const state = {
  csrf: '',
  user: null,
  categories: [],
  notes: [],
  selected: new Date(),
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  searchTimer: null
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const pad = (value) => String(value).padStart(2, '0');
const isoDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const parseDate = (value) => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
};
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const addDays = (date, amount) => {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
};
const today = () => isoDate(new Date());
const preferences = () => state.user?.preferences || {};

async function api(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (options.method && options.method !== 'GET') headers['X-CSRF-Token'] = state.csrf;
  const response = await fetch(url, { credentials: 'same-origin', ...options, headers });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && state.user) {
      showAuth();
      const csrf = await fetch('/api/csrf', { credentials: 'same-origin' }).then((res) => res.json());
      state.csrf = csrf.csrf_token;
    }
    throw new Error(result.error || 'Não foi possível concluir esta ação.');
  }
  return result;
}

function showToast(message, type = '') {
  const toast = $('#toast');
  toast.textContent = message;
  toast.className = `toast visible ${type}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { toast.className = 'toast'; }, 3000);
}

function showAuth() {
  state.user = null;
  $('#auth-screen').classList.remove('is-hidden');
  $('#app-screen').classList.add('is-hidden');
  const form = $('#auth-form');
  form.reset();
  form.dataset.mode = 'login';
  form.elements.password.autocomplete = 'current-password';
  $('#name-field').classList.add('is-hidden');
  $('#remember-field').classList.remove('is-hidden');
  $('#auth-eyebrow').textContent = 'BOM TER VOCÊ DE VOLTA';
  $('#auth-title').textContent = 'Que bom ter você aqui.';
  $('#auth-intro').textContent = 'Entre na sua conta para continuar sua história.';
  $('#auth-submit').innerHTML = 'Entrar <span aria-hidden="true">→</span>';
  $('#switch-copy').textContent = 'Ainda não tem uma conta?';
  $('#switch-auth').textContent = 'Criar conta';
  $('#auth-feedback').textContent = '';
}

function formatShortDate(value) {
  const date = parseDate(value);
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  if (preferences().date_format === 'yyyy-mm-dd') return `${year}-${month}-${day}`;
  if (preferences().date_format === 'mm/dd/yyyy') return `${month}/${day}/${year}`;
  return `${day}/${month}/${year}`;
}

function formatTime(value) {
  if (!value) return '';
  if (preferences().time_format !== '12h') return value;
  const [hours, minutes] = value.split(':').map(Number);
  return `${hours % 12 || 12}:${pad(minutes)} ${hours < 12 ? 'AM' : 'PM'}`;
}

function formatDayLong(value) {
  return new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(parseDate(value));
}

function applyAppearance() {
  const pref = preferences();
  const theme = pref.theme === 'auto'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : (pref.theme || 'light');
  document.body.dataset.theme = theme;
  document.body.dataset.accent = pref.accent || 'blue';
  $('#diary-title').textContent = pref.diary_title || 'Meu diário';
  $('#profile-name').textContent = state.user.name;
  const initial = (state.user.name.trim()[0] || 'A').toUpperCase();
  $('#avatar').textContent = initial;
  $('#top-avatar').textContent = initial;
  const now = new Date();
  const hour = now.getHours();
  $('#greeting').textContent = `${hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'}, ${state.user.name.split(' ')[0]}!`;
  $('#topbar-date').textContent = formatShortDate(today());
  $('#today-label').textContent = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(now).toUpperCase();
}

function calendarRange() {
  const first = new Date(state.month.getFullYear(), state.month.getMonth(), 1);
  const weekStart = Number(preferences().week_start || 0);
  const offset = (first.getDay() - weekStart + 7) % 7;
  const start = addDays(first, -offset);
  return { start, end: addDays(start, 41) };
}

async function loadCategories() {
  const result = await api('/api/categories');
  state.categories = result.categories;
  $('#sidebar-categories').innerHTML = state.categories.map((category) =>
    `<button class="category-item" data-category="${category.id}" type="button"><i class="category-color" style="background:${escapeHtml(category.color)}"></i>${escapeHtml(category.name)}</button>`
  ).join('');
  const categorySelect = $('select[name="category_id"]');
  categorySelect.innerHTML = '<option value="">Sem etiqueta</option>' + state.categories.map((category) =>
    `<option value="${category.id}">${escapeHtml(category.name)}</option>`
  ).join('');
  $('#filter-category').innerHTML = '<option value="">Todas</option>' + state.categories.map((category) =>
    `<option value="${category.id}">${escapeHtml(category.name)}</option>`
  ).join('');
}

async function loadDashboard() {
  const { start, end } = calendarRange();
  const now = new Date();
  const previous = addDays(now, -7);
  const future = addDays(now, 21);
  const [monthResult, historyResult, upcomingResult] = await Promise.all([
    api(`/api/notes?from=${isoDate(start)}&to=${isoDate(end)}`),
    api(`/api/notes?from=${isoDate(previous)}&to=${isoDate(addDays(now, -1))}`),
    api(`/api/notes?from=${today()}&to=${isoDate(future)}&status=pending`)
  ]);
  state.notes = monthResult.notes;
  renderCalendar();
  renderSelectedDay();
  renderHistory(historyResult.notes);
  renderUpcoming(upcomingResult.notes);
}

function renderCalendar() {
  const locale = 'pt-BR';
  $('#month-title').textContent = new Intl.DateTimeFormat(locale, { month: 'long' }).format(state.month);
  $('#year-title').textContent = state.month.getFullYear();
  const startOfWeek = Number(preferences().week_start || 0);
  const weekdayNames = Array.from({ length: 7 }, (_, index) => {
    const weekday = (startOfWeek + index) % 7;
    return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(2024, 0, 7 + weekday)).replace('.', '');
  });
  $('#calendar-weekdays').innerHTML = weekdayNames.map((day) => `<span>${escapeHtml(day)}</span>`).join('');
  const { start } = calendarRange();
  const selected = isoDate(state.selected);
  const currentMonth = state.month.getMonth();
  const dates = Array.from({ length: 42 }, (_, index) => addDays(start, index));
  $('#calendar-days').innerHTML = dates.map((date) => {
    const key = isoDate(date);
    const notes = state.notes.filter((note) => note.reference_date === key);
    const classes = ['calendar-day'];
    if (date.getMonth() !== currentMonth) classes.push('outside-month');
    if (key === today()) classes.push('today');
    if (key === selected) classes.push('selected');
    const dots = notes.slice(0, 3).map((note) => `<i class="day-dot" style="background:${escapeHtml(note.category_color || 'var(--accent)')}"></i>`).join('');
    const more = notes.length > 3 ? '<span class="day-dot-more">•••</span>' : '';
    return `<button class="${classes.join(' ')}" type="button" role="gridcell" data-date="${key}" aria-label="${escapeHtml(formatDayLong(key))}${notes.length ? `, ${notes.length} registros` : ''}">
      <span class="day-number">${date.getDate()}</span><span class="day-dots">${dots}${more}</span>
    </button>`;
  }).join('');
}

function statusLabel(status) {
  return status === 'completed' ? 'Concluído' : status === 'done' ? 'Feito' : 'Pendente';
}

function noteMarkup(note) {
  const complete = note.status !== 'pending';
  return `<article class="note-card ${complete ? 'is-complete' : ''}" style="--note-color:${escapeHtml(note.category_color || 'var(--accent)')}" data-note="${note.id}">
    <div class="note-card-top"><h4>${escapeHtml(note.title)}</h4>${note.time ? `<span class="note-time">${escapeHtml(formatTime(note.time))}</span>` : ''}</div>
    ${note.content ? `<p>${escapeHtml(note.content)}</p>` : ''}
    <div class="note-card-bottom">
      ${note.category_name ? `<span class="tag-pill" style="--tag-color:${escapeHtml(note.category_color || 'var(--accent)')}"><i></i>${escapeHtml(note.category_name)}</span>` : '<span></span>'}
      <button class="status-button ${complete ? 'is-complete' : ''}" type="button" data-toggle="${note.id}" aria-label="Marcar ${escapeHtml(note.title)} como ${complete ? 'pendente' : 'concluído'}"><i class="status-check">${complete ? '✓' : ''}</i>${statusLabel(note.status)}</button>
    </div>
  </article>`;
}

function renderSelectedDay() {
  const key = isoDate(state.selected);
  const notes = state.notes.filter((note) => note.reference_date === key);
  $('#selected-weekday').textContent = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' }).format(state.selected);
  $('#selected-day-label').textContent = formatShortDate(key);
  $('#selected-summary').textContent = key === today() ? 'Seus planos e lembranças para hoje.' : 'Seus planos e lembranças para este dia.';
  $('#day-count').textContent = notes.length;
  $('#selected-notes').innerHTML = notes.length
    ? notes.map(noteMarkup).join('')
    : `<div class="empty-day"><i class="empty-illustration">✳</i><b>Um dia em branco.</b><span>Um bom espaço para começar algo.</span></div>`;
}

function renderUpcoming(notes) {
  const upcoming = notes.filter((note) => note.reference_date >= today()).slice(0, 3);
  $('#upcoming-list').innerHTML = upcoming.length ? upcoming.map((note) => {
    const date = parseDate(note.reference_date);
    return `<button class="quick-item" data-date="${note.reference_date}" type="button">
      <span class="quick-date">${escapeHtml(new Intl.DateTimeFormat('pt-BR', { month: 'short' }).format(date).replace('.', ''))}<b>${date.getDate()}</b></span>
      <span class="quick-copy"><b>${escapeHtml(note.title)}</b><span>${note.time ? `${escapeHtml(formatTime(note.time))} · ` : ''}${escapeHtml(note.category_name || 'Sem etiqueta')}</span></span>
    </button>`;
  }).join('') : '<div class="empty-day"><span>Nenhum compromisso próximo.</span></div>';
}

function renderHistory(notes) {
  const latest = notes.filter((note) => note.status === 'done' || note.status === 'completed').slice(-3).reverse();
  $('#history-list').innerHTML = latest.length ? latest.map((note) => {
    const date = parseDate(note.reference_date);
    return `<button class="history-card" data-date="${note.reference_date}" type="button">
      <span class="history-card-head"><b>${escapeHtml(new Intl.DateTimeFormat('pt-BR', { weekday: 'short' }).format(date).replace('.', ''))}, ${escapeHtml(formatShortDate(note.reference_date))}</b><span>${note.time ? escapeHtml(formatTime(note.time)) : 'Registro'}</span></span>
      <h4>${escapeHtml(note.title)}</h4><p>${escapeHtml(note.content || note.category_name || 'Um momento guardado para você.')}</p>
    </button>`;
  }).join('') : '<div class="history-empty">Os registros dos últimos dias aparecerão aqui.</div>';
}

function openNote(note = null, dateValue = isoDate(state.selected)) {
  const form = $('#note-form');
  form.reset();
  form.elements.id.value = note?.id || '';
  form.elements.title.value = note?.title || '';
  form.elements.content.value = note?.content || '';
  form.elements.reference_date.value = note?.reference_date || dateValue;
  form.elements.time.value = note?.time || '';
  form.elements.category_id.value = note?.category_id || '';
  form.elements.status.value = note?.status || 'pending';
  $('#note-modal-title').textContent = note ? 'Editar registro' : 'Novo registro';
  $('#delete-note').classList.toggle('is-hidden', !note);
  $('.modal-feedback', $('#note-dialog')).textContent = '';
  $('#note-dialog').showModal();
  form.elements.title.focus();
}

function enterSearchMode(title = 'Resultados da busca') {
  $('#calendar-layout').classList.add('is-hidden');
  $('.history-section').classList.add('is-hidden');
  $('#search-results').classList.remove('is-hidden');
  $('.section-title-row h2', $('#search-results')).textContent = title;
}

async function runSearch(title = 'Resultados da busca') {
  const params = new URLSearchParams();
  const query = $('#global-search').value.trim();
  if (query) params.set('q', query);
  if ($('#filter-from').value) params.set('from', $('#filter-from').value);
  if ($('#filter-to').value) params.set('to', $('#filter-to').value);
  if ($('#filter-category').value) params.set('category_id', $('#filter-category').value);
  if ($('#filter-status').value) params.set('status', $('#filter-status').value);
  try {
    const result = await api(`/api/notes?${params}`);
    enterSearchMode(title);
    const notes = result.notes.sort((left, right) =>
      right.reference_date.localeCompare(left.reference_date) || (right.time || '').localeCompare(left.time || '')
    );
    $('#search-list').innerHTML = notes.length ? notes.map((note) =>
      `<article class="search-result-card" data-note="${note.id}">
        <div class="search-result-meta"><span>${escapeHtml(formatShortDate(note.reference_date))}${note.time ? ` · ${escapeHtml(formatTime(note.time))}` : ''}</span><span>${escapeHtml(statusLabel(note.status))}</span></div>
        <h3>${escapeHtml(note.title)}</h3><p>${escapeHtml(note.content || '')}</p>
        ${note.category_name ? `<span class="tag-pill" style="--tag-color:${escapeHtml(note.category_color || 'var(--accent)')}"><i></i>${escapeHtml(note.category_name)}</span>` : ''}
      </article>`
    ).join('') : '<div class="no-results">Nenhum registro encontrado. Experimente outros termos ou filtros.</div>';
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function refreshAfterChange(message) {
  await loadDashboard();
  if (!$('#search-results').classList.contains('is-hidden')) await runSearch($('.section-title-row h2', $('#search-results')).textContent);
  if (message) showToast(message);
}

function openSettings(tab = 'preferences') {
  const form = $('#settings-form');
  form.elements.name.value = state.user.name;
  const pref = preferences();
  form.elements.diary_title.value = pref.diary_title || 'Meu diário';
  form.elements.theme.value = pref.theme || 'light';
  form.elements.accent.value = pref.accent || 'blue';
  form.elements.week_start.value = String(pref.week_start ?? 0);
  form.elements.date_format.value = pref.date_format || 'dd/mm/yyyy';
  form.elements.time_format.value = pref.time_format || '24h';
  switchSettingsTab(tab);
  renderCategoryEditor();
  $('.modal-feedback', $('#settings-dialog')).textContent = '';
  $('#settings-dialog').showModal();
}

function switchSettingsTab(name) {
  $$('.settings-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.tab === name));
  $('#preferences-tab').classList.toggle('is-hidden', name !== 'preferences');
  $('#categories-tab').classList.toggle('is-hidden', name !== 'categories');
  $('#save-settings').classList.toggle('is-hidden', name !== 'preferences');
}

function renderCategoryEditor() {
  $('#category-editor-list').innerHTML = state.categories.map((category) =>
    `<div class="category-editor-row" data-category="${category.id}">
      <input type="text" value="${escapeHtml(category.name)}" maxlength="30" aria-label="Nome da etiqueta ${escapeHtml(category.name)}">
      <input type="color" value="${escapeHtml(category.color)}" aria-label="Cor de ${escapeHtml(category.name)}">
      <button class="category-delete" type="button" aria-label="Excluir etiqueta ${escapeHtml(category.name)}">×</button>
    </div>`
  ).join('');
}

function showMain() {
  $('#auth-screen').classList.add('is-hidden');
  $('#app-screen').classList.remove('is-hidden');
  applyAppearance();
}

async function init() {
  try {
    const csrf = await fetch('/api/csrf', { credentials: 'same-origin' }).then((response) => response.json());
    state.csrf = csrf.csrf_token;
    const session = await api('/api/me');
    if (!session.authenticated) {
      showAuth();
      return;
    }
    state.user = session.user;
    state.csrf = session.csrf_token;
    showMain();
    await loadCategories();
    await loadDashboard();
  } catch (error) {
    showAuth();
  }
}

$('#switch-auth').addEventListener('click', () => {
  const registering = $('#auth-form').dataset.mode !== 'register';
  $('#auth-form').dataset.mode = registering ? 'register' : 'login';
  $('#name-field').classList.toggle('is-hidden', !registering);
  $('#remember-field').classList.toggle('is-hidden', registering);
  $('#auth-eyebrow').textContent = registering ? 'COMECE SUA HISTÓRIA' : 'BOM TER VOCÊ DE VOLTA';
  $('#auth-title').textContent = registering ? 'Um cantinho só seu.' : 'Que bom ter você aqui.';
  $('#auth-intro').textContent = registering ? 'Crie sua conta e comece a organizar seus dias.' : 'Entre na sua conta para continuar sua história.';
  $('#auth-submit').innerHTML = registering ? 'Criar minha conta <span aria-hidden="true">→</span>' : 'Entrar <span aria-hidden="true">→</span>';
  $('#switch-copy').textContent = registering ? 'Já tem uma conta?' : 'Ainda não tem uma conta?';
  $('#switch-auth').textContent = registering ? 'Entrar' : 'Criar conta';
  $('#auth-form').elements.password.autocomplete = registering ? 'new-password' : 'current-password';
  $('#auth-feedback').textContent = '';
});

$('#auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const registering = form.dataset.mode === 'register';
  const submit = $('#auth-submit');
  const feedback = $('#auth-feedback');
  feedback.textContent = '';
  submit.disabled = true;
  submit.textContent = registering ? 'Criando sua conta...' : 'Entrando...';
  const data = Object.fromEntries(new FormData(form));
  data.remember = Boolean(form.elements.remember?.checked);
  try {
    const result = await api(registering ? '/api/auth/register' : '/api/auth/login', {
      method: 'POST', body: JSON.stringify(data)
    });
    state.user = result.user;
    const session = await api('/api/me');
    state.csrf = session.csrf_token;
    state.user = session.user;
    showMain();
    await loadCategories();
    await loadDashboard();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    submit.disabled = false;
    submit.innerHTML = registering ? 'Criar minha conta <span aria-hidden="true">→</span>' : 'Entrar <span aria-hidden="true">→</span>';
  }
});

$('#note-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const id = form.elements.id.value;
  const data = {
    title: form.elements.title.value,
    content: form.elements.content.value,
    reference_date: form.elements.reference_date.value,
    time: form.elements.time.value || null,
    category_id: form.elements.category_id.value ? Number(form.elements.category_id.value) : null,
    status: form.elements.status.value
  };
  const save = $('button[type="submit"]', form);
  save.disabled = true;
  $('.modal-feedback', $('#note-dialog')).textContent = '';
  try {
    await api(id ? `/api/notes/${id}` : '/api/notes', {
      method: id ? 'PUT' : 'POST', body: JSON.stringify(data)
    });
    $('#note-dialog').close();
    state.selected = parseDate(data.reference_date);
    state.month = new Date(state.selected.getFullYear(), state.selected.getMonth(), 1);
    await refreshAfterChange(id ? 'Registro atualizado.' : 'Registro guardado.');
  } catch (error) {
    $('.modal-feedback', $('#note-dialog')).textContent = error.message;
  } finally {
    save.disabled = false;
  }
});

$('#delete-note').addEventListener('click', async () => {
  const id = $('#note-form').elements.id.value;
  if (!id || !confirm('Excluir este registro? Esta ação não pode ser desfeita.')) return;
  try {
    await api(`/api/notes/${id}`, { method: 'DELETE' });
    $('#note-dialog').close();
    await refreshAfterChange('Registro excluído.');
  } catch (error) {
    $('.modal-feedback', $('#note-dialog')).textContent = error.message;
  }
});

$('#settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  data.week_start = Number(data.week_start);
  const save = $('#save-settings');
  save.disabled = true;
  try {
    const result = await api('/api/preferences', { method: 'PUT', body: JSON.stringify(data) });
    state.user = result.user;
    applyAppearance();
    await loadDashboard();
    $('#settings-dialog').close();
    showToast('Preferências salvas.');
  } catch (error) {
    $('.modal-feedback', $('#settings-dialog')).textContent = error.message;
  } finally {
    save.disabled = false;
  }
});

$('#logout').addEventListener('click', async () => {
  try {
    const result = await api('/api/auth/logout', { method: 'POST', body: '{}' });
    state.csrf = result.csrf_token;
    showAuth();
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    $('#settings-dialog').close();
  }
});

$('#create-category').addEventListener('click', async () => {
  const nameInput = $('#new-category-name');
  const name = nameInput.value.trim();
  if (!name) return nameInput.focus();
  try {
    await api('/api/categories', {
      method: 'POST',
      body: JSON.stringify({ name, color: $('#new-category-color').value })
    });
    nameInput.value = '';
    await loadCategories();
    renderCategoryEditor();
    showToast('Etiqueta adicionada.');
  } catch (error) {
    $('.modal-feedback', $('#settings-dialog')).textContent = error.message;
  }
});

$('#category-editor-list').addEventListener('change', async (event) => {
  const row = event.target.closest('.category-editor-row');
  if (!row || event.target.matches('.category-delete')) return;
  const [nameInput, colorInput] = $$('input', row);
  try {
    await api(`/api/categories/${row.dataset.category}`, {
      method: 'PUT', body: JSON.stringify({ name: nameInput.value.trim(), color: colorInput.value })
    });
    await loadCategories();
    renderCategoryEditor();
    await loadDashboard();
    showToast('Etiqueta atualizada.');
  } catch (error) {
    $('.modal-feedback', $('#settings-dialog')).textContent = error.message;
  }
});

$('#category-editor-list').addEventListener('click', async (event) => {
  const button = event.target.closest('.category-delete');
  if (!button) return;
  const row = button.closest('.category-editor-row');
  if (!confirm('Excluir esta etiqueta? Os registros associados ficarão sem etiqueta.')) return;
  try {
    await api(`/api/categories/${row.dataset.category}`, { method: 'DELETE' });
    await loadCategories();
    renderCategoryEditor();
    await loadDashboard();
    showToast('Etiqueta excluída.');
  } catch (error) {
    $('.modal-feedback', $('#settings-dialog')).textContent = error.message;
  }
});

$('#calendar-days').addEventListener('click', async (event) => {
  const button = event.target.closest('.calendar-day');
  if (!button) return;
  const date = parseDate(button.dataset.date);
  state.selected = date;
  if (date.getMonth() !== state.month.getMonth()) {
    state.month = new Date(date.getFullYear(), date.getMonth(), 1);
    await loadDashboard();
  } else {
    renderCalendar();
    renderSelectedDay();
  }
});

$('#selected-notes').addEventListener('click', async (event) => {
  const toggle = event.target.closest('[data-toggle]');
  if (toggle) {
    const id = Number(toggle.dataset.toggle);
    const note = state.notes.find((item) => item.id === id);
    if (!note) return;
    try {
      await api(`/api/notes/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: note.title, content: note.content, reference_date: note.reference_date,
          time: note.time, category_id: note.category_id, status: note.status === 'pending' ? 'completed' : 'pending'
        })
      });
      await refreshAfterChange('Status atualizado.');
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }
  const card = event.target.closest('.note-card');
  if (card) openNote(state.notes.find((note) => note.id === Number(card.dataset.note)));
});

$('#search-list').addEventListener('click', async (event) => {
  const card = event.target.closest('.search-result-card');
  if (!card) return;
  try {
    const result = await api(`/api/notes?q=${encodeURIComponent($('#global-search').value.trim())}`);
    const note = result.notes.find((item) => item.id === Number(card.dataset.note));
    if (note) openNote(note);
  } catch (error) {
    showToast(error.message, 'error');
  }
});

$('#history-list').addEventListener('click', (event) => {
  const card = event.target.closest('[data-date]');
  if (card) {
    state.selected = parseDate(card.dataset.date);
    state.month = new Date(state.selected.getFullYear(), state.selected.getMonth(), 1);
    loadDashboard();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
});

$('#upcoming-list').addEventListener('click', (event) => {
  const item = event.target.closest('[data-date]');
  if (item) {
    state.selected = parseDate(item.dataset.date);
    state.month = new Date(state.selected.getFullYear(), state.selected.getMonth(), 1);
    loadDashboard();
  }
});

$('#prev-month').addEventListener('click', () => {
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1);
  loadDashboard();
});
$('#next-month').addEventListener('click', () => {
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1);
  loadDashboard();
});
$('#go-today').addEventListener('click', () => {
  state.selected = new Date();
  state.month = new Date(state.selected.getFullYear(), state.selected.getMonth(), 1);
  loadDashboard();
});
$('#nav-today').addEventListener('click', () => $('#go-today').click());
$('#new-note').addEventListener('click', () => openNote());
$('#day-add').addEventListener('click', () => openNote(null, isoDate(state.selected)));
$('#day-add-wide').addEventListener('click', () => openNote(null, isoDate(state.selected)));
$('#settings-open').addEventListener('click', () => openSettings());
$('#top-settings').addEventListener('click', () => openSettings());
$('#add-category-shortcut').addEventListener('click', () => openSettings('categories'));

$$('[data-close]').forEach((button) => button.addEventListener('click', () => $(`#${button.dataset.close}`).close()));
$$('.settings-tab').forEach((button) => button.addEventListener('click', () => switchSettingsTab(button.dataset.tab)));

$('#global-search').addEventListener('input', () => {
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(() => {
    if ($('#global-search').value.trim()) runSearch();
    else {
      $('#search-results').classList.add('is-hidden');
      $('#calendar-layout').classList.remove('is-hidden');
      $('.history-section').classList.remove('is-hidden');
    }
  }, 220);
});
['filter-from', 'filter-to', 'filter-category', 'filter-status'].forEach((id) => {
  $(`#${id}`).addEventListener('change', () => runSearch());
});
$('#clear-search').addEventListener('click', () => {
  $('#global-search').value = '';
  $('#filter-from').value = '';
  $('#filter-to').value = '';
  $('#filter-category').value = '';
  $('#filter-status').value = '';
  $('#search-results').classList.add('is-hidden');
  $('#calendar-layout').classList.remove('is-hidden');
  $('.history-section').classList.remove('is-hidden');
});
$('#nav-calendar').addEventListener('click', () => $('#clear-search').click());
$('#nav-search').addEventListener('click', () => {
  $('#global-search').focus();
  runSearch();
});
$('#show-history').addEventListener('click', () => {
  $('#global-search').value = '';
  $('#filter-from').value = '';
  $('#filter-to').value = '';
  $('#filter-category').value = '';
  $('#filter-status').value = '';
  runSearch('Todo o seu histórico');
});
$('#show-upcoming').addEventListener('click', () => {
  $('#global-search').value = '';
  $('#filter-from').value = today();
  $('#filter-to').value = '';
  $('#filter-category').value = '';
  $('#filter-status').value = 'pending';
  runSearch('Próximas atividades');
});

document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    $('#global-search').focus();
  }
  if (event.key === 'Escape') {
    $$('.modal[open]').forEach((modal) => modal.close());
  }
});

init();
