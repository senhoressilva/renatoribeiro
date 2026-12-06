'use strict';
const status = document.getElementById('status'), conversation = document.getElementById('conversation');
let access = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
if (access) { try { sessionStorage.setItem('rr_access', access); } catch {} }
else { try { access = sessionStorage.getItem('rr_access') || ''; } catch {} }
function node(tag, text, cls) { const el = document.createElement(tag); el.textContent = text; if (cls) el.className = cls; return el; }
async function refresh() {
  if (!access) { status.textContent = 'Abra o link privado recebido após o envio da mensagem.'; return; }
  const button = document.getElementById('refresh'); button.disabled = true; status.textContent = 'Consultando…';
  try {
    const response = await fetch('/api/conversation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ access }) });
    const data = await response.json().catch(() => ({ error: 'Atendimento indisponível nesta hospedagem.' }));
    if (!response.ok) throw Error(data.error);
    conversation.replaceChildren();
    conversation.append(node('h2', 'Mensagem enviada'), node('p', new Date(data.created_at).toLocaleString('pt-BR'), 'date'), node('p', data.description, 'message-body'));
    for (const reply of data.replies) { const block = node('section', '', 'reply'); block.append(node('h2', 'Resposta de Renato Ribeiro'), node('p', new Date(reply.created_at).toLocaleString('pt-BR'), 'date'), node('p', reply.body, 'message-body')); conversation.append(block); }
    status.textContent = data.replies.length ? 'Há resposta do advogado disponível abaixo.' : 'Mensagem recebida. Aguarde a análise do advogado e consulte este link novamente.';
  } catch (error) { status.textContent = error.message || 'Não foi possível consultar. Tente novamente.'; } finally { button.disabled = false; }
}
document.getElementById('refresh').addEventListener('click', refresh); refresh();
