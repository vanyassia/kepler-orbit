/** Положение подписи апсиды (апоцентр или перицентр) под графиком за виток. */
export interface ApsisLabelLayout {
  /** Горизонтальная координата центра подписи от левого края графика, px. */
  left: number;
  /** Вынести подпись на вторую строку, чтобы не наезжала на крайние даты или подписи оси. */
  stacked: boolean;
}

/**
 * Размещение подписи апсиды под осью: если она попадает на левую или правую подпись
 * (например, «перицентр» у MESSENGER рядом с датой конца витка), опускаем её ниже
 * и не даём выйти за пределы области графика.
 */
export function apsisLabelLayout(
  apsisPx: number,
  plotWidth: number,
  gutter: number,
  labelHalfWidth = 34,
  edgeWidth = 68,
): ApsisLabelLayout {
  const clamped = Math.min(Math.max(apsisPx, labelHalfWidth), Math.max(labelHalfWidth, plotWidth - labelHalfWidth));
  const margin = edgeWidth + labelHalfWidth + 6;
  const stacked = apsisPx < margin || apsisPx > plotWidth - margin;
  return { left: gutter + clamped, stacked };
}
