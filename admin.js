'use strict';
const $ = id => document.getElementById(id);
let csrf = '', messages = [], filter = 'pending';
const date = value => new Date(value).toLocaleString('pt-BR');
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, ...options.headers } });
  const data = await response.json().catch(() => ({ error: 'Área de mensagens indisponível nesta hospedagem.' }));
  if (!response.ok) { const error = Error(data.error || 'Não foi possível concluir.'); error.status = response.status; throw error; }
  return data;
}
function element(tag, text, className) { const node = document.createElement(tag); if (text) node.textContent = text; if (className) node.className = className; return node; }
function signedOut() { csrf = ''; messages = []; $('messages').replaceChildren(); $('inbox').hidden = true; $('login-panel').hidden = false; }
async function load() {
  try { messages = (await api('/api/admin/messages')).messages; render(); $('inbox-status').textContent = ''; }
  catch (error) { if (error.status === 401) { signedOut(); $('login-status').textContent = 'Sua sessão expirou. Entre novamente.'; } else $('inbox-status').textContent = error.message; }
}
function render() {
  const pending = messages.filter(m => !m.replies.length).length;
  $('counts').textContent = `${pending} pendente(s) · ${messages.length - pending} respondida(s)`;
  const list = $('messages'); list.replaceChildren();
  const visible = messages.filter(m => filter === 'all' || (filter === 'answered' ? m.replies.length : !m.replies.length));
  if (!visible.length) { list.append(element('p', 'Nenhuma mensagem neste filtro.', 'empty')); return; }
  for (const message of visible) {
    const card = element('article', '', 'message-card' + (message.replies.length ? ' answered' : ''));
    const heading = element('div', '', 'message-heading'); heading.append(element('h2', message.name), element('span', message.replies.length ? 'Respondida' : 'Pendente', 'badge'));
    card.append(heading, element('p', date(message.created_at), 'date'));
    const contacts = element('p', '', 'message-contacts'); contacts.append(element('span', 'E-mail: ' + message.email), element('span', 'Telefone: ' + message.phone));
    card.append(contacts, element('h3', 'Descrição do problema'), element('p', message.description, 'message-body'));
    for (const reply of message.replies) { const block = element('div', '', 'reply'); block.append(element('h3', 'Sua resposta · ' + date(reply.created_at)), element('p', reply.body, 'message-body')); card.append(block); }
    const details = element('details'); if (!message.replies.length) details.open = true;
    details.append(element('summary', message.replies.length ? 'Enviar outra resposta' : 'Responder à mensagem'));
    const form = element('form'), id = 'reply-' + message.id;
    const label = element('label', 'Resposta ao cliente'); label.htmlFor = id;
    const input = element('textarea'); input.id = id; input.required = true; input.maxLength = 10000; input.rows = 7;
    const help = element('p', 'A resposta será exibida no link privado do cliente.', 'help');
    const submit = element('button', 'Publicar resposta'); submit.type = 'submit';
    const status = element('p'); status.setAttribute('role', 'status');
    form.append(label, input, help, submit, status);
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (!input.value.trim()) { input.setCustomValidity('Escreva uma resposta.'); input.reportValidity(); return; }
      submit.disabled = true; status.textContent = 'Salvando resposta…';
      try { await api(`/api/admin/messages/${message.id}/reply`, { method: 'POST', body: JSON.stringify({ body: input.value }) }); await load(); $('inbox-status').textContent = 'Resposta publicada. A mensagem foi marcada como respondida.'; }
      catch (error) { status.textContent = error.message; if (error.status === 401) { signedOut(); $('login-status').textContent = 'Sua sessão expirou. Entre novamente.'; } }
      finally { submit.disabled = false; }
    });
    input.addEventListener('input', () => input.setCustomValidity(''));
    details.append(form); card.append(details); list.append(card);
  }
}
$('login-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.target.querySelector('button'); button.disabled = true; $('login-status').textContent = 'Entrando…';
  try { const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value }) }); csrf = data.csrf; $('password').value = ''; $('login-status').textContent = ''; $('login-panel').hidden = true; $('inbox').hidden = false; await load(); }
  catch (error) { $('login-status').textContent = error.message; } finally { button.disabled = false; }
});
document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => { filter = button.dataset.filter; document.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed', String(b === button))); render(); }));
$('refresh').addEventListener('click', load);
$('logout').addEventListener('click', async () => { try { await api('/api/logout', { method: 'POST', body: '{}' }); signedOut(); } catch (error) { $('inbox-status').textContent = error.message; } });
(async () => { try { csrf = (await api('/api/session')).csrf; $('login-panel').hidden = true; $('inbox').hidden = false; await load(); } catch (error) { if (error.status !== 401) $('login-status').textContent = error.message; } })();
