'use strict';
const form = document.getElementById('contact-form'), status = document.getElementById('form-status'), button = form.querySelector('button[type="submit"]');
const description = document.getElementById('description');
description.addEventListener('input', () => { document.getElementById('character-count').textContent = `${description.value.length.toLocaleString('pt-BR')} / 10.000 caracteres`; });
fetch('/api/status').then(response => { if (!response.ok) throw Error(); button.disabled = false; status.textContent = ''; }).catch(() => { status.textContent = 'O formulário está indisponível no momento. Entre em contato pelo telefone ou WhatsApp acima.'; });
form.addEventListener('submit', async event => {
  event.preventDefault(); button.disabled = true; status.textContent = 'Enviando sua mensagem…';
  try {
    const values = new FormData(form);
    const response = await fetch('/api/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: values.get('name'), email: values.get('email'), phone: values.get('phone'), description: values.get('description'), consent: values.get('consent') === 'on' }) });
    const data = await response.json().catch(() => ({ error: 'Formulário indisponível. Tente novamente mais tarde.' }));
    if (!response.ok) throw Error(data.error);
    const url = `${location.origin}/acompanhar#${data.access}`;
    document.getElementById('tracking-link').href = url;
    document.getElementById('tracking-url').value = url;
    document.getElementById('send-result').hidden = false;
    form.hidden = true; form.reset(); document.getElementById('send-result').focus();
  } catch (error) { status.textContent = error.message || 'Falha na conexão. Sua mensagem não foi confirmada; tente novamente.'; button.disabled = false; }
});
document.getElementById('copy-link').addEventListener('click', async () => { const input = document.getElementById('tracking-url'); try { await navigator.clipboard.writeText(input.value); document.getElementById('copy-status').textContent = 'Link copiado.'; } catch { input.select(); document.getElementById('copy-status').textContent = 'Selecione e copie o link acima.'; } });
