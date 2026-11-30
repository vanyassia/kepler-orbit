#!/usr/bin/env node
/** Снимок статусов аппаратов Земли из открытого каталога CelesTrak SATCAT. */
import { readFile, writeFile } from 'node:fs/promises';

const source = 'https://celestrak.org/pub/satcat.csv';
const target = new URL('../public/data/satellite-statuses.json', import.meta.url);

async function downloadCatalog() {
  const response = await fetch(source, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`CelesTrak SATCAT ответил ${response.status}`);
  return response.text();
}

const csvFile = process.argv[2];
const csv = csvFile ? await readFile(csvFile, 'utf8') : await downloadCatalog();
if (!csv.trimStart().startsWith('OBJECT_NAME,OBJECT_ID,NORAD_CAT_ID,OBJECT_TYPE,OPS_STATUS_CODE,')) {
  throw new Error('Неожиданный формат каталога CelesTrak SATCAT');
}

// Считываем первые пять полей CSV. Название может содержать запятые и сдвоенные кавычки.
const payload = /^(?:"(?:[^"]|"")*"|[^",\r\n]*),[^,\r\n]*,(\d+),PAY,([^,\r\n]*),/gm;
const statuses = Object.fromEntries(
  Array.from(csv.matchAll(payload), ([, id, code]) => [Number(id), code.trim().toUpperCase() || '?']),
);

// Ошибочный или обрезанный ответ не должен заменить рабочий снимок.
const count = Object.keys(statuses).length;
if (count < 20_000) throw new Error(`CelesTrak SATCAT: неполный каталог (${count} аппаратов)`);
await writeFile(target, JSON.stringify(statuses, null, 2) + '\n');
console.log(`Сохранены статусы ${count} аппаратов → public/data/satellite-statuses.json`);
