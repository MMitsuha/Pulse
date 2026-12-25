export function apiOrigin(value = process.env.PULSE_SERVER) {
  const url = new URL(value ?? '')
  if (
    url.href !== url.origin + '/' ||
    url.username ||
    url.password ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw new Error('Expected HTTPS or local loopback origin')
  return url.origin + '/api'
}
