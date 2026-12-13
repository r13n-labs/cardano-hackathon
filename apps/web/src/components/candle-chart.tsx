import type { CandleRow } from '@ch/data/candles';
import { CandlestickSeries, ColorType, createChart, type UTCTimestamp } from 'lightweight-charts';
import { useEffect, useRef } from 'react';

// lightweight-charts draws on a canvas and needs concrete colors; these are the theme's ink, up and down.
const COLORS = {
  text: '#66625a',
  grid: 'rgba(27, 26, 23, 0.06)',
  ink: '#1b1a17',
  up: '#136c34',
  down: '#b42318',
  crosshair: 'rgba(27, 26, 23, 0.35)',
};
const FONT = "'Chivo Mono Variable', ui-monospace, monospace";

export function CandleChart({ rows, height = 360 }: { rows: readonly CandleRow[]; height?: number }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const chart = createChart(element, {
      height,
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: COLORS.text,
        fontSize: 11,
        fontFamily: FONT,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: COLORS.grid } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: {
        horzLine: { color: COLORS.crosshair, labelBackgroundColor: COLORS.ink },
        vertLine: { color: COLORS.crosshair, labelBackgroundColor: COLORS.ink },
      },
      localization: { priceFormatter: (value: number) => `$${value.toFixed(4)}` },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: 'transparent',
      borderUpColor: COLORS.up,
      wickUpColor: COLORS.up,
      downColor: COLORS.down,
      borderDownColor: COLORS.down,
      wickDownColor: COLORS.down,
      priceFormat: { type: 'price', precision: 4, minMove: 0.0001 },
    });
    series.setData(rows.map((row) => ({ ...row, time: row.time as UTCTimestamp })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [rows, height]);

  return <div ref={container} style={{ height }} className="w-full" />;
}
