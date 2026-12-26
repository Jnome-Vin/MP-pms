// กฎธุรกิจที่หลายโมดูลใช้ร่วมกัน (ห้อง ผู้เช่า ที่จอด บิล) — ตามกติกาโปรแกรมเดิม BuildingSystem
// รอบบิล: บิลเดือน M = ค่าเช่าเดือน M + ค่าน้ำไฟจากมิเตอร์ที่จดปลายเดือน M-1, ครบกำหนดชำระวันที่ 5 ของเดือน M
import * as db from './db.js';
import { stripTitle } from './ui.js';
import { SITE } from './config.js';
import * as acc from './access.js';

export const rates = () => ({ water: 15, elec: 6, dueDay: 5, parkingFee: 300, fridgeFee: 250,
  minOn: true, minWaterUnits: 1, minWaterAmount: 15, minElecUnits: 1, minElecAmount: 6, ...(db.get('settings', 'rates') || {}) });
export const property = () => db.get('settings', 'property') || { name: SITE.name, nameEn: SITE.nameEn || SITE.name };

export const rooms = () => db.all('rooms').sort((a, b) => a.id.localeCompare(b.id));
// ผู้เช่าที่ถือคลังนี้: คลังหลัก (t.room) หรือคลังร่วมในสัญญาเดียวกัน (t.extraRooms) — หนึ่งสัญญาหลายคลัง บิลรวมใบเดียวที่คลังหลัก
export const tenantOf = roomId => db.all('tenants').find(t => t.active && (t.room === roomId || (t.extraRooms || []).includes(roomId))) || null;
export const roomsOfTenant = t => !t ? [] : [t.room, ...(t.extraRooms || []).filter(id => id && id !== t.room)];
// คลังร่วม (ไม่ใช่คลังหลักของสัญญา) — ไม่ออกบิลแยก ไม่นับค่าเช่าซ้ำ
export const isJoinedRoom = roomId => { const t = tenantOf(roomId); return !!t && t.room !== roomId; };
export const roomsText = (list, and = 'และ') => { const a = (list || []).filter(Boolean); return a.length < 2 ? (a[0] || '') : a.slice(0, -1).join(', ') + ` ${and} ` + a[a.length - 1]; };
export const pastTenantsOf = roomId => db.all('tenants').filter(t => !t.active && t.room === roomId).sort((a, b) => String(b.moveOut).localeCompare(String(a.moveOut)));
export const slotsOf = roomId => db.all('slots').filter(s => s.room === roomId).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
// อัตราค่าน้ำ/ไฟต่อหน่วย: ตามสัญญาผู้เช่า → อัตราเฉพาะห้อง → อัตรามาตรฐาน (ตั้งค่า)
const rateNum = v => (v === '' || v == null || isNaN(v) ? null : Number(v));
export const roomRates = (r, t = r ? tenantOf(r.id) : null) => ({
  water: rateNum(t?.wRate) ?? rateNum(r?.wRate) ?? rates().water,
  elec: rateNum(t?.eRate) ?? rateNum(r?.eRate) ?? rates().elec });
export const lineName = roomId => { const t = tenantOf(roomId); return `${roomId}-${stripTitle(t?.name)}`; };
export const lineLinkOf = roomId => db.all('lineLinks').find(l => l.room === roomId && l.active !== false) || null;
export const langOf = b => (b.lang || db.get('tenants', b.tenantId)?.lang || tenantOf(b.room)?.lang || 'th');

export const billId = (period, room) => `${period}-${room}`;
export const billsOf = period => db.all('bills').filter(b => b.period === period);
export const periods = () => [...new Set(db.all('bills').map(b => b.period))].sort().reverse();
export const latestPeriod = () => periods()[0] || null;

// เลขมิเตอร์ครั้งก่อน = เลขล่าสุดของบิลเดือนก่อนหน้า
// เลขมิเตอร์ทั้งหมดของห้อง: จากบิล (วันที่จด) และจากการย้ายออก (จดตอนผู้เช่าออก) — เรียงจากใหม่ไปเก่า
export function readings(roomId, before = '9999-12-31') {
  const list = [];
  for (const b of db.all('bills')) if (b.room === roomId && (b.wCur != null || b.noW) && (b.eCur != null || b.selfE))   // selfE = ผู้เช่าขอไฟฟ้าเอง ไม่มีเลขไฟ · noW = ผู้เช่าขอน้ำประปาเอง ไม่มีเลขน้ำ
    list.push({ w: b.noW ? null : b.wCur, e: b.eCur ?? null, date: b.meterDate || `${shiftP(b.period, -1)}-25`, from: 'bill', period: b.period });
  for (const t of db.all('tenants')) if (t.room === roomId && !t.active && t.moveOutMeter && (t.moveOutMeter.w != null || t.moveOutMeter.e != null || (t.selfWater && t.selfElec)))
    list.push({ w: t.moveOutMeter.w, e: t.moveOutMeter.e, date: t.moveOut, from: 'moveout', tenant: t.name });
  return list.filter(r => r.date < before).sort((a, b) => b.date.localeCompare(a.date) || (a.from === 'moveout' ? -1 : 1));
}
const shiftP = (p, n) => { const [y, m] = p.split('-').map(Number), d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

// เลขมิเตอร์ครั้งก่อนสำหรับบิลเดือน period = เลขล่าสุดที่จดก่อนต้นเดือนนั้น
// (ถ้ามีผู้เช่าย้ายออกหลังจดมิเตอร์ครั้งล่าสุด ผู้เช่าใหม่จะเริ่มนับจากเลขตอนย้ายออก)
export function prevMeters(roomId, period) {
  const bills = db.all('bills').filter(x => x.room === roomId && x.period < period);
  const r = readings(roomId, `${period}-01`).find(x => x.from === 'moveout' || bills.some(b => b.period === x.period));
  return r ? { w: r.w, e: r.e, from: r.from === 'moveout' ? 'ย้ายออก ' + r.date : r.period } : { w: null, e: null, from: null };
}

// ค่าน้ำ/ไฟ พร้อมขั้นต่ำ: ใช้น้อยกว่าขั้นต่ำ (ค่าเริ่มต้น 1 หน่วย รวมกรณีไม่ได้ใช้เลย) คิดเท่าขั้นต่ำ × อัตราตามสัญญา — ยกเว้นห้องที่ตั้ง noMin
export const minUnits = kind => Math.max(0, Number(rates()[kind === 'w' ? 'minWaterUnits' : 'minElecUnits'] ?? 1));
function utility(units, rate, min, applyMin) {
  if (units == null) return { amount: 0, billed: null, min: false };
  if (applyMin && units < min) return { amount: min * rate, billed: min, min: true };
  return { amount: units * rate, billed: units, min: false };
}
// หน่วยรวมของมิเตอร์ชนิดเดียวกัน: มิเตอร์หลัก (wPrev/wCur หรือ ePrev/eCur) + มิเตอร์เพิ่ม (b.mx) — ขาดเลขตัวใดตัวหนึ่ง = ยังไม่ครบ
const unitsOf = (b, k) => {
  const p = k === 'w' ? b.wPrev : b.ePrev, c = k === 'w' ? b.wCur : b.eCur;
  let u = c != null && p != null ? c - p : null;
  for (const m of (b.mx || []).filter(m => m.k === k)) u = u == null || m.cur == null || m.prev == null ? null : u + (m.cur - m.prev);
  return u;
};
// อัตราตามสัญญาเช่าคลัง (b.tier): น้ำ 0–wUnits หน่วยเหมาจ่าย wAmount · ไฟ 0–20 หน่วยตามตาราง eTable (21 ค่า) · เกินจากนั้นคิดหน่วย × อัตรา
// น้ำที่เกินเหมาจ่าย (เหมือน MR · เจ้าของสั่ง 25 ธ.ค. 2569): เหมาจ่าย + เฉพาะหน่วยที่เกิน × อัตรา เช่น 11 หน่วย = 160 + 17 = 177
// บิลงวดก่อน ม.ค. 2570 และบิลที่รับชำระไปแล้วก่อนเปลี่ยน คงวิธีเดิม (ทุกหน่วย × อัตรา) · wAdd ในบิล = วิธีที่บิลใบนั้นใช้
export const waterAdd = b => b.wAdd ?? (b.period >= '2027-01' && !(Number(b.paidTotal) > 0));
function tierW(units, rate, t, add) {
  if (add && units > Number(t.wUnits)) { const over = Math.round((units - Number(t.wUnits)) * 100) / 100; return { amount: (Number(t.wAmount) || 0) + over * rate, billed: units, min: false, tier: true, over }; }
  return units <= Number(t.wUnits) ? { amount: Number(t.wAmount) || 0, billed: units, min: false, tier: true } : { amount: units * rate, billed: units, min: false }; }
function tierE(units, rate, t) { return units >= 0 && units < t.eTable.length ? { amount: Number(t.eTable[units]) || 0, billed: units, min: false, tier: true } : { amount: units * rate, billed: units, min: false }; }
// คลังที่มีหลายมิเตอร์: คิดเหมาจ่าย/ขั้นต่ำ/ตาราง แยกทีละมิเตอร์ แล้วค่อยรวมเงิน (เจ้าของสั่ง 25 ธ.ค. 2569)
// บิลงวดก่อน ม.ค. 2570 และบิลที่รับชำระไปแล้วก่อนเปลี่ยน คงวิธีเดิม (รวมหน่วย) เพื่อไม่ให้ยอดเก่าเปลี่ยน · mxSep ในบิล = วิธีที่บิลใบนั้นใช้
export const sepMeters = b => !!b.mx?.length && (b.mxSep ?? (b.period >= '2027-01' && !(Number(b.paidTotal) > 0)));
// มิเตอร์ทุกตัวของชนิดเดียวกัน [{ name, prev, cur, u }] · null = ยังจดไม่ครบ
function metersOf(b, k) {
  const first = b.rooms?.length > 1 ? b.rooms[0] : (db.get('tenants', b.tenantId)?.meters?.[k] || [])[0];
  const l = [{ name: first || '', prev: k === 'w' ? b.wPrev : b.ePrev, cur: k === 'w' ? b.wCur : b.eCur }, ...(b.mx || []).filter(m => m.k === k).map(m => ({ name: m.name || '', prev: m.prev, cur: m.cur }))];
  return l.some(m => m.prev == null || m.cur == null) ? null : l.map(m => ({ ...m, u: m.cur - m.prev }));
}
export function calcBill(b) {
  const r = rates(), room = db.get('rooms', b.room);
  const wu = b.noW ? null : unitsOf(b, 'w');
  const eu = b.selfE ? null : unitsOf(b, 'e');
  const applyMin = r.minOn && !room?.noMin, T = b.tier || null;
  const calcW = u => T && u != null && T.wUnits !== '' && T.wUnits != null ? tierW(u, Number(b.wRate) || 0, T, waterAdd(b)) : utility(u, Number(b.wRate) || 0, minUnits('w'), applyMin);
  const calcE = u => T && u != null && T.eTable?.length === 21 ? tierE(u, Number(b.eRate) || 0, T) : utility(u, Number(b.eRate) || 0, minUnits('e'), applyMin);
  // แยกทีละมิเตอร์เมื่อมีตั้งแต่ 2 ตัวขึ้นไป
  const split = (k, u, f) => { const l = u != null && sepMeters(b) && !b.legacy ? metersOf(b, k) : null; return l && l.length > 1 ? l.map(m => { const x = f(m.u); return { ...m, ...x, amount: round(x.amount) }; }) : null; };
  const wParts = split('w', wu, calcW), eParts = split('e', eu, calcE);
  const sumOf = l => ({ amount: l.reduce((a, x) => a + x.amount, 0), billed: l.reduce((a, x) => a + x.billed, 0), min: l.some(x => x.min), tier: l.some(x => x.tier) });
  const wx = wParts ? sumOf(wParts) : calcW(wu), ex = eParts ? sumOf(eParts) : calcE(eu);
  // บิลที่นำเข้าจากโปรแกรมเดิมใช้ยอดที่โปรแกรมเดิมคำนวณไว้
  const legacyW = b.legacy && b.water != null, legacyE = b.legacy && b.elec != null;
  const water = legacyW ? b.water : wx.amount;
  const elec = legacyE ? b.elec : ex.amount;
  const items = (b.items || b.others || []).map(o => ({ ...o, amount: o.qty != null && o.price != null && !b.legacy ? o.qty * o.price : Number(o.amount) || 0 }));
  const other = items.reduce((a, o) => a + o.amount, 0);
  const total = round((Number(b.rent) || 0) + water + elec + (Number(b.fridge) || 0) + (Number(b.parking) || 0) + (Number(b.phone) || 0) + other);
  const paid = round((b.payments || []).reduce((a, p) => a + (Number(p.amount) || 0) + (Number(p.wht) || 0), 0));   // ภาษีหัก ณ ที่จ่ายถือเป็นยอดที่ชำระแล้ว
  return { wu, eu, wParts, eParts, water: round(water), elec: round(elec), items, other, total, paid, balance: round(total - paid), ready: (wu != null || !!b.noW) && (eu != null || !!b.selfE),
    wMin: !legacyW && wx.min, eMin: !legacyE && ex.min, wBilled: wx.billed, eBilled: ex.billed, wTier: !!wx.tier, wOver: wx.over || 0, eTier: !!ex.tier };
}
const round = n => Math.round(n * 100) / 100;

export const overTxt = (flat, over, rate) => ` เหมาจ่าย ${flat} + เกิน ${over} หน่วย × ${rate}`;
// บรรทัดในบิล (ใช้ทั้งพิมพ์ จอ และ LINE)
export function billLines(b, lang = langOf(b)) {
  const c = calcBill(b), en = lang === 'en', L = [];
  const m = b.period.split('-');
  if (b.rent) L.push({ label: en ? 'Warehouse / Commercial Building Rental' : 'ค่าเช่าคลัง/อาคารพาณิชย์', sub: `${b.rooms?.length > 1 ? roomsText(b.rooms, en ? '&' : 'และ') + ' · ' : ''}${m[1]}/${en ? m[0] : +m[0] + 543}`, amount: b.rent });   // ไทยใช้ปี พ.ศ.
  const minTxt = en ? ' min.' : ' ขั้นต่ำ';
  // หลายมิเตอร์: แสดงเลขทุกตัว เช่น ( 1200 - 1208 ) + ( 3410 - 3425 ) · คิดตามตารางในสัญญา = ไม่แสดงราคาต่อหน่วย
  // บิลรวมหลายคลัง (b.rooms): ใส่เลขคลังหน้าเลขมิเตอร์ เช่น 288 ( 1200 - 1208 ) + 288/1 ( 3410 - 3425 )
  const tag = n => b.rooms?.length > 1 && n ? `${n} ` : '';
  const segs = (k, p, cur) => [[p, cur, b.rooms?.[0]], ...(b.mx || []).filter(m => m.k === k).map(m => [m.prev, m.cur, m.name])].map(([x, y, n]) => `${tag(n)}( ${x} - ${y} )`).join(' + ');
  const overSub = n => en ? ` flat ${b.tier.wAmount} + ${n} × ${b.wRate}` : overTxt(b.tier.wAmount, n, b.wRate);
  const tierTxt = (k, over) => k === 'w' && over ? overSub(over) : en ? ' (contract rate)' : k === 'w' ? ' เหมาจ่ายขั้นต่ำ' : ' ตามตารางขั้นต่ำ';
  // แยก 1 บรรทัดต่อ 1 มิเตอร์
  const partLines = (k, l) => l.forEach((m, i) => { const w = k === 'w', rate = w ? b.wRate : b.eRate;
    const how = m.tier ? tierTxt(k, m.over) : m.min ? minTxt : '';
    L.push({ label: w ? (en ? 'Water' : 'ค่าน้ำประปา') : (en ? 'Electricity' : 'ค่าไฟฟ้า'), sub: `${m.name || (en ? 'Meter ' : 'มิเตอร์ ') + (i + 1)} ( ${m.prev} - ${m.cur} )${how}`, qty: m.min ? m.billed : m.u, price: m.tier ? null : rate, amount: m.amount }); });
  if (c.eParts) partLines('e', c.eParts);
  else if (c.eu != null) L.push({ label: en ? 'Electricity' : 'ค่าไฟฟ้า', sub: `${segs('e', b.ePrev, b.eCur)}${c.eTier ? tierTxt('e') : c.eMin ? minTxt : ''}`, qty: c.eMin ? c.eBilled : c.eu, price: c.eTier ? null : b.eRate, amount: c.elec });
  if (c.wParts) partLines('w', c.wParts);
  else if (c.wu != null) L.push({ label: en ? 'Water' : 'ค่าน้ำประปา', sub: `${segs('w', b.wPrev, b.wCur)}${c.wTier ? tierTxt('w', c.wOver) : c.wMin ? minTxt : ''}`, qty: c.wMin ? c.wBilled : c.wu, price: c.wTier ? null : b.wRate, amount: c.water });
  if (b.fridge) L.push({ label: en ? 'Refrigerator' : 'ค่าเช่าตู้เย็น', amount: b.fridge });
  if (b.parking) L.push({ label: en ? 'Parking' : 'ค่าที่จอดรถ', sub: slotsOf(b.room).map(s => s.id).join(', '), amount: b.parking });
  if (b.phone) L.push({ label: en ? 'Telephone' : 'ค่าโทรศัพท์', amount: b.phone });
  c.items.forEach(o => L.push({ label: o.name || (en ? 'Other' : 'อื่นๆ'), qty: o.qty !== 1 ? o.qty : null, price: o.qty !== 1 ? o.price : null, amount: o.amount }));
  return L;
}

export function dueDate(period) { return `${period}-${String(rates().dueDay || 5).padStart(2, '0')}`; }

// เลขที่ใบแจ้งหนี้แบบเดิม: ปปดด-ลำดับ เช่น 6910-5 (ลำดับต่อเดือน)
export function nextInvoiceNo(period, prefix = '') {
  const [y, m] = period.split('-'), head = prefix + String(+y + 543).slice(2) + m + '-';
  // ใบแจ้งหนี้: เลขอยู่ที่บิล / ใบเสร็จ (prefix R): เลขอยู่ที่รายการชำระแต่ละครั้ง
  const nums = prefix
    ? db.all('bills', { withDeleted: true, full: true }).flatMap(b => (b.payments || []).map(p => p.receiptNo))
    : db.all('bills', { withDeleted: true, full: true }).filter(b => b.period === period).map(b => b.invoiceNo);
  const max = nums.filter(x => String(x || '').startsWith(head)).reduce((a, x) => Math.max(a, Number(String(x).slice(head.length)) || 0), 0);
  return head + (max + 1);
}

// สถานะบิล: draft / due (รอชำระ) / late (เกินกำหนด) / partial (ชำระบางส่วน) / paid
// ช่วงเวลาที่การโอนถือว่า "อยู่ในงวด" ของบิล: ตั้งแต่ออกบิล (เผื่อ 5 วัน) ถึงครบกำหนด · หลังครบกำหนดเกิน 45 วันถือว่าน่าจะเป็นงวดอื่น
export function payWindow(b, excludePayment = null) {
  const addDays = (d, n) => new Date(new Date(d).getTime() + n * 864e5).toISOString().slice(0, 10);
  const issued = String(b.issuedAt || '').slice(0, 10) || `${shiftP(b.period, -1)}-20`;
  const due = b.dueDate || dueDate(b.period);
  const c = calcBill({ ...b, payments: (b.payments || []).filter(p => p !== excludePayment) });
  return { start: addDays(issued, -5), due, late: addDays(due, 45), balance: c.balance };
}

// ห้องที่ไม่มีผู้เช่าเก็บเงิน (สำนักงาน 101) จดมิเตอร์ไว้ดูการใช้น้ำไฟเท่านั้น — ไม่นับเป็นยอดค้างชำระ
// ข้อมูลผู้เช่าที่ยังขาด (บันทึกได้ แต่แสดง ⚠️ เตือนให้ตามเก็บ)
export function missingInfo(t) {
  if (!t || t.active === false) return [];
  const m = [], p = acc.current().personal;   // ผู้ที่ไม่เห็นข้อมูลส่วนบุคคลจะไม่ถูกเตือนเรื่องที่ตัวเองมองไม่เห็น
  if (t.contract?.kind === 'wh') {   // ผู้เช่าคลัง: เอกสารประกอบสัญญาแทนรูปบัตร (นิติบุคคล / ผู้รับมอบอำนาจ)
    const DOC = { signed: 'ไฟล์สัญญาเดิม', cert: 'หนังสือรับรองบริษัท', dirId: 'บัตรกรรมการ', poa: 'หนังสือมอบอำนาจ', proxyId: 'บัตรผู้รับมอบอำนาจ' };
    if (p) for (const k of t.docsNeed || []) if (!(t.docs || []).includes(k)) m.push(DOC[k] || k);
    if (!String(t.phone || '').trim()) m.push('เบอร์โทร');
    if (p && !String(t.address || '').trim()) m.push('ที่อยู่');
    if (p && t.contract.tenantType === 'person' && !t.contract.proxy && !t.idPhoto) m.push('รูปบัตร');
    return m;
  }
  if (p && !t.idPhoto) m.push('รูปบัตร');
  if (!String(t.phone || '').trim()) m.push('เบอร์โทร');
  const co = !!t.company || !!String(t.taxId || '').trim();   // ผู้เช่านิติบุคคล: ใช้เลขผู้เสียภาษีแทนเลขบัตร ไม่มีวันเกิด
  if (p && !co && !String(t.idNo || '').trim()) m.push('เลขบัตร');
  if (p && !t.birthDate && !co) m.push('วันเกิด');
  if (p && !String(t.address || '').trim()) m.push('ที่อยู่');
  return m;
}
export const missingText = t => { const m = missingInfo(t); return !m.length ? '' : m.length === 1 && m[0] === 'รูปบัตร' ? 'ยังไม่มีรูปบัตร' : 'ข้อมูลไม่ครบ: ' + m.join(', '); };

// เงินประกันที่ถูกหักไปชำระบิล (ช่องทาง "หักเงินประกัน") และยอดคงเหลือ — คำนวณจากรายการชำระ จึงถูกต้องเสมอเมื่อแก้/ลบรายการ
export const DEPOSIT_METHOD = 'หักเงินประกัน';
export const depositUsed = (t, excludePayment) => !t ? 0 : db.all('bills').filter(b => b.tenantId === t.id)
  .reduce((a, b) => a + (b.payments || []).filter(p => p.method === DEPOSIT_METHOD && p !== excludePayment).reduce((s, p) => s + (Number(p.amount) || 0), 0), 0);
export const depositLeft = (t, excludePayment) => Math.max(0, Math.round(((Number(t?.deposit) || 0) - depositUsed(t, excludePayment)) * 100) / 100);
export const isInternalRoom =roomId => db.get('rooms', roomId)?.kind === 'office' && !tenantOf(roomId);

export function billState(b) {
  if (!b) return 'none';
  if (b.status !== 'paid' && isInternalRoom(b.room)) return 'internal';
  if (b.status === 'draft') return 'draft';
  const c = calcBill(b);
  if (b.status === 'paid' || (c.paid > 0 && c.balance <= 0)) return 'paid';
  if (c.paid > 0) return 'partial';
  return new Date().toISOString().slice(0, 10) > (b.dueDate || dueDate(b.period)) ? 'late' : 'due';
}
export const BILL_TXT = { internal: ['ส่วนกลาง', 'idle'], paid: ['ชำระแล้ว', 'ok'], due: ['รอชำระ', 'warn'], late: ['ค้างชำระ', 'bad'], partial: ['ชำระบางส่วน', 'warn'], draft: ['ร่าง', 'idle'], none: ['ยังไม่มีบิล', 'idle'] };

// สถานะห้องสำหรับผัง: ใช้บิลล่าสุดของห้อง
export function roomState(r) {
  if (r.kind === 'office' && !tenantOf(r.id)) return 'common';
  if (!tenantOf(r.id) && r.kind === 'room') return 'vac';
  if (isJoinedRoom(r.id)) { const main = db.get('rooms', tenantOf(r.id).room); if (main) return roomState(main); }
  const b = db.all('bills').filter(x => x.room === r.id).sort((a, c) => c.period.localeCompare(a.period))[0];
  const s = billState(b);
  return s === 'late' ? 'late' : (s === 'due' || s === 'partial') ? 'due' : 'ok';
}
export const ROOM_TXT = { ok: ['ไม่มีค้าง', 'ok', 's-ok'], due: ['รอชำระ', 'warn', 's-due'], late: ['ค้างชำระ', 'bad', 's-late'], vac: ['ห้องว่าง', 'idle', 's-vac'], common: ['ส่วนกลาง', 'idle', 's-vac'] };

// ระยะเวลาเข้าพัก เช่น "2 ปี 3 เดือน" (ถ้ายังพักอยู่นับถึงวันนี้)
export function stayText(since, end) {
  if (!since) return '-';
  const a = new Date(since), b = end ? new Date(end) : new Date();
  if (isNaN(a) || isNaN(b) || b < a) return '-';
  let m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
  if (m < 1) return `${Math.max(1, Math.round((b - a) / 864e5))} วัน`;
  const y = Math.floor(m / 12); m %= 12;
  return [y && `${y} ปี`, m && `${m} เดือน`].filter(Boolean).join(' ');
}

// ประวัติการเช่าทั้งหมด (ผู้เช่าปัจจุบัน + ย้ายออกแล้ว) เรียงตามห้อง แล้วตามวันเข้าพักล่าสุดก่อน
export function stays(roomId = '') {
  return db.all('tenants').filter(t => !roomId || t.room === roomId)
    .sort((a, b) => a.room.localeCompare(b.room) || (b.active - a.active) || String(b.since || '').localeCompare(String(a.since || '')));
}

// วันสิ้นสัญญาเช่าคลัง: soon = เหลือน้อยกว่า 3 เดือน (หรือเลยกำหนดแล้ว) · label เช่น "เหลือ 2 เดือน 17 วัน"
export function contractExpiry(t, today = new Date()) {
  const end = t && t.active !== false && t.contract?.kind === 'wh' ? String(t.contract.end || '') : '';
  const e = new Date(end + 'T00:00:00'); if (!end || isNaN(e)) return null;
  const d0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((e - d0) / 864e5), lim = new Date(d0); lim.setMonth(lim.getMonth() + 3);
  let label;
  if (days < 0) label = `เลยกำหนด ${-days} วัน`;
  else {
    let m = (e.getFullYear() - d0.getFullYear()) * 12 + e.getMonth() - d0.getMonth(); if (e.getDate() < d0.getDate()) m--;
    const at = new Date(d0); at.setMonth(at.getMonth() + m); const dd = Math.round((e - at) / 864e5);
    label = 'เหลือ ' + ([m && `${m} เดือน`, dd && `${dd} วัน`].filter(Boolean).join(' ') || 'วันนี้');
  }
  return { end, days, soon: e < lim, label, short: days < 0 ? 'หมดสัญญา' : m3(e, d0) };
}
const m3 = (e, d0) => { let m = (e.getFullYear() - d0.getFullYear()) * 12 + e.getMonth() - d0.getMonth(); if (e.getDate() < d0.getDate()) m--; return m > 0 ? `เหลือ ${m} เดือน` : `เหลือ ${Math.round((e - d0) / 864e5)} วัน`; };
export const expiringTenants = () => db.all('tenants').filter(t => t.active).map(t => ({ t, x: contractExpiry(t) })).filter(o => o.x?.soon).sort((a, b) => a.x.end.localeCompare(b.x.end));

// มิเตอร์ของผู้เช่าสำหรับบิลเดือน period: มิเตอร์เพิ่ม (ตัวที่ 2 ขึ้นไป) · ไฟฟ้าเอง · อัตราตามสัญญาเช่าคลัง
// เลขเดิมของมิเตอร์เพิ่ม = เลขล่าสุดของบิลก่อนหน้า → ถ้าไม่มี ใช้เลขเริ่มต้นในสัญญา
// รับโอนมิเตอร์ไฟคืน (elecBack) แล้วบิลแรกหลังจากนั้นเริ่มนับจากเลข ณ วันรับโอน
export function meterSetup(t, roomId, period) {
  const out = { selfE: false, noW: false, mx: [], tier: null, wPrev: undefined, ePrev: undefined };
  if (!t) return out;
  const C = t.contract || {}, names = t.meters || {}, num = v => (v === '' || v == null || isNaN(v) ? null : Number(v));
  out.selfE = !!t.selfElec; out.noW = !!t.selfWater;
  const prev = db.all('bills').filter(x => x.room === roomId && x.period < period && x.tenantId === t.id).sort((a, b) => b.period.localeCompare(a.period))[0];
  const backW = !out.noW && t.waterBack && (!prev || prev.noW || prev.wCur == null) ? t.waterBack : null;   // รับโอนมิเตอร์น้ำคืน (แบบเดียวกับไฟ)
  const back = !out.selfE && t.elecBack && (!prev || prev.selfE || prev.eCur == null) ? t.elecBack : null;
  if (backW) out.wPrev = num(backW.readings?.[0]);
  else if (!prev && !out.noW && num(C.meterW) != null) out.wPrev = num(C.meterW);
  if (!out.selfE && back) out.ePrev = num(back.readings?.[0]);
  else if (!prev && !out.selfE && num(C.meterE) != null) out.ePrev = num(C.meterE);
  for (const k of ['w', 'e']) {
    if (k === 'e' ? out.selfE : out.noW) continue;
    (names[k] || []).forEach((name, i) => {
      if (!i) return;
      const bk = k === 'e' ? back : backW;
      let p = bk ? num(bk.readings?.[i]) : prev?.mx?.find(m => m.k === k && m.i === i)?.cur ?? null;
      if (p == null) p = num((C[k + 'Starts'] || [])[i]);
      out.mx.push({ k, i, name, prev: p, cur: null });
    });
  }
  if (C.kind === 'wh') {
    const et = String(C.eTable || '').split(/[,\s]+/).filter(Boolean).map(Number);
    out.tier = { wUnits: num(C.wMinUnits), wAmount: num(C.wMinAmount) ?? 0, eTable: et.length === 21 && et.every(n => !isNaN(n)) ? et : [] };
    if (out.tier.wUnits == null) out.tier.wUnits = '';
  }
  return out;
}

// บิลฉบับร่างใช้ข้อมูลตามสัญญาล่าสุดเสมอ (ชื่อ ค่าเช่า อัตรา จำนวนมิเตอร์ คลังร่วม) — คงเลขมิเตอร์และค่าบริการอื่นที่กรอกไว้
// ไม่แตะ: บิลที่ออกแล้ว · บิลที่มีการรับชำระ · บิลเดือนที่ผ่านมาแล้ว · บิลของผู้เช่าที่ย้ายออกไปแล้ว
const openDraft = b => !!b && b.status === 'draft' && !b.legacy && !(b.payments || []).length && b.period >= new Date().toLocaleDateString('sv').slice(0, 7);
// บิลร่างของคลังที่ถูกรวมเข้าสัญญาอื่นแล้ว: ไม่แสดง ไม่ออกบิลแยก (เลขมิเตอร์ที่จดไว้ย้ายไปอยู่ในบิลของคลังหลัก)
export const absorbedDraft = b => openDraft(b) && isJoinedRoom(b.room);
export function syncDraft(b) {
  if (!openDraft(b)) return b;
  const own = b.tenantId ? db.get('tenants', b.tenantId) : null, t = own || tenantOf(b.room);
  if (!t || t.active === false || t.room !== b.room) return b;
  const ms = meterSetup(t, b.room, b.period), rt = roomRates(db.get('rooms', b.room), t), ids = roomsOfTenant(t);
  const { rooms: _r, mx: old = [], selfE: _s, noW: _w, tier: _t, ...o } = b;
  const mx = ms.mx.map(m => {
    const e = old.find(x => x.k === m.k && x.name === m.name) || old.find(x => x.k === m.k && x.i === m.i && !db.get('rooms', x.name) && !ids.includes(m.name));
    // คลังที่เพิ่งรวมเข้ามา: ใช้เลขที่จดไว้แล้วในบิลร่างเดิมของคลังนั้น
    const j = !e?.j && e?.cur == null && ids.includes(m.name) ? db.get('bills', billId(b.period, m.name)) : null;
    if (openDraft(j)) return { ...m, prev: (m.k === 'w' ? j.wPrev : j.ePrev) ?? e?.prev ?? m.prev, cur: (m.k === 'w' ? j.wCur : j.eCur) ?? null, j: 1 };
    return e ? { ...m, prev: e.prev ?? m.prev, cur: e.cur ?? null, ...(e.j ? { j: 1 } : {}) } : m;
  });
  return { ...o, tenantId: t.id, tenantName: t.name || '', rent: Number(t.rent ?? db.get('rooms', b.room)?.rent) || 0, wRate: rt.water, eRate: rt.elec,
    wPrev: (b.noW && !ms.noW ? ms.wPrev : null) ?? b.wPrev ?? ms.wPrev ?? null, ePrev: b.ePrev ?? ms.ePrev ?? null, fridge: Number(t.fridge) || 0, parking: Number(t.parkingFee) || 0,
    ...(ms.selfE ? { selfE: true } : {}), ...(ms.noW ? { noW: true } : {}), ...(mx.length ? { mx } : {}), ...(ms.tier ? { tier: ms.tier } : {}), ...(ids.length > 1 ? { rooms: ids } : {}) };
}

// ปรับข้อมูลเก่าในเครื่องให้ตรงรุ่นปัจจุบัน (เรียกตอนเปิดแอปและหลังนำเข้าไฟล์)
export async function migrateData() {
  // v0.3.0: ที่จอดรถยนต์เปลี่ยนชื่อจาก CA-n เป็น CAR-n
  for (const s of db.all('slots').filter(s => s.zone === 'CA')) {
    const id = s.id.replace(/^CA-/, 'CAR-');
    if (!db.get('slots', id)) await db.put('slots', { ...s, id, zone: 'CAR' });
    await db.remove('slots', s.id);
  }
  // v0.3.2: ยกเลิกช่อง B-16 (ลบเฉพาะถ้ายังไม่มีห้องใช้)
  const b16 = db.get('slots', 'B-16');
  if (b16 && !b16.room) await db.remove('slots', 'B-16');
  // v0.3.4: ช่องรถยนต์ด้านซ้าย (CAR-5 เดิม) เปลี่ยนเป็น CAR-6 และช่องใหม่ใต้ CAR-4 (SPARE เดิม) เป็น CAR-5
  // ข้อมูลรุ่นเก่าคือข้อมูลที่ยังไม่มี CAR-6
  const old5 = db.get('slots', 'CAR-5');
  if (old5 && !db.get('slots', 'CAR-6')) {
    const spare = db.get('slots', 'SPARE');
    await db.put('slots', { ...old5, id: 'CAR-6', zone: 'CAR' });
    await db.put('slots', { room: '', plate: '', vehicle: '', ...(spare || {}), id: 'CAR-5', zone: 'CAR' });
    if (spare) await db.remove('slots', 'SPARE');
  }
  // รายการห้องใน site.js เปลี่ยนหลังเปิดแอปครั้งแรก: เพิ่มห้องที่ยังไม่มี และลบห้องตั้งต้นเดิมที่ไม่มีใน site.js แล้ว
  // (ลบเฉพาะที่ยังเป็นค่าตั้งต้นจาก seed ไม่เคยแก้ ไม่เคยซิงก์ และไม่มีผู้เช่าหรือบิล — ข้อมูลจริงไม่ถูกแตะ)
  const siteUnits = (SITE.floors || []).flatMap(f => (f.units || []).map(id => ({ id: String(id), floor: Number(f.no) || 1 })));
  if (siteUnits.length) {
    const ids = new Set(siteUnits.map(u => u.id));
    const used = new Set([...db.all('tenants', { raw: true }), ...db.all('bills', { raw: true })].map(o => String(o.room || '')));
    // ห้องที่รวมกัน (SITE.merged เช่น { '448/2-AB': ['448/2-A', '448/2-B'] }) หรือเลิกใช้ (SITE.retired): ลบแบบซิงก์ให้ทุกเครื่อง ถ้าไม่มีผู้เช่าหรือบิล
    const merged = Object.entries(SITE.merged || {}), retired = new Set([...(SITE.retired || []), ...merged.flatMap(([, olds]) => olds)]);
    const roomArea = {};
    for (const r of db.all('rooms', { withDeleted: true, raw: true })) {
      if (ids.has(r.id) || used.has(r.id)) continue;
      if (retired.has(r.id)) { if (!r.deleted) { roomArea[r.id] = Number(r.area) || 0; await db.remove('rooms', r.id); } }
      else if (r.updatedBy === 'seed') await db.hardRemove('rooms', r.id);
    }
    // ผังที่บันทึกไว้ (อาจปรับในแอปจนไม่รับไฟล์ layout.json ใหม่): กรอบของห้องเดิมรวมเป็นกรอบเดียวของห้องใหม่
    const lay = db.get('settings', 'layout');
    if (lay?.floors && merged.length) {
      let changed = false; const floors = JSON.parse(JSON.stringify(lay.floors));
      for (const [nid, olds] of merged) for (const fl of Object.values(floors)) {
        const bx = fl.boxes || {}, have = olds.filter(o => bx[o] && !used.has(o));
        if (!have.length) continue;
        if (!bx[nid]) {
          const x1 = Math.min(...have.map(o => bx[o][0])), y1 = Math.min(...have.map(o => bx[o][1]));
          const x2 = Math.max(...have.map(o => bx[o][0] + bx[o][2])), y2 = Math.max(...have.map(o => bx[o][1] + bx[o][3]));
          bx[nid] = [x1, y1, +(x2 - x1).toFixed(2), +(y2 - y1).toFixed(2)];
        }
        for (const o of have) delete bx[o];
        changed = true;
      }
      if (changed) await db.put('settings', { ...lay, floors });
    }
    // พื้นที่ของห้องใหม่ = รวมพื้นที่ห้องเดิม (ถ้ายังไม่ได้กรอก)
    const add = siteUnits.filter(u => !db.all('rooms', { withDeleted: true, raw: true }).some(r => r.id === u.id))
      .map(u => ({ ...u, kind: 'room', label: '', type: SITE.unitType || '', rent: 0, ...(SITE.areas?.[u.id] ? { area: Number(SITE.areas[u.id]) } : {}), updatedAt: '2000-01-01T00:00:00.000Z', updatedBy: 'seed' }));
    if (add.length) await db.putMany('rooms', add);
    for (const [nid, olds] of merged) {
      const nr = db.get('rooms', nid), sum = olds.reduce((a, o) => a + (roomArea[o] || 0), 0);
      if (nr && !Number(nr.area) && sum) await db.put('rooms', { ...nr, area: sum });
    }
  }
}

// งวดบิลที่ควรทำตอนนี้: หลังวันที่ 20 = เดือนหน้า
export function workingPeriod(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth() + (d.getDate() >= 20 ? 1 : 0), 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`;
}
