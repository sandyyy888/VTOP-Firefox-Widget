// VIT Vellore FFCS slot timings (theory slots are 50 minutes, lab slots are
// paired 100-minute blocks). Mirrors the table maintained in ACM-VIT's cli-top.
const T = (day, start, end) => ({ day, start, end });

export const SLOT_TIMES = {
  A1: [T(1, '08:00', '08:50'), T(3, '09:00', '09:50')],
  B1: [T(2, '08:00', '08:50'), T(4, '09:00', '09:50')],
  C1: [T(3, '08:00', '08:50'), T(5, '09:00', '09:50')],
  D1: [T(1, '10:00', '10:50'), T(4, '08:00', '08:50')],
  E1: [T(2, '10:00', '10:50'), T(5, '08:00', '08:50')],
  F1: [T(1, '09:00', '09:50'), T(3, '10:00', '10:50')],
  G1: [T(2, '09:00', '09:50'), T(4, '10:00', '10:50')],
  TA1: [T(5, '10:00', '10:50')],
  TB1: [T(1, '11:00', '11:50')],
  TC1: [T(2, '11:00', '11:50')],
  TD1: [T(5, '12:00', '12:50')],
  TE1: [T(4, '11:00', '11:50')],
  TF1: [T(5, '11:00', '11:50')],
  TG1: [T(1, '12:00', '12:50')],
  TAA1: [T(2, '12:00', '12:50')],
  TCC1: [T(4, '12:00', '12:50')],
  A2: [T(1, '14:00', '14:50'), T(3, '15:00', '15:50')],
  B2: [T(2, '14:00', '14:50'), T(4, '15:00', '15:50')],
  C2: [T(3, '14:00', '14:50'), T(5, '15:00', '15:50')],
  D2: [T(1, '16:00', '16:50'), T(4, '14:00', '14:50')],
  E2: [T(2, '16:00', '16:50'), T(5, '14:00', '14:50')],
  F2: [T(1, '15:00', '15:50'), T(3, '16:00', '16:50')],
  G2: [T(2, '15:00', '15:50'), T(4, '16:00', '16:50')],
  TA2: [T(5, '16:00', '16:50')],
  TB2: [T(1, '17:00', '17:50')],
  TC2: [T(2, '17:00', '17:50')],
  TD2: [T(3, '17:00', '17:50')],
  TE2: [T(4, '17:00', '17:50')],
  TF2: [T(5, '17:00', '17:50')],
  TG2: [T(1, '18:00', '18:50')],
  TAA2: [T(2, '18:00', '18:50')],
  TBB2: [T(3, '18:00', '18:50')],
  TCC2: [T(4, '18:00', '18:50')],
  TDD2: [T(5, '18:00', '18:50')],
  V1: [T(3, '11:00', '11:50')],
  V2: [T(3, '12:00', '12:50')],
  V3: [T(1, '19:00', '19:50')],
  V4: [T(2, '19:00', '19:50')],
  V5: [T(3, '19:00', '19:50')],
  V6: [T(4, '19:00', '19:50')],
  V7: [T(5, '19:00', '19:50')],
  V8: [T(6, '08:00', '08:50')],
  X11: [T(6, '09:00', '09:50'), T(0, '11:00', '11:50')],
  X12: [T(6, '10:00', '10:50'), T(0, '12:00', '12:50')],
  Y11: [T(6, '11:00', '11:50'), T(0, '09:00', '09:50')],
  Y12: [T(6, '12:00', '12:50'), T(0, '10:00', '10:50')],
  X21: [T(6, '14:00', '14:50'), T(0, '16:00', '16:50')],
  Z21: [T(6, '15:00', '15:50'), T(0, '15:00', '15:50')],
  Y21: [T(6, '16:00', '16:50'), T(0, '14:00', '14:50')],
  W21: [T(6, '17:00', '17:50'), T(0, '17:00', '17:50')],
  W22: [T(6, '18:00', '18:50'), T(0, '18:00', '18:50')],
  V9: [T(6, '19:00', '19:50')],
  V10: [T(0, '08:00', '08:50')],
  V11: [T(0, '19:00', '19:50')],
};

// Lab pairs: L1+L2 ... L59+L60 on weekdays, L71+L72 ... L93+L94 on weekends.
const LAB_STARTS = [['08:00', '09:40'], ['09:50', '11:30'], ['11:40', '13:20'], ['14:00', '15:40'], ['15:50', '17:30'], ['17:40', '19:20']];
for (let n = 1; n <= 59; n += 2) {
  const idx = (n - 1) / 2;               // 0..29
  const half = idx < 15 ? 0 : 1;         // morning (L1-L30) or afternoon (L31-L60)
  const day = 1 + (Math.floor(idx / 3) % 5);
  const [start, end] = LAB_STARTS[half * 3 + (idx % 3)];
  SLOT_TIMES[`L${n}+L${n + 1}`] = [T(day, start, end)];
}
for (let n = 71; n <= 93; n += 2) {
  const idx = (n - 71) / 2;              // 0..11
  const day = idx < 6 ? 6 : 0;           // Saturday then Sunday
  const [start, end] = LAB_STARTS[idx % 6];
  SLOT_TIMES[`L${n}+L${n + 1}`] = [T(day, start, end)];
}

/** Split "A1+TA1" / "L31+L32+L45+L46" into schedulable slot keys. */
export function expandSlots(slotText) {
  const parts = String(slotText || '').toUpperCase().split('+').map((s) => s.trim()).filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const p of parts) {
    let key = p;
    const m = /^L(\d+)$/.exec(p);
    if (m) {
      const n = Number(m[1]);
      const first = n % 2 === 1 ? n : n - 1;
      key = `L${first}+L${first + 1}`;
    }
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

export function slotSessions(slotText) {
  const sessions = [];
  for (const key of expandSlots(slotText)) {
    for (const t of SLOT_TIMES[key] || []) sessions.push({ slot: key, ...t });
  }
  return sessions;
}
