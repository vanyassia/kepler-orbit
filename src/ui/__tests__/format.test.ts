import { describe, expect, it } from 'vitest';
import { fmtDateTime, fmtDuration, fmtOffset, fmtTime, shownRangeNote } from '../format';
import { apsisLabelLayout } from '../orbitChartLayout';

describe('Часовые пояса', () => {
  const moment = Date.parse('2026-11-30T22:15:08Z');

  it('учитывает переход на следующие сутки в МСК', () => {
    expect(fmtDateTime(moment, 'UTC')).toBe('30.11.2026 22:15:08');
    expect(fmtDateTime(moment, 'MSK')).toBe('01.12.2026 01:15:08');
  });

  it('берёт местное время с устройства', () => {
    const date = new Date(moment);
    const localClock = [date.getHours(), date.getMinutes(), date.getSeconds()].map((value) => String(value).padStart(2, '0')).join(':');
    expect(fmtTime(moment, 'local')).toBe(localClock);
    expect(fmtDateTime(moment, 'local', false)).toBe(`${date.toLocaleDateString('ru-RU')} ${localClock.slice(0, 5)}`);
  });
});

describe('Длительность', () => {
  it('обычные значения', () => {
    expect(fmtDuration(45)).toBe('45 с');
    expect(fmtDuration(92 * 60 + 5)).toBe('1 ч 32 мин');
    expect(fmtDuration(2 * 86400 + 4 * 3600)).toBe('2 сут 4 ч');
  });
  it('округление не даёт «60 мин» и «24 ч»', () => {
    expect(fmtDuration(5 * 3600 + 59 * 60 + 40)).toBe('6 ч 0 мин');
    expect(fmtDuration(59 * 60 + 59.7)).toBe('1 ч 0 мин');
    expect(fmtDuration(59.6)).toBe('1 мин 0 с');
    expect(fmtDuration(86400 * 3 - 600)).toBe('3 сут 0 ч');
  });
});

describe('fmtOffset: сдвиг от текущего времени', () => {
  it('минуты, часы, сутки, годы', () => {
    expect(fmtOffset(0.5)).toBe('30\u00a0мин');
    expect(fmtOffset(-5.5)).toBe('5,5\u00a0ч');
    expect(fmtOffset(24 * 12)).toBe('12\u00a0сут');
    // Восток-1 из ноября 2026 года
    const hours = (Date.parse('2026-11-10T12:00:00Z') - Date.parse('1961-04-12T06:07:00Z')) / 3_600_000;
    expect(fmtOffset(-hours)).toBe('65\u00a0лет');
    expect(fmtOffset(24 * 365.25 * 2.5)).toBe('2\u00a0года');
    expect(fmtOffset(24 * 365.25 * 21.2)).toBe('21\u00a0год');
  });
});

describe('shownRangeNote: подпись интервала «Как на экране»', () => {
  it('описывает архив, повторяющуюся трассу, долгую и обычную орбиты', () => {
    expect(shownRangeNote(1, 2, { back: 1, forward: 2 }, undefined, 'виток, 5–12 сентября 2017')).toBe('Архивный виток, 5–12 сентября 2017. ');
    expect(shownRangeNote(1, 2, { back: 1, forward: 4 }, 5)).toBe('Повторяющаяся трасса (цикл 5\u00a0витков): 1\u00a0виток назад и 4\u00a0витка вперёд от текущего момента. ');
    expect(shownRangeNote(1, 2, { back: 0.04, forward: 0.08 })).toBe('Показанный участок трассы (как на карте и глобусе). ');
    expect(shownRangeNote(1, 2, { back: 1, forward: 2 })).toBe('1\u00a0виток назад и 2\u00a0витка вперёд от текущего момента. ');
  });
});

describe('apsisLabelLayout: подпись апсиды на графиках за виток', () => {
  it('оставляет подпись в одной строке в середине (Кассини) и переносит у края (MESSENGER)', () => {
    const cassini = apsisLabelLayout(125, 250, 70);
    expect(cassini).toEqual({ left: 195, stacked: false });

    const messenger = apsisLabelLayout(203, 250, 70);
    expect(messenger.stacked).toBe(true);
    expect(messenger.left).toBe(273);

    // У самого края подпись не выходит за пределы графика
    const rightEdge = apsisLabelLayout(248, 250, 70);
    expect(rightEdge.stacked).toBe(true);
    expect(rightEdge.left).toBe(70 + 250 - 34);
  });
});
