import { useEffect, useRef } from 'react'
import { init, use } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, AriaComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import type { MetricPoint, Sample } from '@pulse/types'
import { useI18n } from '../lib/i18n'
use([LineChart, GridComponent, TooltipComponent, AriaComponent, SVGRenderer])

export default function Plot({
  points,
  samples,
  latency = false,
  daily = false,
}: {
  points: MetricPoint[]
  samples?: Sample[]
  latency?: boolean
  daily?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { theme, lang } = useI18n()
  useEffect(() => {
    const el = ref.current!
    const chart = init(el, undefined, { renderer: 'svg' })
    const styles = getComputedStyle(el)
    const color = (key: string) => styles.getPropertyValue('--' + key).trim()
    const line = latency ? color('chart') : theme === 'dark' ? '#4ac9a0' : '#16a179'
    const label = latency
      ? lang === 'zh'
        ? '响应时间'
        : 'Response time'
      : lang === 'zh'
        ? '可用率'
        : 'Uptime'
    const format = new Intl.DateTimeFormat(
      lang === 'zh' ? 'zh-CN' : 'en-GB',
      daily
        ? { month: 'short', day: 'numeric', timeZone: 'UTC' }
        : {
            hour: '2-digit',
            minute: '2-digit',
            ...(samples ? { second: '2-digit' as const } : {}),
            hourCycle: 'h23',
          },
    )
    const data = points.map((p) => (latency ? p.latencyMs : p.uptime))
    const timed = samples?.map((s) => [s.at, s.latencyMs])
    const axisLabel = { color: color('muted-foreground'), fontSize: 11, hideOverlap: true }
    chart.setOption({
      animation: false,
      aria: { enabled: true },
      textStyle: { fontFamily: styles.fontFamily },
      grid: { left: 0, right: 12, bottom: 0, top: 18, containLabel: true },
      tooltip: {
        trigger: 'axis',
        confine: true,
        renderMode: 'richText',
        backgroundColor: color('background'),
        borderColor: color('border'),
        textStyle: { color: color('foreground'), fontSize: 12 },
        valueFormatter: (value: number | number[] | null) => {
          const v = Array.isArray(value) ? value[1] : value
          return v == null ? '—' : latency ? (v === 0 ? '<1' : v.toFixed(0)) + ' ms' : v.toFixed(2) + '%'
        },
      },
      xAxis: timed
        ? {
            type: 'time',
            min: 'dataMin',
            max: 'dataMax',
            splitNumber: el.clientWidth < 540 ? 3 : 7,
            axisTick: { show: false },
            axisLine: { show: false },
            axisLabel: { ...axisLabel, formatter: (time: number) => format.format(time) },
          }
        : {
            type: 'category',
            boundaryGap: false,
            data: points.map((p) => format.format(p.at)),
            axisTick: { show: false },
            axisLine: { show: false },
            axisLabel,
          },
      yAxis: {
        type: 'value',
        min: latency ? 0 : (value: { min: number }) => Math.max(0, Math.floor(value.min / 5) * 5 - 5),
        max: latency ? undefined : 100,
        splitNumber: 4,
        axisLabel: {
          color: color('muted-foreground'),
          fontSize: 11,
          formatter: latency ? '{value} ms' : '{value}%',
        },
        splitLine: { lineStyle: { color: color('border'), type: 'dashed' } },
      },
      series: [
        {
          name: label,
          type: 'line',
          connectNulls: false,
          showSymbol: timed
            ? timed.length <= 40
            : data.length < 42 || data.filter((v) => v !== null).length < 8,
          symbol: 'circle',
          symbolSize: 6,
          lineStyle: { color: line, width: 2 },
          itemStyle: { color: line },
          areaStyle: { color: line, opacity: 0.065 },
          data: timed ?? data,
        },
      ],
    })
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(el)
    return () => {
      observer.disconnect()
      chart.dispose()
    }
  }, [points, samples, latency, daily, lang, theme])
  return <div ref={ref} className="h-[190px] min-w-0 w-full sm:h-[204px]" />
}
