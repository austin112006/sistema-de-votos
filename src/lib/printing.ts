import QRCode from 'qrcode';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Dirección de esta app con los parámetros dados (enlaces de tarjetas, actas y página pública). */
export function appUrl(params: Record<string, string>): string {
  const url = new URL(window.location.origin + window.location.pathname);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('es-CR', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit' }) : '—');

const BASE_CSS = `
  *{box-sizing:border-box} body{font-family:Georgia,'Times New Roman',serif;color:#111;margin:0;padding:24px;font-size:11pt;line-height:1.4}
  h1{font-size:18pt;margin:0 0 4px} h2{font-size:13pt;margin:22px 0 6px;border-bottom:1px solid #999;padding-bottom:3px}
  table{width:100%;border-collapse:collapse;margin:6px 0 10px;font-size:10pt} th,td{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}
  th{background:#eee} .muted{color:#555} .res{font-weight:bold} .head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start}
  .qr{text-align:center;font-size:8.5pt} .qr img{width:120px;height:120px} .hash{font-family:monospace;font-size:8pt;word-break:break-all}
  .bar{position:sticky;top:0;background:#fff;padding:8px 0 12px;display:flex;gap:8px} .bar button{font-size:12pt;padding:8px 14px;cursor:pointer}
  @media print{.bar{display:none} body{padding:0} h2{break-after:avoid} tr{break-inside:avoid}}
`;

/**
 * Abre la ventana de impresión enseguida (dentro del clic) para que el navegador no la bloquee,
 * y la llena cuando el contenido está listo.
 */
export function openPrintWindow(title: string): Window | null {
  const w = window.open('', '_blank');
  if (w) {
    w.document.title = title;
    w.document.body.innerHTML = '<p style="font-family:sans-serif;padding:24px">Preparando el documento…</p>';
  }
  return w;
}

function fill(w: Window, title: string, body: string, css = BASE_CSS) {
  w.document.open();
  w.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>
<div class="bar"><button onclick="window.print()">Imprimir o guardar como PDF</button><button onclick="window.close()">Cerrar</button></div>${body}</body></html>`);
  w.document.close();
  w.focus();
}

const voteText = (n: any, secret: boolean) =>
  n.attendance !== 'present' ? 'Ausente' : secret ? (n.voted ? 'Votó (secreto)' : 'No votó')
    : n.choice === 'favor' ? 'A favor' : n.choice === 'contra' ? 'En contra' : n.choice === 'abstencion' ? 'Abstención' : 'No votó';

/** Acta oficial: el contenido viene del servidor tal como se guardó (mesa_issue_minutes o verify_minutes). */
export async function printMinutes(w: Window, content: any, hash: string | null, demo = false) {
  const verifyUrl = demo ? '' : appUrl({ mode: 'verify', acta: content.code });
  const qr = verifyUrl ? await QRCode.toDataURL(verifyUrl, { margin: 1, width: 240 }) : '';
  const s = content.session;
  const votings: any[] = content.votings ?? [];
  const members: any[] = content.members ?? [];
  const body = `
  <div class="head">
    <div>
      <div class="muted">${esc(s.chamberName)}</div>
      <h1>${esc(content.number)} · ${esc(s.title)}</h1>
      <div>Sala ${esc(s.code)} · Inicio ${fmt(s.startedAt)} · Cierre ${fmt(s.endedAt)}</div>
      <div class="muted">Emitida ${fmt(content.issuedAt)} por ${esc(content.issuedBy)} · Quórum requerido: ${esc(s.quorumRequired)}</div>
      ${demo ? '<p><strong>Modo demostración: esta acta no tiene validez ni se puede verificar.</strong></p>' : ''}
    </div>
    ${qr ? `<div class="qr"><img src="${qr}" alt="Código QR para verificar el acta"><div>Verifique esta acta<br>Código ${esc(content.code)}</div></div>` : ''}
  </div>

  <h2>Asistencia</h2>
  <table><thead><tr><th>Curul</th><th>Nombre</th><th>Bancada</th><th>Rol</th><th>Al cierre</th><th>Entrada</th><th>Última salida</th></tr></thead><tbody>
  ${members.map((m) => `<tr><td>${esc(m.seatNumber)}</td><td>${esc(m.fullName)}</td><td>${esc(m.faction)}</td><td>${esc(m.role)}</td><td>${m.attendance === 'present' ? 'Presente' : 'Ausente'}</td><td>${time(m.firstEntry)}</td><td>${time(m.lastExit)}</td></tr>`).join('')}
  </tbody></table>

  <h2>Votaciones (${votings.length})</h2>
  ${votings.length === 0 ? '<p>No hubo votaciones.</p>' : votings.map((h, i) => `
    <p><strong>${i + 1}. ${esc(h.code)} · ${esc(h.title)}</strong><br>
    <span class="muted">${esc(h.motionType)} · Ronda ${esc(h.round)} · ${h.secret ? 'Voto secreto · ' : ''}Cierre ${time(h.closedAt)}</span><br>
    ${h.blockItems?.length ? `Incluye: ${h.blockItems.map((x: any) => esc(x.code) + ' ' + esc(x.title)).join('; ')}<br>` : ''}
    A favor ${h.favorCount} · En contra ${h.contraCount} · Abstención ${h.abstencionCount} · Presentes ${h.presentCount}/${h.totalMembers} · Mínimo ${h.requiredVotes}${h.majorityBase === 'present' ? ' (mayoría sobre presentes)' : ''}<br>
    <span class="res">Resultado: ${esc(h.result)}${h.declaredAt ? '' : ' (sin ratificar)'}</span></p>
    <table><thead><tr><th>Curul</th><th>Nombre</th><th>Bancada</th><th>Voto</th></tr></thead><tbody>
    ${(h.nominalVotes ?? []).map((n: any) => `<tr><td>${esc(n.seatNumber)}</td><td>${esc(n.fullName)}</td><td>${esc(n.faction)}</td><td>${voteText(n, !!h.secret)}${n.via === 'mesa' ? ' (registrado por la Mesa)' : ''}</td></tr>`).join('')}
    </tbody></table>`).join('')}

  ${(content.speeches ?? []).length ? `<h2>Uso de la palabra</h2><table><thead><tr><th>Curul</th><th>Nombre</th><th>Iniciativa</th><th>Inicio</th><th>Fin</th></tr></thead><tbody>
  ${content.speeches.map((x: any) => `<tr><td>${esc(x.seatNumber)}</td><td>${esc(x.fullName)}</td><td>${esc(x.motionCode ?? '—')}</td><td>${time(x.startedAt)}</td><td>${time(x.endedAt)}</td></tr>`).join('')}</tbody></table>` : ''}

  ${(content.recesses ?? []).length ? `<h2>Recesos</h2><ul>${content.recesses.map((r: any) => `<li>${r.event === 'receso_iniciado' ? 'Inicio' : 'Fin'} ${time(r.at)}${r.reason ? ' · ' + esc(r.reason) : ''}</li>`).join('')}</ul>` : ''}

  ${hash ? `<h2>Huella digital</h2><p class="hash">SHA-256: ${esc(hash)}</p><p class="muted">Cualquier cambio en el contenido cambia esta huella. Verifique en ${esc(verifyUrl)}</p>` : ''}
  `;
  fill(w, `${content.number} · ${s.title}`, body);
}

/** Acta de demostración: se arma con los datos de este navegador, sin código verificable. */
export function demoMinutesContent(state: any): any {
  return {
    number: 'ACTA-DEMO', code: 'DEMO', issuedAt: new Date().toISOString(), issuedBy: 'Presidencia',
    session: { code: state.session.code, title: state.session.title, chamberName: state.session.chamberName, startedAt: state.session.startedAt, endedAt: state.session.endedAt, quorumRequired: state.session.quorumRequired },
    members: [...state.members].sort((a: any, b: any) => a.seatNumber - b.seatNumber).map((m: any) => {
      const ev = (state.attendanceLog ?? []).filter((e: any) => e.memberId === m.id);
      return { ...m, firstEntry: ev.find((e: any) => e.event === 'entrada')?.at ?? null, lastExit: [...ev].reverse().find((e: any) => e.event === 'salida')?.at ?? null };
    }),
    votings: [...state.history].filter((h: any) => !h.isTest && !h.blockId).sort((a: any, b: any) => a.closedAt.localeCompare(b.closedAt)),
    recesses: [], speeches: [],
  };
}

/** Tarjetas de acceso: 8 por hoja carta. El QR lleva la sala y la curul, nunca el PIN. */
export async function printCards(
  w: Window,
  roomCode: string,
  title: string,
  members: Array<{ seatNumber: number; fullName: string; faction: string; pin?: string }>
) {
  const cards = await Promise.all(
    [...members].sort((a, b) => a.seatNumber - b.seatNumber).map(async (m) => {
      const url = appUrl({ mode: 'mobile', session: roomCode, sync: 'supabase', seat: String(m.seatNumber) });
      return { ...m, qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }) };
    })
  );
  const css = `
    @page{size:letter;margin:10mm} *{box-sizing:border-box} body{font-family:Arial,Helvetica,sans-serif;margin:0;padding:12px;color:#111}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:0} .card{height:62mm;border:1px dashed #888;padding:5mm;display:flex;gap:5mm;break-inside:avoid}
    .card img{width:38mm;height:38mm} .seat{font-size:26pt;font-weight:bold;line-height:1} .name{font-size:11pt;font-weight:bold;margin-top:2mm}
    .muted{color:#444;font-size:9pt} .pin{margin-top:3mm;font-size:10pt} .pin b{font-family:monospace;font-size:16pt;letter-spacing:3px}
    .bar{padding:0 0 12px;display:flex;gap:8px} .bar button{font-size:12pt;padding:8px 14px} @media print{.bar{display:none} body{padding:0}}`;
  const body = `<p style="font-size:10pt">Recorte por las líneas. El QR abre la curul; el PIN se escribe a mano. Guarde estas tarjetas: quien tenga una puede votar.</p>
  <div class="grid">${cards.map((c) => `<div class="card"><img src="${c.qr}" alt="QR curul ${c.seatNumber}">
    <div><div class="muted">${esc(title)}</div><div class="seat">Curul ${c.seatNumber}</div><div class="name">${esc(c.fullName)}</div><div class="muted">${esc(c.faction)}</div>
    <div class="muted">Sala ${esc(roomCode)}</div><div class="pin">PIN: <b>${esc(c.pin ?? '····')}</b></div></div></div>`).join('')}</div>`;
  fill(w, `Tarjetas ${roomCode}`, body, css);
}
