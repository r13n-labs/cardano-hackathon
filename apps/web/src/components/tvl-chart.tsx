import type { ChainTvlPoint } from '@ch/data/defillama';
import { AreaSeries, ColorType, createChart } from 'lightweight-charts';
import { useEffect, useRef, useState } from 'react';

import { formatUsd } from '../lib/format.ts';

// lightweight-charts draws on a canvas and needs concrete colors; these are the theme's ink and khaki.
const COLORS = {
  text: '#66625a',
  grid: 'rgba(27, 26, 23, 0.06)',
  line: '#1b1a17',
  areaTop: 'rgba(201, 190, 163, 0.75)',
  areaBottom: 'rgba(201, 190, 163, 0.04)',
  crosshair: 'rgba(27, 26, 23, 0.35)',
};
const FONT = "'Chivo Mono Variable', ui-monospace, monospace";

export function TvlChart({ points, height = 240 }: { points: readonly ChainTvlPoint[]; height?: number }) {
  const container = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<number>();
  const point = points[hovered ?? -1] ?? points.at(-1);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const chart = createChart(element, {
      height,
      autoSize: true,
      handleScale: false,
      handleScroll: false,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: COLORS.text,
        fontSize: 11,
        fontFamily: FONT,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: COLORS.grid } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, minBarSpacing: 0.1, lockVisibleTimeRangeOnResize: true },
      crosshair: {
        horzLine: { visible: false },
        vertLine: { color: COLORS.crosshair, labelBackgroundColor: COLORS.line },
      },
      localization: { priceFormatter: (value: number) => `$${(value / 1e6).toFixed(1)}M` },
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: COLORS.line,
      topColor: COLORS.areaTop,
      bottomColor: COLORS.areaBottom,
      lineWidth: 2,
      crosshairMarkerBackgroundColor: '#ff6a13',
      crosshairMarkerBorderColor: '#1b1a17',
      priceLineVisible: false,
    });
    series.setData(points.map((point) => ({ time: point.date.slice(0, 10), value: point.tvlUsd })));
    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove(({ logical }) => setHovered(logical));
    return () => chart.remove();
  }, [points, height]);

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground tabular-nums">
        {point ? `${point.date.slice(0, 10)} · ${formatUsd(point.tvlUsd, false)}` : 'No TVL history available'}
      </p>
      <div ref={container} style={{ height }} className="w-full" />
    </div>
  );
}
