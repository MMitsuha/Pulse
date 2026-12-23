import { Problem, type Templates } from '@pulse/sdk'
import { templateVariables, type TemplateVars } from '@pulse/types'

function interpolate(input: string, vars: TemplateVars) {
  const expression = /\{\{\s*([\w.]+)\s*\}\}/g
  if (/\{\{|\}\}/.test(input.replace(expression, ''))) throw new Problem(400, 'invalid_expression')
  return input.replace(expression, (_, key: string) => {
    const field = templateVariables.find((name) => name === key)
    if (!field) throw new Problem(400, 'unknown_variable')
    return vars[field]
  })
}
export const render: Templates['render'] = (template, vars) => {
  const source = template ?? {
    title: '[{{severity}}] {{monitor.name}} · {{status}}',
    body: '{{kind}} · {{message}}\nDuration {{incident.duration}} · Incident {{incident.id}}',
    format: 'text',
  }
  const title = interpolate(source.title, vars).replace(/[\r\n]+/g, ' ')
  const body = interpolate(source.body, vars)
  if (!title.trim() && !body.trim()) throw new Problem(400, 'empty_notification')
  if (title.length > 2048 || body.length > 32000) throw new Problem(400, 'message_too_long')
  return { title, body, format: source.format }
}
