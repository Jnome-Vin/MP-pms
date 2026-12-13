// มุมมองเฟส / โซน: เลือกดูทั้งหมด หรือทีละเฟส (เช่น MPI / MPII) — จำค่าไว้ในเครื่องนี้
// การกรองทำที่ db.all (core/access.js inView) ทุกหน้าที่อ่านรายการผ่าน db.all จึงแยกตามเฟสที่เลือกโดยอัตโนมัติ
// แยกเฟสด้วยช่อง floor เสมอ ห้ามดูจากรหัสหน่วยเช่า
import { SITE, KEY, FLOOR } from './config.js';
import * as acc from './access.js';
import { esc } from './ui.js';

// รายการเฟสที่ผู้ใช้นี้เห็น (ผู้ที่ถูกจำกัดเฟส เห็นเฉพาะเฟสของตัวเอง)
export const phaseList = () => (SITE.floors || []).map(f => ({ no: Number(f.no), name: f.name || `${FLOOR} ${f.no}` }))
  .filter(p => !acc.current().floors.length || acc.current().floors.includes(p.no));
export const phaseName = f => (SITE.floors || []).find(x => Number(x.no) === Number(f))?.name || `${FLOOR} ${f}`;
export const current = () => acc.viewFloor();

export function loadPhase() {
  let v = 0;
  try { v = Number(localStorage.getItem(KEY('phase'))) || 0; } catch {}
  if (!phaseList().some(p => p.no === v)) v = 0;
  acc.setView(v);
  return v;
}
export function setPhase(v) {
  acc.setView(v);
  try { localStorage.setItem(KEY('phase'), String(Number(v) || 0)); } catch {}
}
// ปุ่มเลือกเฟสบนแถบด้านบน (แสดงเมื่อเห็นมากกว่า 1 เฟส)
export function barHtml() {
  const L = phaseList(); if (L.length < 2) return '';
  const v = acc.viewFloor();
  return `<div class="seg phase-bar no-print" title="เลือก${FLOOR}ที่ต้องการดู">${[{ no: 0, name: 'ทั้งหมด' }, ...L]
    .map(p => `<button type="button" data-phase="${p.no}" class="${p.no === v ? 'on' : ''}">${esc(p.name)}</button>`).join('')}</div>`;
}
