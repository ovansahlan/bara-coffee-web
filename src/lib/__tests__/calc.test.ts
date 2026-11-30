import { describe, expect, it } from 'vitest';
import {
  calcShiftMetrics,
  computeAttendanceTiming,
  computeCumulativeShift2Breakdown,
  findDuplicateExpenseInList,
  getCumulativeUnderflows,
} from '../calc';
import type { ShiftRecord } from '../types';

function makeShift(overrides: Partial<ShiftRecord> = {}): ShiftRecord {
  return {
    id: 'outlet-1__2026-11-30__1',
    outletId: 'outlet-1',
    date: '2026-11-30',
    shift: 1,
    cashier: 'Budi',
    inputMode: 'standalone',
    posCumulative: { tunai: null, qris: null, online: null, edc: null, total: null },
    autoTotal: true,
    manualTotalOmset: 0,
    breakdown: { tunai: 500_000, qris: 300_000, online: 100_000, edc: 50_000 },
    openingCash: 200_000,
    openingCashSource: 'carryover',
    cashDrop: 100_000,
    drawerKasbon: 50_000,
    actualCash: 500_000,
    denomCounts: {},
    balanceChecked: true,
    balanceNote: '',
    checkedAt: '2026-11-30T15:00:00.000Z',
    expenses: [
      {
        id: 'exp-1',
        shiftId: 'outlet-1__2026-11-30__1',
        outletId: 'outlet-1',
        date: '2026-11-30',
        shift: 1,
        desc: 'Es batu & susu',
        category: 'Minuman',
        amount: 50_000,
        time: '10:00',
      },
    ],
    cashDrops: [],
    correctionLogs: [],
    ...overrides,
  };
}

describe('calcShiftMetrics', () => {
  it('computes balanced shift metrics accurately', () => {
    // opening 200k + tunai 500k = 700k
    // minus expense 50k, cashDrop 100k, drawerKasbon 50k => expectedCash = 500k
    const m = calcShiftMetrics(makeShift());
    expect(m.totalOmset).toBe(950_000);
    expect(m.totalExpense).toBe(50_000);
    expect(m.expectedCash).toBe(500_000);
    expect(m.diff).toBe(0);
    expect(m.status).toBe('balanced');
    expect(m.closingCash).toBe(500_000);
  });

  it('detects surplus and deficit properly', () => {
    const surplus = calcShiftMetrics(makeShift({ actualCash: 515_000 }));
    expect(surplus.diff).toBe(15_000);
    expect(surplus.status).toBe('surplus');

    const deficit = calcShiftMetrics(makeShift({ actualCash: 480_000 }));
    expect(deficit.diff).toBe(-20_000);
    expect(deficit.status).toBe('deficit');
  });

  it('stays draft when balanceChecked is false', () => {
    const draft = calcShiftMetrics(makeShift({ balanceChecked: false, actualCash: null }));
    expect(draft.status).toBe('draft');
    expect(draft.diff).toBeNull();
    expect(draft.closingCash).toBe(500_000);
  });
});

describe('cumulative shift 2 helpers', () => {
  const s1Breakdown = { tunai: 300_000, qris: 200_000, online: 100_000, edc: 50_000 };

  it('subtracts shift 1 breakdown from cumulative POS totals', () => {
    const res = computeCumulativeShift2Breakdown(
      { tunai: 750_000, qris: 500_000, online: 250_000, edc: 50_000, total: 1_550_000 },
      s1Breakdown,
      650_000,
      false
    );
    expect(res.breakdown).toEqual({ tunai: 450_000, qris: 300_000, online: 150_000, edc: 0 });
    expect(res.manualTotalOmset).toBe(900_000);
  });

  it('flags underflows when cumulative POS is lower than shift 1', () => {
    const issues = getCumulativeUnderflows(
      { tunai: 250_000, qris: 200_000, online: 100_000, edc: 50_000, total: 600_000 },
      s1Breakdown,
      650_000,
      false
    );
    expect(issues.map((i) => i.key)).toEqual(['tunai', 'total']);
  });
});

describe('computeAttendanceTiming', () => {
  const schedule = {
    shift1Start: '08:00',
    shift1End: '15:00',
    shift2Start: '15:00',
    shift2End: '22:00',
    lateGraceMinutes: 10,
  };

  it('applies late grace and 15-minute checkout overtime grace', () => {
    // 08:09 WIB = 01:09 UTC (within 10m grace -> 0 late)
    // 15:14 WIB = 08:14 UTC (within 15m checkout grace -> 0 overtime)
    const res = computeAttendanceTiming({
      shift: 1,
      checkInAt: '2026-11-30T01:09:00.000Z',
      checkOutAt: '2026-11-30T08:14:00.000Z',
      schedule,
    });
    expect(res.lateMinutes).toBe(0);
    expect(res.overtimeMinutes).toBe(0);
    expect(res.workMinutes).toBe(425);
  });

  it('counts overtime when checkout exceeds 15-minute grace', () => {
    // 08:20 WIB = 01:20 UTC -> 20 min late
    // 15:30 WIB = 08:30 UTC -> 30 min overtime
    const res = computeAttendanceTiming({
      shift: 1,
      checkInAt: '2026-11-30T01:20:00.000Z',
      checkOutAt: '2026-11-30T08:30:00.000Z',
      schedule,
    });
    expect(res.lateMinutes).toBe(20);
    expect(res.overtimeMinutes).toBe(30);
  });

  it('computes Full Shift (shift 3) overtime beyond standard shift duration + 15m grace', () => {
    // Standard shift1 = 7h (420m). Work 08:00-16:00 WIB = 480m -> 60m > 15m -> 60m overtime
    const res = computeAttendanceTiming({
      shift: 3,
      checkInAt: '2026-11-30T01:00:00.000Z',
      checkOutAt: '2026-11-30T09:00:00.000Z',
      schedule,
    });
    expect(res.workMinutes).toBe(480);
    expect(res.overtimeMinutes).toBe(60);
  });
});

describe('findDuplicateExpenseInList', () => {
  it('matches identical expense regardless of case and spacing', () => {
    const dup = findDuplicateExpenseInList(
      [
        {
          id: '1',
          shiftId: 's1',
          outletId: 'o1',
          date: '2026-11-30',
          shift: 1,
          desc: 'Susu UHT 2 Dus',
          category: 'Minuman',
          amount: 120_000,
          time: '09:00',
        },
      ],
      '  susu   uht 2 dus ',
      'Minuman',
      120_000
    );
    expect(dup).not.toBeNull();
  });
});
