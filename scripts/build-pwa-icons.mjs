import fs from 'node:fs'
import path from 'node:path'
import { Resvg } from '@resvg/resvg-js'

// 深色主题精调多边形（已微加粗果柄、提亮右下外缘暗面）
const FACETS = [
  // 果柄
  { pts: '76.5,17.5 69.3,23.8 74.2,28.2', fill: '#38BDF8' },
  { pts: '69.3,23.8 64.2,34.2 69.0,34.0 74.2,28.2', fill: '#249AF5' },
  { pts: '76.5,17.5 82.0,24.2 74.2,28.2', fill: '#2563EB' },
  { pts: '74.2,28.2 73.8,36.8 69.0,34.0', fill: '#2563EB' },

  // 果帽
  { pts: '31,47 43,36 38,49', fill: '#7CE4FF' },
  { pts: '28,57 31,47 38,49', fill: '#26B9FA' },
  { pts: '33,63 28,57 38,49', fill: '#3882F6' },
  { pts: '33,63 38,49 45,62', fill: '#3B82F6' },
  { pts: '43,36 69,34 67,45', fill: '#3598F7' },
  { pts: '43,36 67,45 54,52', fill: '#D6F8FF' },
  { pts: '43,36 54,52 38,49', fill: '#72EBFF' },
  { pts: '38,49 54,52 45,62', fill: '#38BDF8' },
  { pts: '45,62 54,52 62,65', fill: '#56E0C8' },
  { pts: '54,52 67,45 76,58', fill: '#22C3F8' },
  { pts: '54,52 76,58 62,65', fill: '#2EC4D6' },
  { pts: '62,65 76,58 79,71', fill: '#199AD8' },
  { pts: '69,34 84,42 67,45', fill: '#3B82F6' },
  { pts: '67,45 84,42 76,58', fill: '#2F7CF6' },
  { pts: '84,42 94,50 89,61', fill: '#1D5CE0' },
  { pts: '84,42 89,61 76,58', fill: '#2563EB' },
  { pts: '94,50 99,65 89,61', fill: '#1D4ED8' },
  { pts: '89,61 99,65 96,74', fill: '#2155D8' },
  { pts: '76,58 89,61 79,71', fill: '#2348C2' },
  { pts: '79,71 89,61 96,74', fill: '#3142CC' },

  // 帽檐硬边阴影
  { pts: '33,63 45,62 35,64', fill: '#15806E' },
  { pts: '79,71 96,74 90,76', fill: '#2F394D' },

  // 果身
  { pts: '35,64 45,62 32,85', fill: '#30CE85' },
  { pts: '45,62 44,91 32,85', fill: '#7CF092' },
  { pts: '45,62 59,82 44,91', fill: '#E8FD8E' },
  { pts: '45,62 62,65 59,82', fill: '#FDE047' },
  { pts: '62,65 79,71 59,82', fill: '#9EE647' },
  { pts: '44,91 59,82 69,96', fill: '#10B981' },
  { pts: '59,82 79,71 69,96', fill: '#0CA371' },
  { pts: '79,71 90,76 82,96', fill: '#148273' },
  { pts: '79,71 82,96 69,96', fill: '#0E8F6D' },
  { pts: '32,85 44,91 38,95', fill: '#10B981' },
  { pts: '38,95 44,91 52,110', fill: '#0DA574' },
  { pts: '44,91 69,96 52,110', fill: '#0E986B' },
  { pts: '52,110 69,96 72,104', fill: '#1C6470' },
  { pts: '69,96 82,96 72,104', fill: '#16807B' },
]

const CX = 63.5
const CY = 63.75
const MARK_H = 92.5

function squirclePath(pad) {
  const a = pad
  const b = 1024 - pad
  const s = b - a
  const c = Math.round(s * 0.301)
  const h = Math.round(s * 0.073)
  return `M ${a + c},${a} H ${b - c} C ${b - h},${a} ${b},${a + h} ${b},${a + c} V ${b - c} C ${b},${b - h} ${b - h},${b} ${b - c},${b} H ${a + c} C ${a + h},${b} ${a},${b - h} ${a},${b - c} V ${a + c} C ${a},${a + h} ${a + h},${a} ${a + c},${a} Z`
}

function buildSvg({ mode, logoRatio, pad = 0, nudgeX = 0, nudgeY = -5 }) {
  const plateSize = mode === 'fullbleed' ? 1024 : 1024 - pad * 2
  const scale = (plateSize * logoRatio) / MARK_H
  const tx = +(512 - CX * scale + nudgeX).toFixed(2)
  const ty = +(512 - CY * scale + nudgeY).toFixed(2)
  const sc = +scale.toFixed(4)

  const polygons = FACETS.map(
    ({ pts, fill }) => `    <polygon points="${pts}" fill="${fill}" stroke="${fill}" />`,
  ).join('\n')

  const plate =
    mode === 'fullbleed'
      ? `  <rect width="1024" height="1024" fill="url(#bg)" />`
      : `  <path d="${squirclePath(pad)}" fill="url(#bg)" />
  <path d="${squirclePath(pad)}" stroke="url(#rim)" stroke-width="6" clip-path="url(#clip)" />`

  const clipDef =
    mode === 'fullbleed'
      ? ''
      : `    <clipPath id="clip"><path d="${squirclePath(pad)}" /></clipPath>`

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024" fill="none">
  <defs>
    <linearGradient id="bg" x1="512" y1="${pad}" x2="512" y2="${1024 - pad}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#272E3B" />
      <stop offset="100%" stop-color="#141820" />
    </linearGradient>
    <linearGradient id="rim" x1="512" y1="${pad}" x2="512" y2="${1024 - pad}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#F8FAFC" stop-opacity="0.24" />
      <stop offset="45%" stop-color="#E2E8F0" stop-opacity="0.12" />
      <stop offset="100%" stop-color="#CBD5E1" stop-opacity="0.08" />
    </linearGradient>
${clipDef}
  </defs>
${plate}
  <g transform="translate(${tx}, ${ty}) scale(${sc})" stroke-width="0.12" stroke-linejoin="round">
${polygons}
  </g>
</svg>`
}

function renderPng(svg, size, outPath) {
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: size } })
  fs.writeFileSync(outPath, resvg.render().asPng())
}

const OUT_DIR = path.resolve('public/icons')
fs.mkdirSync(OUT_DIR, { recursive: true })

// 1. PWA purpose: any（4% 紧凑超椭圆，桌面/启动页通用）
const svgAny = buildSvg({ mode: 'squircle', pad: 41, logoRatio: 0.72, nudgeX: 0, nudgeY: -5 })
renderPng(svgAny, 192, path.join(OUT_DIR, 'icon-192.png'))
renderPng(svgAny, 512, path.join(OUT_DIR, 'icon-512.png'))

// 2. PWA purpose: maskable（全出血 70%，适配 Android 圆形/异形遮罩）
const svgMask = buildSvg({ mode: 'fullbleed', logoRatio: 0.7, nudgeX: -4, nudgeY: -3 })
renderPng(svgMask, 192, path.join(OUT_DIR, 'icon-maskable-192.png'))
renderPng(svgMask, 512, path.join(OUT_DIR, 'icon-maskable-512.png'))

// 3. iOS 主屏幕图标（全出血 72% 不透明图）
const svgApple = buildSvg({ mode: 'fullbleed', logoRatio: 0.72, nudgeX: 0, nudgeY: -5 })
renderPng(svgApple, 180, path.join(OUT_DIR, 'apple-touch-icon.png'))

console.log('PWA 图标已输出至:', OUT_DIR)
