import type { ChainTvlPoint } from '@ch/data/defillama';
import { AreaSeries, ColorType, createChart } from 'lightweight-charts';
import { useEffect, useRef } from 'react';

// lightweight-charts draws on a canvas and needs concrete colors; these match the theme's dark palette.
const COLORS = {
  text: '#8f9bb8',
  grid: 'rgba(255, 255, 255, 0.05)',
  line: '#6b8cff',
  areaTop: 'rgba(80, 120, 255, 0.34)',
  areaBottom: 'rgba(80, 120, 255, 0.02)',
};

export function TvlChart({ points, height = 240 }: { points: readonly ChainTvlPoint[]; height?: number }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const chart = createChart(element, {
      height,
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: COLORS.text, fontSize: 11 },
      grid: { vertLines: { visible: false }, horzLines: { color: COLORS.grid } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      crosshair: { horzLine: { visible: false } },
      localization: { priceFormatter: (value: number) => `$${(value / 1e6).toFixed(1)}M` },
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: COLORS.line,
      topColor: COLORS.areaTop,
      bottomColor: COLORS.areaBottom,
      lineWidth: 2,
      priceLineVisible: false,
    });
    series.setData(points.map((point) => ({ time: point.date.slice(0, 10), value: point.tvlUsd })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points, height]);

  return <div ref={container} style={{ height }} className="w-full" />;
}
