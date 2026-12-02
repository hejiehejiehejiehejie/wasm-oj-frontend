/**
 * /api/* 反向代理 —— EdgeOne Pages 版云同步的同源入口。
 *
 * 网页版云同步一律请求同源相对路径 `/api/*`（见 src/services/cloudProfile.js）。
 * Vercel 侧靠 vercel.json 的 rewrite 反代到 api.998244353.best；EdgeOne Pages 的
 * rewrites 只服务静态资源、不支持反代外部域名，所以这里用 Pages Function 补上同一条链路。
 * 保持同源可以避开 CORS 与 COEP: require-corp 的额外配置，前端与 Worker 都零改动。
 *
 * 路由：/functions/api/[[default]].js → /api/**（任意深度，见 Pages Functions 文档）。
 */

const UPSTREAM = 'https://api.998244353.best'

export async function onRequest({ request }) {
  const url = new URL(request.url)
  const headers = new Headers(request.headers)

  // 这三个由 fetch 按实际转发请求重新计算；原样带过去会误导上游或造成解压错配。
  headers.delete('host')
  headers.delete('content-length')
  headers.delete('accept-encoding')

  const init = {
    method: request.method,
    headers,
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer()
  }

  let upstream
  try {
    upstream = await fetch(`${UPSTREAM}${url.pathname}${url.search}`, init)
  } catch {
    return new Response(JSON.stringify({ success: false, error: 'upstream unreachable' }), {
      status: 502,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: upstream.headers,
  })
}
